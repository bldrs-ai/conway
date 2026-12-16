import fs from 'fs'
import { describe, expect, test, beforeAll } from '@jest/globals'
import { AP214GeometryExtraction } from './ap214_geometry_extraction'
import { AP214SceneBuilder } from './ap214_scene_builder'
import { ParseResult } from '../step/parsing/step_parser'
import AP214StepParser from './ap214_step_parser'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ConwayGeometry } from '../../dependencies/conway-geom'
import { ExtractResult } from '../core/shared_constants'
import { manifold_solid_brep } from './AP214E3_2010_gen/manifold_solid_brep.gen'
import { shell_based_surface_model } from './AP214E3_2010_gen/shell_based_surface_model.gen'
import { tessellated_solid } from './ap214_tessellated_types'


/**
 * Representations that only restate part shape must not place it again.
 *
 * - conway#731: a CAx-IF validation-property anchor, an SDR whose definition
 *   is a PROPERTY_DEFINITION on a SHAPE_ASPECT, listing the part's solid
 *   (nist_ctc_02_asme1_rc #20773).
 * - conway#733: AP242 saved views, a DRAUGHTING_MODEL complex typed as a
 *   TESSELLATED_SHAPE_REPRESENTATION that styles the solid
 *   (nist_ftc_10_asme1_ap242-e2), and a DRAUGHTING_MODEL mapping a per-view
 *   SHAPE_REPRESENTATION that lists it (nist_stc_07_asme1_ap242-e3, "MBD_A").
 *
 * Both fixtures are one 10 mm cube, so the part's closed-form area is
 * 600 mm². Each defect placed a coincident second copy of it.
 */

const CUBE_SIDE_MM = 10
const CUBE_AREA_MM2 = 6 * CUBE_SIDE_MM * CUBE_SIDE_MM
const MM2_PER_M2 = 1e6

type Placement = { solid: string, area: number, owner: string | undefined }

let conwayGeometry: ConwayGeometry

beforeAll( async () => {
  conwayGeometry = new ConwayGeometry()

  expect( await conwayGeometry.initialize() ).toBe( true )
} )


/**
 * Extract a fixture and list each placed solid with its placed area.
 *
 * @param path The fixture path.
 * @return {Placement[]} One entry per placement of a MANIFOLD_SOLID_BREP,
 * SHELL_BASED_SURFACE_MODEL or TESSELLATED_SOLID.
 */
function placements( path: string ): Placement[] {

  const parser = AP214StepParser.Instance
  const buffer = new ParsingBuffer( fs.readFileSync( path ) )

  expect( parser.parseHeader( buffer )[1] ).toBe( ParseResult.COMPLETE )

  const [ , model ] = parser.parseDataToModel( buffer )

  expect( model ).toBeDefined()

  const [ result, scene ] =
    new AP214GeometryExtraction( conwayGeometry, model! ).extractAP214GeometryData()

  expect( result ).toBe( ExtractResult.COMPLETE )

  const wasm = ( conwayGeometry as any ).wasmModule
  const found: Placement[] = []

  for ( const [ transform, mesh, , owner ] of ( scene as AP214SceneBuilder ).walkWithOccurrence() ) {

    const item = model!.getElementByLocalID( mesh.localID )

    if ( !( item instanceof manifold_solid_brep ) && !( item instanceof shell_based_surface_model ) &&
        !( item instanceof tessellated_solid ) ) {
      continue
    }

    const geometry = ( mesh as any ).geometry
    /* eslint-disable no-magic-numbers */
    const vertexFloatCount = geometry.GetVertexDataSize()
    const indexCount = geometry.GetIndexDataSize()
    // Fresh views per geometry: no view is held across a wasm call.
    const vertexData = wasm.HEAPF32.subarray(
        geometry.GetVertexData() / 4, geometry.GetVertexData() / 4 + vertexFloatCount )
    const indexData = wasm.HEAPU32.subarray(
        geometry.GetIndexData() / 4, geometry.GetIndexData() / 4 + indexCount )

    // Transform into world space (metres here) so the scale the root unit
    // applies is in the area.
    const world = ( index: number ): number[] => {
      const x = vertexData[ index * 6 ]
      const y = vertexData[ ( index * 6 ) + 1 ]
      const z = vertexData[ ( index * 6 ) + 2 ]

      if ( transform === void 0 ) {
        return [ x, y, z ]
      }

      const m = transform
      return [
        ( m[0] * x ) + ( m[4] * y ) + ( m[8] * z ) + m[12],
        ( m[1] * x ) + ( m[5] * y ) + ( m[9] * z ) + m[13],
        ( m[2] * x ) + ( m[6] * y ) + ( m[10] * z ) + m[14],
      ]
    }

    let area = 0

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
    }
    /* eslint-enable no-magic-numbers */

    found.push( {
      solid: item.name,
      area: area * MM2_PER_M2,
      owner: owner?.constructor.name,
    } )
  }

  return found
}


describe( 'AP214 representations that only restate part shape', () => {

  test( 'a validation-property anchor does not place the part solid again (conway#731)', () => {

    const found = placements( 'data/ap214-shape-aspect-anchor.step' )
    const block = found.filter( ( placement ) => placement.solid === 'Block' )

    // One placement, owned by the part's product_definition_shape, at the
    // cube's closed-form area. The defect added one more per anchor that
    // lists it, owned by the aspect's property_definition: the pure anchor
    // #602, and #623, which also lists a sketch point nothing else does (so
    // it is still walked, less the solid). Three placements, 1,800 mm².
    expect( block.length ).toBe( 1 )
    expect( block[0].owner ).toBe( 'product_definition_shape' )
    expect( block[0].area ).toBeCloseTo( CUBE_AREA_MM2, 6 )
  } )

  test( 'an aspect representation holding a solid nothing else lists keeps it', () => {

    const found = placements( 'data/ap214-shape-aspect-anchor.step' )
    const aspectOnly = found.filter( ( placement ) => placement.solid === 'AspectOnly' )

    // The rule removes only copies. This solid has no other route, so it is
    // placed exactly as before the fix.
    expect( aspectOnly.length ).toBe( 1 )
    expect( aspectOnly[0].area ).toBeCloseTo( CUBE_AREA_MM2, 6 )
  } )

  test( 'coverage counts only representations the walk places', () => {

    const found = placements( 'data/ap214-shape-aspect-anchor.step' )
    const skin = found.filter( ( placement ) => placement.solid === 'Skin' )

    // The surface model's other listing is a MANIFOLD_SURFACE_SHAPE_REPRESENTATION
    // that only a plain REPRESENTATION_RELATIONSHIP names (#631). The walk
    // builds no edge from one and the type is not a free root, so that
    // representation is never placed, and the anchor #634 is the only copy.
    // Counting the relationship's endpoint as coverage dropped it: 0.
    expect( skin.length ).toBe( 1 )
    expect( skin[0].area ).toBeCloseTo( CUBE_AREA_MM2, 6 )
  } )

  test( 'a listing the walk skips is not coverage', () => {

    const found = placements( 'data/ap214-shape-aspect-anchor.step' )
    const body = found.filter( ( placement ) => placement.solid === 'TessBody' )

    // #650, a plain SHAPE_REPRESENTATION, is walked but skips the
    // TESSELLATED_SOLID (part shape only inside a
    // TESSELLATED_SHAPE_REPRESENTATION, test-models#62), so the anchor TSR
    // #653 is the one rendered copy. Counting #650's listing dropped it: 0.
    // Two 1 mm squares: 2 mm².
    expect( body.length ).toBe( 1 )
    expect( body[0].area ).toBeCloseTo( 2, 6 )
  } )

  test( 'saved views do not place the part solid again (conway#733)', () => {

    const found = placements( 'data/ap242-saved-views.step' )

    // The styled-item view and the mapped "MBD_A" view each placed a copy:
    // three placements and 1,800 mm² before the fix.
    expect( found.length ).toBe( 1 )
    expect( found[0].owner ).toBe( 'product_definition_shape' )
    expect( found[0].area ).toBeCloseTo( CUBE_AREA_MM2, 6 )
  } )
} )
