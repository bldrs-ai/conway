import fs from 'fs'
import { describe, expect, test, beforeAll } from '@jest/globals'
import { AP214GeometryExtraction } from './ap214_geometry_extraction'
import { AP214SceneBuilder } from './ap214_scene_builder'
import { ParseResult } from '../step/parsing/step_parser'
import AP214StepParser from './ap214_step_parser'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ConwayGeometry } from '../../dependencies/conway-geom'
import { ExtractResult } from '../core/shared_constants'
import { brep_with_voids } from './AP214E3_2010_gen/brep_with_voids.gen'


/**
 * conway#737: a BREP_WITH_VOIDS's cavity walls are part of its surface.
 *
 * The fixture is a 20 mm cube with a 10 mm cubic void at its centre, the void
 * written as an ORIENTED_CLOSED_SHELL .F. over the void's own outward-facing
 * shell, the CAx-IF form (supercap.step #2495). Closed form:
 *
 * - area: 6 × 20² + 6 × 10² = 3,000 mm². Without the void shell it was the
 *   outer cube alone, 2,400 mm².
 * - signed volume (divergence theorem over the triangles): 20³ − 10³ =
 *   7,000 mm³. That is the orientation check: cavity walls facing into the
 *   material instead of into the void would read 20³ + 10³ = 9,000 mm³.
 *
 * The polygonal twin writes every face as a plain FACE bounded by a POLY_LOOP.
 * Those take extractFace, not extractAdvancedFace, and have no surface sense
 * to flip, so the void's reversal has to reach their loop direction too.
 */

const MM_PER_M = 1e3
const OUTER_SIDE_MM = 20
const VOID_SIDE_MM = 10
const FACES_PER_CUBE = 6
const EXPECTED_AREA_MM2 =
  FACES_PER_CUBE * ( ( OUTER_SIDE_MM ** 2 ) + ( VOID_SIDE_MM ** 2 ) )
const EXPECTED_VOLUME_MM3 = ( OUTER_SIDE_MM ** 3 ) - ( VOID_SIDE_MM ** 3 )

let conwayGeometry: ConwayGeometry

beforeAll( async () => {
  conwayGeometry = new ConwayGeometry()

  expect( await conwayGeometry.initialize() ).toBe( true )
} )


describe( 'AP214 BREP_WITH_VOIDS', () => {

  test.each( [
    [ 'advanced faces', 'data/ap214-brep-with-voids.step' ],
    [ 'polygonal faces', 'data/ap214-brep-with-voids-polygonal.step' ],
  ] )( 'the void shell is extracted, facing into the void (%s)', ( _kind, path ) => {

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
    let volume = 0

    for ( const [ transform, mesh ] of ( scene as AP214SceneBuilder ).walkWithOccurrence() ) {

      if ( !( model!.getElementByLocalID( mesh.localID ) instanceof brep_with_voids ) ) {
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
        // a · (b × c) / 6, the signed tetrahedron to the origin.
        volume += ( ( a[0] * ( ( b[1] * c[2] ) - ( b[2] * c[1] ) ) ) +
          ( a[1] * ( ( b[2] * c[0] ) - ( b[0] * c[2] ) ) ) +
          ( a[2] * ( ( b[0] * c[1] ) - ( b[1] * c[0] ) ) ) ) / 6
      }
      /* eslint-enable no-magic-numbers */
    }

    expect( placements ).toBe( 1 )
    expect( area ).toBeCloseTo( EXPECTED_AREA_MM2, 2 )
    expect( volume ).toBeCloseTo( EXPECTED_VOLUME_MM3, 1 )
  } )
} )
