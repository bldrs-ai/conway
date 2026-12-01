/* eslint-disable @typescript-eslint/no-explicit-any */
// conway#814: the resident `parseDataToModel` paths must build their model
// through `ColumnarIndexSink`, so the parse never accumulates one
// `StepIndexEntry` per record in `StepIndex.elements`. That array was the
// ~800 MB of short-lived objects still committed at PSB900's geometry peak.
//
// Each case pins two things:
//   1. no per-record object array: the parse the entry point runs returns an
//      empty `elements`, and the sink saw every top-level record;
//   2. the model is the one the object path built — identical columns and
//      type index — which is what keeps local IDs, and so geometry digests,
//      where they were.
import * as fs from 'fs'

import { afterEach, describe, expect, jest, test } from '@jest/globals'

import ParsingBuffer from '../../parsing/parsing_buffer'
import IfcStepParser from '../../ifc/ifc_step_parser'
import IfcStepModel from '../../ifc/ifc_step_model'
import Ifc4x3StepParser from '../../ifc/ifc4x3_step_parser'
import Ifc4x3StepModel from '../../ifc/ifc4x3_step_model'
import AP214StepParser from '../../AP214E3_2010/ap214_step_parser'
import AP214StepModel from '../../AP214E3_2010/ap214_step_model'
import { ColumnarIndexSink } from './columnar_index'
import StepParser, { BlockParseResult, ParseResult } from './step_parser'


/**
 * Read a fixture and position a parsing buffer after its header.
 *
 * @param path The fixture.
 * @param parser The parser for its schema.
 * @param bytes Optional bytes to use instead of reading `path`.
 * @return {object} `{ bytes, input, header }`.
 */
function openAfterHeader( path: string, parser: any, bytes?: Uint8Array ):
    { bytes: Uint8Array, input: ParsingBuffer, header: any } {

  const data = bytes ?? new Uint8Array( fs.readFileSync( path ) )
  const input = new ParsingBuffer( data )
  const [ header ] = parser.parseHeader( input )

  return { bytes: data, input, header }
}

/**
 * The model the object path built before conway#814: `parseDataBlock` with
 * no sink, its `elements` handed to the model constructor.
 *
 * @param path The fixture.
 * @param parser The parser for its schema.
 * @param ModelClass The model class for its schema.
 * @param bytes Optional bytes to use instead of reading `path`.
 * @return {object} `{ model, result }`.
 */
function objectPathModel( path: string, parser: any, ModelClass: any, bytes?: Uint8Array ):
    { model: any, result: ParseResult } {

  const { bytes: data, input } = openAfterHeader( path, parser, bytes )
  const [ index, result ] = parser.parseDataBlock( input )

  expect( index.elements.length ).toBeGreaterThan( 0 )

  return { model: new ModelClass( data, index.elements ), result }
}

/**
 * Assert two models have byte-identical internal columns, complex entries
 * and type indexes.
 *
 * @param actual The model under test.
 * @param expected The object-path model.
 */
function expectModelParity( actual: any, expected: any ): void {

  expect( actual.count_ ).toBe( expected.count_ )
  expect( actual.firstInlineElement_ ).toBe( expected.firstInlineElement_ )
  expect( actual.expressIdsSorted_ ).toBe( expected.expressIdsSorted_ )
  expect( actual.indexIsPrefix ).toBe( false )

  expect( Array.from( actual.address_ ) ).toEqual( Array.from( expected.address_ ) )
  expect( Array.from( actual.length_ ) ).toEqual( Array.from( expected.length_ ) )
  expect( Array.from( actual.typeID_ ) ).toEqual( Array.from( expected.typeID_ ) )
  expect( Array.from( actual.expressID_ ) ).toEqual( Array.from( expected.expressID_ ) )

  // Contents, not just keys: a clone that lost a multi-mapping sub-entry or
  // copied a wrong field would otherwise pass.
  const complexFields = ( entries: Map< number, any > | undefined ) =>
    [ ...( entries ?? [] ) ].map( ( [ localID, entry ] ) => [
      localID,
      entry.address, entry.length, entry.typeID, entry.expressID,
      entry.inlineEntities?.length,
      ( entry.multiMapping ?? [] ).map(
          ( sub: any ) => [ sub.address, sub.length, sub.typeID, sub.expressID ] ),
    ] )

  expect( complexFields( actual.complexIndexEntries_ ) )
      .toEqual( complexFields( expected.complexIndexEntries_ ) )
  expect( complexFields( actual.complexEntries_ ) )
      .toEqual( complexFields( expected.complexEntries_ ) )

  const types = new Set( expected.typeIndex.types() )

  expect( new Set( actual.typeIndex.types() ) ).toEqual( types )

  for ( const type of types ) {
    expect( actual.typeIndex.count( type ) ).toBe( expected.typeIndex.count( type ) )
  }
}

/**
 * Spy on the block parses an entry point runs and on the columnar sink, so a
 * case can see whether an object index was built.
 *
 * @return {object} The captured block results and the sink push count.
 */
function watchParse(): { blocks: BlockParseResult<number>[], pushes: () => number } {

  const blocks: BlockParseResult<number>[] = []
  const proto = StepParser.prototype as any

  const sync = proto.parseDataBlock
  const async = proto.parseDataBlockAsync

  jest.spyOn( proto, 'parseDataBlock' ).mockImplementation( function( this: any, ...args: any[] ) {
    const block = sync.apply( this, args )
    blocks.push( block )
    return block
  } )

  jest.spyOn( proto, 'parseDataBlockAsync' ).mockImplementation(
      async function( this: any, ...args: any[] ) {
        const block = await async.apply( this, args )
        blocks.push( block )
        return block
      } )

  const push = jest.spyOn( ColumnarIndexSink.prototype, 'pushTopLevel' )

  return { blocks, pushes: () => push.mock.calls.length }
}

/**
 * Assert the entry point parsed exactly once, kept no per-record objects in
 * `elements`, and pushed every top-level record through the sink.
 *
 * @param watch The spies from {@link watchParse}.
 * @param model The model the entry point returned.
 */
function expectNoObjectIndex(
    watch: ReturnType< typeof watchParse >, model: any ): void {

  expect( watch.blocks.length ).toBe( 1 )
  expect( watch.blocks[ 0 ][ 0 ].elements.length ).toBe( 0 )
  expect( model.firstInlineElement_ ).toBeGreaterThan( 0 )
  expect( watch.pushes() ).toBe( model.firstInlineElement_ )
}


afterEach( () => {
  jest.restoreAllMocks()
} )


describe( 'resident parse builds through ColumnarIndexSink (conway#814)', () => {

  const IFC = 'data/index.ifc'

  test( 'IFC parseDataToModel', () => {
    const expected = objectPathModel( IFC, IfcStepParser.Instance, IfcStepModel )
    const { input } = openAfterHeader( IFC, IfcStepParser.Instance )

    const watch = watchParse()
    const [ result, model ] = IfcStepParser.Instance.parseDataToModel( input )

    expect( result ).toBe( ParseResult.COMPLETE )
    expectNoObjectIndex( watch, model )
    expectModelParity( model, expected.model )
  } )

  test( 'IFC parseDataToModelAsync', async () => {
    const expected = objectPathModel( IFC, IfcStepParser.Instance, IfcStepModel )
    const { input } = openAfterHeader( IFC, IfcStepParser.Instance )

    const watch = watchParse()
    const [ result, model ] = await IfcStepParser.Instance.parseDataToModelAsync( input )

    expect( result ).toBe( ParseResult.COMPLETE )
    expectNoObjectIndex( watch, model )
    expectModelParity( model, expected.model )
  } )

  test( 'IFC parseDataToModelForHeader (the CLI and regression entry point)', () => {
    const expected = objectPathModel( IFC, IfcStepParser.Instance, IfcStepModel )
    const { input, header } = openAfterHeader( IFC, IfcStepParser.Instance )

    const watch = watchParse()
    const [ result, model ] =
      IfcStepParser.Instance.parseDataToModelForHeader( header, input )

    expect( result ).toBe( ParseResult.COMPLETE )
    expectNoObjectIndex( watch, model )
    expectModelParity( model, expected.model )
  } )

  test( 'IFC4X3 parser parseDataToModel', () => {
    const path = 'data/ifc4x3_road_geometry.ifc'
    const expected = objectPathModel( path, Ifc4x3StepParser.Instance, Ifc4x3StepModel )
    const { input } = openAfterHeader( path, Ifc4x3StepParser.Instance )

    const watch = watchParse()
    const [ result, model ] = Ifc4x3StepParser.Instance.parseDataToModel( input )

    expect( result ).toBe( ParseResult.COMPLETE )
    expectNoObjectIndex( watch, model )
    expectModelParity( model, expected.model )
  } )

  // The AP214 fixtures with inline entities and multi-mappings are the ones
  // where the sink's retained entries and the inline unfold have to match
  // the object walk's order, not just the top-level rows.
  test.each( [
    [ 'as1-oc-214.stp' ],
    [ 'ap214-mapped-item-test.step' ],
    [ 'ap214-multibody-part.step' ],
  ] )( 'AP214 parseDataToModel and parseDataToModelAsync on %s', async ( name ) => {
    const path = `data/${name}`
    const expected = objectPathModel( path, AP214StepParser.Instance, AP214StepModel )

    {
      const { input } = openAfterHeader( path, AP214StepParser.Instance )
      const watch = watchParse()
      const [ result, model ] = AP214StepParser.Instance.parseDataToModel( input )

      expect( result ).toBe( ParseResult.COMPLETE )
      expectNoObjectIndex( watch, model )
      expectModelParity( model, expected.model )

      // Guard against a trivially passing case: inline rows exist.
      expect( ( model as any ).count_ ).toBeGreaterThan( ( model as any ).firstInlineElement_ )

      jest.restoreAllMocks()
    }

    {
      const { input } = openAfterHeader( path, AP214StepParser.Instance )
      const watch = watchParse()
      const [ result, model ] = await AP214StepParser.Instance.parseDataToModelAsync( input )

      expect( result ).toBe( ParseResult.COMPLETE )
      expectNoObjectIndex( watch, model )
      expectModelParity( model, expected.model )
    }
  } )

  test( 'a syntax error keeps the records parsed before it, as the object path did', () => {
    const whole = new Uint8Array( fs.readFileSync( IFC ) )
    const text = new TextDecoder().decode( whole )
    // Cut a record in half part-way through the data section.
    const cut = text.indexOf( '\n#', Math.floor( text.indexOf( 'DATA;' ) + whole.length / 2 ) )
    const truncated = whole.slice( 0, cut + 6 )

    const expected =
      objectPathModel( IFC, IfcStepParser.Instance, IfcStepModel, truncated )

    expect( expected.result ).not.toBe( ParseResult.COMPLETE )

    const { input } = openAfterHeader( IFC, IfcStepParser.Instance, truncated )
    const watch = watchParse()
    const [ result, model ] = IfcStepParser.Instance.parseDataToModel( input )

    expect( result ).toBe( expected.result )
    expectNoObjectIndex( watch, model )
    expectModelParity( model, expected.model )
  } )
} )
