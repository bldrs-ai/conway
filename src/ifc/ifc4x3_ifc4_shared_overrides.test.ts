/* eslint-disable no-magic-numbers */
// ifc-111: shared IFC4X3 keywords whose ADD2 layout IFC4 cannot decode as
// it stands, admitted by IFC4X3_SHARED_OVERRIDES (ifc4x3_ifc4_translation.ts)
// record by record. The three cases are design/new/core-extractor.md §6
// step 1's: IfcAnnotation's appended PredefinedType, IfcCartesianPointList's
// TagList, and the sweeps' StartParam/EndParam written as a typed
// IfcParameterValue. The route itself has its own suite
// (ifc4x3_ifc4_compat.test.ts).
import { describe, expect, test } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import ParsingBuffer from '../parsing/parsing_buffer'
import { BufferByteSource } from '../step/parsing/byte_source'
import { ParseResult } from '../step/parsing/step_parser'
import { buildIfc4x3CompatIndex, Ifc4x3IneligibleError } from './ifc4x3_ifc4_compat'
import {
  IfcAnnotation,
  IfcCartesianPointList3D,
  IfcFixedReferenceSweptAreaSolid,
  IfcSurfaceCurveSweptAreaSolid,
} from './ifc4_gen'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import IfcStepModel from './ifc_step_model'
import IfcStepParser from './ifc_step_parser'


/**
 * A minimal STEP file around some DATA records.
 *
 * @param data DATA-section records, one per line.
 * @param schema The FILE_SCHEMA identifier.
 * @return {Uint8Array} The file's bytes.
 */
function stepFile( data: string, schema: string = 'IFC4X3_ADD2' ): Uint8Array {

  return new TextEncoder().encode(
      'ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((\'\'),\'2;1\');\n' +
      'FILE_NAME(\'t.ifc\',\'\',(\'\'),(\'\'),\'\',\'\',\'\');\n' +
      `FILE_SCHEMA(('${schema}'));\nENDSEC;\nDATA;\n` + data +
      'ENDSEC;\nEND-ISO-10303-21;\n' )
}

/**
 * The reasons a 4X3 file is refused, or [] if it is eligible.
 *
 * @param bytes The file.
 * @return {string[]} Reasons.
 */
function refusal( bytes: Uint8Array ): readonly string[] {

  try {
    buildIfc4x3CompatIndex( new BufferByteSource( bytes ), 1024 * 1024 )
    return []
  } catch ( error ) {
    if ( error instanceof Ifc4x3IneligibleError ) {
      return error.reasons
    }
    throw error
  }
}

/**
 * Open a resident model through the header-routed entry point, in strict
 * mode: a field that fails to decode throws instead of reading as null.
 *
 * @param bytes The file.
 * @return {IfcStepModel} The model.
 */
function strictModel( bytes: Uint8Array ): IfcStepModel {

  const input = new ParsingBuffer( bytes )
  const [ header ] = IfcStepParser.Instance.parseHeader( input )
  const [ result, model ] = IfcStepParser.Instance.parseDataToModelForHeader( header, input )

  expect( result ).toBe( ParseResult.COMPLETE )

  model!.nullOnErrors = false

  return model!
}


const ANNOTATION =
  "#1=IFCANNOTATION('0fixt0000000000000001x',$,'a',$,$,$,$,.CONTOURLINE.);\n"

const POINT_LIST =
  "#2=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1.,2.,3.)),('p0','p1'));\n"

/**
 * A sweep record with the given StartParam/EndParam text.
 *
 * @param keyword IFCFIXEDREFERENCESWEPTAREASOLID or IFCSURFACECURVESWEPTAREASOLID.
 * @param start StartParam as written.
 * @param end EndParam as written.
 * @return {string} The record.
 */
const SWEEP = ( keyword: string, start: string, end: string ) =>
  `#3=${keyword}(#4,$,#5,${start},${end},#6);\n`


describe( 'IFC4X3 shared-keyword overrides: eligibility', () => {

  test( 'IfcAnnotation\'s appended PredefinedType is admitted and masked', () => {

    expect( refusal( stepFile( ANNOTATION ) ) ).toEqual( [] )

    const index = buildIfc4x3CompatIndex( new BufferByteSource( stepFile( ANNOTATION ) ), 1 << 20 )

    expect( index.fieldMasks.get( 1 ) ).toBe( 7 )
  } )

  test( 'IfcCartesianPointList3D\'s TagList is admitted and masked', () => {

    const index = buildIfc4x3CompatIndex( new BufferByteSource( stepFile( POINT_LIST ) ), 1 << 20 )

    expect( index.fieldMasks.get( 2 ) ).toBe( 1 )
  } )

  test( 'a typed IfcParameterValue, a bare REAL or `$` in a sweep\'s ' +
      'StartParam/EndParam is admitted, unmasked', () => {

    for ( const keyword of [
      'IFCFIXEDREFERENCESWEPTAREASOLID', 'IFCSURFACECURVESWEPTAREASOLID' ] ) {

      for ( const [ start, end ] of [
        [ 'IFCPARAMETERVALUE(0.)', 'IFCPARAMETERVALUE(1.5707963267949)' ],
        [ '0.', '1.E-1' ],
        [ '$', '$' ],
      ] ) {

        const bytes = stepFile( SWEEP( keyword, start, end ) )

        expect( [ keyword, start, refusal( bytes ) ] ).toEqual( [ keyword, start, [] ] )
        expect( buildIfc4x3CompatIndex( new BufferByteSource( bytes ), 1 << 20 )
            .fieldMasks.size ).toBe( 0 )
      }
    }
  } )

  test( 'an IfcLengthMeasure in a sweep\'s StartParam refuses a pre-ADD2 file', () => {

    // A distance along the directrix, which IFC4's curve parameter cannot
    // express (Ifc4x3SharedOverride.parameterValueFields).
    expect( refusal( stepFile( SWEEP(
        'IFCFIXEDREFERENCESWEPTAREASOLID', 'IFCLENGTHMEASURE(2.5)', 'IFCPARAMETERVALUE(1.)' ),
    'IFC4X3_RC2' ) ) )
        .toEqual( [ expect.stringMatching(
            /^#3: IFCFIXEDREFERENCESWEPTAREASOLID attribute 3 is IFCLENGTHMEASURE/ ) ] )

    expect( refusal( stepFile( SWEEP(
        'IFCSURFACECURVESWEPTAREASOLID', '0.', 'IFCLENGTHMEASURE(2.5)' ), 'IFC4X3_RC2' ) ) )
        .toEqual( [ expect.stringMatching(
            /^#3: IFCSURFACECURVESWEPTAREASOLID attribute 4 is IFCLENGTHMEASURE/ ) ] )
  } )

  test( 'under ADD2 it is masked and listed to sweep along the curve (#879)', () => {

    const bytes = stepFile( SWEEP(
        'IFCSURFACECURVESWEPTAREASOLID', '0.', 'IFCLENGTHMEASURE(2.5)' ) )
    const index = buildIfc4x3CompatIndex( new BufferByteSource( bytes ), 1 << 20 )

    expect( [ ...index.alongCurveRecords ] ).toEqual( [ 3 ] )
    // Attribute 4 (EndParam) masked.
    expect( index.maskedFields.get( 3 ) ).toEqual( [ 4 ] )
  } )

  test( 'an overridden keyword inside a complex instance refuses the file', () => {

    expect( refusal( stepFile(
        '#1=(IFCCARTESIANPOINTLIST()IFCCARTESIANPOINTLIST3D(((0.,0.,0.)),$)' +
        'IFCGEOMETRICREPRESENTATIONITEM()IFCREPRESENTATIONITEM());\n' ) ) )
        .toEqual( expect.arrayContaining( [
          expect.stringMatching( /^#1: IFCCARTESIANPOINTLIST3D has an IFC4X3 layout override/ ),
        ] ) )
  } )
} )


describe( 'IFC4X3 shared-keyword overrides: typed reads', () => {

  test( 'IfcAnnotation decodes its IFC4 attributes', () => {

    const annotation = strictModel( stepFile( ANNOTATION ) )
        .getElementByExpressID( 1 ) as IfcAnnotation

    expect( annotation.Name ).toBe( 'a' )
    expect( annotation.Representation ).toBeNull()
  } )

  test( 'IfcCartesianPointList3D decodes CoordList', () => {

    const points = strictModel( stepFile( POINT_LIST ) )
        .getElementByExpressID( 2 ) as IfcCartesianPointList3D

    expect( points.CoordList ).toEqual( [ [ 0, 0, 0 ], [ 1, 2, 3 ] ] )
  } )

  test( 'a typed IfcParameterValue reads as IFC4\'s REAL', () => {

    const fixed = strictModel( stepFile( SWEEP(
        'IFCFIXEDREFERENCESWEPTAREASOLID', 'IFCPARAMETERVALUE(0.25)', 'IFCPARAMETERVALUE(-1.5E-1)' ) ) )
        .getElementByExpressID( 3 ) as IfcFixedReferenceSweptAreaSolid

    expect( fixed.StartParam ).toBe( 0.25 )
    expect( fixed.EndParam ).toBe( -0.15 )

    const surface = strictModel( stepFile( SWEEP(
        'IFCSURFACECURVESWEPTAREASOLID', '0.5', 'IFCPARAMETERVALUE(2.)' ) ) )
        .getElementByExpressID( 3 ) as IfcSurfaceCurveSweptAreaSolid

    expect( surface.StartParam ).toBe( 0.5 )
    expect( surface.EndParam ).toBe( 2 )
  } )
} )


/**
 * A rectangle swept a quarter turn along a radius-2 circle, the whole
 * (untrimmed) circle as directrix, so only StartParam/EndParam bound it.
 * Read without them, the sweep runs the whole circle and its x extent
 * reaches -2.
 *
 * @param schema FILE_SCHEMA identifier.
 * @param keyword The sweep's keyword.
 * @param param How to write a parameter value in this schema.
 * @return {Uint8Array} The file.
 */
function quarterSweep(
    schema: string, keyword: string, param: ( value: string ) => string ): Uint8Array {

  const reference = keyword === 'IFCFIXEDREFERENCESWEPTAREASOLID' ? '#11' : '#40'

  return stepFile(
      "#1=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);\n" +
      "#2=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);\n" +
      '#3=IFCUNITASSIGNMENT((#1,#2));\n' +
      '#10=IFCCARTESIANPOINT((0.,0.,0.));\n' +
      '#11=IFCDIRECTION((0.,0.,1.));\n' +
      '#12=IFCDIRECTION((1.,0.,0.));\n' +
      '#13=IFCAXIS2PLACEMENT3D(#10,#11,#12);\n' +
      "#14=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#13,$);\n" +
      "#20=IFCPROJECT('0fixt0000000000000020x',$,'p',$,$,$,$,(#14),#3);\n" +
      '#21=IFCLOCALPLACEMENT($,#13);\n' +
      '#31=IFCCARTESIANPOINT((0.,0.));\n' +
      '#30=IFCAXIS2PLACEMENT2D(#31,$);\n' +
      '#32=IFCRECTANGLEPROFILEDEF(.AREA.,$,#30,0.2,0.1);\n' +
      '#41=IFCCIRCLE(#30,2.);\n' +
      '#53=IFCARBITRARYOPENPROFILEDEF(.CURVE.,$,#41);\n' +
      '#40=IFCSURFACEOFLINEAREXTRUSION(#53,#13,#11,1.);\n' +
      `#42=${keyword}(#32,#13,#41,${param( '0.' )},${param( '1.5707963267949' )},${reference});\n` +
      "#43=IFCSHAPEREPRESENTATION(#14,'Body','AdvancedSweptSolid',(#42));\n" +
      '#44=IFCPRODUCTDEFINITIONSHAPE($,$,(#43));\n' +
      "#46=IFCBUILDINGELEMENTPROXY('0fixt0000000000000046x',$,'s',$,$,#21,#44,$,$);\n",
      schema )
}

/**
 * Extract a file and return the placed bounds of its one geometry.
 *
 * @param bytes The file.
 * @param conwayGeometry Initialised geometry module.
 * @return {number[][]} [min, max].
 */
function bounds( bytes: Uint8Array, conwayGeometry: ConwayGeometry ): number[][] {

  const input = new ParsingBuffer( bytes )
  const [ header ] = IfcStepParser.Instance.parseHeader( input )
  const [ , model ] = IfcStepParser.Instance.parseDataToModelForHeader( header, input )
  const [ , scene ] = new IfcGeometryExtraction( conwayGeometry, model! ).extractIFCGeometryData()

  const min = [ Infinity, Infinity, Infinity ]
  const max = [ -Infinity, -Infinity, -Infinity ]
  let geometries = 0

  for ( const [ , geometry ] of scene.walk() ) {

    const mesh = geometry.geometry
    const vertices = conwayGeometry.floatHeapSlice( mesh.GetVertexData(), mesh.GetVertexDataSize() )

    // Interleaved position + normal.
    for ( let offset = 0; offset < vertices.length; offset += 6 ) {
      for ( let axis = 0; axis < 3; ++axis ) {
        min[ axis ] = Math.min( min[ axis ], vertices[ offset + axis ] )
        max[ axis ] = Math.max( max[ axis ], vertices[ offset + axis ] )
      }
    }

    ++geometries
  }

  expect( geometries ).toBe( 1 )

  return [ min, max ]
}


describe( 'IFC4X3 shared-keyword overrides: geometry', () => {

  test( 'a sweep bounded by typed IfcParameterValues extracts exactly as ' +
      'the IFC4 file with bare REALs does', async () => {

    const conwayGeometry = new ConwayGeometry()

    expect( await conwayGeometry.initialize() ).toBe( true )

    for ( const keyword of [
      'IFCFIXEDREFERENCESWEPTAREASOLID', 'IFCSURFACECURVESWEPTAREASOLID' ] ) {

      const native = bounds(
          quarterSweep( 'IFC4X3_ADD2', keyword, ( value ) => `IFCPARAMETERVALUE(${value})` ),
          conwayGeometry )
      const ifc4 = bounds( quarterSweep( 'IFC4', keyword, ( value ) => value ), conwayGeometry )

      // The quarter turn stays in x, y >= 0 (less half the profile's width).
      expect( native[ 0 ][ 0 ] ).toBeGreaterThan( -0.2 )
      expect( native[ 0 ][ 1 ] ).toBeGreaterThan( -0.2 )

      for ( let corner = 0; corner < 2; ++corner ) {
        for ( let axis = 0; axis < 3; ++axis ) {
          expect( native[ corner ][ axis ] ).toBeCloseTo( ifc4[ corner ][ axis ], 6 )
        }
      }
    }
  }, 120000 )
} )
