/* eslint-disable no-magic-numbers */
// The occurrence editor's round trip over NIST's AS1 assembly: edit, write,
// parse what was written, extract its geometry, and compare every placed
// body with the source's. Conway's own reader is the oracle, so a move
// counts only if the reader draws it, and nothing else may move.
import fs from 'fs'

import { beforeAll, describe, expect, test } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { Matrix4, multiplyMatrix } from '../step/writing/step_axis_placement'
import { StepEditOverlay } from '../step/writing/step_edit_overlay'
import { StepSpliceError, writeStepWithOverlayToBuffer } from '../step/writing/step_splice_writer'
import { AP214GeometryExtraction } from './ap214_geometry_extraction'
import { AP214OccurrenceEditor } from './ap214_occurrence_edit'
import AP214StepModel from './ap214_step_model'
import AP214StepParser from './ap214_step_parser'


const SOURCE = fs.readFileSync( 'data/as1-oc-214.stp', 'utf8' )

/**
 * AS1 with every placement written the other way round, as SolidWorks
 * writes them: each relationship (assembly, part) instead of (part,
 * assembly), and each transformation's items swapped to match. The reader
 * draws it the same (`AP214GeometryExtraction`'s CDSR orientation check).
 */
const PARENT_FIRST = SOURCE
    .replace( /REPRESENTATION_RELATIONSHIP\('','',(#\d+),(#\d+)\)/g, 'REPRESENTATION_RELATIONSHIP(\'\',\'\',$2,$1)' )
    .replace( /ITEM_DEFINED_TRANSFORMATION\('','',(#\d+),(#\d+)\)/g, 'ITEM_DEFINED_TRANSFORMATION(\'\',\'\',$2,$1)' )

/** The scene is in metres and AS1 in millimetres. */
const SCENE_SCALE = 0.001

/** A quarter turn about Z, then 10, 20, 30 mm. */
const DELTA: Matrix4 = [ 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1 ]

/** Half a turn about X at 5 mm along it. */
const SECOND_DELTA: Matrix4 = [ 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 5, 0, 0, 1 ]

/** The bolt-side nut of the first nut-bolt assembly of the first L-bracket assembly. */
const ONE_NUT = [ 3810, 1921, 1916 ]

let conwayGeometry: ConwayGeometry

beforeAll( async () => {
  conwayGeometry = new ConwayGeometry()
  expect( await conwayGeometry.initialize() ).toBe( true )
} )


/**
 * Parse AP214 text.
 *
 * @param text The file.
 * @return {AP214StepModel} The model.
 */
function parse( text: string | Uint8Array ): AP214StepModel {

  const parser = AP214StepParser.Instance
  const buffer = new ParsingBuffer( typeof text === 'string' ? new TextEncoder().encode( text ) : text )

  expect( parser.parseHeader( buffer )[ 1 ] ).toBe( ParseResult.COMPLETE )

  const [ result, model ] = parser.parseDataToModel( buffer )

  expect( result ).toBe( ParseResult.COMPLETE )

  return model!
}

/**
 * Every placed body's transform, by occurrence path, as conway's reader
 * places it.
 *
 * @param model The model.
 * @return {Map<string, number[]>} Joined path → its body's transform.
 */
function placedBodies( model: AP214StepModel ): Map< string, number[] > {

  const [ , scene ] = new AP214GeometryExtraction( conwayGeometry, model ).extractAP214GeometryData()
  const bodies = new Map< string, number[] >()

  for ( const [ transform, , , , path ] of scene.walkWithOccurrence() ) {

    const key = path.join( ',' )

    // AS1 has one body per occurrence; two would make this check vacuous.
    expect( bodies.has( key ) ).toBe( false )
    bodies.set( key, Array.from( transform ?? [] ) )
  }

  return bodies
}

/**
 * A model-frame move as the scene sees it: `S × delta × S⁻¹`.
 *
 * @param delta The move, in millimetres.
 * @return {Matrix4} The same move in the scene's metres.
 */
function inScene( delta: Matrix4 ): Matrix4 {
  return delta.map( ( value, index ) => index >= 12 && index < 15 ? value * SCENE_SCALE : value )
}

/**
 * Check the edited model's bodies against the source's: those under
 * `moved` by `delta`, all others where they were, and none lost or added.
 *
 * @param before The source's bodies.
 * @param after The edited model's bodies.
 * @param copies Source occurrence → its copy, from the edits.
 * @param moved The source path of the occurrence moved.
 * @param delta Its move, in the model's frame.
 */
function expectMoved(
    before: ReadonlyMap< string, number[] >,
    after: ReadonlyMap< string, number[] >,
    copies: ReadonlyMap< number, number >,
    moved: readonly number[],
    delta: Matrix4 ): void {

  const source = new Map( [ ...copies ].map( ( [ from, to ] ) => [ to, from ] ) )
  const sceneDelta = inScene( delta )
  let movedCount = 0

  expect( after.size ).toBe( before.size )

  for ( const [ key, transform ] of after ) {

    const path = key.split( ',' ).map( ( id ) => source.get( Number( id ) ) ?? Number( id ) )
    const original = before.get( path.join( ',' ) )

    expect( original ).toBeDefined()

    const isMoved = moved.every( ( id, index ) => path[ index ] === id )
    const expected = isMoved ? multiplyMatrix( sceneDelta, original! ) : original!

    movedCount += isMoved ? 1 : 0
    transform.forEach( ( value, index ) => expect( value ).toBeCloseTo( expected[ index ], 9 ) )
  }

  expect( movedCount ).toBeGreaterThan( 0 )
}

/**
 * Write a model with an overlay, and parse what was written.
 *
 * @param model The source.
 * @param overlay The edits.
 * @return {Promise<{text: string, model: AP214StepModel}>} The new file and its model.
 */
async function written(
    model: AP214StepModel,
    overlay: StepEditOverlay ): Promise< { text: string, model: AP214StepModel } > {

  const bytes = await writeStepWithOverlayToBuffer( model, overlay )
  const text = new TextDecoder().decode( bytes )

  expectEveryRelationshipHeld( text )

  return { text, model: parse( bytes ) }
}

/**
 * Check that every placement relationship in a file is held by a CDSR. One
 * that isn't is read as a plain binding of two representations, which
 * draws its part again (`AP214GeometryExtraction`, conway#597).
 *
 * @param text The file.
 */
function expectEveryRelationshipHeld( text: string ): void {

  const relationships = [ ...text.matchAll( /#(\d+)\s*=\s*\(\s*REPRESENTATION_RELATIONSHIP\(/g ) ]
    .map( ( match ) => match[ 1 ] )
  const held = new Set( [ ...text.matchAll( /CONTEXT_DEPENDENT_SHAPE_REPRESENTATION\(\s*#(\d+)/g ) ]
    .map( ( match ) => match[ 1 ] ) )

  expect( relationships.length ).toBeGreaterThan( 0 )
  expect( relationships.filter( ( id ) => !held.has( id ) ) ).toEqual( [] )
}

/**
 * A fresh editor over a model.
 *
 * @param model The model.
 * @return {object} The editor and its overlay.
 */
function editorFor( model: AP214StepModel ):
  { editor: AP214OccurrenceEditor, overlay: StepEditOverlay } {

  const overlay = new StepEditOverlay( model.maxIndexedExpressID + 1 )

  return { editor: new AP214OccurrenceEditor( model, overlay ), overlay }
}


describe( 'AP214OccurrenceEditor', () => {

  test( 'reads every placement as conway\'s reader does', async () => {

    const model = parse( SOURCE )
    const { editor } = editorFor( model )
    const bodies = placedBodies( model )

    expect( bodies.size ).toBe( 18 )

    for ( const [ key, transform ] of bodies ) {

      const ours = inScene( await editor.absolutePlacementOf( key.split( ',' ).map( Number ) ) )
      // The body's own frame is the part's: scaled into metres, no more.
      const scaled = ours.map( ( value, index ) =>
        index < 12 && index % 4 !== 3 ? value * SCENE_SCALE : value )

      transform.forEach( ( value, index ) => expect( value ).toBeCloseTo( scaled[ index ], 9 ) )
    }
  } )

  for ( const [ order, text ] of [ [ 'part first', SOURCE ], [ 'assembly first', PARENT_FIRST ] ] ) {

    test( `moves a top-level occurrence and its parts, and nothing else (${order})`, async () => {

      const model = parse( text )
      const { editor, overlay } = editorFor( model )
      const result = await editor.transformOccurrence( [ 1137 ], DELTA )

      expect( result ).toEqual( { kind: 'placed', path: [ 1137 ], copies: new Map() } )

      const out = await written( model, overlay )

      expectMoved( placedBodies( model ), placedBodies( out.model ), result.copies, [ 1137 ], DELTA )
    } )

    test( `moves one of six uses of a nut, copying the assemblies it is in (${order})`, async () => {

      const model = parse( text )
      const { editor, overlay } = editorFor( model )
      const result = await editor.transformOccurrence( ONE_NUT, DELTA )

      // The L-bracket assembly is used twice and the nut-bolt assembly three
      // times in each: the path gets its own copy of both, with all of
      // their parts.
      expect( result.kind ).toBe( 'placed' )
      expect( [ ...result.copies.keys() ].sort() ).toEqual( [ 1910, 1916, 1921, 1927, 1932, 3804 ] )
      expect( result.path ).toEqual( [ 3810, result.copies.get( 1921 ), result.copies.get( 1916 ) ] )

      const out = await written( model, overlay )

      expectMoved( placedBodies( model ), placedBodies( out.model ), result.copies, ONE_NUT, DELTA )
    } )
  }

  test( 'a part of an assembly used once moves without a copy', async () => {

    const model = parse( SOURCE )
    const { editor, overlay } = editorFor( model )
    const result = await editor.transformOccurrence( [ 1137, 751 ], DELTA )

    expect( result.copies.size ).toBe( 0 )
    expectMoved( placedBodies( model ), placedBodies( ( await written( model, overlay ) ).model ),
        result.copies, [ 1137, 751 ], DELTA )
  } )

  test( 'a second move of the same path goes through the copies and rewrites its own placement', async () => {

    const model = parse( SOURCE )
    const { editor, overlay } = editorFor( model )
    const first = await editor.transformOccurrence( ONE_NUT, DELTA )
    const appended = overlay.appended.length

    expect( await editor.resolvePath( ONE_NUT ) ).toEqual( first.path )

    const second = await editor.transformOccurrence( ONE_NUT, SECOND_DELTA )

    expect( second ).toEqual( { kind: 'updated', path: first.path, copies: new Map() } )
    expect( overlay.appended.length ).toBe( appended )
    expectMoved( placedBodies( model ), placedBodies( ( await written( model, overlay ) ).model ),
        first.copies, ONE_NUT, multiplyMatrix( SECOND_DELTA, DELTA ) )
  } )

  test( 'a move of another nut after a copy moves only that nut', async () => {

    // [6217, 1921, 1916] still uses the original nut-bolt assembly, which
    // now has five uses: copied again, for this path.
    const model = parse( SOURCE )
    const { editor, overlay } = editorFor( model )
    const first = await editor.transformOccurrence( ONE_NUT, DELTA )
    const other = [ 6217, 1921, 1916 ]
    const second = await editor.transformOccurrence( other, DELTA )
    const before = placedBodies( model )
    const after = placedBodies( ( await written( model, overlay ) ).model )
    // Map each copied path back through both edits' copies. The nut-bolt
    // assembly was copied once for each path, so its parts have two copies.
    const back = new Map( [ ...first.copies.entries(), ...second.copies.entries() ]
      .map( ( [ from, to ] ) => [ to, from ] ) )

    expect( second.copies.get( 1916 ) ).not.toBe( first.copies.get( 1916 ) )
    const sourceOf = ( key: string ) => key.split( ',' ).map( Number )
      .map( ( id ) => back.get( id ) ?? id ).join( ',' )
    const moved = new Set( [ ONE_NUT.join( ',' ), other.join( ',' ) ] )

    expect( after.size ).toBe( before.size )

    for ( const [ key, transform ] of after ) {

      const original = before.get( sourceOf( key ) )!
      const expected = moved.has( sourceOf( key ) ) ? multiplyMatrix( inScene( DELTA ), original ) : original

      transform.forEach( ( value, index ) => expect( value ).toBeCloseTo( expected[ index ], 9 ) )
    }
  } )

  test( 'a new placement is listed in its assembly\'s representation', async () => {

    const model = parse( SOURCE )
    const { editor, overlay } = editorFor( model )

    await editor.transformOccurrence( [ 1137 ], DELTA )

    // #1135 places rod-assembly_1 in as1's representation, #10.
    const { text } = await written( model, overlay )
    const axis = text.match( /#1135\s*=\s*ITEM_DEFINED_TRANSFORMATION\('','',#11,#(\d+)\);/ )![ 1 ]

    expect( Number( axis ) ).toBeGreaterThan( model.maxIndexedExpressID )
    expect( text ).toMatch( new RegExp(
        `#10\\s*=\\s*SHAPE_REPRESENTATION\\('',\\(#11,#15,#19,#23,#27,#${axis}\\),#31\\);` ) )
  } )

  test( 'setOccurrencePlacement sets the placement in the parent assembly', async () => {

    const model = parse( SOURCE )
    const { editor, overlay } = editorFor( model )
    const before = await editor.absolutePlacementOf( [ 1137 ] )

    await editor.setOccurrencePlacement( [ 1137 ], DELTA )

    const after = await editorFor( ( await written( model, overlay ) ).model ).editor
      .absolutePlacementOf( [ 1137 ] )

    expect( before ).not.toEqual( DELTA )
    after.forEach( ( value, index ) => expect( value ).toBeCloseTo( DELTA[ index ], 9 ) )
  } )

  test( 'refuses what it cannot do, before writing anything', async () => {

    const model = parse( SOURCE )
    const { editor, overlay } = editorFor( model )
    const refusals: Array< [ readonly number[], Matrix4, RegExp ] > = [
      [ [], DELTA, /top-level product/ ],
      [ [ 1921 ], DELTA, /not in a top-level product/ ],
      [ [ 3810, 1910 ], DELTA, /not a part of #3810/ ],
      [ [ 1137, 744 ], DELTA, /body of a part/ ],
      [ [ 744 ], DELTA, /not a next_assembly_usage_occurrence/ ],
      [ [ 1137 ], [ 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1 ], /rigid/ ],
    ]

    for ( const [ path, delta, reason ] of refusals ) {
      const refusal = editor.transformOccurrence( path, delta )

      await expect( refusal ).rejects.toThrow( StepSpliceError )
      await expect( editor.transformOccurrence( path, delta ) ).rejects.toThrow( reason )
    }

    expect( overlay.isEmpty ).toBe( true )
  } )

  test( 'refuses a move across representations in different length units', async () => {

    // The rod assembly's context (#57) in metres, the rest of AS1 in
    // millimetres. The reader scales the relationship's basis by the ratio
    // (conway#308), which no rigid placement written here reproduces.
    const metre = '#58 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT($,.METRE.) );'
    const mixed = SOURCE.replace( '#58 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );', metre )

    expect( mixed ).toContain( metre )

    const { editor, overlay } = editorFor( parse( mixed ) )

    await expect( editor.transformOccurrence( [ 1137, 751 ], DELTA ) ).rejects.toThrow( /different length units/ )
    expect( overlay.isEmpty ).toBe( true )

    // An occurrence whose path stays in one unit still moves.
    expect( ( await editor.transformOccurrence( ONE_NUT, DELTA ) ).kind ).toBe( 'placed' )
  } )

  test( 'reads a complex relationship no placement holds without failing', async () => {

    // A multibody part's binding is often complex, with a transformation
    // (data/ap214-multibody-part.step #471). The editor only notes the
    // representations it names, and the move it was asked for goes ahead.
    const binding = '#9001 = ( REPRESENTATION_RELATIONSHIP(\'\',\'\',#1146,#1175) ' +
      'REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#1129) SHAPE_REPRESENTATION_RELATIONSHIP() );\n'
    const end = SOURCE.lastIndexOf( 'ENDSEC;' )
    const { editor } = editorFor( parse( SOURCE.slice( 0, end ) + binding + SOURCE.slice( end ) ) )

    expect( ( await editor.transformOccurrence( [ 1137 ], DELTA ) ).kind ).toBe( 'placed' )
  } )

  test( 'copies a transformation a relationship no placement holds also uses', async () => {

    // #1135 places the rod assembly (#1134), and here a multibody binding
    // uses it too. The reader applies it to both, so moving the occurrence
    // must not rewrite it.
    const binding = '#9001 = ( REPRESENTATION_RELATIONSHIP(\'\',\'\',#1146,#1175) ' +
      'REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#1135) SHAPE_REPRESENTATION_RELATIONSHIP() );\n'
    const end = SOURCE.lastIndexOf( 'ENDSEC;' )
    const { editor, overlay } = editorFor( parse( SOURCE.slice( 0, end ) + binding + SOURCE.slice( end ) ) )

    expect( ( await editor.transformOccurrence( [ 1137 ], DELTA ) ).kind ).toBe( 'placed' )
    expect( overlay.replaced.has( 1135 ) ).toBe( false )
    expect( overlay.replaced.has( 9001 ) ).toBe( false )
    // The copy path: the CDSR (#1133) now holds a relationship of its own.
    expect( overlay.replaced.has( 1133 ) ).toBe( true )
  } )
} )
