/* eslint-disable @typescript-eslint/no-explicit-any */
// conway#821: bounded entity memoization. With `memoizationBudget` set, the
// model counts the entity memos taken since the last release and
// `releaseMemoizedEntitiesOverBudget` drops them once there are more than
// the budget, so a walk that touches millions of entities no longer keeps
// all of them (and their decoded fields) until `invalidate`.
import fs from 'fs'

import { describe, expect, test } from '@jest/globals'

import IfcStepParser from '../ifc/ifc_step_parser'
import IfcStepModel from '../ifc/ifc_step_model'
import { IfcCartesianPoint, IfcProduct } from '../ifc/ifc4_gen'
import ParsingBuffer from '../parsing/parsing_buffer'


/**
 * Parse data/index.ifc resident.
 *
 * @return {IfcStepModel} The model.
 */
function openIndexIfc(): IfcStepModel {
  const input = new ParsingBuffer( new Uint8Array( fs.readFileSync( 'data/index.ifc' ) ) )
  const parser = IfcStepParser.Instance
  const [ header ] = parser.parseHeader( input )
  const model = parser.parseDataToModelForHeader( header as any, input )[ 1 ]

  expect( model ).toBeDefined()

  return model as IfcStepModel
}

/**
 * How many cached descriptors currently hold an entity memo.
 *
 * @param model The model.
 * @return {number} The count.
 */
function liveMemos( model: IfcStepModel ): number {
  let count = 0

  for ( const descriptor of ( model as any ).descriptorCache_ ) {
    if ( descriptor?.entity !== void 0 ) {
      ++count
    }
  }

  return count
}


describe( 'bounded entity memoization (conway#821)', () => {

  test( 'without a budget memoization is unbounded and nothing is tracked', () => {
    const model = openIndexIfc()
    const points = [ ...model.types( IfcCartesianPoint ) ]

    expect( points.length ).toBeGreaterThan( 10 )
    expect( liveMemos( model ) ).toBe( points.length )
    expect( model.memoizedSinceReleaseCount ).toBe( 0 )
    expect( model.releaseMemoizedEntitiesOverBudget() ).toBe( false )
    expect( liveMemos( model ) ).toBe( points.length )
  } )

  test( 'memos are tracked under a budget and released only past it', () => {
    const model = openIndexIfc()
    model.memoizationBudget = 4

    const first = [ ...model.types( IfcCartesianPoint ) ].slice( 0, 4 )

    // Within budget: a repeated read is still a memo hit.
    expect( model.memoizedSinceReleaseCount ).toBeGreaterThanOrEqual( 4 )

    const points = [ ...model.types( IfcCartesianPoint ) ]

    expect( model.getElementByExpressID( first[ 0 ].expressID as number ) === first[ 0 ] ).toBe( true )
    expect( liveMemos( model ) ).toBe( points.length )
    expect( model.memoizedSinceReleaseCount ).toBe( points.length )

    expect( model.releaseMemoizedEntitiesOverBudget() ).toBe( true )
    expect( liveMemos( model ) ).toBe( 0 )
    expect( model.memoizedSinceReleaseCount ).toBe( 0 )

    // A released entity stays usable for whoever holds it, and the next read
    // rebuilds an equal one from the still-cached descriptor.
    const again = model.getElementByExpressID( first[ 0 ].expressID as number ) as IfcCartesianPoint

    expect( again === first[ 0 ] ).toBe( false )
    expect( again.expressID ).toBe( first[ 0 ].expressID )
    expect( Array.from( again.Coordinates ) ).toEqual( Array.from( first[ 0 ].Coordinates ) )
    expect( ( model as any ).descriptorCache_[ again.localID ] )
        .toBe( ( model as any ).descriptorCache_[ first[ 0 ].localID ] )

    // At or under the budget nothing is released.
    expect( model.memoizedSinceReleaseCount ).toBe( 1 )
    expect( model.releaseMemoizedEntitiesOverBudget() ).toBe( false )
    expect( liveMemos( model ) ).toBe( 1 )
  } )

  test( 'a budget of 0 releases at every boundary that follows a memo', () => {
    const model = openIndexIfc()
    model.memoizationBudget = 0

    expect( model.releaseMemoizedEntitiesOverBudget() ).toBe( false )

    const product = model.types( IfcProduct ).next().value as IfcProduct

    expect( product ).toBeDefined()
    expect( model.releaseMemoizedEntitiesOverBudget() ).toBe( true )
    expect( liveMemos( model ) ).toBe( 0 )
  } )

  test( 'an entity released memoizationPinAfterReleases times keeps its memo', () => {
    const model = openIndexIfc()
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = 2

    const expressID = ( model.types( IfcCartesianPoint ).next().value as IfcCartesianPoint )
        .expressID as number

    // Released twice: each read after a release builds a new object.
    let previous = model.getElementByExpressID( expressID )

    for ( let release = 1; release <= 2; ++release ) {
      expect( model.releaseMemoizedEntitiesOverBudget() ).toBe( true )

      const next = model.getElementByExpressID( expressID )

      expect( next === previous ).toBe( false )
      previous = next
    }

    // The third release keeps it: same object back, and nothing left to track.
    expect( model.releaseMemoizedEntitiesOverBudget() ).toBe( true )
    expect( model.getElementByExpressID( expressID ) === previous ).toBe( true )
    expect( model.memoizedSinceReleaseCount ).toBe( 0 )
    expect( liveMemos( model ) ).toBe( 1 )
  } )

  test( 'invalidate forgets the tracked memos', () => {
    const model = openIndexIfc()
    model.memoizationBudget = 0

    void [ ...model.types( IfcCartesianPoint ) ]

    expect( model.memoizedSinceReleaseCount ).toBeGreaterThan( 0 )

    model.invalidate()

    expect( model.memoizedSinceReleaseCount ).toBe( 0 )
    expect( liveMemos( model ) ).toBe( 0 )
  } )

  test( 'invalidate resets the release counts, so a pin lasts until invalidate', () => {
    const model = openIndexIfc()
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = 1

    const expressID = ( model.types( IfcCartesianPoint ).next().value as IfcCartesianPoint )
        .expressID as number

    // One release, then the next read pins.
    expect( model.releaseMemoizedEntitiesOverBudget() ).toBe( true )
    const pinned = model.getElementByExpressID( expressID )
    model.releaseMemoizedEntitiesOverBudget()
    expect( model.getElementByExpressID( expressID ) === pinned ).toBe( true )

    model.invalidate()

    // After invalidate the count starts over: the first release drops it.
    const fresh = model.getElementByExpressID( expressID )
    expect( fresh === pinned ).toBe( false )
    expect( model.releaseMemoizedEntitiesOverBudget() ).toBe( true )
    expect( model.getElementByExpressID( expressID ) === fresh ).toBe( false )
  } )

  test( 'with memoization off nothing is memoized or tracked', () => {
    const model = openIndexIfc()
    model.memoizationBudget = 0
    model.elementMemoization = false

    void [ ...model.types( IfcCartesianPoint ) ]

    expect( model.memoizedSinceReleaseCount ).toBe( 0 )
    expect( liveMemos( model ) ).toBe( 0 )
  } )
} )
