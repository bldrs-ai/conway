import { afterEach, beforeAll, describe, expect, test } from '@jest/globals'
import { ConwayGeometry } from '../../dependencies/conway-geom'


/**
 * A C++ exception thrown inside geometry processing must still be caught by
 * the native catch sites in ConwayGeometryProcessor.cpp, not escape across the
 * embind boundary into JS (bldrs-ai/conway#804).
 *
 * conway-geom builds with native wasm exception handling (-fwasm-exceptions,
 * legacy encoding) since #804; before that it used Emscripten's JS-emulated
 * EH, where every call inside a `try` ran through a JS `invoke_*` trampoline.
 * Nothing else in the suite throws through one of those catch sites — none of
 * the data/ fixtures, and none of the headline models, reaches them — so a
 * build whose catch sites had stopped catching would still pass everything.
 * This test drives one deterministically.
 *
 * The face: two loops, neither declared outer, so TriangulateBounds falls
 * back to tesselatePlane, and the second loop carries an infinite
 * coordinate. tesselatePlane's non-finite guard (manifold_utils.h) throws
 * std::runtime_error; AddFaceToGeometrySimple catches it, rolls the face back
 * and logs "Face threw while triangulating". Under a build whose EH did not
 * work the call would instead abort the module or surface as a JS exception.
 */

const OUTER = 0
const INNER = 1

let conwayGeometry: ConwayGeometry
let errors: string[] = []

const globalScope = globalThis as unknown as Record<string, unknown>
const previousLogError = globalScope.logError

beforeAll(async () => {
  conwayGeometry = new ConwayGeometry()

  expect(await conwayGeometry.initialize()).toBe(true)
})

afterEach(() => {
  globalScope.logError = previousLogError
})

/**
 * Capture what the native Logger reports at error level. Its EM_ASM sink
 * calls globalThis.logError when one is installed.
 */
function captureErrors(): void {
  errors = []
  globalScope.logError = (message: string) => {
    errors.push(message)
  }
}

/**
 * A native vector of simple bounds built from flat [x, y, z, ...] loops.
 *
 * @param loops Each loop's coordinates and bound type.
 * @return {any} The native Bound3DArray; the caller deletes it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function bounds(loops: { points: number[], type: number }[]): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wasm = (conwayGeometry as unknown as { wasmModule: any }).wasmModule
  const vector = new wasm.Bound3DArray()

  for (const { points, type } of loops) {
    const pointer = wasm._malloc(points.length * Float64Array.BYTES_PER_ELEMENT)

    wasm.HEAPF64.set(points, pointer / Float64Array.BYTES_PER_ELEMENT)
    vector.push_back(conwayGeometry.createSimpleBound3D(pointer, points.length, true, type, true))
    wasm._free(pointer)
  }

  return vector
}

const SQUARE = [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0]

/**
 * @param far The coordinate placed in the second loop.
 * @return {object[]} Two loops, neither declared outer.
 */
function unanchoredLoops(far: number): { points: number[], type: number }[] {
  return [
    { points: SQUARE, type: INNER },
    { points: [1, 1, 0, far, 1, 0, 2, 2, 0], type: INNER },
  ]
}

describe('a C++ exception thrown during tessellation', () => {

  test('is caught by AddFaceToGeometrySimple and drops only that face', () => {
    captureErrors()

    const loops = bounds(unanchoredLoops(Infinity))
    const geometry = conwayGeometry.nativeGeometry()

    expect(() => conwayGeometry.addFaceToGeometrySimple(
        { boundsArray: loops, scaling: 1, representationExtent: 0 }, geometry)).not.toThrow()

    expect(geometry.getTriangleCount()).toBe(0)
    expect(errors).toEqual([
      'Face threw while triangulating (simple/bounds surface, 2 bound(s)): ' +
        'conway: non-finite planar projection; dropping face',
    ])

    // The module is still usable after the throw: a finite face triangulates.
    const good = bounds(unanchoredLoops(3))

    conwayGeometry.addFaceToGeometrySimple(
        { boundsArray: good, scaling: 1, representationExtent: 0 }, geometry)

    expect(geometry.getTriangleCount()).toBeGreaterThan(0)
    expect(errors).toHaveLength(1)

    loops.delete()
    good.delete()
    geometry.delete()
  })

  test('is caught on the staged path without losing the faces staged with it', () => {
    captureErrors()

    const good = conwayGeometry.nativeGeometry()
    const bad = conwayGeometry.nativeGeometry()
    const goodLoops = bounds([{ points: SQUARE, type: OUTER }])
    const badLoops = bounds(unanchoredLoops(Infinity))

    conwayGeometry.stageFaceToGeometrySimple(
        { boundsArray: goodLoops, scaling: 1, representationExtent: 0 }, good)
    conwayGeometry.stageFaceToGeometrySimple(
        { boundsArray: badLoops, scaling: 1, representationExtent: 0 }, bad)

    // On the MT build the staged faces run on pool threads.
    expect(() => conwayGeometry.finalizeStagedFaces()).not.toThrow()

    expect(good.getTriangleCount()).toBe(2)
    expect(bad.getTriangleCount()).toBe(0)
    expect(errors.some((message) => message.includes('non-finite planar projection'))).toBe(true)

    goodLoops.delete()
    badLoops.delete()
    good.delete()
    bad.delete()
  })
})
