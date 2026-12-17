import fs from 'fs'
import { describe, expect, test, beforeAll } from '@jest/globals'
import { AP214GeometryExtraction } from './ap214_geometry_extraction'
import { AP214SceneBuilder } from './ap214_scene_builder'
import { ParseResult } from '../step/parsing/step_parser'
import AP214StepParser from './ap214_step_parser'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ConwayGeometry } from '../../dependencies/conway-geom'
import { ExtractResult } from '../core/shared_constants'
import { shell_based_surface_model } from './AP214E3_2010_gen/shell_based_surface_model.gen'


/**
 * conway#734: on a plane, the outer bound is the loop that encloses the
 * largest area, whichever loop FACE_OUTER_BOUND names.
 *
 * Exporters do put FACE_OUTER_BOUND on a hole (nist_stc_06 face #2180).
 * Trusting the tag meshed the hole as the face and the plate as the hole; on
 * a plane, containment implies the larger area, so area settles it. The fixture is one PLANE face: a 20 mm square with a 10 mm square
 * hole, FACE_OUTER_BOUND on the hole. Closed form:
 *
 * - area: 20² − 10² = 300 mm².
 * - the area-weighted normal is the plane's +z, the face sense .T.: the
 *   projection of the mesh onto z is +300 mm², not −300.
 */

const MM_PER_M = 1e3
const PLATE_SIDE_MM = 20
const HOLE_SIDE_MM = 10
const EXPECTED_AREA_MM2 = ( PLATE_SIDE_MM ** 2 ) - ( HOLE_SIDE_MM ** 2 )

let conwayGeometry: ConwayGeometry

beforeAll( async () => {
  conwayGeometry = new ConwayGeometry()

  expect( await conwayGeometry.initialize() ).toBe( true )
} )


describe( 'AP214 planar face outer bound', () => {

  test( 'a FACE_OUTER_BOUND on the hole still meshes the plate, not the hole', () => {

    const path = 'data/ap214-outer-bound-on-hole.step'
    const parser = AP214StepParser.Instance
    const buffer = new ParsingBuffer( fs.readFileSync( path ) )

    expect( parser.parseHeader( buffer )[1] ).toBe( ParseResult.COMPLETE )

    const [ , model ] = parser.parseDataToModel( buffer )

    expect( model ).toBeDefined()

    const [ result, scene ] =
      new AP214GeometryExtraction( conwayGeometry, model! ).extractAP214GeometryData()

    expect( result ).toBe( ExtractResult.COMPLETE )

    const wasm = ( conwayGeometry as any ).wasmModule
    let placements = 0
    let area = 0
    let normalZ = 0

    for ( const [ transform, mesh ] of ( scene as AP214SceneBuilder ).walkWithOccurrence() ) {

      if ( !( model!.getElementByLocalID( mesh.localID ) instanceof shell_based_surface_model ) ) {
        continue
      }

      ++placements

      const geometry = ( mesh as any ).geometry
      /* eslint-disable no-magic-numbers */
      const vertexFloatCount = geometry.GetVertexDataSize()
      const indexCount = geometry.GetIndexDataSize()
      // Fresh views: no view is held across a wasm call.
      const vertexData = wasm.HEAPF32.subarray(
          geometry.GetVertexData() / 4, geometry.GetVertexData() / 4 + vertexFloatCount )
      const indexData = wasm.HEAPU32.subarray(
          geometry.GetIndexData() / 4, geometry.GetIndexData() / 4 + indexCount )

      // World space in mm: the root's unit scale is in the transform.
      const world = ( index: number ): number[] => {
        const x = vertexData[ index * 6 ]
        const y = vertexData[ ( index * 6 ) + 1 ]
        const z = vertexData[ ( index * 6 ) + 2 ]
        const m = transform ?? [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ]

        return [
          ( ( m[0] * x ) + ( m[4] * y ) + ( m[8] * z ) + m[12] ) * MM_PER_M,
          ( ( m[1] * x ) + ( m[5] * y ) + ( m[9] * z ) + m[13] ) * MM_PER_M,
          ( ( m[2] * x ) + ( m[6] * y ) + ( m[10] * z ) + m[14] ) * MM_PER_M,
        ]
      }

      for ( let where = 0; where < indexCount; where += 3 ) {
        const a = world( indexData[ where ] )
        const b = world( indexData[ where + 1 ] )
        const c = world( indexData[ where + 2 ] )
        const u = [ b[0] - a[0], b[1] - a[1], b[2] - a[2] ]
        const v = [ c[0] - a[0], c[1] - a[1], c[2] - a[2] ]
        const cx = ( u[1] * v[2] ) - ( u[2] * v[1] )
        const cy = ( u[2] * v[0] ) - ( u[0] * v[2] )
        const cz = ( u[0] * v[1] ) - ( u[1] * v[0] )

        area += 0.5 * Math.sqrt( ( cx * cx ) + ( cy * cy ) + ( cz * cz ) )
        normalZ += 0.5 * cz
      }
      /* eslint-enable no-magic-numbers */
    }

    expect( placements ).toBe( 1 )
    expect( area ).toBeCloseTo( EXPECTED_AREA_MM2, 2 )
    expect( normalZ ).toBeCloseTo( EXPECTED_AREA_MM2, 2 )
  } )
} )
