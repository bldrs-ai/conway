/* eslint-disable no-magic-numbers */
// IFC 4.3 schema versions (bldrs-ai/conway#881): every 4X3-family
// FILE_SCHEMA spelling either opens, read as IFC4X3_ADD2 record by record,
// or is refused with a reason that names it. The rules themselves are
// generated (scripts/gen_ifc4x3_version_layouts.py); these tests pin the
// facts each rule rests on, and what the route does with a record.
import * as fs from 'fs'

import { describe, expect, test } from '@jest/globals'

import { BufferByteSource } from '../step/parsing/byte_source'
import {
  Ifc4x3CompatIndex,
  Ifc4x3IneligibleError,
  buildIfc4x3CompatIndex,
} from './ifc4x3_ifc4_compat'
import {
  IFC4X3_REFERENCE_VERSION,
  IFC4X3_VERSIONS,
  Ifc4x3VersionKeyword,
  attributeToken,
  checkVersionRecord,
  versionLayouts,
} from './ifc4x3_versions'
import { UnrecognizedIfc4x3SchemaError } from './ifc_schema_selection'


const VERSIONS = Object.keys( IFC4X3_VERSIONS )

/**
 * A file around some DATA records, under a FILE_SCHEMA list.
 *
 * @param schema The FILE_SCHEMA entries, quoted and comma-separated.
 * @param data DATA-section records, one per line.
 * @return {Uint8Array} The file's bytes.
 */
function file( schema: string, data: string ): Uint8Array {
  return new TextEncoder().encode(
      'ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((\'\'),\'2;1\');\n' +
      'FILE_NAME(\'t.ifc\',\'\',(\'\'),(\'\'),\'\',\'\',\'\');\n' +
      `FILE_SCHEMA((${schema}));\nENDSEC;\nDATA;\n${data}ENDSEC;\nEND-ISO-10303-21;\n` )
}

/**
 * @param bytes The file.
 * @return {Ifc4x3CompatIndex} Its compat index.
 */
function compat( bytes: Uint8Array ): Ifc4x3CompatIndex {
  return buildIfc4x3CompatIndex( new BufferByteSource( Buffer.from( bytes ) ), 1 << 20 )
}

/**
 * @param bytes The file.
 * @return {Ifc4x3IneligibleError | undefined} The refusal, if any.
 */
function refusal( bytes: Uint8Array ): Ifc4x3IneligibleError | undefined {
  try {
    compat( bytes )
    return void 0
  } catch ( error ) {
    if ( error instanceof Ifc4x3IneligibleError ) {
      return error
    }
    throw error
  }
}

const CONTEXT =
  '#1=IFCCARTESIANPOINT((0.,0.,0.));\n' +
  '#2=IFCAXIS2PLACEMENT3D(#1,$,$);\n' +
  '#3=IFCGEOMETRICREPRESENTATIONCONTEXT($,\'Model\',3,1.E-05,#2,$);\n' +
  '#4=IFCPROJECTEDCRS(\'EPSG:25832\',$,$,$,$,$,$);\n' +
  '#5=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1.,0.,0.),(0.,1.,0.)),$);\n'


describe( 'the generated layouts', () => {

  test( 'cover every known version but the reference', () => {

    expect( versionLayouts( IFC4X3_REFERENCE_VERSION ) ).toBeUndefined()

    for ( const version of VERSIONS.filter( ( v ) => v !== IFC4X3_REFERENCE_VERSION ) ) {
      expect( versionLayouts( version ) ).toBeDefined()
    }
  } )

  // The facts #716 recorded, and the one that makes plain IFC4X3 differ.
  test( 'record the layouts the issue named', () => {

    const rc2 = versionLayouts( 'IFC4X3_RC2' )!

    expect( [ rc2.IFCROAD.fields, rc2.IFCROAD.referenceFields ] ).toEqual( [ 9, 10 ] )
    expect( [ rc2.IFCFACILITYPART.fields, rc2.IFCFACILITYPART.referenceFields ] )
        .toEqual( [ 11, 10 ] )
    expect( rc2.IFCFACILITYPART.abstractInReference ).toBe( true )

    // IFC 4.3.0.0 put Closed ahead of Normals; TC1 restored IFC4's order.
    expect( versionLayouts( 'IFC4X3' )!.IFCTRIANGULATEDFACESET.rules ).toEqual( [
      expect.objectContaining( { field: 1, rule: 'syntax', token: '(' } ),
      expect.objectContaining( { field: 2, rule: 'syntax', token: '.' } ),
    ] )
    expect( versionLayouts( 'IFC4X3_TC1' )!.IFCTRIANGULATEDFACESET ).toBeUndefined()

    // ScaleY and ScaleZ, gone again in ADD1.
    expect( versionLayouts( 'IFC4X3_TC1' )!.IFCMAPCONVERSION ).toMatchObject( {
      fields: 10, referenceFields: 8 } )
    expect( versionLayouts( 'IFC4X3_ADD1' )!.IFCMAPCONVERSION ).toBeUndefined()
  } )
} )


describe( 'checkVersionRecord', () => {

  const entry = ( rules: Ifc4x3VersionKeyword[ 'rules' ], fields = 3, referenceFields = 3 ) =>
    ( { fields, referenceFields, rules } )
  const record = ( ...fields: string[] ) =>
    ( index: number ) => fields[ index ]
  const check = (
      keyword: Ifc4x3VersionKeyword, fields: string[], ifc4Reader = false ) =>
    checkVersionRecord( keyword, fields.length, record( ...fields ), { ifc4Reader } )

  test( 'reads each value\'s first token', () => {

    expect( [ '$', '*', '#12', '(1,2)', '.T.', '\'a\'', '"0A"', '-1.5', 'IFCLABEL(\'x\')' ]
        .map( attributeToken ) ).toEqual( [ '$', '*', '#', '(', '.', '\'', '"', 'n', 'T' ] )
  } )

  test( 'absent: only `$` passes', () => {

    const keyword = entry( [ { field: 1, rule: 'absent', why: 'w' } ] )

    expect( check( keyword, [ '#1', '$', '$' ] ).problems ).toEqual( [] )
    expect( check( keyword, [ '#1', '2.', '$' ] ).problems ).toEqual( [ 'attribute 1 (w)' ] )
  } )

  test( 'syntax: ADD2\'s token passes, and `$` where ADD2 allows it', () => {

    const optional = entry( [ { field: 1, rule: 'syntax', token: '(', optional: true, why: 'w' } ] )
    const required = entry( [ { field: 1, rule: 'syntax', token: '.', optional: false, why: 'w' } ] )

    expect( check( optional, [ '#1', '((0.,0.,1.))', '$' ] ).problems ).toEqual( [] )
    expect( check( optional, [ '#1', '$', '$' ] ).problems ).toEqual( [] )
    expect( check( optional, [ '#1', '.T.', '$' ] ).problems ).toHaveLength( 1 )
    expect( check( required, [ '#1', '$', '$' ] ).problems ).toHaveLength( 1 )
    expect( check( required, [ '#1', '.T.', '$' ] ).problems ).toEqual( [] )
  } )

  test( 'values, keywords, typed and present', () => {

    const values = entry( [ { field: 0, rule: 'values', values: [ 'OLD' ], why: 'w' } ] )
    const keywords = entry( [
      { field: 0, rule: 'keywords', values: [ 'IFCNONNEGATIVELENGTHMEASURE' ], why: 'w' } ] )
    const typed = entry( [ { field: 0, rule: 'typed', why: 'w' } ] )
    const present = entry( [ { field: 0, rule: 'present', why: 'w' } ] )

    expect( check( values, [ '.NEW.', '$', '$' ] ).problems ).toEqual( [] )
    expect( check( values, [ '.old.', '$', '$' ] ).problems ).toHaveLength( 1 )
    expect( check( keywords, [ 'IFCLENGTHMEASURE(1.)', '$', '$' ] ).problems ).toEqual( [] )
    expect( check( keywords, [ 'IFCNONNEGATIVELENGTHMEASURE(1.)', '$', '$' ] ).problems )
        .toHaveLength( 1 )
    expect( check( typed, [ 'IFCPARAMETERVALUE(0.5)', '$', '$' ] ).problems ).toEqual( [] )
    expect( check( typed, [ '0.5', '$', '$' ] ).problems ).toHaveLength( 1 )
    expect( check( present, [ '#4', '$', '$' ] ).problems ).toEqual( [] )
    expect( check( present, [ '$', '$', '$' ] ).problems ).toHaveLength( 1 )
  } )

  test( 'never refuses every record, and an `ifc4` rule is skipped for IFC4\'s reader', () => {

    expect( check( entry( [ { field: 0, rule: 'never', why: 'w' } ] ), [ '$', '$', '$' ] )
        .problems ).toHaveLength( 1 )

    const shared = entry( [ { field: 0, rule: 'absent', ifc4: true, why: 'w' } ] )

    expect( check( shared, [ '.GROUP.', '$', '$' ], true ).problems ).toEqual( [] )
    expect( check( shared, [ '.GROUP.', '$', '$' ], false ).problems ).toHaveLength( 1 )
  } )

  test( 'the record\'s length decides first, and sets the mask', () => {

    const longer = entry( [ { field: 3, rule: 'absent', why: 'w' } ], 4, 3 )

    // Written in ADD2's layout: nothing to check, nothing to mask.
    expect( check( longer, [ '1.', '2.', '3.' ] ) ).toEqual( { problems: [] } )
    // In this version's: checked, then masked to ADD2's length.
    expect( check( longer, [ '1.', '2.', '3.', '$' ] ) ).toEqual( { problems: [], mask: 3 } )
    expect( check( longer, [ '1.', '2.', '3.', '4.' ] ).problems ).toHaveLength( 1 )
    // Neither.
    expect( check( longer, [ '1.', '2.' ] ).problems ).toEqual( [
      'has 2 attributes, where this version has 4 and IFC4X3_ADD2 3' ] )

    // Shorter than ADD2: masked at its own length, so ADD2's tail reads `$`.
    expect( check( entry( [], 2, 3 ), [ '1.', '2.' ] ) ).toEqual( { problems: [], mask: 2 } )
  } )

  test( 'a translated record is checked only before its decoded prefix', () => {

    const keyword = entry( [
      { field: 1, rule: 'absent', why: 'w' }, { field: 9, rule: 'never', why: 'w' } ], 11, 10 )

    expect( checkVersionRecord(
        keyword, 11, record( '$', '$' ), { before: 9, ifc4Reader: false } ) )
        .toEqual( { problems: [], mask: void 0 } )
  } )
} )


describe( 'every IFC 4.3 spelling opens or is refused by name', () => {

  test.each( VERSIONS )( '%s opens a file of records every version lays out alike', ( version ) => {

    const index = compat( file( `'${version}'`, CONTEXT ) )

    // IFC4's IfcCartesianPointList3D stops before ADD2's TagList, as under
    // ADD2 itself.
    expect( new Map( index.fieldMasks ) ).toEqual( new Map( [ [ 5, 1 ] ] ) )
  } )

  test( 'an unknown spelling is refused by name before the data is read', () => {

    expect( () => compat( file( '\'IFC4X3_RC5\'', CONTEXT ) ) )
        .toThrow( UnrecognizedIfc4x3SchemaError )
    expect( () => compat( file( '\'IFC4X3_ADD3\'', CONTEXT ) ) ).toThrow( /'IFC4X3_ADD3'/ )
  } )

  test( 'two versions in one header are refused', () => {

    expect( refusal( file( '\'IFC4X3_RC2\',\'IFC4X3_ADD2\'', CONTEXT ) )?.reasons ).toEqual( [
      'the header names more than one IFC 4.3 version (IFC4X3_RC2, IFC4X3_ADD2)' ] )
  } )

  test( 'a refusal carries the version, and a parse cut short says so', () => {

    const error = refusal( file( '\'IFC4X3_RC4\'',
        `${CONTEXT}#6=IFCALIGNMENT('0fixt0000000000000006x',$,$,$,$,$,$,.NOTDEFINED.);\n` ) )!

    expect( error.schema ).toBe( 'IFC4X3_RC4' )
    expect( error.incomplete ).toBe( false )

    const whole = file( '\'IFC4X3_ADD2\'', CONTEXT )
    const cut = refusal( whole.subarray( 0, whole.length - 40 ) )!

    expect( cut.incomplete ).toBe( true )
    expect( cut.schema ).toBe( 'IFC4X3_ADD2' )
  } )
} )


describe( 'a record whose layout differs in its version', () => {

  // IFC 4.3.0.0's order: Coordinates, Closed, Normals, CoordIndex, PnIndex.
  const OLD_ORDER = '#6=IFCTRIANGULATEDFACESET(#5,.T.,$,((1,2,3)),$);\n'
  // ADD2's (and IFC4's): Coordinates, Normals, Closed, CoordIndex, PnIndex.
  const ADD2_ORDER = '#6=IFCTRIANGULATEDFACESET(#5,$,.T.,((1,2,3)),$);\n'

  test( 'is refused by name where ADD2 would read it as something else', () => {

    expect( refusal( file( '\'IFC4X3\'', CONTEXT + OLD_ORDER ) )?.reasons ).toEqual( [
      '#6: IFCTRIANGULATEDFACESET attribute 1 (Closed is Normals in IFC4X3_ADD2) in ' +
        'IFC4X3 (IFC 4.3), which conway reads as IFC4X3_ADD2',
    ] )

    // Attribute 2 alone can't say: `$` is an absent Closed in either order.
    expect( refusal( file( '\'IFC4X3\'',
        CONTEXT + '#6=IFCTRIANGULATEDFACESET(#5,$,((0.,0.,1.)),((1,2,3)),$);\n' ) )?.reasons )
        .toEqual( [
          '#6: IFCTRIANGULATEDFACESET attribute 2 (Normals is Closed in IFC4X3_ADD2) in ' +
            'IFC4X3 (IFC 4.3), which conway reads as IFC4X3_ADD2',
        ] )
  } )

  test( 'opens where its own tokens show it was written in ADD2\'s layout', () => {

    expect( refusal( file( '\'IFC4X3\'', CONTEXT + ADD2_ORDER ) ) ).toBeUndefined()

    // The same record under the versions that share ADD2's order needs no
    // check at all.
    for ( const version of [ 'IFC4X3_TC1', 'IFC4X3_ADD1', 'IFC4X3_ADD2' ] ) {
      expect( refusal( file( `'${version}'`, CONTEXT + ADD2_ORDER ) ) ).toBeUndefined()
    }
  } )

  test( 'skips the attributes a shared override discards', () => {

    // IFC 4.3.0.0's IfcAnnotationTypeEnum has ASBUILTPOINT, ADD2's doesn't;
    // but IFC4X3_SHARED_OVERRIDES keeps only IfcAnnotation's first 7
    // attributes, so its PredefinedType is never read.
    const annotation =
      '#6=IFCANNOTATION(\'0Annotation000000000000\',$,$,$,$,$,$,.ASBUILTPOINT.);\n'

    const index = compat( file( '\'IFC4X3\'', CONTEXT + annotation ) )

    expect( index.fieldMasks.get( 6 ) ).toBe( 7 )
  } )

  test( 'reads a comment as whitespace, as the parser does', () => {

    // A comment beside an absent Normals leaves it absent...
    expect( refusal( file( '\'IFC4X3\'',
        CONTEXT + '#6=IFCTRIANGULATEDFACESET(#5,/* no normals */ $,.T.,((1,2,3)),$);\n' ) ) )
        .toBeUndefined()

    // ...and one before the old order's Closed doesn't hide it.
    expect( refusal( file( '\'IFC4X3\'',
        CONTEXT + '#6=IFCTRIANGULATEDFACESET(#5,/* closed */.T.,$,((1,2,3)),$);\n' ) )?.reasons )
        .toEqual( [
          '#6: IFCTRIANGULATEDFACESET attribute 1 (Closed is Normals in IFC4X3_ADD2) in ' +
            'IFC4X3 (IFC 4.3), which conway reads as IFC4X3_ADD2',
        ] )
  } )

  test( 'a longer record is masked to ADD2\'s length once its extra attributes are `$`', () => {

    const conversion = ( tail: string ) =>
      `#6=IFCMAPCONVERSION(#3,#4,100.,200.,0.,1.,0.,1.${tail});\n`

    const index = compat( file( '\'IFC4X3_TC1\'', CONTEXT + conversion( ',$,$' ) ) )

    expect( new Map( index.fieldMasks ) ).toEqual( new Map( [ [ 5, 1 ], [ 6, 8 ] ] ) )

    // Written with ADD2's eight: nothing to mask.
    expect( compat( file( '\'IFC4X3_TC1\'', CONTEXT + conversion( '' ) ) ).fieldMasks.has( 6 ) )
        .toBe( false )

    // A non-uniform scale ADD2 can't hold.
    expect( refusal( file( '\'IFC4X3_TC1\'', CONTEXT + conversion( ',2.,$' ) ) )?.reasons )
        .toEqual( [
          '#6: IFCMAPCONVERSION attribute 8 (ScaleY has no IFC4X3_ADD2 counterpart) in ' +
            'IFC4X3_TC1 (IFC 4.3 TC1), which conway reads as IFC4X3_ADD2',
        ] )
  } )

  test( 'the KIT road (RC2) still opens: its translated records are masked anyway', () => {

    const index = compat( new Uint8Array( fs.readFileSync( 'data/ifc4x3_road_entities.ifc' ) ) )

    expect( index.fieldMasks.size ).toBe( 10 )
  } )
} )
