// Test helper: extract an inline IFC fixture and record each product's
// placed bounds by name. Shared by the geometry tests that check what a
// product covers rather than a golden digest (ifc_swept_solids.test.ts,
// ifc_face_surface.test.ts).
import { expect } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import { ExtractResult } from '../core/shared_constants'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import IfcStepParser from './ifc_step_parser'


export interface ProductBounds {
  vertexCount: number
  min: number[]
  max: number[]
  /** Signed volume of the placed triangles (divergence theorem). */
  volume: number
  /** Total area of the placed triangles. */
  area: number
}


/**
 * Parse a fixture, extract it, and record each product's placed bounds by
 * product name.
 *
 * @param fixture The IFC text.
 * @param products Filled with the bounds.
 * @return {Promise<ExtractResult>} The extraction result.
 */
export async function extractFixture(
    fixture: string, products: Map<string, ProductBounds>): Promise<ExtractResult> {

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer(Buffer.from(fixture, 'utf8'))

  const [header, headerResult] = parser.parseHeader(input)

  if (headerResult !== ParseResult.COMPLETE) {
    return ExtractResult.INCOMPLETE
  }

  const conwayGeometry = new ConwayGeometry()

  if (!await conwayGeometry.initialize()) {
    return ExtractResult.INCOMPLETE
  }

  // By header, so an IFC4X3 fixture takes the IFC4-compatible route as a
  // real open does; an IFC4 header is parseDataToModel unchanged.
  const [, model] = parser.parseDataToModelForHeader(header, input)

  if (model === void 0) {
    return ExtractResult.INCOMPLETE
  }

  const extraction = new IfcGeometryExtraction(conwayGeometry, model)
  const [result, scene] = extraction.extractIFCGeometryData()

  for (const [transform, geometry, , entity] of scene.walk()) {

    const placed = geometry.geometry.clone()

    if (transform !== void 0) {
      // Walks yield values, not a native (conway#817).
      const native = conwayGeometry.getIdentityTransform()

      native.setValues(transform)
      placed.applyTransform(native)
      native.delete()
    }

    const vertices =
      conwayGeometry.floatHeapSlice(placed.GetVertexData(), placed.GetVertexDataSize())
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]

    // Interleaved position + normal.
    for (let offset = 0; offset < vertices.length; offset += 6) {
      for (let axis = 0; axis < 3; ++axis) {
        min[axis] = Math.min(min[axis], vertices[offset + axis])
        max[axis] = Math.max(max[axis], vertices[offset + axis])
      }
    }

    const indices =
      conwayGeometry.uint32HeapSlice(placed.GetIndexData(), placed.GetIndexDataSize())
    let volume = 0
    let area = 0

    for (let offset = 0; offset < indices.length; offset += 3) {
      const [a, b, c] = [0, 1, 2].map((corner) => indices[offset + corner] * 6)
      volume += (
        (vertices[a] * ((vertices[b + 1] * vertices[c + 2]) - (vertices[b + 2] * vertices[c + 1]))) -
        (vertices[a + 1] * ((vertices[b] * vertices[c + 2]) - (vertices[b + 2] * vertices[c]))) +
        (vertices[a + 2] * ((vertices[b] * vertices[c + 1]) - (vertices[b + 1] * vertices[c])))
      ) / 6

      const u = [0, 1, 2].map((axis) => vertices[b + axis] - vertices[a + axis])
      const v = [0, 1, 2].map((axis) => vertices[c + axis] - vertices[a + axis])

      area += Math.hypot(
          (u[1] * v[2]) - (u[2] * v[1]),
          (u[2] * v[0]) - (u[0] * v[2]),
          (u[0] * v[1]) - (u[1] * v[0])) / 2
    }

    placed.delete()

    const name = (entity as unknown as { Name: string | null } | undefined)?.Name ?? ''

    products.set(name, { vertexCount: vertices.length / 6, min, max, volume, area })
  }

  return result
}


/**
 * @param products A fixture's products.
 * @param name A product name.
 * @return {ProductBounds} Its bounds, asserted to have geometry.
 */
export function bounds(products: Map<string, ProductBounds>, name: string): ProductBounds {
  const product = products.get(name)
  expect(product).toBeDefined()
  expect(product!.vertexCount).toBeGreaterThan(0)
  return product!
}
