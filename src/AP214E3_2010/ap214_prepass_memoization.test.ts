/* eslint-disable no-magic-numbers, @typescript-eslint/no-explicit-any */
// AP214 pre-passes leave no untracked entity memos (conway#844).
//
// Entity memoization is only tracked, and so only released, while the model
// has a memoization budget. The AP214 passes that read most of the model
// before the demand extraction sets its own budget (the identity-bearing
// solid read in the demand plan, the product-structure and property sweeps
// Share's tree read runs) used to memoize outside any scope: every solid and
// shell they touched kept its decoded face graph until invalidate. On DSA2
// that was ~140 MB for 28 K shell_based_surface_models.
import fs from 'fs'

import { afterEach, beforeAll, describe, expect, jest, test } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import ParsingBuffer from '../parsing/parsing_buffer'
import StepModelBase from '../step/step_model_base'
import AP214StepParser from './ap214_step_parser'
import { AP214GeometryExtraction } from './ap214_geometry_extraction'
import { AP214Properties } from '../compat/web-ifc/ap214_properties'
import { IfcApiProxyAP214 } from '../compat/web-ifc/ifc_api_proxy_ap214'


const WASM_INIT_TIMEOUT_MS = 60_000

const FIXTURE = 'data/as1-oc-214.stp'

// A part with several named bodies, so the identity-bearing solid read
// returns IDs (as1-oc-214 returns none) and the code that turns them into
// local IDs runs.
const MULTIBODY_FIXTURE = 'data/ap214-multibody-part.step'

const conwayGeometry = new ConwayGeometry()

beforeAll( async () => {
  expect( await conwayGeometry.initialize() ).toBe( true )
}, WASM_INIT_TIMEOUT_MS )

afterEach( () => {
  jest.restoreAllMocks()
} )


/**
 * Parse the fixture resident.
 *
 * @return {any} The model.
 */
function openFixture( fixture: string = FIXTURE ): any {
  const input = new ParsingBuffer( new Uint8Array( fs.readFileSync( fixture ) ) )
  const parser = AP214StepParser.Instance

  parser.parseHeader( input )

  return parser.parseDataToModel( input )[ 1 ]
}

/**
 * The local IDs of the descriptors holding an entity memo.
 *
 * @param model The model.
 * @return {number[]} The local IDs.
 */
function memoizedLocalIDs( model: any ): number[] {
  const ids: number[] = []

  for ( const descriptor of model.descriptorCache_ ) {
    if ( descriptor?.entity !== void 0 ) {
      ids.push( descriptor.entity.localID )
    }
  }

  return ids
}

/**
 * The live memos nothing tracks: no release will ever drop them.
 *
 * @param model The model.
 * @return {number[]} Their local IDs.
 */
function untrackedMemos( model: any ): number[] {
  const tracked = new Set<number>( model.memoizedSinceRelease_ )

  return memoizedLocalIDs( model ).filter( ( id ) => !tracked.has( id ) )
}


describe( 'AP214 pre-passes leave no untracked memos (conway#844)', () => {

  test( 'the demand plan leaves no untracked memo', () => {
    const model = openFixture()
    const extraction = new AP214GeometryExtraction( conwayGeometry, model )

    extraction.prepareDemandExtraction()

    expect( memoizedLocalIDs( model ).length ).toBeGreaterThan( 0 )
    expect( untrackedMemos( model ) ).toEqual( [] )
    expect( model.boundedMemoizationDepth ).toBe( 0 )

    extraction.extractAP214GeometryData()

    expect( model.memoizationBudget ).toBeUndefined()
  } )

  test( 'identity-bearing solids are not re-memoized after the scope closes', () => {
    // #845 review: converting the returned express IDs to local IDs by
    // materializing each solid, after the scope had closed, re-memoized
    // every one of them untracked.
    const model = openFixture( MULTIBODY_FIXTURE )

    new AP214GeometryExtraction( conwayGeometry, model ).prepareDemandExtraction()

    expect( untrackedMemos( model ) ).toEqual( [] )
  } )

  test( 'the identity-bearing solid read runs in a scope that is released', () => {
    const model = openFixture()
    const begin = jest.spyOn( StepModelBase.prototype, 'beginBoundedMemoization' )
    const end = jest.spyOn( StepModelBase.prototype, 'endBoundedMemoization' )

    new AP214GeometryExtraction( conwayGeometry, model ).prepareDemandExtraction()

    // The pre-pass opened a scope before the demand budget was set, and
    // closed it: begin and end pair up, and nothing is left open.
    expect( begin.mock.calls.length ).toBeGreaterThanOrEqual( 1 )
    expect( end.mock.calls.length ).toBe( begin.mock.calls.length )
  } )

  test( 'the index-time property sweep leaves no memo and no budget', () => {
    const model = openFixture()
    const properties =
      new AP214Properties( { StepModel: model } as unknown as IfcApiProxyAP214 )

    properties.primeIndexes()

    expect( memoizedLocalIDs( model ) ).toEqual( [] )
    expect( model.memoizationBudget ).toBeUndefined()
    expect( model.boundedMemoizationDepth ).toBe( 0 )
  } )

  test( 'a read that throws still closes its scope', () => {
    const model = openFixture()

    expect( () => model.withBoundedMemoization( () => {
      throw new Error( 'boom' )
    } ) ).toThrow( 'boom' )
    expect( model.boundedMemoizationDepth ).toBe( 0 )
    expect( model.memoizationBudget ).toBeUndefined()
  } )
} )
