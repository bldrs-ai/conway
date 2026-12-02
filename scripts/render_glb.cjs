#!/usr/bin/env node
/**
 * Render a (untextured) GLB to PNG with a pure-JS software rasterizer.
 *
 * Zero native dependencies by design: CI visual diffs must run on any
 * runner without headless-gl/canvas prebuilts, Xvfb, or a Node version
 * pin, and software rasterization is bit-deterministic across machines.
 * Handles exactly what conway's CLI `-g` exporter emits: triangle
 * primitives (mode 4), float VEC3 POSITION, u8/u16/u32 indices, node
 * trees with matrix or TRS transforms. No textures, skins, or sparse
 * accessors.
 *
 * Usage:
 *   render_glb.cjs <in> <out.png> [--size N]
 *   render_glb.cjs --pair <before> <after> <outPrefix> [--size N]
 *
 * where <in> / <before> / <after> is one of:
 *
 *   a path                  "model.glb", or "Wiesenplatz 7, 4057 Basel.glb"
 *   a comma-joined list     "model.glb,model_1.glb"
 *   a JSON array           '["a b, c.glb","d.glb"]'
 *
 * Chunk lists exist because conway's CLI splits large models across files
 * (jet engine), and rendering only one chunk silently drops the rest.
 *
 * The three forms are tried in the order above, which is what makes a
 * comma-containing filename work: an existing file wins over the comma
 * reading (conway#457). Quote it, of course — the shell splits on spaces
 * before this script sees anything. The JSON form is the only one that can
 * express a chunk list whose MEMBERS contain commas, since no single file
 * bears that name; it is what visual_diff_report.cjs passes.
 *
 * Pair mode renders both sides with ONE camera framed on the union of
 * the two bounding boxes (writes <outPrefix>-before.png and
 * <outPrefix>-after.png). That shared framing is the point: a geometry
 * regression that moves the bounds shows up as an obvious scale/shape
 * difference instead of two individually auto-fit, incomparable images.
 *
 * The bounds ignore FAR outliers (robustProjectedBounds, conway#810), so
 * one stray spike can't shrink the whole model to a dot. A side with
 * geometry outside the frame is drawn with a red border instead, and its
 * outside vertex count is in the pair's stdout JSON.
 */
'use strict'

const fs = require('fs')
const zlib = require('zlib')

// ---------------------------------------------------------------------------
// GLB / glTF parsing
// ---------------------------------------------------------------------------

const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }

/** @param {Buffer} buf @returns {{json: any, bin: Buffer}} */
function parseGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546C67) {
    throw new Error('not a GLB (bad magic)')
  }
  let offset = 12
  let json = null
  let bin = null
  while (offset < buf.length) {
    const chunkLen = buf.readUInt32LE(offset)
    const chunkType = buf.readUInt32LE(offset + 4)
    const body = buf.slice(offset + 8, offset + 8 + chunkLen)
    if (chunkType === 0x4E4F534A) {
      json = JSON.parse(body.toString('utf8'))
    } else if (chunkType === 0x004E4942) {
      bin = body
    }
    offset += 8 + chunkLen + (chunkLen % 4 === 0 ? 0 : 4 - (chunkLen % 4))
  }
  if (!json || !bin) {
    throw new Error('GLB missing JSON or BIN chunk')
  }
  return { json, bin }
}

/**
 * The JSON chunk of a GLB, read without reading its BIN chunk: a large
 * model's chunk files are sized first (countTriangleFloats) so that their
 * triangles can go into one preallocated array.
 *
 * @param {string} glbPath
 * @returns {any} the parsed glTF JSON
 */
function readGlbJson(glbPath) {
  const fd = fs.openSync(glbPath, 'r')
  try {
    const header = Buffer.alloc(20)
    fs.readSync(fd, header, 0, 20, 0)
    if (header.readUInt32LE(0) !== 0x46546C67) {
      throw new Error('not a GLB (bad magic)')
    }
    // glTF 2.0 §4.4.3: the JSON chunk must be the first chunk.
    if (header.readUInt32LE(16) !== 0x4E4F534A) {
      throw new Error('GLB missing JSON or BIN chunk')
    }
    const jsonLength = header.readUInt32LE(12)
    const body = Buffer.alloc(jsonLength)
    fs.readSync(fd, body, 0, jsonLength, 20)
    return JSON.parse(body.toString('utf8'))
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * Read an accessor into a flat Float64Array.
 *
 * Typed, not a JS array: a primitive of tens of millions of vertices
 * (D3D224, conway#807) runs past V8's maximum JS array length. Every
 * component type here converts to a double exactly, so the values — and
 * the renders — are the same as the JS array held.
 */
function readAccessor(json, bin, accessorIndex) {
  const acc = json.accessors[accessorIndex]
  const view = json.bufferViews[acc.bufferView]
  const compBytes = COMPONENT_BYTES[acc.componentType]
  const compCount = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type]
  const stride = view.byteStride || compBytes * compCount
  const base = (view.byteOffset || 0) + (acc.byteOffset || 0)
  const out = new Float64Array(acc.count * compCount)
  for (let i = 0; i < acc.count; i++) {
    const at = base + i * stride
    for (let c = 0; c < compCount; c++) {
      const o = at + c * compBytes
      switch (acc.componentType) {
        case 5126: out[i * compCount + c] = bin.readFloatLE(o); break
        case 5125: out[i * compCount + c] = bin.readUInt32LE(o); break
        case 5123: out[i * compCount + c] = bin.readUInt16LE(o); break
        case 5121: out[i * compCount + c] = bin.readUInt8(o); break
        case 5122: out[i * compCount + c] = bin.readInt16LE(o); break
        case 5120: out[i * compCount + c] = bin.readInt8(o); break
        default: throw new Error(`unsupported componentType ${acc.componentType}`)
      }
    }
  }
  return out
}

function mat4Multiply(a, b) {
  const r = new Array(16)
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let s = 0
      for (let k = 0; k < 4; k++) {
        s += a[k * 4 + row] * b[col * 4 + k]
      }
      r[col * 4 + row] = s
    }
  }
  return r
}

const MAT4_IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** Column-major local matrix from a glTF node (matrix wins over TRS). */
function nodeLocalMatrix(node) {
  if (node.matrix) {
    return node.matrix
  }
  const [tx, ty, tz] = node.translation || [0, 0, 0]
  const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1]
  const [sx, sy, sz] = node.scale || [1, 1, 1]
  const x2 = qx + qx; const y2 = qy + qy; const z2 = qz + qz
  const xx = qx * x2; const xy = qx * y2; const xz = qx * z2
  const yy = qy * y2; const yz = qy * z2; const zz = qz * z2
  const wx = qw * x2; const wy = qw * y2; const wz = qw * z2
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ]
}

/**
 * Call `onPrimitive(prim, world)` for every triangle primitive the scene
 * draws, in scene order, once per node that instances its mesh.
 */
function walkTrianglePrimitives(json, onPrimitive) {
  const visit = (nodeIndex, parentMatrix) => {
    const node = json.nodes[nodeIndex]
    const world = mat4Multiply(parentMatrix, nodeLocalMatrix(node))
    if (node.mesh !== undefined) {
      const mesh = json.meshes[node.mesh]
      for (const prim of mesh.primitives) {
        if (prim.mode !== undefined && prim.mode !== 4) {
          continue
        }
        if (prim.attributes.POSITION === undefined) {
          continue
        }
        onPrimitive(prim, world)
      }
    }
    for (const child of node.children || []) {
      visit(child, world)
    }
  }

  const scene = json.scenes[json.scene || 0]
  for (const root of scene.nodes) {
    visit(root, MAT4_IDENTITY)
  }
}

/**
 * How many numbers collectTriangles writes for this glTF: 3 per corner of
 * every whole triangle it draws. Read from the accessor counts alone, so a
 * caller can size the output before reading any BIN.
 */
function countTriangleFloats(json) {
  let floats = 0
  walkTrianglePrimitives(json, (prim) => {
    const corners = prim.indices !== undefined ?
      json.accessors[prim.indices].count :
      json.accessors[prim.attributes.POSITION].count
    floats += (corners - (corners % 3)) * 3
  })
  return floats
}

/**
 * Walk the scene graph and write world-space triangles into `out` from
 * `offset` on: xyz triples, 9 numbers per triangle.
 *
 * Into a caller-sized Float64Array rather than a growing JS array: D3D224's
 * GLBs (conway#807) hold over 160 million of these numbers per chunk, past
 * V8's maximum JS array length ("Invalid array length"). The values and
 * their order are what the JS array held, so renders do not change.
 *
 * @returns {number} the offset after the last number written
 */
function collectTriangles(json, bin, out, offset) {
  const positionCache = new Map()
  const indexCache = new Map()
  let at = offset

  walkTrianglePrimitives(json, (prim, world) => {
    let pos = positionCache.get(prim.attributes.POSITION)
    if (!pos) {
      pos = readAccessor(json, bin, prim.attributes.POSITION)
      positionCache.set(prim.attributes.POSITION, pos)
    }
    let idx
    if (prim.indices !== undefined) {
      idx = indexCache.get(prim.indices)
      if (!idx) {
        idx = readAccessor(json, bin, prim.indices)
        indexCache.set(prim.indices, idx)
      }
    } else {
      idx = Array.from({ length: pos.length / 3 }, (_, i) => i)
    }
    const m = world
    for (let i = 0; i + 2 < idx.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const vi = idx[i + k]
        const x = pos[vi * 3]; const y = pos[vi * 3 + 1]; const z = pos[vi * 3 + 2]
        out[at++] = m[0] * x + m[4] * y + m[8] * z + m[12]
        out[at++] = m[1] * x + m[5] * y + m[9] * z + m[13]
        out[at++] = m[2] * x + m[6] * y + m[10] * z + m[14]
      }
    }
  })
  return at
}

// ---------------------------------------------------------------------------
// Rasterization
// ---------------------------------------------------------------------------

const VIEW_DIR = normalize([1, 1, 1])
const VIEW_UP = [0, 1, 0]
const LIGHT_DIR = normalize([0.55, 0.9, 0.35])
const BG = 246
const BASE_COLOR = [126, 148, 176]

function normalize(v) {
  const n = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / n, v[1] / n, v[2] / n]
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/** Isometric camera basis: right/up in view plane, dir toward the camera. */
function cameraBasis() {
  const right = normalize(cross(VIEW_UP, VIEW_DIR))
  const up = normalize(cross(VIEW_DIR, right))
  return { right, up, dir: VIEW_DIR }
}

/** Min/max of triangle soup projected onto the camera basis. */
function projectedBounds(tris, basis) {
  const bounds = {
    minX: Infinity, maxX: -Infinity,
    minY: Infinity, maxY: -Infinity,
  }
  for (let i = 0; i < tris.length; i += 3) {
    const v = [tris[i], tris[i + 1], tris[i + 2]]
    const px = dot(v, basis.right)
    const py = dot(v, basis.up)
    if (px < bounds.minX) bounds.minX = px
    if (px > bounds.maxX) bounds.maxX = px
    if (py < bounds.minY) bounds.minY = py
    if (py > bounds.maxY) bounds.maxY = py
  }
  return bounds
}

// Outlier-robust framing (conway#810). A single primitive authored or
// emitted ±7.8e12 out (D3D224's unbounded IfcVoidingFeature wedges) used to
// set the camera on its own and shrink everything else below a pixel, so
// both sides of the pair rendered as background — the diff showed nothing,
// not the spike. Framing now drops only FAR outliers: projected vertex
// positions beyond FRAME_FENCE core spans outside the
// [FRAME_QUANTILE, 1 - FRAME_QUANTILE] core of the model. Everything inside
// that fence still frames exactly as before, so a model with no far outlier
// renders byte-identically to the old min/max framing.
//
// A spike still has to read as a difference, which was the reason for the
// union camera: any side with geometry outside the final frame gets
// OUTSIDE_BORDER_PX of OUTSIDE_COLOR around the image. The border is in the
// pixels, so diffPixels counts a spike that appears or disappears.
const FRAME_QUANTILE = 0.001
const FRAME_FENCE = 1.5
// Quantiles come from a deterministic stride sample of at most this many
// vertices: D3D224 has ~50M, and a full sort per axis would dominate.
const FRAME_SAMPLE = 1000000
const OUTSIDE_BORDER_PX = 4
const OUTSIDE_COLOR = [220, 40, 40]

/**
 * Projected bounds of the triangle soup, ignoring far outliers.
 *
 * @param {Float64Array} tris world-space soup (9 numbers per triangle)
 * @param {object} basis camera basis
 * @returns {object} projected-plane bounds, as projectedBounds
 */
function robustProjectedBounds(tris, basis) {
  const vertexCount = tris.length / 3
  if (vertexCount === 0) {
    return projectedBounds(tris, basis)
  }
  const stride = Math.max(1, Math.floor(vertexCount / FRAME_SAMPLE))
  const sampleCount = Math.ceil(vertexCount / stride)
  const xs = new Float64Array(sampleCount)
  const ys = new Float64Array(sampleCount)
  for (let s = 0; s < sampleCount; s++) {
    const i = s * stride * 3
    const v = [tris[i], tris[i + 1], tris[i + 2]]
    xs[s] = dot(v, basis.right)
    ys[s] = dot(v, basis.up)
  }
  xs.sort()
  ys.sort()
  const core = (sorted) => [
    sorted[Math.floor(FRAME_QUANTILE * (sorted.length - 1))],
    sorted[Math.ceil((1 - FRAME_QUANTILE) * (sorted.length - 1))],
  ]
  const [cxLo, cxHi] = core(xs)
  const [cyLo, cyHi] = core(ys)
  // One reach for both axes, from the LARGER core span: the frame is square
  // anyway (renderToPixels scales by the larger span), and a core that is
  // flat on one axis must not fence that axis down to nothing.
  const reach = Math.max(cxHi - cxLo, cyHi - cyLo) * FRAME_FENCE
  const [fxLo, fxHi] = [cxLo - reach, cxHi + reach]
  const [fyLo, fyHi] = [cyLo - reach, cyHi + reach]
  const bounds = {
    minX: Infinity, maxX: -Infinity,
    minY: Infinity, maxY: -Infinity,
  }
  for (let i = 0; i < tris.length; i += 3) {
    const v = [tris[i], tris[i + 1], tris[i + 2]]
    const px = dot(v, basis.right)
    const py = dot(v, basis.up)
    if (px < fxLo || px > fxHi || py < fyLo || py > fyHi) {
      continue
    }
    if (px < bounds.minX) bounds.minX = px
    if (px > bounds.maxX) bounds.maxX = px
    if (py < bounds.minY) bounds.minY = py
    if (py > bounds.maxY) bounds.maxY = py
  }
  return bounds
}

/**
 * How many vertices project outside a frame.
 *
 * @param {Float64Array} tris world-space soup
 * @param {object} basis camera basis
 * @param {object} bounds projected-plane frame
 * @returns {number} vertex count outside the frame
 */
function countOutside(tris, basis, bounds) {
  let outside = 0
  for (let i = 0; i < tris.length; i += 3) {
    const v = [tris[i], tris[i + 1], tris[i + 2]]
    const px = dot(v, basis.right)
    const py = dot(v, basis.up)
    if (px < bounds.minX || px > bounds.maxX || py < bounds.minY || py > bounds.maxY) {
      ++outside
    }
  }
  return outside
}

/**
 * Paint the "geometry outside this frame" border into an RGB buffer.
 *
 * @param {Buffer} pixels size*size*3 RGB bytes, modified in place
 * @param {number} size image width == height
 */
function paintOutsideBorder(pixels, size) {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x >= OUTSIDE_BORDER_PX && x < size - OUTSIDE_BORDER_PX &&
          y >= OUTSIDE_BORDER_PX && y < size - OUTSIDE_BORDER_PX) {
        continue
      }
      const pi = (y * size + x) * 3
      pixels[pi] = OUTSIDE_COLOR[0]
      pixels[pi + 1] = OUTSIDE_COLOR[1]
      pixels[pi + 2] = OUTSIDE_COLOR[2]
    }
  }
}

/**
 * Render one side under a frame, bordering it if any geometry falls outside.
 *
 * @param {Float64Array} tris world-space soup
 * @param {object} bounds projected-plane frame
 * @param {number} size output size
 * @returns {{pixels: Buffer, outside: number}} the image and its outside count
 */
function renderFramed(tris, bounds, size) {
  const pixels = renderToPixels(tris, bounds, size)
  const outside = countOutside(tris, cameraBasis(), bounds)
  if (outside > 0) {
    paintOutsideBorder(pixels, size)
  }
  return { pixels, outside }
}

function unionBounds(a, b) {
  return {
    minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX),
    minY: Math.min(a.minY, b.minY), maxY: Math.max(a.maxY, b.maxY),
  }
}

/**
 * Render triangles to an RGB pixel buffer with an orthographic camera.
 *
 * @param {Float64Array} tris world-space soup (9 numbers per triangle)
 * @param {object} bounds projected-plane framing (from projectedBounds)
 * @param {number} size output width == height, pixels
 * @returns {Buffer} size*size*3 RGB bytes
 */
function renderToPixels(tris, bounds, size) {
  const basis = cameraBasis()
  const pixels = Buffer.alloc(size * size * 3, BG)
  const depth = new Float64Array(size * size).fill(-Infinity)

  const spanX = bounds.maxX - bounds.minX
  const spanY = bounds.maxY - bounds.minY
  const span = Math.max(spanX, spanY) || 1
  const scale = (size * 0.92) / span
  const cx = (bounds.minX + bounds.maxX) / 2
  const cy = (bounds.minY + bounds.maxY) / 2

  const toScreen = (v) => [
    (dot(v, basis.right) - cx) * scale + size / 2,
    size / 2 - (dot(v, basis.up) - cy) * scale,
    dot(v, basis.dir),
  ]

  for (let t = 0; t < tris.length; t += 9) {
    const a = toScreen([tris[t], tris[t + 1], tris[t + 2]])
    const b = toScreen([tris[t + 3], tris[t + 4], tris[t + 5]])
    const c = toScreen([tris[t + 6], tris[t + 7], tris[t + 8]])

    const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])))
    const maxX = Math.min(size - 1, Math.ceil(Math.max(a[0], b[0], c[0])))
    const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])))
    const maxY = Math.min(size - 1, Math.ceil(Math.max(a[1], b[1], c[1])))
    if (minX > maxX || minY > maxY) {
      continue
    }

    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (area === 0) {
      continue
    }

    // Two-sided Lambert on the world-space face normal — exporter winding
    // varies per pipeline, so shading by |n·L| avoids black back-faces.
    const e1 = [tris[t + 3] - tris[t], tris[t + 4] - tris[t + 1], tris[t + 5] - tris[t + 2]]
    const e2 = [tris[t + 6] - tris[t], tris[t + 7] - tris[t + 1], tris[t + 8] - tris[t + 2]]
    const n = normalize(cross(e1, e2))
    const lambert = 0.3 + 0.7 * Math.abs(dot(n, LIGHT_DIR))
    const r = Math.min(255, BASE_COLOR[0] * lambert) | 0
    const g = Math.min(255, BASE_COLOR[1] * lambert) | 0
    const bl = Math.min(255, BASE_COLOR[2] * lambert) | 0

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5
        const py = y + 0.5
        const w0 = ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) / area
        const w1 = ((c[0] - b[0]) * (py - b[1]) - (c[1] - b[1]) * (px - b[0])) / area
        const w2 = ((a[0] - c[0]) * (py - c[1]) - (a[1] - c[1]) * (px - c[0])) / area
        if (w0 < 0 || w1 < 0 || w2 < 0) {
          continue
        }
        // Perspective-free interpolation. Edge-function convention above:
        // w0 vanishes on edge ab (weights c), w1 on bc (weights a),
        // w2 on ca (weights b).
        const z = a[2] * w1 + b[2] * w2 + c[2] * w0
        const di = y * size + x
        if (z <= depth[di]) {
          continue
        }
        depth[di] = z
        const pi = di * 3
        pixels[pi] = r
        pixels[pi + 1] = g
        pixels[pi + 2] = bl
      }
    }
  }
  return pixels
}

/**
 * Per-pixel difference between two equal-size RGB buffers.
 *
 * The rasterizer is deterministic and anti-aliasing-free, so identical
 * geometry rendered under the shared pair camera yields byte-identical
 * pixels — a truly-unchanged pair reports changedPixels === 0. Any real
 * geometry difference (including a bounds-moving spike, which the shared
 * union camera amplifies) lights up pixels here. Callers threshold on
 * changedFraction to suppress no-op rows.
 *
 * @param {Buffer} a RGB bytes (before)
 * @param {Buffer} b RGB bytes (after), same length as a
 * @returns {{changedPixels:number,totalPixels:number,changedFraction:number,maxDelta:number}}
 */
function diffPixels(a, b) {
  if (a.length !== b.length) {
    // Different geometry can't change the raster dimensions (size is
    // fixed), so a length mismatch is a bug, not a diff — surface it as
    // maximally-changed rather than silently comparing a prefix.
    return { changedPixels: -1, totalPixels: 0, changedFraction: 1, maxDelta: 255 }
  }
  const totalPixels = a.length / 3
  let changedPixels = 0
  let maxDelta = 0
  for (let i = 0; i < a.length; i += 3) {
    const d = Math.max(
        Math.abs(a[i] - b[i]),
        Math.abs(a[i + 1] - b[i + 1]),
        Math.abs(a[i + 2] - b[i + 2]))
    if (d > 0) {
      ++changedPixels
    }
    if (d > maxDelta) {
      maxDelta = d
    }
  }
  return {
    changedPixels,
    totalPixels,
    changedFraction: totalPixels > 0 ? changedPixels / totalPixels : 0,
    maxDelta,
  }
}

// ---------------------------------------------------------------------------
// PNG encoding (RGB8, filter 0, zlib) — no dependencies
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c
  }
  return table
})()

function crc32(buf) {
  let c = 0xFFFFFFFF
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8)
  }
  return (c ^ 0xFFFFFFFF) >>> 0
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.slice(4, 8 + data.length)), 8 + data.length)
  return out
}

function writePng(path, pixels, size) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type RGB
  const raw = Buffer.alloc(size * (size * 3 + 1))
  for (let y = 0; y < size; y++) {
    // leading 0 per scanline = "None" filter
    pixels.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3)
  }
  fs.writeFileSync(path, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]))
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/**
 * Resolve one CLI path argument to the list of GLBs it names.
 *
 * A literal path wins over comma-splitting. Several models we ship are named
 * with commas — `Wiesenplatz 7, 4057 Basel.ifc` and friends — and the CLI's
 * `-g` output keeps the source basename, so splitting first tore a real path
 * into pieces that don't exist and reported the first fragment as missing
 * (conway#457). Splitting is only a fallback, which is enough because a
 * chunk list's elements are separate files that each have to exist anyway.
 *
 * @param {string} spec A path, a comma-joined list of chunk paths, or a JSON
 *   array of paths. Tried in that order; see the file header. The JSON form
 *   is the only one that can express chunk paths containing commas.
 * @return {string[]} Paths to read, in order.
 */
function resolveGlbPaths(spec) {
  // A JSON array is the unambiguous form, and the only one that works for a
  // comma-named model big enough to CHUNK: the literal-path rule below cannot
  // help there, because no single file has that name. Programmatic callers
  // (visual_diff_report.cjs) pass this; it survives execFileSync with no
  // shell in the way. A real path never starts with '[' and parses as an
  // array of strings, so this cannot capture one by accident.
  if (spec.startsWith('[')) {
    let parsed = null

    try {
      parsed = JSON.parse(spec)
    } catch {
      parsed = null
    }

    if (Array.isArray(parsed) && parsed.length > 0 &&
        parsed.every((part) => typeof part === 'string')) {

      const absent = parsed.filter((part) => !fs.existsSync(part))

      if (absent.length > 0) {
        throw new Error(
            `No such GLB in chunk list: ` +
            `${absent.map((part) => JSON.stringify(part)).join(', ')}`)
      }

      return parsed
    }
  }

  if (fs.existsSync(spec)) {
    return [spec]
  }

  const parts = spec.split(',').map((part) => part.trim()).filter(Boolean)

  // `>= 1`, not `> 1`: a trailing comma from a shell-built list ("a.glb,")
  // should still resolve, and a bare missing path has already failed the
  // existsSync check above, so there is nothing to lose by trying.
  if (parts.length >= 1 && parts.every((part) => fs.existsSync(part))) {
    return parts
  }

  // Neither reading holds. Say so naming both, rather than letting the
  // caller see ENOENT on a fragment they never typed — the failure this
  // whole function exists to stop being confusing.
  const missing = parts.filter((part) => !fs.existsSync(part))

  throw new Error(
      `No such GLB: ${JSON.stringify(spec)}\n` +
      (parts.length > 1 ?
        `  Also tried as a ${parts.length}-chunk list; missing: ` +
          `${missing.map((part) => JSON.stringify(part)).join(', ')}\n` :
        '') +
      '  (A path containing a comma is treated as a literal path when it ' +
      'exists.)')
}

/**
 * Compare two chunk paths in natural order: runs of digits compare as
 * numbers, everything else by UTF-16 code unit.
 *
 * Chunk order is not cosmetic. robustProjectedBounds frames the camera from
 * a stride sample of the concatenated soup, so the same chunks in a
 * different order can frame differently, and a visual diff would show a
 * regression that is only an ordering (codex on #840). Lexical order put
 * `model_10.glb` before `model_2.glb` (the CLIs' unpadded names since #840);
 * the older zero-padded `model_test07.glb` names sort the same either way.
 * `model.glb` still comes before `model_1.glb`, since '.' < '_'.
 *
 * @param {string} a A path.
 * @param {string} b A path.
 * @return {number} Negative, zero or positive, for Array.prototype.sort.
 */
function compareChunkPaths(a, b) {
  const tokens = (text) => text.match(/\d+|\D+/g) || []
  const left = tokens(a)
  const right = tokens(b)
  const count = Math.min(left.length, right.length)

  for (let index = 0; index < count; index++) {
    const x = left[index]
    const y = right[index]

    if (x === y) {
      continue
    }

    const isNumeric = /^\d/.test(x) && /^\d/.test(y)

    if (isNumeric) {
      // BigInt: a digit run in a path can exceed 2^53. Equal values with
      // different zero padding fall through to the code-unit order.
      const difference = BigInt(x) - BigInt(y)

      if (difference !== 0n) {
        return difference < 0n ? -1 : 1
      }
    }

    return x < y ? -1 : 1
  }

  return left.length - right.length
}

/**
 * Chunk paths in natural order (compareChunkPaths), as a new array.
 *
 * @param {string[]} paths The chunk paths.
 * @return {string[]} The same paths, sorted.
 */
function sortChunkPaths(paths) {
  return paths.slice().sort(compareChunkPaths)
}

/**
 * Load one comma-separated GLB list into a single world-space soup.
 *
 * The chunks are read in natural order whatever order the list gives, so
 * the framing does not depend on how a caller happened to list them.
 */
function loadTriangles(glbPathList) {
  const paths = sortChunkPaths(resolveGlbPaths(glbPathList))
  // Sized from every chunk's JSON first, then filled chunk by chunk, so
  // the triangles exist once: no per-chunk arrays to merge, and only one
  // chunk's file in memory at a time (conway#807).
  let total = 0
  for (const glbPath of paths) {
    total += countTriangleFloats(readGlbJson(glbPath))
  }
  const tris = new Float64Array(total)
  let at = 0
  for (const glbPath of paths) {
    const { json, bin } = parseGlb(fs.readFileSync(glbPath))
    at = collectTriangles(json, bin, tris, at)
  }
  if (at !== total) {
    throw new Error(`GLB triangle count mismatch: sized ${total}, wrote ${at}`)
  }
  return tris
}

function main() {
  const args = process.argv.slice(2)
  let size = 640
  const sizeAt = args.indexOf('--size')
  if (sizeAt >= 0) {
    size = parseInt(args[sizeAt + 1], 10)
    args.splice(sizeAt, 2)
  }

  const basis = cameraBasis()
  if (args[0] === '--pair') {
    const [, beforeGlb, afterGlb, outPrefix] = args
    const before = loadTriangles(beforeGlb)
    const after = loadTriangles(afterGlb)
    const bounds = unionBounds(
        robustProjectedBounds(before, basis), robustProjectedBounds(after, basis))
    const beforeSide = renderFramed(before, bounds, size)
    const afterSide = renderFramed(after, bounds, size)
    writePng(`${outPrefix}-before.png`, beforeSide.pixels, size)
    writePng(`${outPrefix}-after.png`, afterSide.pixels, size)
    // The pair's diff metric on stdout (single JSON line) — the caller
    // thresholds on it to drop no-op rows. Kept as the only stdout
    // output so a caller can parse it directly. The outside counts ride
    // along so a bordered side can be explained without opening the GLB.
    process.stdout.write(JSON.stringify({
      ...diffPixels(beforeSide.pixels, afterSide.pixels),
      outsideBefore: beforeSide.outside,
      outsideAfter: afterSide.outside,
    }) + '\n')
  } else {
    const [glbPath, outPath] = args
    const tris = loadTriangles(glbPath)
    writePng(outPath, renderFramed(tris, robustProjectedBounds(tris, basis), size).pixels, size)
  }
}

// Run as a CLI, but stay require()-able so diffPixels can be unit-tested
// without executing main().
if (require.main === module) {
  try {
    main()
  } catch (err) {
    // Print the message and exit, rather than letting Node throw. An uncaught
    // throw leads with a source code frame, and visual_diff_report.cjs's
    // childFailureDiagnostic takes the FIRST stderr line matching
    // /error|cannot|not found|bad option|unexpected/i -- which would be the
    // frame's `throw new Error(` rather than anything describing the failure.
    // The PR comment is where these diagnostics are actually read.
    //
    // The "Error:" prefix is what makes the message match that regex at all:
    // "No such GLB: ..." hits none of its alternatives on its own. In the
    // common case the stack printed below also opens with "Error: ...", so
    // the prefix is belt-and-braces there - but a non-Error throw (a bare
    // string, or anything without .stack) has no such line, and the prefix
    // is the only thing standing between that and a table cell reading
    // whatever the last stderr line happened to be.
    process.stderr.write(`Error: ${err && err.message ? err.message : err}\n`)

    // Stack after the message, not instead of it. visual_diff_report.cjs
    // echoes the whole child stderr into the CI job log, so dropping the
    // stack would lose the only pointer to a file and line for failures
    // that are not about paths at all - a truncated GLB throws a RangeError
    // deep in parseGlb. lines.find() takes the FIRST match, and stack frames
    // match none of the regex alternatives, so this cannot displace the
    // message in the PR table.
    if (err && err.stack) {
      process.stderr.write(`${err.stack}\n`)
    }
    process.exit(1)
  }
}

module.exports = {
  diffPixels, resolveGlbPaths, countTriangleFloats, collectTriangles, loadTriangles,
  compareChunkPaths, sortChunkPaths,
  robustProjectedBounds, countOutside, cameraBasis, projectedBounds,
}
