import fs from 'fs'
import { describe, expect, test, beforeAll } from '@jest/globals'
import { AP214GeometryExtraction } from './ap214_geometry_extraction'
import { AP214SceneBuilder } from './ap214_scene_builder'
import { ParseResult } from '../step/parsing/step_parser'
import AP214StepParser from './ap214_step_parser'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ConwayGeometry, ParamsGetIfcCircle } from '../../dependencies/conway-geom'
import { ExtractResult } from '../core/shared_constants'
import { shell_based_surface_model } from './AP214E3_2010_gen/shell_based_surface_model.gen'


/**
 * conway#736: an AP214 edge circle is densified until its chord sag is at
 * most 3e-4 x its representation's extent; nothing else changes.
 *
 * Native samples a circle with at most 24 points whatever its size. On
 * nist_ftc_11's 28.5 mm circles that sags about 0.25 mm, wider than the
 * 0.124 mm fillet they bound. The STEP front end now passes a sag cap
 * (`maxSag`) for edge circles, and conway-geom's sagCappedCirclePoints adds
 * samples to meet it (pinned natively in conway-geom's
 * test/circle_sampling_test.cpp).
 *
 * The fixture is one PLANE face: a 60 mm square with a 28.5 mm radius
 * circular hole, centred. Its representation's extent is the square's
 * diagonal, 60√2 mm, so the cap is about 0.0255 mm.
 *
 * - area: 60² − π·28.5² = 1048.24 mm². The legacy 24-point hole leaves the
 *   face about 3% over (a 23-gon is smaller than its circle); the capped
 *   hole is within 0.3%.
 *
 * And the IFC side, which never sets the field: the ConwayGeometry wrappers
 * send maxSag 0 when it is absent, and native getIfcCircle ignores it.
 */

const MM_PER_M = 1e3
const PLATE_SIDE_MM = 60
const HOLE_RADIUS_MM = 28.5
const EXPECTED_AREA_MM2 = ( PLATE_SIDE_MM ** 2 ) - ( Math.PI * ( HOLE_RADIUS_MM ** 2 ) )

// The legacy sampling leaves the face ~3% over; the cap brings it under
// 0.3%. Half a percent separates the two with room on both sides.
const AREA_TOLERANCE = 0.005

// The legacy ceiling on circle samples (CIRCLE_SEGMENTS_MEDIUM).
const LEGACY_CIRCLE_POINTS = 24

// A cap a 28.5 mm full circle cannot meet with 24 points: those sag
// 0.265 mm.
const TIGHT_SAG_MM = 0.01

let conwayGeometry: ConwayGeometry

beforeAll( async () => {
  conwayGeometry = new ConwayGeometry()

  expect( await conwayGeometry.initialize() ).toBe( true )
} )


/**
 * A full circle of HOLE_RADIUS_MM about the identity placement.
 *
 * @param maxSag The cap to pass, or undefined to leave the field out as an
 * IFC caller does.
 * @return {ParamsGetIfcCircle} The parameters; the caller deletes the two
 * placements.
 */
function fullCircle( maxSag?: number ): ParamsGetIfcCircle {

  const wasm = ( conwayGeometry as any ).wasmModule

  const parameters: ParamsGetIfcCircle = {
    dimensions: 3,
    axis2Placement2D: wasm.getIdentity2DMatrix(),
    axis2Placement3D: wasm.getIdentity3DMatrix(),
    radius: HOLE_RADIUS_MM,
    radius2: HOLE_RADIUS_MM,
    paramsGetIfcTrimmedCurve: {
      masterRepresentation: 0,
      dimensions: 0,
      senseAgreement: true,
      trim1Cartesian2D: { x: 0, y: 0 },
      trim1Cartesian3D: { x: 0, y: 0, z: 0 },
      trim1Double: 0,
      trim2Cartesian2D: { x: 0, y: 0 },
      trim2Cartesian3D: { x: 0, y: 0, z: 0 },
      trim2Double: 0,
      trimExists: false,
    },
    isEdge: true,
  }

  if ( maxSag !== void 0 ) {
    parameters.maxSag = maxSag
  }

  return parameters
}

/**
 * Sample a full circle through one of the wrappers and count its points.
 *
 * @param which The wrapper.
 * @param maxSag The cap, or undefined to leave it out.
 * @return {number} The number of points.
 */
function circlePoints( which: 'getIfcCircle' | 'getAP214Circle', maxSag?: number ): number {

  const parameters = fullCircle( maxSag )
  const curve = conwayGeometry[ which ]( parameters )
  const points = curve.getPointsSize()

  curve.delete()
  ;( parameters.axis2Placement2D as any ).delete()
  ;( parameters.axis2Placement3D as any ).delete()

  return points
}


describe( 'AP214 edge circle sag cap', () => {

  test( 'the wrappers send maxSag 0 when a caller leaves it out', () => {

    const seen: Record< string, unknown > = {}
    const fake = {
      getIfcCircle: ( parameters: ParamsGetIfcCircle ) => {
        seen.getIfcCircle = parameters.maxSag
        return {}
      },
      getAP214Circle: ( parameters: ParamsGetIfcCircle ) => {
        seen.getAP214Circle = parameters.maxSag
        return {}
      },
    }

    const wrapped = new ConwayGeometry( fake as any )
    const parameters = { radius: 1 } as unknown as ParamsGetIfcCircle

    wrapped.getIfcCircle( parameters )
    wrapped.getAP214Circle( parameters )

    expect( seen ).toEqual( { getIfcCircle: 0, getAP214Circle: 0 } )
    // The caller's object is not written to.
    expect( 'maxSag' in parameters ).toBe( false )

    wrapped.getAP214Circle( { ...parameters, maxSag: TIGHT_SAG_MM } )

    expect( seen.getAP214Circle ).toBe( TIGHT_SAG_MM )
  } )

  test( 'IFC circles keep the legacy sampling, whatever maxSag says', () => {

    const absent = circlePoints( 'getIfcCircle' )

    expect( absent ).toBe( LEGACY_CIRCLE_POINTS )
    expect( circlePoints( 'getIfcCircle', 0 ) ).toBe( absent )
    // Native getIfcCircle never reads the field.
    expect( circlePoints( 'getIfcCircle', TIGHT_SAG_MM ) ).toBe( absent )
  } )

  test( 'an AP214 circle is densified only when a cap is passed', () => {

    expect( circlePoints( 'getAP214Circle' ) ).toBe( LEGACY_CIRCLE_POINTS )
    expect( circlePoints( 'getAP214Circle', 0 ) ).toBe( LEGACY_CIRCLE_POINTS )
    expect( circlePoints( 'getAP214Circle', TIGHT_SAG_MM ) ).toBeGreaterThan( LEGACY_CIRCLE_POINTS )
  } )

  test( 'a large circular hole in a plate meshes to the plate\'s area', () => {

    const path = 'data/ap214-plate-circular-hole.step'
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
      }
      /* eslint-enable no-magic-numbers */
    }

    expect( placements ).toBe( 1 )
    expect( Math.abs( ( area / EXPECTED_AREA_MM2 ) - 1 ) ).toBeLessThan( AREA_TOLERANCE )
  } )
} )
