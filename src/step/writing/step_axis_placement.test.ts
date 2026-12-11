/* eslint-disable no-magic-numbers */
// The axis placement reader and writer both IFC and AP214 editors stand on
// (step_axis_placement.ts). Each test runs the same operation over an IFC
// file and an AP214 file holding the same placements, so the shared meaning
// (Part 42's axes, first_proj_axis, rigid moves) is checked on both layouts,
// and what each writes is read back by re-parsing the spliced file with
// that schema's own parser and reading conway's typed entities.
import { describe, expect, test } from '@jest/globals'

import {
  axis2_placement_3d,
  cartesian_point,
  direction,
} from '../../AP214E3_2010/AP214E3_2010_gen'
import { AP214_AXIS_PLACEMENT_SCHEMA } from '../../AP214E3_2010/ap214_axis_placement_schema'
import AP214StepParser from '../../AP214E3_2010/ap214_step_parser'
import { IfcAxis2Placement3D } from '../../ifc/ifc4_gen'
import { IFC4_AXIS_PLACEMENT_SCHEMA } from '../../ifc/ifc_axis_placement_schema'
import IfcStepParser from '../../ifc/ifc_step_parser'
import ParsingBuffer from '../../parsing/parsing_buffer'
import { ParseResult } from '../parsing/step_parser'
import {
  AxisPlacementSchema,
  Matrix4,
  appendAxisPlacement,
  assertRigid,
  axisPlacementAppendedTypes,
  axisPlacementMatrixOfValues,
  invertRigid,
  multiplyMatrix,
  readAxisPlacement,
  rewriteAxisPlacement,
} from './step_axis_placement'
import { StepEditOverlay } from './step_edit_overlay'
import { StepEditRecords } from './step_edit_records'
import { AnyStepModel, StepSpliceError, writeStepWithOverlayToBuffer } from './step_splice_writer'


const encoder = new TextEncoder()
const decoder = new TextDecoder()

// #4: at (1,2,3), Z up, X along +Y (a quarter turn about Z).
// #6: Z along +X, no RefDirection: first_proj_axis gives X = (0,1,0).
// #7: a 2D placement at (5,6), X along +Y.
// #1 is shared by #4 and #6, as exporters share one origin point.
const IFC = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('axes.ifc','2026-12-11T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((1.,2.,3.));
#2=IFCDIRECTION((0.,0.,1.));
#3=IFCDIRECTION((0.,1.,0.));
#4=IFCAXIS2PLACEMENT3D(#1,#2,#3);
#5=IFCDIRECTION((1.,0.,0.));
#6=IFCAXIS2PLACEMENT3D(#1,#5,$);
#7=IFCAXIS2PLACEMENT2D(#8,#9);
#8=IFCCARTESIANPOINT((5.,6.));
#9=IFCDIRECTION((0.,1.));
ENDSEC;
END-ISO-10303-21;
`

const AP214 = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('axes.step','2026-12-11T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
#1=CARTESIAN_POINT('',(1.,2.,3.));
#2=DIRECTION('',(0.,0.,1.));
#3=DIRECTION('',(0.,1.,0.));
#4=AXIS2_PLACEMENT_3D('',#1,#2,#3);
#5=DIRECTION('',(1.,0.,0.));
#6=AXIS2_PLACEMENT_3D('',#1,#5,$);
#7=AXIS2_PLACEMENT_2D('',#8,#9);
#8=CARTESIAN_POINT('',(5.,6.));
#9=DIRECTION('',(0.,1.));
ENDSEC;
END-ISO-10303-21;
`

interface Format {
  readonly name: string
  readonly text: string
  readonly schema: AxisPlacementSchema
  readonly parse: ( text: string ) => AnyStepModel
  /** Read a 3D placement back through the schema's own typed entities. */
  readonly entityMatrix: ( model: AnyStepModel, expressID: number ) => {
    location: number[], axis?: number[], refDirection?: number[]
  }
}

/** The parts of a schema's parser a test uses. */
interface Parser {
  parseHeader: typeof IfcStepParser.Instance.parseHeader
  parseDataToModel: ( input: ParsingBuffer ) => [ ParseResult, unknown ]
}

/**
 * Parse a STEP file with a parser.
 *
 * @param parser The schema's parser.
 * @param text The file.
 * @return {AnyStepModel} The model.
 */
function parseWith( parser: Parser, text: string ): AnyStepModel {

  const input = new ParsingBuffer( encoder.encode( text ) )

  expect( parser.parseHeader( input )[ 1 ] ).toBe( ParseResult.COMPLETE )

  const [ result, model ] = parser.parseDataToModel( input )

  expect( result ).toBe( ParseResult.COMPLETE )

  return model as AnyStepModel
}

const FORMATS: Format[] = [
  {
    name: 'IFC',
    text: IFC,
    schema: IFC4_AXIS_PLACEMENT_SCHEMA,
    parse: ( text ) => parseWith( IfcStepParser.Instance, text ),
    entityMatrix: ( model, expressID ) => {
      const entity = model.getElementByExpressID( expressID ) as IfcAxis2Placement3D

      return {
        location: entity.Location.Coordinates,
        axis: entity.Axis?.DirectionRatios,
        refDirection: entity.RefDirection?.DirectionRatios,
      }
    },
  },
  {
    name: 'AP214',
    text: AP214,
    schema: AP214_AXIS_PLACEMENT_SCHEMA,
    parse: ( text ) => parseWith( AP214StepParser.Instance, text ),
    entityMatrix: ( model, expressID ) => {
      const entity = model.getElementByExpressID( expressID ) as axis2_placement_3d

      return {
        location: ( entity.location as cartesian_point ).coordinates,
        axis: ( entity.axis as direction | null )?.direction_ratios,
        refDirection: ( entity.ref_direction as direction | null )?.direction_ratios,
      }
    },
  },
]

/**
 * Records over a model with a fresh overlay.
 *
 * @param format The format.
 * @param model The model.
 * @return {StepEditRecords} The records.
 */
function recordsFor( format: Format, model: AnyStepModel ): StepEditRecords {
  return new StepEditRecords(
      model,
      new StepEditOverlay( model.maxIndexedExpressID + 1 ),
      new Map( axisPlacementAppendedTypes( format.schema ) ) )
}

/**
 * Expect two transforms to match to float noise.
 *
 * @param actual The transform.
 * @param expected The one it should be.
 */
function expectMatrix( actual: Matrix4, expected: Matrix4 ): void {

  expect( actual ).toHaveLength( 16 )
  actual.forEach( ( value, index ) => expect( value ).toBeCloseTo( expected[ index ], 9 ) )
}

/**
 * Write the overlay and decode the file.
 *
 * @param records The records.
 * @return {Promise<string>} The written file.
 */
async function written( records: StepEditRecords ): Promise< string > {
  return decoder.decode( await writeStepWithOverlayToBuffer( records.model, records.overlay ) )
}

const QUARTER_TURN_AT_123: Matrix4 = [
  0, 1, 0, 0,
  -1, 0, 0, 0,
  0, 0, 1, 0,
  1, 2, 3, 1,
]

describe.each( FORMATS )( 'axis placements in $name', ( format ) => {

  test( 'a 3D placement reads as Part 42 builds its axes', async () => {

    const records = recordsFor( format, format.parse( format.text ) )

    expectMatrix( await readAxisPlacement( records, format.schema, 4 ), QUARTER_TURN_AT_123 )
  } )

  test( 'a missing RefDirection takes first_proj_axis: (0,1,0) when Z is +X', async () => {

    const records = recordsFor( format, format.parse( format.text ) )

    // X = (0,1,0), Z = (1,0,0), Y = Z × X = (0,0,1).
    expectMatrix( await readAxisPlacement( records, format.schema, 6 ), [
      0, 1, 0, 0,
      0, 0, 1, 0,
      1, 0, 0, 0,
      1, 2, 3, 1,
    ] )
  } )

  test( 'a 2D placement reads in its XY plane', async () => {

    const records = recordsFor( format, format.parse( format.text ) )

    expectMatrix( await readAxisPlacement( records, format.schema, 7 ), [
      0, 1, 0, 0,
      -1, 0, 0, 0,
      0, 0, 1, 0,
      5, 6, 0, 1,
    ] )
  } )

  test( 'something else is refused', async () => {

    const records = recordsFor( format, format.parse( format.text ) )

    await expect( readAxisPlacement( records, format.schema, 1 ) ).rejects.toThrow( StepSpliceError )
  } )

  test( 'an appended placement is written in the schema\'s own layout and reads back', async () => {

    const model = format.parse( format.text )
    const records = recordsFor( format, model )
    const local = axisPlacementMatrixOfValues(
        { location: [ 10, 0, -2 ], axis: [ 0, 1, 0 ], refDirection: [ 1, 0, 0 ] } )
    const appended = appendAxisPlacement( records, format.schema, local, false )

    expect( records.overlay.appended ).toHaveLength( 4 )
    // Nothing in the source was touched: #1, shared, stays where it was.
    expect( records.overlay.replaced.size ).toBe( 0 )

    const text = await written( records )
    const reparsed = format.parse( text )

    expect( format.entityMatrix( reparsed, appended.axis ) ).toEqual( {
      location: [ 10, 0, -2 ],
      axis: [ 0, 1, 0 ],
      refDirection: [ 1, 0, 0 ],
    } )
    expect( format.entityMatrix( reparsed, 4 ).location ).toEqual( [ 1, 2, 3 ] )
    expectMatrix( await readAxisPlacement( recordsFor( format, reparsed ), format.schema, appended.axis ),
        local )

    if ( format.name === 'AP214' ) {
      // Names are mandatory in AP214 and written empty, as exporters do.
      expect( text ).toContain( `#${appended.axis}=AXIS2_PLACEMENT_3D('',#${appended.point},` )
      expect( text ).toContain( `#${appended.point}=CARTESIAN_POINT('',(10.,0.,-2.));` )
    } else {
      expect( text ).toContain( `#${appended.axis}=IFCAXIS2PLACEMENT3D(#${appended.point},` )
      expect( text ).toContain( `#${appended.point}=IFCCARTESIANPOINT((10.,0.,-2.));` )
    }
  } )

  test( 'an appended placement is rewritten in place, not appended again', async () => {

    const model = format.parse( format.text )
    const records = recordsFor( format, model )
    const appended = appendAxisPlacement(
        records, format.schema, axisPlacementMatrixOfValues( { location: [ 0, 0, 0 ] } ), false )

    rewriteAxisPlacement( records, format.schema, appended, QUARTER_TURN_AT_123 )

    expect( records.overlay.appended ).toHaveLength( 4 )
    expectMatrix(
        await readAxisPlacement( recordsFor( format, format.parse( await written( records ) ) ),
            format.schema, appended.axis ),
        QUARTER_TURN_AT_123 )
  } )

  test( 'a 2D placement is appended 2D', async () => {

    const model = format.parse( format.text )
    const records = recordsFor( format, model )
    const local = axisPlacementMatrixOfValues(
        { location: [ 7, 8, 0 ], refDirection: [ -1, 0, 0 ] } )
    const appended = appendAxisPlacement( records, format.schema, local, true )

    expect( appended.z ).toBeUndefined()
    expectMatrix(
        await readAxisPlacement( recordsFor( format, format.parse( await written( records ) ) ),
            format.schema, appended.axis ),
        local )
  } )
} )

describe( 'one meaning, two layouts', () => {

  test( 'the same move of the same placement gives the same transform in IFC and AP214', async () => {

    const delta = axisPlacementMatrixOfValues(
        { location: [ 0, 0, 4 ], axis: [ 0, 0, 1 ], refDirection: [ 0, -1, 0 ] } )
    const results: Matrix4[] = []

    for ( const format of FORMATS ) {

      const records = recordsFor( format, format.parse( format.text ) )
      const moved = multiplyMatrix( delta, await readAxisPlacement( records, format.schema, 4 ) )
      const appended = appendAxisPlacement( records, format.schema, moved, false )

      results.push( await readAxisPlacement(
          recordsFor( format, format.parse( await written( records ) ) ),
          format.schema, appended.axis ) )
    }

    expectMatrix( results[ 1 ], results[ 0 ] )
    // A quarter turn back about Z, and up 4: X along +X again.
    expectMatrix( results[ 0 ], [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, -1, 7, 1 ] )
  } )

  test( 'a schema without a 2D placement refuses to write one', () => {

    const schema: AxisPlacementSchema = {
      ...AP214_AXIS_PLACEMENT_SCHEMA,
      layouts: { ...AP214_AXIS_PLACEMENT_SCHEMA.layouts, axis2D: void 0 },
      typeNames: { ...AP214_AXIS_PLACEMENT_SCHEMA.typeNames, axis2D: void 0 },
    }
    const format = FORMATS[ 1 ]
    const records = recordsFor( format, format.parse( format.text ) )

    expect( () => appendAxisPlacement( records, schema, QUARTER_TURN_AT_123, true ) )
        .toThrow( /no 2D axis placement/ )
    expect( records.overlay.appended ).toHaveLength( 0 )
  } )
} )

describe( 'rigid transforms', () => {

  test( 'invertRigid undoes a transform', () => {
    expectMatrix( multiplyMatrix( invertRigid( QUARTER_TURN_AT_123 ), QUARTER_TURN_AT_123 ),
        [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] )
  } )

  test( 'scale, shear and mirror are refused; a rotation and a translation are not', () => {

    expect( () => assertRigid( QUARTER_TURN_AT_123 ) ).not.toThrow()
    expect( () => assertRigid( [ 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] ) ).toThrow( StepSpliceError )
    expect( () => assertRigid( [ 1, 0, 0, 0, 0.5, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] ) ).toThrow( StepSpliceError )
    expect( () => assertRigid( [ 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] ) ).toThrow( StepSpliceError )
  } )

  test( 'parallel axis and refDirection are refused', () => {
    expect( () => axisPlacementMatrixOfValues(
        { location: [ 0, 0, 0 ], axis: [ 0, 0, 1 ], refDirection: [ 0, 0, -2 ] } ) )
        .toThrow( /parallel/ )
  } )
} )
