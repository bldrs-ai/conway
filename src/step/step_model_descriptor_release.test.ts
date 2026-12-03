/* eslint-disable @typescript-eslint/no-explicit-any, no-magic-numbers */
// conway#842: a memo release (conway#821) also releases the entity's plain
// descriptor, so geometry no longer keeps one descriptor object per entity
// it touched until `invalidate(true)`; and the vtable slots the released
// descriptors leave in the append-only builder are reclaimed by
// `compactVtable`.
import fs from 'fs'

import { describe, expect, test } from '@jest/globals'

import IfcStepParser from '../ifc/ifc_step_parser'
import IfcStepModel from '../ifc/ifc_step_model'
import { IfcCartesianPoint } from '../ifc/ifc4_gen'
import ParsingBuffer from '../parsing/parsing_buffer'
import AP214StepParser from '../AP214E3_2010/ap214_step_parser'
import AP214StepModel from '../AP214E3_2010/ap214_step_model'
import EntityTypesAP214 from '../AP214E3_2010/AP214E3_2010_gen/entity_types_ap214.gen'
import { ColumnarIndexSink } from './parsing/columnar_index'
import { buildIndexStreaming } from './parsing/streaming_index_builder'
import { BufferByteSource } from './parsing/byte_source'
import { ParseResult } from './parsing/step_parser'
import { InMemoryStepByteStore, WindowedStepBufferProvider } from './step_buffer_provider'
import StepEntityBase from './step_entity_base'
import StepModelBase from './step_model_base'


/** Never pin: every release drops the memo, and with it the descriptor. */
const NEVER_PIN = Number.POSITIVE_INFINITY


/**
 * Parse an IFC file resident.
 *
 * @param path The file.
 * @return {IfcStepModel} The model.
 */
function openIfc( path: string ): IfcStepModel {
  const input = new ParsingBuffer( new Uint8Array( fs.readFileSync( path ) ) )
  const parser = IfcStepParser.Instance
  const [ header ] = parser.parseHeader( input )
  const model = parser.parseDataToModelForHeader( header as any, input )[ 1 ]

  expect( model ).toBeDefined()

  return model as IfcStepModel
}

/**
 * Parse an AP214 file resident.
 *
 * @param path The file.
 * @return {AP214StepModel} The model.
 */
function openAP214( path: string ): AP214StepModel {
  const input = new ParsingBuffer( new Uint8Array( fs.readFileSync( path ) ) )
  const parser = AP214StepParser.Instance

  parser.parseHeader( input )

  const model = parser.parseDataToModel( input )[ 1 ]

  expect( model ).toBeDefined()

  return model as AP214StepModel
}

/**
 * Parse an IFC or AP214 file resident, by extension.
 *
 * @param path The file.
 * @return {StepModelBase} The model.
 */
function openResident( path: string ): StepModelBase< any > {
  return path.endsWith( '.ifc' ) ? openIfc( path ) : openAP214( path )
}

/**
 * The model's cached descriptor for a local ID, if any.
 *
 * @param model The model.
 * @param localID The local ID.
 * @return {any} The descriptor or undefined.
 */
function cached( model: StepModelBase< any >, localID: number ): any {
  return ( model as any ).descriptorCache_[ localID ]
}

/**
 * Every field cursor of an entity, read straight off its vtable (the value
 * getters cache, so they would not show a moved or overwritten vtable).
 *
 * @param entity The entity.
 * @return {string} The cursors and end cursor, comma separated.
 */
function rawCursors( entity: StepEntityBase< any > ): string {

  const reference = ( entity as any ).guaranteeVTable()
  const cursors: number[] = []

  for ( let field = 0; field < reference.vtableCount; ++field ) {
    cursors.push( ( entity as any ).getOffsetCursor( field, 0, 0 ) )
  }

  cursors.push( reference.endCursor )

  return cursors.join( ',' )
}


/**
 * A windowed AP214 model over `data/as1-oc-214.stp`, memoization bounded at
 * zero and never pinning.
 *
 * @param track Captured-view tracking.
 * @return {AP214StepModel} The model.
 */
function openWindowedAs1( track: boolean ): AP214StepModel {

  const bytes = new Uint8Array( fs.readFileSync( 'data/as1-oc-214.stp' ) )
  const sink = new ColumnarIndexSink< EntityTypesAP214 >()

  buildIndexStreaming(
      new BufferByteSource( bytes ), AP214StepParser.Instance, 64 * 1024, void 0, sink )

  const model = new AP214StepModel( void 0, sink.finalize(),
      new WindowedStepBufferProvider( new InMemoryStepByteStore( bytes, true ), 4096, 2 ) )

  model.trackCapturedSourceViews = track
  model.memoizationBudget = 0
  model.memoizationPinAfterReleases = NEVER_PIN

  return model
}


/**
 * Every decoded field of an entity, as a string: each attribute in
 * schema order read through its generated getter, references as their
 * express ID (or inline local ID), lists recursively. A getter that throws
 * contributes its message, so a record that fails to decode must fail the
 * same way after a release.
 *
 * @param entity The entity.
 * @return {string} The dump.
 */
function dump( entity: StepEntityBase< any > ): string {

  const value = ( item: unknown ): unknown => {

    if ( item instanceof StepEntityBase ) {
      return item.expressID !== void 0 ? `#${item.expressID}` : `inline:${item.localID}`
    }

    if ( Array.isArray( item ) || ArrayBuffer.isView( item ) ) {
      return Array.from( item as ArrayLike< unknown >, value )
    }

    return item
  }

  const fields: unknown[] = [ entity.type ]

  for ( const [ name ] of entity.orderedFields ) {
    try {
      fields.push( [ name, value( ( entity as any )[ name ] ) ] )
    } catch ( ex ) {
      fields.push( [ name, `throws: ${( ex as Error ).message}` ] )
    }
  }

  return JSON.stringify( fields )
}


describe( 'descriptors are released with their memos (conway#842)', () => {

  test( 'a released plain descriptor leaves the cache; the switch keeps it', () => {

    for ( const release of [ true, false ] ) {

      const model = openIfc( 'data/index.ifc' )
      model.memoizationBudget = 0
      model.memoizationPinAfterReleases = NEVER_PIN
      model.releaseDescriptorsWithMemos = release

      const points = [ ...model.types( IfcCartesianPoint ) ]

      expect( points.length ).toBeGreaterThan( 10 )

      for ( const point of points ) {
        expect( cached( model, point.localID ) ).toBeDefined()
      }

      expect( model.releaseMemoizedEntitiesOverBudget() ).toBe( true )

      for ( const point of points ) {
        expect( cached( model, point.localID ) === void 0 ).toBe( release )
      }
    }
  } )

  test.each( [ 'data/index.ifc', 'data/as1-oc-214.stp' ] )(
      'every entity of %s decodes the same after its descriptor was released', ( path ) => {

    // Baseline: unbounded memoization, nothing ever released.
    const baselineModel = openResident( path )
    const baseline: string[] = []

    for ( let localID = 0; localID < baselineModel.size; ++localID ) {
      const entity = baselineModel.getElementByLocalID( localID )
      baseline.push( entity !== void 0 ? dump( entity ) : 'none' )
    }

    const model = openResident( path )
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = NEVER_PIN

    let rebuilt = 0
    const held: Array< [ StepEntityBase< any >, string ] > = []

    for ( let localID = 0; localID < model.size; ++localID ) {

      const first = model.getElementByLocalID( localID )

      if ( first === void 0 ) {
        expect( baseline[ localID ] ).toBe( 'none' )
        continue
      }

      const before = dump( first )

      expect( before ).toBe( baseline[ localID ] )

      // A complex record keeps its multi-entity (and so its entity identity)
      // across a release: it is left as it is, so only check it decodes.
      if ( ( model as any ).complexEntries_?.has( localID ) ) {
        model.releaseMemoizedEntitiesOverBudget()
        expect( dump( model.getElementByLocalID( localID ) as StepEntityBase< any > ) )
            .toBe( before )
        continue
      }

      const firstDescriptor = cached( model, localID )

      model.releaseMemoizedEntitiesOverBudget()

      expect( cached( model, localID ) ).toBeUndefined()

      // The next read rematerialises the descriptor and re-scans the record.
      const again = model.getElementByLocalID( localID ) as StepEntityBase< any >
      const againDescriptor = cached( model, localID )

      expect( again === first ).toBe( false )
      expect( againDescriptor === firstDescriptor ).toBe( false )
      expect( dump( again ) ).toBe( before )

      ++rebuilt

      // The released entity is still held here, on its own descriptor.
      held.push( [ first, before ] )

      model.releaseMemoizedEntitiesOverBudget()
    }

    expect( rebuilt ).toBeGreaterThan( 100 )

    // A compaction moves the cached descriptors' slices and leaves the held
    // ones on the old buffers: both keep decoding the same. The held
    // entities decoded every field above and cache the values, so check
    // their cursors raw against a fresh model as well: that is what reads
    // the vtable a compaction could have moved out from under them.
    model.compactVtable()

    const fresh = openResident( path )

    for ( const [ entity, before ] of held ) {
      expect( dump( entity ) ).toBe( before )
      expect( rawCursors( entity ) )
          .toBe( rawCursors( fresh.getElementByLocalID( entity.localID ) as StepEntityBase< any > ) )
    }

    for ( let localID = 0; localID < model.size; ++localID ) {
      const entity = model.getElementByLocalID( localID )
      expect( entity !== void 0 ? dump( entity ) : 'none' ).toBe( baseline[ localID ] )
    }
  } )

  test( 'a pinned entity keeps its descriptor', () => {

    const model = openIfc( 'data/index.ifc' )
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = 1

    const expressID =
      ( model.types( IfcCartesianPoint ).next().value as IfcCartesianPoint ).expressID as number

    // Released once (descriptor dropped), then read again: pinned from now on.
    model.releaseMemoizedEntitiesOverBudget()
    const pinned = model.getElementByExpressID( expressID ) as IfcCartesianPoint
    const descriptor = cached( model, pinned.localID )

    expect( descriptor ).toBeDefined()

    model.releaseMemoizedEntitiesOverBudget()

    expect( cached( model, pinned.localID ) ).toBe( descriptor )
    expect( model.getElementByExpressID( expressID ) ).toBe( pinned )
  } )

  test( 'complex entries are left as they are', () => {

    const model = openAP214( 'data/as1-oc-214.stp' )
    const complexEntries = ( model as any ).complexEntries_ as Map< number, any >

    expect( complexEntries.size ).toBeGreaterThan( 0 )

    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = NEVER_PIN

    const before = new Map< number, string >()

    for ( const [ localID, complex ] of complexEntries ) {

      const entity = model.getElementByLocalID( localID ) as StepEntityBase< any >

      expect( entity ).toBeDefined()
      before.set( localID, dump( entity ) )
      expect( complex.multiMapping?.some( ( mapped: any ) => mapped.vtableIndex !== void 0 ) )
          .toBe( true )
    }

    // Read every plain record too, so the release has something to drop.
    for ( let localID = 0; localID < model.size; ++localID ) {
      model.getElementByLocalID( localID )
    }

    model.releaseMemoizedEntitiesOverBudget()
    model.compactVtable()

    for ( const [ localID, complex ] of complexEntries ) {

      expect( complexEntries.get( localID ) ).toBe( complex )
      expect( cached( model, localID ) ).toBeUndefined()
      expect( complex.multiEntity ).toBeDefined()
      expect( dump( model.getElementByLocalID( localID ) as StepEntityBase< any > ) )
          .toBe( before.get( localID ) )
    }
  } )

  test( 'windowed: a descriptor holding a view is kept, a view-less one goes', () => {

    const bytes = new Uint8Array( fs.readFileSync( 'data/as1-oc-214.stp' ) )
    const sink = new ColumnarIndexSink< EntityTypesAP214 >()
    const built = buildIndexStreaming(
        new BufferByteSource( bytes ), AP214StepParser.Instance, 64 * 1024, void 0, sink )

    expect( built.result ).toBe( ParseResult.COMPLETE )

    const model = new AP214StepModel( void 0, sink.finalize(),
        new WindowedStepBufferProvider( new InMemoryStepByteStore( bytes, true ), 4096, 2 ) )

    model.trackCapturedSourceViews = true
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = NEVER_PIN

    expect( model.isSourceExternal ).toBe( true )

    // `withView` reads a field (capturing a window view); `viewless` is
    // only materialised.
    const withView = model.getElementByLocalID( 0 ) as StepEntityBase< any >
    const before = dump( withView )
    const viewless = model.getElementByLocalID( 1 ) as StepEntityBase< any >

    expect( cached( model, withView.localID ).buffer ).toBeDefined()
    expect( cached( model, viewless.localID ).buffer ).toBeUndefined()

    const capturedBefore = model.capturedSourceViewCount

    model.releaseMemoizedEntitiesOverBudget()

    expect( cached( model, withView.localID ) ).toBeDefined()
    expect( cached( model, viewless.localID ) ).toBeUndefined()

    // The view release that drops its view drops the kept descriptor too
    // (and takes it out of the captured-view set), with no further memo
    // release: that is the windowed pump, which releases memos inside
    // readTrackingSourceViews and views on the way out.
    const descriptor = cached( model, withView.localID )

    model.releaseSourceViews( [ withView.localID ] )

    expect( cached( model, withView.localID ) ).toBeUndefined()
    expect( ( model as any ).capturedViews_.has( descriptor ) ).toBe( false )
    expect( model.capturedSourceViewCount ).toBeLessThan( capturedBefore )

    // And it reads the same, faulting its window back in.
    expect( dump( model.getElementByLocalID( withView.localID ) as StepEntityBase< any > ) )
        .toBe( before )
  } )

  test( 'windowed: each view release sweeps kept descriptors, sparing re-memoized ones', () => {

    const bytes = new Uint8Array( fs.readFileSync( 'data/as1-oc-214.stp' ) )
    const sink = new ColumnarIndexSink< EntityTypesAP214 >()
    const built = buildIndexStreaming(
        new BufferByteSource( bytes ), AP214StepParser.Instance, 64 * 1024, void 0, sink )

    expect( built.result ).toBe( ParseResult.COMPLETE )

    const model = new AP214StepModel( void 0, sink.finalize(),
        new WindowedStepBufferProvider( new InMemoryStepByteStore( bytes, true ), 4096, 2 ) )

    model.trackCapturedSourceViews = true
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = NEVER_PIN

    // readTrackingSourceViews is the pump's shape: memos released inside
    // the scope, views on the way out. Its branch below drives that itself.
    const releases: Array< [ string, () => void ] > = [
      [ 'releaseCapturedSourceViews', () => model.releaseCapturedSourceViews() ],
      [ 'releaseAllSourceViews', () => model.releaseAllSourceViews() ],
      [ 'readTrackingSourceViews', () => void 0 ],
    ]

    let localID = 0

    for ( const [ name, release ] of releases ) {

      // `dropped` keeps its descriptor at the memo release (it holds a view);
      // `kept` is read again after that, so it is memoized when the view
      // release comes and must keep its descriptor.
      const dropped = model.getElementByLocalID( localID++ ) as StepEntityBase< any >
      const droppedBefore = dump( dropped )
      const kept = model.getElementByLocalID( localID++ ) as StepEntityBase< any >
      dump( kept )

      if ( name !== 'readTrackingSourceViews' ) {
        model.releaseMemoizedEntitiesOverBudget()
      } else {
        // Inside the scope the views are tracked, released on the way out.
        model.releaseAllSourceViews()
        model.readTrackingSourceViews( () => {
          dump( model.getElementByLocalID( dropped.localID ) as StepEntityBase< any > )
          dump( model.getElementByLocalID( kept.localID ) as StepEntityBase< any > )
          model.releaseMemoizedEntitiesOverBudget()
          model.getElementByLocalID( kept.localID )
        } )
        expect( cached( model, dropped.localID ) ).toBeUndefined()
        expect( cached( model, kept.localID )?.entity !== void 0 ).toBe( true )
        expect( dump( model.getElementByLocalID( dropped.localID ) as StepEntityBase< any > ) )
            .toBe( droppedBefore )
        continue
      }

      expect( cached( model, dropped.localID )?.buffer ).toBeDefined()
      expect( cached( model, kept.localID )?.buffer ).toBeDefined()

      const keptEntity = model.getElementByLocalID( kept.localID )

      release()

      expect( cached( model, dropped.localID ) ).toBeUndefined()
      // Identity by boolean: a failing toBe would try to print a cyclic entity.
      expect( cached( model, kept.localID )?.entity === keptEntity ).toBe( true )
      expect( dump( model.getElementByLocalID( dropped.localID ) as StepEntityBase< any > ) )
          .toBe( droppedBefore )
    }
  } )

  // `unread`: the late read populates the vtable (populateVtableEntryRaw).
  // `read`: read before, so its descriptor is kept for its view and swept by
  // the view release; the late read re-acquires the view (guaranteeBuffer).
  test.each( [
    [ 'releaseSourceViews', 'unread' ], [ 'releaseAllSourceViews', 'unread' ],
    [ 'releaseSourceViews', 'read' ], [ 'releaseAllSourceViews', 'read' ],
  ] )(
      'windowed, untracked: %s drops a view a held %s entity captured after its descriptor was released', ( how, before ) => {

    const bytes = new Uint8Array( fs.readFileSync( 'data/as1-oc-214.stp' ) )
    const sink = new ColumnarIndexSink< EntityTypesAP214 >()
    const built = buildIndexStreaming(
        new BufferByteSource( bytes ), AP214StepParser.Instance, 64 * 1024, void 0, sink )

    expect( built.result ).toBe( ParseResult.COMPLETE )

    const model = new AP214StepModel( void 0, sink.finalize(),
        new WindowedStepBufferProvider( new InMemoryStepByteStore( bytes, true ), 4096, 2 ) )

    // The named-release path: no captured-view tracking.
    model.trackCapturedSourceViews = false
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = NEVER_PIN

    const reference = openResident( 'data/as1-oc-214.stp' )
    const localID = 3
    const expected = dump( reference.getElementByLocalID( localID ) as StepEntityBase< any > )

    // Materialised but not read, so its descriptor holds no view and goes
    // with the memo; the caller keeps the entity.
    const held = model.getElementByLocalID( localID ) as StepEntityBase< any >
    const detached = ( held as any ).internalReference_

    if ( before === 'read' ) {
      // Capture the vtable and a view without decoding a field: fields
      // decoded now would be cached on the entity and never need the view.
      ( held as any ).guaranteeVTable()
      expect( detached.buffer ).toBeDefined()
      model.releaseMemoizedEntitiesOverBudget()
      expect( cached( model, localID ) ).toBe( detached )
      model.releaseSourceViews( [ localID ] )
      expect( detached.vtableIndex ).toBeDefined()
    }

    model.releaseMemoizedEntitiesOverBudget()

    expect( cached( model, localID ) ).toBeUndefined()

    // A late read faults a window view into the detached descriptor.
    expect( dump( held ) ).toBe( expected )
    expect( detached.buffer ).toBeDefined()

    if ( how === 'releaseSourceViews' ) {
      model.releaseSourceViews( [ localID ] )
    } else {
      model.releaseAllSourceViews()
    }

    expect( detached.buffer ).toBeUndefined()

    // And the held entity still reads, faulting the view back in.
    expect( dump( held ) ).toBe( expected )
  } )

  test( 'windowed, untracked: an empty tracked scope still drops detached views', () => {

    const model = openWindowedAs1( false )
    const held = model.getElementByLocalID( 3 ) as StepEntityBase< any >
    const detached = ( held as any ).internalReference_

    model.releaseMemoizedEntitiesOverBudget()
    expect( cached( model, 3 ) ).toBeUndefined()

    ;( held as any ).guaranteeVTable()
    expect( detached.buffer ).toBeDefined()

    // Captures nothing, so the captured set is empty on the way out.
    model.readTrackingSourceViews( () => 0 )

    expect( detached.buffer ).toBeUndefined()
    expect( ( model as any ).detachedViews_.size ).toBe( 0 )
  } )

  test( 'a record released repeatedly while its view is held is listed once', () => {

    const model = openWindowedAs1( false )
    const entity = model.getElementByLocalID( 0 ) as StepEntityBase< any >

    ;( entity as any ).guaranteeVTable()

    for ( let pass = 0; pass < 20; ++pass ) {
      model.getElementByLocalID( 0 )
      model.releaseMemoizedEntitiesOverBudget()
      // An unrelated view release: the sweep runs and keeps record 0.
      model.releaseSourceViews( [ 5 ] )
    }

    expect( cached( model, 0 ) ).toBeDefined()
    expect( [ ...( model as any ).viewHeldReleased_ ].length ).toBe( 1 )
  } )

  test( 'releaseDescriptorsWithMemos = false restores the old behaviour exactly', () => {

    // Masked rows (the dropped-slot count), the compaction trigger, and a
    // late view on a held entity (the detached-view record) all stay off.
    const probe = openIfc( 'data/index.ifc' )
    const masks = new Map< number, number >()

    for ( let localID = 0; localID < probe.size; ++localID ) {
      const entity = probe.getElementByLocalID( localID )

      if ( entity?.expressID !== void 0 ) {
        masks.set( entity.expressID, 1 )
      }
    }

    const model = openIfc( 'data/index.ifc' )
    model.setFieldMasks( masks )
    model.releaseDescriptorsWithMemos = false
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = NEVER_PIN
    model.vtableCompactMinSlots = 64

    let compactions = 0
    const compact = model.compactVtable.bind( model )
    model.compactVtable = () => ++compactions && compact()

    for ( let pass = 0; pass < 4; ++pass ) {
      for ( let localID = 0; localID < model.size; ++localID ) {
        const entity = model.getElementByLocalID( localID )

        if ( entity !== void 0 ) {
          rawCursors( entity )
        }
      }

      model.releaseMemoizedEntitiesOverBudget()
    }

    expect( compactions ).toBe( 0 )
    expect( ( model as any ).vtableDroppedSlots_ ).toBe( 0 )

    const windowed = openWindowedAs1( false )
    windowed.releaseDescriptorsWithMemos = false
    const held = windowed.getElementByLocalID( 3 ) as StepEntityBase< any >

    windowed.releaseMemoizedEntitiesOverBudget()
    expect( cached( windowed, 3 ) === ( held as any ).internalReference_ ).toBe( true )
    windowed.invalidate( true )
    ;( held as any ).guaranteeVTable()
    expect( ( windowed as any ).detachedViews_.size ).toBe( 0 )
  } )

  test( 'compaction bounds the vtable over repeated release and re-read', () => {

    const passes = 12

    const run = ( compactMinSlots: number ) => {

      const model = openIfc( 'data/index.ifc' )
      model.memoizationBudget = 0
      model.memoizationPinAfterReleases = NEVER_PIN
      model.vtableCompactMinSlots = compactMinSlots

      const builder = ( model as any ).vtableBuilder_
      let firstPass = 0
      let maxLength = 0
      let reference: string | undefined

      for ( let pass = 0; pass < passes; ++pass ) {

        const decoded: string[] = []

        for ( let localID = 0; localID < model.size; ++localID ) {
          const entity = model.getElementByLocalID( localID )
          decoded.push( entity !== void 0 ? dump( entity ) : 'none' )
        }

        const all = decoded.join( '\n' )

        reference ??= all
        expect( all ).toBe( reference )

        if ( pass === 0 ) {
          firstPass = builder.length
        }

        maxLength = Math.max( maxLength, builder.length )

        model.releaseMemoizedEntitiesOverBudget()
      }

      return { firstPass, maxLength }
    }

    const compacted = run( 256 )
    const uncompacted = run( Number.POSITIVE_INFINITY )

    expect( compacted.firstPass ).toBeGreaterThan( 256 )

    // Without compaction every pass re-pushes its slots.
    expect( uncompacted.maxLength ).toBeGreaterThanOrEqual( compacted.firstPass * passes )

    // With it, the builder never holds much more than two passes' worth.
    expect( compacted.maxLength ).toBeLessThanOrEqual( compacted.firstPass * 3 )
  } )

  test( 'compaction counts the masked suffix a field mask hides', () => {

    // setFieldMasks keeps only a prefix of each row visible (vtableCount),
    // but extractDataEntry pushed the whole row. If only the visible prefix
    // were counted as dropped, a mask under half the row would never trip
    // the compaction trigger and the builder would grow on every pass.
    const passes = 12
    const probe = openIfc( 'data/index.ifc' )
    const masks = new Map< number, number >()

    for ( let localID = 0; localID < probe.size; ++localID ) {
      const entity = probe.getElementByLocalID( localID )

      if ( entity?.expressID !== void 0 ) {
        masks.set( entity.expressID, 1 )
      }
    }

    const model = openIfc( 'data/index.ifc' )
    model.setFieldMasks( masks )
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = NEVER_PIN
    model.vtableCompactMinSlots = 64

    const builder = ( model as any ).vtableBuilder_
    let firstPass = 0
    let maxLength = 0
    let reference: string | undefined

    for ( let pass = 0; pass < passes; ++pass ) {

      const decoded: string[] = []

      for ( let localID = 0; localID < model.size; ++localID ) {
        const entity = model.getElementByLocalID( localID )
        decoded.push( entity !== void 0 ? dump( entity ) : 'none' )
      }

      const all = decoded.join( '\n' )

      reference ??= all
      expect( all ).toBe( reference )

      if ( pass === 0 ) {
        firstPass = builder.length
      }

      maxLength = Math.max( maxLength, builder.length )

      model.releaseMemoizedEntitiesOverBudget()
    }

    // The mask hides most of each row, so a visible-prefix count is well
    // under half of what was pushed.
    expect( firstPass ).toBeGreaterThan( 64 )
    expect( maxLength ).toBeLessThanOrEqual( firstPass * 3 )
  } )

  test.each( [ 'data/index.ifc', 'data/as1-oc-214.stp' ] )(
      'compaction moves every cached descriptor of %s and they still decode the same', ( path ) => {

    const model = openResident( path )
    const builder = ( model as any ).vtableBuilder_

    const readAll = () => {
      const decoded: string[] = []

      for ( let localID = 0; localID < model.size; ++localID ) {
        const entity = model.getElementByLocalID( localID )
        decoded.push( entity !== void 0 ? dump( entity ) : 'none' )
      }

      return decoded
    }

    // A first pass under a release leaves dead slots at the front of the
    // builder, so the live ones move to new indices.
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = NEVER_PIN
    readAll()
    model.releaseMemoizedEntitiesOverBudget()
    model.memoizationBudget = void 0

    // No budget: every descriptor stays cached, each with its vtable.
    const before = readAll()
    const pushed = builder.length

    let live = 0

    for ( const descriptor of ( model as any ).descriptorCache_ ) {
      live += descriptor?.vtableCount ?? 0
    }

    // Plus the complex entries' mapped class references.
    for ( const complex of ( model as any ).complexEntries_?.values() ?? [] ) {
      live += complex.vtableCount ?? 0

      for ( const mapped of complex.multiMapping ?? [] ) {
        live += mapped.vtableCount ?? 0
      }
    }

    expect( live ).toBeGreaterThan( 100 )
    expect( model.compactVtable() ).toBe( live )
    expect( builder.length ).toBe( live )
    expect( live ).toBeLessThan( pushed )

    // Drop the entity memos but keep the descriptors, so the next read
    // decodes through the moved slices.
    model.invalidate( false )

    expect( readAll() ).toEqual( before )
  } )

  test( 'invalidate(true) forgets the dropped-slot count', () => {

    const model = openIfc( 'data/index.ifc' )
    model.memoizationBudget = 0
    model.memoizationPinAfterReleases = NEVER_PIN

    void [ ...model.types( IfcCartesianPoint ) ].map( ( point ) => point.Coordinates )
    model.releaseMemoizedEntitiesOverBudget()

    expect( ( model as any ).vtableDroppedSlots_ ).toBeGreaterThan( 0 )

    model.invalidate( true )

    expect( ( model as any ).vtableDroppedSlots_ ).toBe( 0 )
    expect( ( model as any ).vtableBuilder_.length ).toBe( 0 )
  } )
} )
