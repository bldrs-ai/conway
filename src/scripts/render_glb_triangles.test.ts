import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, test, beforeAll, afterAll } from '@jest/globals'
import { createRequire } from 'module'

/* eslint-disable @typescript-eslint/no-explicit-any -- render_glb.cjs is an
   untyped CommonJS CLI script, loaded here through createRequire. */

/**
 * Triangle gathering in scripts/render_glb.cjs (conway#807).
 *
 * D3D224's GLBs hold over 160 million triangle numbers per chunk, past V8's
 * maximum JS array length, so the renderer threw "Invalid array length" on the
 * first visual diff that got as far as its GLBs. It now sizes the output from
 * the accessor counts (countTriangleFloats) and writes every chunk into one
 * preallocated Float64Array (collectTriangles, loadTriangles).
 *
 * The contract pinned here is that the sizing and the writing agree — a
 * mismatch would leave zeros (a phantom triangle at the origin) or overrun —
 * across the cases where they could part: a mesh instanced by two nodes, a
 * non-indexed primitive, an index count that is not a multiple of three, a
 * non-triangle primitive, and several chunk files. The values themselves
 * are checked against hand-computed world positions.
 */
const require_ = createRequire(import.meta.url)

// From the repo root, as render_glb_paths.test.ts explains.
const { countTriangleFloats, collectTriangles, loadTriangles } =
  require_(path.resolve(process.cwd(), 'scripts/render_glb.cjs')) as {
    countTriangleFloats: (json: any) => number
    collectTriangles: (json: any, bin: Buffer, out: Float64Array, offset: number) => number
    loadTriangles: (spec: string) => Float64Array
  }

// GLB 2.0 container constants (glTF 2.0 §4.4).
const GLB_MAGIC = 0x46546C67
const GLB_VERSION = 2
const GLB_HEADER_BYTES = 12
const CHUNK_HEADER_BYTES = 8
const CHUNK_JSON = 0x4E4F534A
const CHUNK_BIN = 0x004E4942
const JSON_PAD = 0x20

/** The two node translations in fixture(): +10 along x, +20 along y. */
const NODE_X = 10
const NODE_Y = 20

/**
 * Pack a glTF JSON and BIN into a GLB, padding both chunks to 4 bytes.
 *
 * @param json The glTF JSON.
 * @param bin The BIN chunk's bytes.
 * @return The GLB.
 */
function glb(json: any, bin: Buffer): Buffer {

  const pad = (buffer: Buffer, fill: number) =>
    Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4, fill)])

  const jsonChunk = pad(Buffer.from(JSON.stringify(json)), JSON_PAD)
  const binChunk = pad(bin, 0)
  const header = Buffer.alloc(GLB_HEADER_BYTES)
  const chunkHeader = (length: number, type: number) => {
    const out = Buffer.alloc(CHUNK_HEADER_BYTES)
    out.writeUInt32LE(length, 0)
    out.writeUInt32LE(type, 4)
    return out
  }

  header.writeUInt32LE(GLB_MAGIC, 0)
  header.writeUInt32LE(GLB_VERSION, 4)
  header.writeUInt32LE(
      GLB_HEADER_BYTES + CHUNK_HEADER_BYTES + jsonChunk.length +
      CHUNK_HEADER_BYTES + binChunk.length, 8)

  return Buffer.concat([
    header, chunkHeader(jsonChunk.length, CHUNK_JSON), jsonChunk,
    chunkHeader(binChunk.length, CHUNK_BIN), binChunk,
  ])
}

/**
 * One unit-square-ish mesh drawn by two nodes (offset by +10 x and +20 y),
 * with an indexed primitive of 7 indices (two whole triangles and one
 * dangling index), a non-indexed primitive of 3 vertices, and a LINES
 * primitive that must be skipped.
 *
 * @param offsetZ The z of every vertex, so two fixtures can be told apart.
 * @return The glTF JSON and BIN.
 */
function fixture(offsetZ: number) {

  const positions = new Float32Array([
    0, 0, offsetZ, 1, 0, offsetZ, 0, 1, offsetZ, 1, 1, offsetZ,
  ])
  const indices = new Uint16Array([0, 1, 2, 2, 1, 3, 0])

  const positionBytes = Buffer.from(positions.buffer)
  const indexBytes = Buffer.from(indices.buffer)
  const bin = Buffer.concat([positionBytes, indexBytes])

  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { mesh: 0, translation: [NODE_X, 0, 0] },
      { mesh: 0, translation: [0, NODE_Y, 0] },
    ],
    meshes: [{
      primitives: [
        { attributes: { POSITION: 0 }, indices: 1 },
        { attributes: { POSITION: 2 } },
        { attributes: { POSITION: 0 }, indices: 1, mode: 1 },
      ],
    }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positionBytes.length },
      { buffer: 0, byteOffset: positionBytes.length, byteLength: indexBytes.length },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 7, type: 'SCALAR' },
      // The first three positions, read without indices.
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
    ],
    buffers: [{ byteLength: bin.length }],
  }

  return { json, bin, positions, indices }
}

/**
 * What the renderer should gather for fixture(offsetZ), by hand.
 *
 * @param offsetZ As passed to fixture().
 * @return The expected xyz numbers, in draw order.
 */
function expected(offsetZ: number): number[] {

  const out: number[] = []
  const vertex = (index: number, tx: number, ty: number) => {
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]]
    const [x, y] = corners[index]
    out.push(x + tx, y + ty, offsetZ)
  }

  for (const [tx, ty] of [[NODE_X, 0], [0, NODE_Y]]) {
    // Indexed: two whole triangles; the seventh index is dropped.
    for (const index of [0, 1, 2, 2, 1, 3]) {
      vertex(index, tx, ty)
    }
    // Non-indexed: one triangle of the first three positions.
    for (const index of [0, 1, 2]) {
      vertex(index, tx, ty)
    }
  }

  return out
}

let workDir: string

beforeAll(() => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'render-glb-triangles-'))
})

afterAll(() => {
  fs.rmSync(workDir, { recursive: true, force: true })
})

describe('render_glb triangle gathering', () => {

  test('the sized count is exactly what collectTriangles writes', () => {

    const { json, bin } = fixture(0)
    const floats = countTriangleFloats(json)

    // 2 nodes × (2 indexed + 1 non-indexed) triangles × 9 numbers.
    expect(floats).toBe(2 * 3 * 9)

    // One slot of headroom on each side: nothing may be written outside
    // [offset, offset + floats).
    const out = new Float64Array(floats + 2).fill(-1)
    const end = collectTriangles(json, bin, out, 1)

    expect(end).toBe(1 + floats)
    expect(out[0]).toBe(-1)
    expect(out[floats + 1]).toBe(-1)
    expect(Array.from(out.subarray(1, end))).toEqual(expected(0))
  })

  test('chunk files are gathered in order into one array', () => {

    const first = fixture(0)
    const second = fixture(NODE_Y / 4)
    const paths = [path.join(workDir, 'chunk0.glb'), path.join(workDir, 'chunk1.glb')]

    fs.writeFileSync(paths[0], glb(first.json, first.bin))
    fs.writeFileSync(paths[1], glb(second.json, second.bin))

    const tris = loadTriangles(JSON.stringify(paths))

    expect(tris).toBeInstanceOf(Float64Array)
    expect(Array.from(tris)).toEqual([...expected(0), ...expected(NODE_Y / 4)])
  })
})
