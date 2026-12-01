/* eslint-disable no-magic-numbers */
// IfcAPI.GetGridAxes (bldrs-ai/Share#2421): IfcGrid axes as polylines in
// authored world space, fetched on demand and never part of the mesh
// pipeline. data/grid_axes.ifc derives every expected point below in its
// header comment; data/grid_placement.ifc is the older grid fixture, reused
// for a metre model whose grid sits on a single rotated placement.
import * as fs from 'fs'

import { beforeAll, describe, expect, test } from '@jest/globals'

import { InMemoryStepByteStore } from '../../step/step_buffer_provider'
import { FlatMesh, IfcAPI } from './ifc_api'
import type { GridAxes } from './grid_axes'

const SETTINGS = { COORDINATE_TO_ORIGIN: true, USE_FAST_BOOLS: true }

// Tiny windows, so a spilled model has next to nothing resident and every
// record the read needs must be paged in for it.
const CHUNK_BYTES = 512
const MAX_RESIDENT_CHUNKS = 3

const GRID = 100
const BLOCK = 600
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
 * @return {FlatMesh[]} Its meshes, streamed whole.
 */
function streamAll(modelID: number): FlatMesh[] {
  const meshes: FlatMesh[] = []
  api.StreamAllMeshes(modelID, (mesh) => {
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
}


beforeAll(async () => {
  api = new IfcAPI()
  await api.Init()

  gridAxesBytes = new Uint8Array(fs.readFileSync('data/grid_axes.ifc'))
  gridPlacementBytes = new Uint8Array(fs.readFileSync('data/grid_placement.ifc'))
}, 120000)


describe('GetGridAxes', () => {
  test('draws each supported axis curve, in source units and the world frame', async () => {
    const modelID = api.OpenModel(gridAxesBytes, SETTINGS)
    const grids = await api.GetGridAxes(modelID)

    expect(grids).toHaveLength(1)
    const [grid] = grids
    expect(grid.expressID).toBe(GRID)
    expect(grid.globalId).toBe('1gF0kSTOX3ovkcpuOhkPrX')
    expect(grid.name).toBe('Grid')
    // The circle and the parameter-trimmed line.
    expect(grid.skippedAxes).toBe(2)
    // U, then V, then W, each in file order.
    expect(grid.axes.map((axis) => axis.expressID)).toEqual([110, 120, 130, 140, 150])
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
    expect(text).toContain('IFC2X3')

    const modelID = api.OpenModel(new Uint8Array(Buffer.from(text, 'latin1')), SETTINGS)
    const grids = await api.GetGridAxes(modelID)

    expect(grids).toHaveLength(1)
    expect(axesByID(grids[0])).toEqual(EXPECTED_GRID_AXES)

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
    const plain = api.OpenModel(gridAxesBytes, SETTINGS)
    const plainMeshes = streamAll(plain)
    api.CloseModel(plain)

    const modelID = api.OpenModel(gridAxesBytes, SETTINGS)
    const grids = await api.GetGridAxes(modelID)
    const meshes = streamAll(modelID)
    await api.GetGridAxes(modelID)

    // The block is the only mesh: no grid or grid axis is ever one.
    expect(meshes.map((mesh) => mesh.expressID)).toEqual([BLOCK])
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
})
