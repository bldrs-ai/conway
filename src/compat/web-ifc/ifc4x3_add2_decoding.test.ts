/* eslint-disable no-magic-numbers */
// IFC 4.3 phase 1 (conway#878): ADD2 files that were refused only because
// of how they decode, on the web-ifc compat surface Share reads.
//
// data/ifc4x3_add2_decoding.ifc (IFC4X3_ADD2) has:
//  - enumerations ADD2 widens, holding ADD2-only values (IfcBeam .PIERCAP.,
//    IfcBeamType .PIERCAP., IfcDoor .BOOM_BARRIER., IfcWall
//    .RETAININGWALL., IfcSurfaceStyleRendering .PHYSICAL.) and IFC4 ones
//    (IfcBeam .BEAM., IfcDoor .SINGLE_SWING_LEFT., .NOTDEFINED.);
//  - an IFCPROPERTYSETDEFINITIONSET (conway#765);
//  - a foreign IFCALIGNMENT, which the line lists must reach;
//  - two IfcSectionedSolidHorizontal beams of different lengths along one
//    200 m straight (#33 'Long', 0-100 m; #36 'Short', 0-30 m) of a
//    2 × 3 rectangle, and an IfcReferent: a 0.5 m sphere placed 150 m along
//    and 2 m left.
// The geometry is checked against closed forms: the curve is the x axis at
// elevation 0, so a section's profile X is the curve's left (y) and its
// profile Y is up (z).
import fs from 'fs'

import { beforeAll, beforeEach, describe, expect, test } from '@jest/globals'

import { BufferByteSource } from '../../step/parsing/byte_source'
import { buildIfc4x3CompatIndex, Ifc4x3IneligibleError } from '../../ifc/ifc4x3_ifc4_compat'
import { webIfcTypeCode } from '../../ifc/ifc4x3_decode_compat_derive'
import {
  IfcBeam,
  IfcBeamType,
  IfcBeamTypeEnum,
  IfcDoor,
  IfcDoorTypeOperationEnum,
  IfcReflectanceMethodEnum,
  IfcSurfaceStyleRendering,
  IfcWall,
} from '../../ifc/ifc4_gen'
import { IfcAPI } from './ifc_api'
import { IfcApiProxyIfc } from './ifc_api_proxy_ifc'
import * as ifc2x4 from './ifc2x4'


const FIXTURE = 'data/ifc4x3_add2_decoding.ifc'

// Placed coordinates, not recentred, so the closed forms read directly.
const SETTINGS = { COORDINATE_TO_ORIGIN: false, USE_FAST_BOOLS: true }

const LONG_BEAM = 33
const SHORT_BEAM = 36
const STATION = 46
const ALIGNMENT = 47
const BEAM_TYPE = 50
const DOOR = 51
const RENDERING_IFC4 = 53
const RENDERING_ADD2 = 54
const WALL_1 = 60
const WALL_2 = 61
const REL_SET = 65

let api: IfcAPI
let bytes: Uint8Array

beforeAll( async () => {
  api = new IfcAPI()
  await api.Init()
  bytes = new Uint8Array( fs.readFileSync( FIXTURE ) )
}, 120000 )


/**
 * @param modelID The model.
 * @return {object} The conway IFC4 model behind the compat surface.
 */
function conwayModel( modelID: number ) {
  return ( api.getPassthrough( modelID ) as IfcApiProxyIfc ).model[ 0 ]
}

/**
 * @param data DATA-section records.
 * @return {Uint8Array} The file.
 */
function withData( data: string ): Uint8Array {

  return new TextEncoder().encode(
      'ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((\'\'),\'2;1\');\n' +
      'FILE_NAME(\'t.ifc\',\'\',(\'\'),(\'\'),\'\',\'\',\'\');\n' +
      'FILE_SCHEMA((\'IFC4X3_ADD2\'));\nENDSEC;\nDATA;\n' + data +
      'ENDSEC;\nEND-ISO-10303-21;\n' )
}


/** A product's placed bounding box. */
interface Bounds {
  min: number[]
  max: number[]
}

/**
 * Every streamed product's placed bounds, read back through GetGeometry the
 * way Share reads them.
 *
 * @param modelID The model.
 * @return {Map<number, Bounds>} By product express ID.
 */
function placedBounds( modelID: number ): Map< number, Bounds > {

  const result = new Map< number, Bounds >()

  api.StreamAllMeshes( modelID, ( mesh ) => {

    const box = { min: [ Infinity, Infinity, Infinity ], max: [ -Infinity, -Infinity, -Infinity ] }

    for ( let index = 0; index < mesh.geometries.size(); ++index ) {

      const placed = mesh.geometries.get( index )
      const geometry = api.GetGeometry( modelID, placed.geometryExpressID )
      const vertices = api.GetVertexArray(
          geometry.GetVertexData(), geometry.GetVertexDataSize() )
      const m = placed.flatTransformation

      for ( let at = 0; at < vertices.length; at += 6 ) {

        const [ x, y, z ] = [ vertices[ at ], vertices[ at + 1 ], vertices[ at + 2 ] ]
        const p = [
          ( m[ 0 ] * x ) + ( m[ 4 ] * y ) + ( m[ 8 ] * z ) + m[ 12 ],
          ( m[ 1 ] * x ) + ( m[ 5 ] * y ) + ( m[ 9 ] * z ) + m[ 13 ],
          ( m[ 2 ] * x ) + ( m[ 6 ] * y ) + ( m[ 10 ] * z ) + m[ 14 ],
        ]

        for ( let axis = 0; axis < 3; ++axis ) {
          box.min[ axis ] = Math.min( box.min[ axis ], p[ axis ] )
          box.max[ axis ] = Math.max( box.max[ axis ], p[ axis ] )
        }
      }
    }

    result.set( mesh.expressID, box )
  } )

  return result
}


describe( 'IFC4X3 ADD2: widened enumerations (conway#878)', () => {

  test( 'the file opens, and only records holding an ADD2-only value are masked', () => {

    const index = buildIfc4x3CompatIndex( new BufferByteSource( bytes ), 1 << 20 )

    expect( Object.fromEntries( index.maskedFields ) ).toEqual( {
      [ LONG_BEAM ]: [ 8 ],
      [ BEAM_TYPE ]: [ 9 ],
      // PredefinedType only: the door's OperationType is an IFC4 value.
      [ DOOR ]: [ 10 ],
      [ RENDERING_ADD2 ]: [ 8 ],
      [ WALL_2 ]: [ 8 ],
    } )
  } )

  test( 'an IFC4 value decodes as IFC4; an ADD2-only one reads as absent, ' +
      'or throws where IFC4 requires it, and never as another value', () => {

    const modelID = api.OpenModel( bytes, SETTINGS )

    expect( modelID ).toBeGreaterThanOrEqual( 0 )

    const model = conwayModel( modelID )

    // Strict: a field that fails to decode throws, so a null below is a
    // masked field read as `$`, not an error swallowed.
    model.nullOnErrors = false

    expect( ( model.getElementByExpressID( SHORT_BEAM ) as IfcBeam ).PredefinedType )
        .toBe( IfcBeamTypeEnum.BEAM )
    expect( ( model.getElementByExpressID( LONG_BEAM ) as IfcBeam ).PredefinedType ).toBeNull()
    expect( ( model.getElementByExpressID( WALL_2 ) as IfcWall ).PredefinedType ).toBeNull()

    const door = model.getElementByExpressID( DOOR ) as IfcDoor

    expect( door.PredefinedType ).toBeNull()
    expect( door.OperationType ).toBe( IfcDoorTypeOperationEnum.SINGLE_SWING_LEFT )

    expect( () => ( model.getElementByExpressID( BEAM_TYPE ) as IfcBeamType ).PredefinedType )
        .toThrow( /incorrectly typed/ )
    expect( ( model.getElementByExpressID( RENDERING_IFC4 ) as IfcSurfaceStyleRendering )
        .ReflectanceMethod ).toBe( IfcReflectanceMethodEnum.NOTDEFINED )
    expect( () => ( model.getElementByExpressID( RENDERING_ADD2 ) as IfcSurfaceStyleRendering )
        .ReflectanceMethod ).toThrow( /incorrectly typed/ )

    api.CloseModel( modelID )
  }, 120000 )

  test( 'the raw lines keep the value as written, as web-ifc returns it', () => {

    const modelID = api.OpenModel( bytes, SETTINGS )
    const enumValue = ( value: string ) => ( { type: 3, value } )

    expect( api.GetRawLineData( modelID, LONG_BEAM ).arguments[ 8 ] )
        .toEqual( enumValue( 'PIERCAP' ) )
    expect( ( api.GetLine( modelID, LONG_BEAM ) as any ).PredefinedType )
        .toEqual( enumValue( 'PIERCAP' ) )
    expect( ( api.GetLine( modelID, BEAM_TYPE ) as any ).PredefinedType )
        .toEqual( enumValue( 'PIERCAP' ) )
    expect( ( api.GetLine( modelID, DOOR ) as any ).OperationType )
        .toEqual( enumValue( 'SINGLE_SWING_LEFT' ) )

    api.CloseModel( modelID )
  }, 120000 )

  test( 'a widened keyword inside a complex instance refuses the file', () => {

    const build = () => buildIfc4x3CompatIndex( new BufferByteSource( withData(
        '#1=(IFCBEAM(\'0Add2DecodingComplex01\',$,$,$,$,$,$,$,.PIERCAP.)' +
        'IFCROOT(\'0Add2DecodingComplex01\',$,$,$));\n' ) ), 1 << 20 )

    expect( build ).toThrow( Ifc4x3IneligibleError )
    expect( build ).toThrow( /IFCBEAM has enumerations ADD2 widens/ )
  } )
} )


describe( 'IFC4X3 ADD2: a property definition set (conway#765)', () => {

  test( 'opens, and every member of the set is read', async () => {

    const modelID = api.OpenModel( bytes, SETTINGS )
    const ref = ( value: number ) => ( { type: 5, value } )

    expect( ( api.GetLine( modelID, REL_SET ) as any ).RelatingPropertyDefinition )
        .toEqual( [ ref( 63 ), ref( 64 ) ] )

    for ( const wall of [ WALL_1, WALL_2 ] ) {
      const sets = ( await api.properties.getPropertySets( modelID, wall, false ) )!
      expect( sets.map( ( set: any ) => set.expressID ) ).toEqual( [ 63, 64 ] )
    }

    api.CloseModel( modelID )
  }, 120000 )
} )


describe( 'IFC4X3 ADD2: foreign records on the line lists', () => {

  test( 'GetAllLines and GetLineIDsWithType reach an IfcAlignment', () => {

    const modelID = api.OpenModel( bytes, SETTINGS )
    const all = api.GetAllLines( modelID )
    const ids = Array.from( { length: all.size() }, ( _, at ) => all.get( at ) )

    expect( ids ).toContain( ALIGNMENT )

    const alignments = api.GetLineIDsWithType( modelID, ifc2x4.IFCALIGNMENT )

    expect( Array.from( { length: alignments.size() }, ( _, at ) => alignments.get( at ) ) )
        .toEqual( [ ALIGNMENT ] )

    api.CloseModel( modelID )
  }, 120000 )

  test( 'GetLine names a foreign record by its ADD2 layout, not by web-ifc\'s ' +
      'pre-ADD2 IfcAlignment (which has an Axis where ADD2 has PredefinedType)', () => {

    const modelID = api.OpenModel( bytes, SETTINGS )

    expect( api.GetLine( modelID, ALIGNMENT ) ).toEqual( {
      expressID: ALIGNMENT,
      type: ifc2x4.IFCALIGNMENT,
      GlobalId: { type: 1, value: '0Add2DecodingAlignment' },
      OwnerHistory: null,
      Name: { type: 1, value: 'Axis' },
      Description: null,
      ObjectType: null,
      ObjectPlacement: null,
      Representation: null,
      PredefinedType: { type: 3, value: 'USERDEFINED' },
    } )
    expect( api.properties.getIfcType( webIfcTypeCode( 'IFCALIGNMENTHORIZONTAL' ) ) )
        .toBe( 'IFCALIGNMENTHORIZONTAL' )

    api.CloseModel( modelID )
  }, 120000 )
} )


describe( 'IFC4X3 ADD2: flattened reads through foreign records', () => {

  test( 'a flattened GetLine resolves the handles inside a foreign record, ' +
      'down to the records an ordinary one reaches through it', () => {

    const modelID = api.OpenModel( bytes, SETTINGS )
    const station = api.GetLine( modelID, STATION, true ) as any

    // #46 IfcReferent → #42 IfcLinearPlacement (foreign) →
    // #41 IfcAxis2PlacementLinear → #40 IfcPointByDistanceExpression → #15.
    const placement = station.ObjectPlacement

    expect( placement.expressID ).toBe( 42 )
    expect( placement.type ).toBe( webIfcTypeCode( 'IFCLINEARPLACEMENT' ) )
    expect( placement.RelativePlacement.expressID ).toBe( 41 )
    expect( placement.RelativePlacement.Location.expressID ).toBe( 40 )
    expect( placement.RelativePlacement.Location.OffsetLateral ).toEqual( { type: 4, value: 2 } )
    expect( placement.RelativePlacement.Location.BasisCurve.expressID ).toBe( 15 )

    // Unflattened, the same record keeps its handles.
    expect( ( api.GetLine( modelID, 42 ) as any ).RelativePlacement ).toEqual( { type: 5, value: 41 } )

    api.CloseModel( modelID )
  }, 120000 )
} )


describe( 'IFC4X3 ADD2: alignment geometry on the compat surface', () => {

  // A fresh IfcAPI per open: on one IfcAPI, CloseModel frees conway-geom's
  // geometry processor and a later open in it draws empty profiles
  // (conway#768). ap214_windowed_open.test.ts does the same.
  beforeEach( async () => {
    api = new IfcAPI()
    await api.Init()
  }, 120000 )

  test( 'two sectioned solids each get their own geometry, at its closed-form extent', () => {

    const modelID = api.OpenModel( bytes, SETTINGS )
    const bounds = placedBounds( modelID )

    // Before conway#878 both read back the geometry last stored under an
    // `undefined` express ID: whichever solid that was, for both beams.
    for ( const [ beam, length ] of [ [ LONG_BEAM, 100 ], [ SHORT_BEAM, 30 ] ] ) {

      const box = bounds.get( beam )!
      const expected = { min: [ 0, -1, -1.5 ], max: [ length, 1, 1.5 ] }

      for ( let axis = 0; axis < 3; ++axis ) {
        expect( box.min[ axis ] ).toBeCloseTo( expected.min[ axis ], 4 )
        expect( box.max[ axis ] ).toBeCloseTo( expected.max[ axis ], 4 )
      }
    }

    api.CloseModel( modelID )
  }, 120000 )

  test( 'an IfcReferent\'s body is drawn where its linear placement puts it', () => {

    const modelID = api.OpenModel( bytes, SETTINGS )
    const station = placedBounds( modelID ).get( STATION )!

    // 150 m along the x axis, 2 m to its left (+y), at elevation 0.
    const centre = [ 150, 2, 0 ]

    for ( let axis = 0; axis < 3; ++axis ) {
      expect( ( station.min[ axis ] + station.max[ axis ] ) / 2 ).toBeCloseTo( centre[ axis ], 3 )
      expect( station.max[ axis ] - station.min[ axis ] ).toBeCloseTo( 1, 1 )
    }

    api.CloseModel( modelID )
  }, 120000 )
} )
