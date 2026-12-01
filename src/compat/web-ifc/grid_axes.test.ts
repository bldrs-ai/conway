/* eslint-disable no-magic-numbers */
// IfcAPI.GetGridAxes (bldrs-ai/Share#2421): IfcGrid axes as polylines in
// authored world space, fetched on demand and never part of the mesh
// pipeline. data/grid_axes.ifc derives every expected point below in its
// header comment; data/grid_placement.ifc is the older grid fixture, reused
// for a metre model whose grid sits on a single rotated placement.
import * as fs from 'fs'

import { beforeAll, beforeEach, describe, expect, test } from '@jest/globals'

import { InMemoryStepByteStore } from '../../step/step_buffer_provider'
import * as glmatrix from 'gl-matrix'
import { FlatMesh, IfcAPI } from './ifc_api'
import type { GridAxes } from './grid_axes'

const SETTINGS = { COORDINATE_TO_ORIGIN: true, USE_FAST_BOOLS: true }

// Tiny windows, so a spilled model has next to nothing resident and every
// record the read needs must be paged in for it.
const CHUNK_BYTES = 512
const MAX_RESIDENT_CHUNKS = 3

const GRID = 100
const BLOCK = 600
const ON_GRID = 700
const CLOSE_DIGITS = 9

let api: IfcAPI
let gridAxesBytes: Uint8Array
let gridPlacementBytes: Uint8Array


/**
 * Express each axis as `{tag, family, points}` keyed by its express ID, the
 * points rounded off float noise, for exact comparison.
 *
 * @param grid A record.
 * @return {object} Axis express ID -> its comparable shape.
 */
function axesByID(grid: GridAxes): Record<number, object> {
  return Object.fromEntries(grid.axes.map((axis) => [
    axis.expressID,
    {
      tag: axis.tag,
      family: axis.family,
      points: axis.points.map((value) => Number(value.toFixed(6)) + 0),
    },
  ]))
}


/**
 * @param modelID An open model.
 * @param on The IfcAPI it is open in.
 * @return {FlatMesh[]} Its meshes, streamed whole.
 */
function streamAll(modelID: number, on: IfcAPI = api): FlatMesh[] {
  const meshes: FlatMesh[] = []
  on.StreamAllMeshes(modelID, (mesh) => {
    meshes.push(mesh)
  })
  return meshes
}


/**
 * Everything about a model's meshes a grid read could disturb, as one
 * comparable value: per mesh, its express ID and each placement's geometry
 * ID and transform.
 *
 * @param meshes Streamed meshes.
 * @return {string} A digest-like rendition.
 */
function meshSignature(meshes: FlatMesh[]): string {
  return JSON.stringify(meshes.map((mesh) => {
    const placements: unknown[] = []
    for (let i = 0; i < mesh.geometries.size(); i++) {
      const placed = mesh.geometries.get(i)
      placements.push([placed.geometryExpressID, Array.from(placed.flatTransformation)])
    }
    return [mesh.expressID, placements]
  }))
}


const EXPECTED_GRID_AXES = {
  110: {tag: 'A', family: 'U', points: [1000, 2000, 0, 1000, 7000, 0, 1000, 12000, 0]},
  120: {tag: 'B', family: 'U', points: [-2000, 2000, 0, -2000, 10000, 0]},
  130: {tag: '1', family: 'V', points: [2000, 2000, 0, -3000, 2000, 0]},
  140: {tag: '2', family: 'V', points: [2000, 8000, 0, -3000, 8000, 0]},
  150: {tag: null, family: 'W', points: [1000, 4000, 0, -4000, 4000, 0]},
  180: {tag: 'F', family: 'W', points: [-5000, 2000, 0, -5000, 5000, 0, -7000, 5000, 0]},
}

// Without the IFC4-only indexed polycurve F, which the IFC2X3 variant drops.
const EXPECTED_IFC2X3_AXES = Object.fromEntries(
    Object.entries(EXPECTED_GRID_AXES).filter(([id]) => id !== '180'))


/**
 * A new, initialised IfcAPI.
 *
 * Each test (and each second open of the same bytes within one) gets its
 * own: re-opening the same file in one IfcAPI after CloseModel streams
 * all-zero placement transforms on conway main (a pre-existing defect,
 * whether or not grids are read), which would make every mesh comparison
 * below compare zeros with zeros.
 *
 * @return {Promise<IfcAPI>} The API.
 */
async function freshApi(): Promise<IfcAPI> {
  const fresh = new IfcAPI()
  await fresh.Init()
  return fresh
}


beforeEach(async () => {
  api = await freshApi()
}, 120000)


beforeAll(() => {
  gridAxesBytes = new Uint8Array(fs.readFileSync('data/grid_axes.ifc'))
  gridPlacementBytes = new Uint8Array(fs.readFileSync('data/grid_placement.ifc'))
})


describe('GetGridAxes', () => {
  test('draws each supported axis curve, in source units and the world frame', async () => {
    const modelID = api.OpenModel(gridAxesBytes, SETTINGS)
    const grids = await api.GetGridAxes(modelID)

    expect(grids).toHaveLength(1)
    const [grid] = grids
    expect(grid.expressID).toBe(GRID)
    expect(grid.globalId).toBe('1gF0kSTOX3ovkcpuOhkPrX')
    expect(grid.name).toBe('Grid')
    // The circle, the parameter-trimmed line and the arc-segment polycurve.
    expect(grid.skippedAxes).toBe(3)
    // U, then V, then W, each in file order.
    expect(grid.axes.map((axis) => axis.expressID)).toEqual([110, 120, 130, 140, 150, 180])
    expect(axesByID(grid)).toEqual(EXPECTED_GRID_AXES)

    api.CloseModel(modelID)
  })

  test('answers before any geometry, and the same after it', async () => {
    // Authored coordinates do not depend on the coordination frame, which
    // is only derived at the first geometry.
    const modelID = api.OpenModel(gridAxesBytes, SETTINGS)
    const before = await api.GetGridAxes(modelID)

    streamAll(modelID)

    const after = await api.GetGridAxes(modelID)
    expect(after).toEqual(before)

    api.CloseModel(modelID)
  })

  test('places a grid on a rotated placement (metre model)', async () => {
    // data/grid_placement.ifc: grid #100 at (10,20,5), x along world +Y, so
    // local (x, y) lands at (10 - y, 20 + x, 5). Grid #400 has a circular
    // U axis (skipped) and one polyline V axis on an identity placement.
    const modelID = api.OpenModel(gridPlacementBytes, SETTINGS)
    const grids = await api.GetGridAxes(modelID)

    expect(grids.map((grid) => grid.expressID)).toEqual([100, 400])
    expect(axesByID(grids[0])).toEqual({
      110: {tag: 'A', family: 'U', points: [10, 20, 5, 10, 21, 5]},
      120: {tag: 'B', family: 'U', points: [5, 20, 5, 5, 21, 5]},
      130: {tag: '1', family: 'V', points: [10, 20, 5, 9, 20, 5]},
      140: {tag: '2', family: 'V', points: [10, 27, 5, 9, 27, 5]},
    })
    expect(grids[0].skippedAxes).toBe(0)
    expect(axesByID(grids[1])).toEqual({
      420: {tag: '3', family: 'V', points: [0, 0, 0, 0, 1, 0]},
    })
    expect(grids[1].skippedAxes).toBe(1)

    api.CloseModel(modelID)
  })

  test('reads an IFC2X3 file the same way', async () => {
    const text = Buffer.from(gridAxesBytes).toString('latin1')
        .replace('FILE_SCHEMA((\'IFC4\'));', 'FILE_SCHEMA((\'IFC2X3\'));')
        // IfcIndexedPolyCurve and IfcCartesianPointList2D are IFC4 only.
        .replace('#141=IFCINDEXEDPOLYCURVE(#142,$,$);', '#141=IFCPOLYLINE((#143,#144));')
        .replace('#142=IFCCARTESIANPOINTLIST2D(((6000.,-1000.),(6000.,4000.)),$);',
            '#143=IFCCARTESIANPOINT((6000.,-1000.));\n#144=IFCCARTESIANPOINT((6000.,4000.));')
        .replace('(#150,#160,#170,#180,#190)', '(#150,#160,#170)')
        .replace(/^#1[89]\d=.*$/gm, '')
    expect(text).toContain('IFC2X3')
    expect(text).not.toContain('#181=')

    const modelID = api.OpenModel(new Uint8Array(Buffer.from(text, 'latin1')), SETTINGS)
    const grids = await api.GetGridAxes(modelID)

    expect(grids).toHaveLength(1)
    expect(axesByID(grids[0])).toEqual(EXPECTED_IFC2X3_AXES)
    expect(grids[0].skippedAxes).toBe(2)

    api.CloseModel(modelID)
  })

  test('pages what it reads on a spilled (windowed) source', async () => {
    const resident = api.OpenModel(gridAxesBytes, SETTINGS)
    const expected = await api.GetGridAxes(resident)
    api.CloseModel(resident)

    const modelID = api.OpenModel(gridAxesBytes, SETTINGS)
    api.SpillModelSource(
        modelID, new InMemoryStepByteStore(gridAxesBytes), CHUNK_BYTES, MAX_RESIDENT_CHUNKS)

    expect(await api.GetGridAxes(modelID)).toEqual(expected)

    api.CloseModel(modelID)
  })

  test('stays out of the mesh outputs, and leaves them as they were', async () => {
    const plainApi = await freshApi()
    const plain = plainApi.OpenModel(gridAxesBytes, SETTINGS)
    const plainMeshes = streamAll(plain, plainApi)
    plainApi.CloseModel(plain)
    // Real placements, not the zeros a re-open gives (see freshApi): block
    // #600 sits at its centre, (0.5, 0.5, -0.5) m in the rendered frame.
    const block = plainMeshes.find((mesh) => mesh.expressID === BLOCK)!
    expect(Array.from(block.geometries.get(0).flatTransformation).slice(12, 15)).toEqual([0.5, 0.5, -0.5])

    const modelID = api.OpenModel(gridAxesBytes, SETTINGS)
    const grids = await api.GetGridAxes(modelID)
    const meshes = streamAll(modelID)
    await api.GetGridAxes(modelID)

    // The blocks are the only meshes: no grid or grid axis is ever one.
    expect(meshes.map((mesh) => mesh.expressID).sort()).toEqual([BLOCK, ON_GRID])
    const gridIDs = new Set([GRID, ...grids.flatMap((grid) => grid.axes.map((axis) => axis.expressID))])
    expect(meshes.some((mesh) => gridIDs.has(mesh.expressID))).toBe(false)
    // A read before and after the stream changes none of it.
    expect(meshSignature(meshes)).toBe(meshSignature(plainMeshes))

    api.CloseModel(modelID)
  })

  test('answers [] for a model without a grid and for an unknown model', async () => {
    const modelID = api.OpenModel(new Uint8Array(fs.readFileSync('data/index.ifc')), SETTINGS)

    expect(await api.GetGridAxes(modelID)).toEqual([])
    expect(await api.GetGridAxes(9999)).toEqual([])

    api.CloseModel(modelID)
  })

  test('composes under the applied coordination like the meshes do', async () => {
    // The block's transform is A * placement * translate(centre), its
    // placement the identity, so A maps an authored point exactly as the
    // contract says: A * (1000, 2000, 0) is grid axis A's first point in
    // the rendered frame, metres and Y-up.
    const modelID = api.OpenModel(gridAxesBytes, SETTINGS)
    streamAll(modelID)
    const a = api.GetAppliedCoordinationMatrix(modelID)
    const [grid] = await api.GetGridAxes(modelID)
    const [x, y, z] = grid.axes[0].points

    const rendered = [
      a[0] * x + a[4] * y + a[8] * z + a[12],
      a[1] * x + a[5] * y + a[9] * z + a[13],
      a[2] * x + a[6] * y + a[10] * z + a[14],
    ]
    // Millimetres to metres, then Z-up to Y-up: (x, y, z) -> (x, z, -y).
    expect(rendered[0]).toBeCloseTo(1, CLOSE_DIGITS)
    expect(rendered[1]).toBeCloseTo(0, CLOSE_DIGITS)
    expect(rendered[2]).toBeCloseTo(-2, CLOSE_DIGITS)

    api.CloseModel(modelID)
  })

  // Reviewer's point on #828: the expectations above are hand-computed, so a
  // composer error shared with spatial_imposter would pass them. Product
  // #700 is placed on the grid's own placement chain, so the native
  // placement conway-geom gives its mesh and the one GetGridAxes composes
  // must agree, whatever the chain is.
  test.each([
    ['as authored', (text: string) => text],
    ['with a skewed Axis and RefDirection', (text: string) => text
        .replace('#102=IFCAXIS2PLACEMENT3D(#103,#23,#25);', '#102=IFCAXIS2PLACEMENT3D(#103,#26,#27);')
        .replace('#25=IFCDIRECTION((0.,1.,0.));',
            '#25=IFCDIRECTION((0.,1.,0.));\n#26=IFCDIRECTION((0.2,-0.1,1.));\n' +
            '#27=IFCDIRECTION((0.3,1.,0.4));')],
  ])('places the grid where conway-geom places a product on its chain (%s)', async (_label, edit) => {
    const text = edit(Buffer.from(gridAxesBytes).toString('latin1'))
    const modelID = api.OpenModel(new Uint8Array(Buffer.from(text, 'latin1')), SETTINGS)
    // Products #600 and #700 are the same block, so their meshes share one
    // local centre c: M600 = A * T(c) (#600's placement is the identity) and
    // M700 = A * P * T(c), P being #700's native placement. So
    // M700 * inverse(M600) = A * P * inverse(A), and the product's origin is
    // rendered at A * P * 0 = (M700 * inverse(M600)) * (A * 0).
    // Copied in the callback: a placement's transform is only guaranteed
    // while the stream hands it over.
    const transforms = new Map<number, Float64Array>()
    api.StreamAllMeshes(modelID, (mesh) => {
      transforms.set(mesh.expressID, Float64Array.from(mesh.geometries.get(0).flatTransformation))
    })
    // gl-matrix's own functions over float64 storage (its mat4 type is
    // float32, but the arithmetic is the array's).
    const f64 = () => new Float64Array(16) as unknown as glmatrix.mat4
    const matrixOf = (expressID: number) => transforms.get(expressID) as unknown as glmatrix.mat4
    const relative = glmatrix.mat4.multiply(
        f64(), matrixOf(ON_GRID), glmatrix.mat4.invert(f64(), matrixOf(BLOCK))!)
    const a = api.GetAppliedCoordinationMatrix(modelID)
    const productOrigin = [0, 1, 2].map((k) =>
      relative[k] * a[12] + relative[4 + k] * a[13] + relative[8 + k] * a[14] + relative[12 + k])

    // Axis A's middle point is grid-local (5000, 0, 0), the product's origin.
    const [grid] = await api.GetGridAxes(modelID)
    const [x, y, z] = grid.axes[0].points.slice(3, 6)
    const gridPoint = [0, 1, 2].map((k) => a[k] * x + a[4 + k] * y + a[8 + k] * z + a[12 + k])

    // Metres, composed in float64: agree to a hundredth of a millimetre.
    for (let k = 0; k < 3; k++) {
      expect(gridPoint[k]).toBeCloseTo(productOrigin[k], 5)
    }

    api.CloseModel(modelID)
  })

  test('leaves no pins and no extra residency behind on a spilled source', async () => {
    const modelID = api.OpenModel(gridAxesBytes, SETTINGS)
    api.SpillModelSource(
        modelID, new InMemoryStepByteStore(gridAxesBytes), CHUNK_BYTES, MAX_RESIDENT_CHUNKS)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const provider = (api.getPassthrough(modelID) as any).model[0].bufferProvider_

    for (let i = 0; i < 3; i++) {
      expect((await api.GetGridAxes(modelID))[0].axes).toHaveLength(6)
      // Every chunk the closure pinned is unpinned again, so the LRU can
      // evict it, and residency is trimmed back to the cap as the read
      // returns.
      expect(provider.ensurePins_.size).toBe(0)
      expect(provider.residentChunkCount).toBeLessThanOrEqual(MAX_RESIDENT_CHUNKS)
    }

    api.CloseModel(modelID)
  })

  test('reads correctly while the async pump runs on a spilled source, and leaves it unchanged', async () => {
    const plainApi = await freshApi()
    const plain = plainApi.OpenModel(gridAxesBytes, SETTINGS)
    const expected = await plainApi.GetGridAxes(plain)
    const plainMeshes: FlatMesh[] = []
    await plainApi.StreamAllMeshesAsync(plain, (mesh) => {
      plainMeshes.push(mesh)
    })
    plainApi.CloseModel(plain)
    expect(meshSignature(plainMeshes)).toContain('0.5,0.5,-0.5')

    const modelID = api.OpenModel(gridAxesBytes, SETTINGS)
    api.SpillModelSource(
        modelID, new InMemoryStepByteStore(gridAxesBytes), CHUNK_BYTES, MAX_RESIDENT_CHUNKS)
    const meshes: FlatMesh[] = []
    const pump = api.StreamAllMeshesAsync(modelID, (mesh) => {
      meshes.push(mesh)
    })
    // Eight reads interleaved with the pump's own pages.
    const reads = Array.from({length: 8}, () => api.GetGridAxes(modelID))
    const [answers] = await Promise.all([Promise.all(reads), pump])

    for (const answer of answers) {
      expect(answer).toEqual(expected)
    }
    expect(meshSignature(meshes)).toBe(meshSignature(plainMeshes))

    api.CloseModel(modelID)
  })
})
