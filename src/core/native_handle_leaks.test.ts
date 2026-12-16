import fs from 'fs'
import v8 from 'v8'
import vm from 'vm'
import { beforeAll, describe, expect, jest, test } from '@jest/globals'
import { ConwayGeometry } from '../../dependencies/conway-geom'
import ParsingBuffer from '../parsing/parsing_buffer'
import IfcStepParser from '../ifc/ifc_step_parser'
import { IfcGeometryExtraction } from '../ifc/ifc_geometry_extraction'
import AP214StepParser from '../AP214E3_2010/ap214_step_parser'
import { AP214GeometryExtraction } from '../AP214E3_2010/ap214_geometry_extraction'
import { IfcProduct } from '../ifc/ifc4_gen'
import { IfcAPI } from '../compat/web-ifc/ifc_api'


/**
 * conway#816: native objects that nothing references survive a load.
 *
 * An embind handle owns its native until `delete()`. Garbage-collecting the
 * JS handle frees nothing, so a handle the extraction drops without deleting
 * leaves its native in the wasm heap for good, and the heap is grow-only.
 * The usual shape: a binding returns a class BY VALUE (embind heap-allocates
 * a copy for the handle), and the result is then copied again — pushed into a
 * native vector, set into one, or put in a value object or value property —
 * and the handle itself is never freed.
 *
 * This counts exactly that: every handle C++ returns to JS (by the function,
 * method or property getter that returned it, including handles inside a
 * returned value object) and every handle JS constructs (by class) is
 * registered with a FinalizationRegistry, and one collected without having
 * been deleted is an orphan. The extraction and model stay referenced
 * throughout, so what they legitimately keep (scene transforms, stored
 * geometry, the curve and profile memos) is never collected and never
 * counted.
 *
 * A collection that has not run yet can only HIDE an orphan, never invent
 * one, so every load plants a known orphan and requires the tracker to
 * report it — without that, a load whose finalizers never ran would pass
 * vacuously. The opposite mistake, a delete() too early, embind reports as
 * a thrown "already deleted" error, which the extractions catch and log; a
 * load fails on any such message.
 */


/* eslint-disable @typescript-eslint/no-explicit-any -- embind's generated
   module and handle internals are untyped. */

// --expose-gc is a process-wide V8 flag, and every context created while it
// is on gets a NON-configurable `gc` global — including the contexts Jest
// creates for later test files in this worker, which retained_memory.test
// then cannot replace. So the flag is on only for the one throwaway context
// that hands over its `gc`, and turned off again at once; the function keeps
// working after that.
const gc: () => void = ( () => {

  v8.setFlagsFromString( '--expose-gc' )

  try {
    return vm.runInNewContext( 'gc' ) as () => void
  } finally {
    v8.setFlagsFromString( '--no-expose-gc' )
  }
} )()

/** Puts one patched function back. */
type Restore = () => void

/**
 * Install handle tracking on a wasm module.
 *
 * @param wasmModule The embind module.
 * @return {object} `orphans()` collects garbage and returns the orphan count
 * per origin; `uninstall()` restores every patched function.
 */
function trackHandles( wasmModule: any ) {

  const restores: Restore[] = []
  const tokens = new WeakMap< object, { origin: string, deleted: boolean } >()
  const orphans = new Map< string, number >()

  const registry = new FinalizationRegistry< { origin: string, deleted: boolean } >(
      ( token ) => {

        if ( !token.deleted ) {
          orphans.set( token.origin, ( orphans.get( token.origin ) ?? 0 ) + 1 )
        }
      } )

  const tag = ( value: any, origin: string ) => {

    if ( value !== null && typeof value === 'object' && value.$$ !== void 0 &&
      !tokens.has( value ) ) {

      const token = { origin, deleted: false }

      tokens.set( value, token )
      registry.register( value, token )
    }

    return value
  }

  // Handles also come back inside value objects (a value property's read,
  // a function returning a struct): tag those too, by field.
  const tagDeep = ( value: any, origin: string, depth: number = 0 ): any => {

    if ( value === null || typeof value !== 'object' ) {
      return value
    }

    if ( value.$$ !== void 0 ) {
      return tag( value, origin )
    }

    if ( depth < 3 && ( Array.isArray( value ) ||
      Object.getPrototypeOf( value ) === Object.prototype ) ) {

      for ( const [ key, field ] of Object.entries( value ) ) {
        tagDeep( field, `${origin}.${key}`, depth + 1 )
      }
    }

    return value
  }

  const patch = ( owner: any, key: string, wrapper: ( original: any ) => any ) => {

    // delete() is inherited from embind's ClassHandle, so restoring has to
    // remove the own property rather than write the inherited one back.
    const hadOwn = Object.prototype.hasOwnProperty.call( owner, key )
    const original = owner[ key ]
    const replacement = wrapper( original )

    // embind dispatches an overloaded function through `overloadTable` on
    // whatever currently sits at owner[key]; keep it reachable from there.
    if ( original.overloadTable !== void 0 ) {
      replacement.overloadTable = original.overloadTable
    }

    owner[ key ] = replacement
    restores.push( () => {

      if ( hadOwn ) {
        owner[ key ] = original
      } else {
        delete owner[ key ]
      }
    } )
  }

  const className = ( handle: any ) => handle.$$?.ptrType?.registeredClass?.name ?? '?'

  for ( const name of Object.keys( wasmModule ) ) {

    const value = wasmModule[ name ]

    if ( typeof value !== 'function' || name.startsWith( '_' ) ) {
      continue
    }

    const proto = value.prototype

    if ( proto !== void 0 && typeof proto.delete === 'function' ) {

      // A class: count constructions, deletions, and every handle one of its
      // methods returns (clone() included: Geometry and IfcCurve bind their
      // own, which returns a deep copy by value).
      patch( wasmModule, name, ( original ) => new Proxy( original, {
        construct( target, args ) {
          return tag( Reflect.construct( target, args ), `new ${name}` )
        },
      } ) )

      patch( proto, 'delete', ( original ) => function( this: any, ...args: any[] ) {

        const token = tokens.get( this )

        if ( token !== void 0 ) {
          token.deleted = true
        }

        return original.apply( this, args )
      } )

      for ( const method of Object.getOwnPropertyNames( proto ) ) {

        const descriptor = Object.getOwnPropertyDescriptor( proto, method )

        if ( method === 'constructor' || method === 'delete' || descriptor === void 0 ) {
          continue
        }

        if ( typeof descriptor.get === 'function' ) {

          // A property. Reading a value property (`IfcSurface.bspline`,
          // `.revolution`) builds a fresh JS copy whose handle fields own
          // fresh natives: exactly the leak a `.active` read used to make.
          const getter = descriptor.get

          Object.defineProperty( proto, method, {
            ...descriptor,
            get( this: any ) {
              return tagDeep( getter.call( this ), `${name}.${method}` )
            },
          } )
          restores.push( () => {
            Object.defineProperty( proto, method, descriptor )
          } )

          continue
        }

        if ( typeof descriptor.value !== 'function' ) {
          continue
        }

        patch( proto, method, ( original ) => function( this: any, ...args: any[] ) {
          const result = original.apply( this, args )
          return tagDeep( result, `${name}.${method}->${className( result ?? {} )}` )
        } )
      }

      continue
    }

    // A free function: count the handles it returns.
    patch( wasmModule, name, ( original ) => function( this: any, ...args: any[] ) {
      const result = original.apply( this, args )
      return tagDeep( result, `${name}->${className( result ?? {} )}` )
    } )
  }

  return {

    /**
     * Collect and yield until the registry's cleanup tasks have reported
     * `settled` (the caller's planted orphan), then a few rounds more for
     * anything finalized behind it. Finalization is not promised to finish
     * in one round, and on a busy machine it can take several.
     *
     * @param settled Whether what has been reported so far shows the
     * collections ran.
     * @return {Promise<Record<string, number>>} Orphans by origin.
     */
    async orphans(
        settled: ( reported: Map< string, number > ) => boolean ):
      Promise< Record< string, number > > {

      const MAX_ROUNDS = 200
      const ROUNDS_AFTER_SETTLED = 4
      let after = -1

      for ( let round = 0; round < MAX_ROUNDS && after < ROUNDS_AFTER_SETTLED; ++round ) {

        gc()
        await new Promise( ( resolve ) => setTimeout( resolve, round < 10 ? 0 : 10 ) )

        if ( after >= 0 || settled( orphans ) ) {
          ++after
        }
      }

      return Object.fromEntries( orphans )
    },

    uninstall() {

      for ( const restore of restores.reverse() ) {
        restore()
      }
    },
  }
}

let geometry: ConwayGeometry

beforeAll( async () => {

  geometry = new ConwayGeometry()

  expect( await geometry.initialize() ).toBe( true )
} )

/** How a fixture is loaded. */
type LoadPath = 'walk' | 'demand' | 'demand-evicting'

/** A bound class nothing in conway constructs: the planted orphan's. */
const SENTINEL_CLASS = 'VectorUint8'

/**
 * Embind's messages for a handle used or deleted after its delete(). The
 * extractions catch per item and per product and log, so a premature
 * delete() would otherwise show up only as a missing mesh.
 */
const DELETED_HANDLE_ERROR = /already deleted|deleted object/i

/**
 * Load one fixture with tracking installed and return the orphans, and any
 * logged use of a deleted handle.
 *
 * @param path The fixture.
 * @param loadPath The classic whole-model walk, or (IFC) the per-product
 * demand path the web-ifc proxy's pumps run, unbudgeted (so a shared voided
 * item's results replace each other in the store) or with a one-byte
 * geometry budget evicting before every product.
 * @return {Promise<object>} Orphans by origin, and deleted-handle messages.
 */
async function orphansOfLoad( path: string, loadPath: LoadPath = 'walk' ):
  Promise< { orphans: Record< string, number >, deletedHandleErrors: string[] } > {

  const tracker = trackHandles( geometry.wasmModule )
  const logged: string[] = []
  const capture = ( ...args: unknown[] ) => {
    logged.push( args.map( String ).join( ' ' ) )
  }
  const spies = ( [ 'error', 'warn', 'log', 'info' ] as const ).map(
      ( level ) => jest.spyOn( console, level ).mockImplementation( capture ) )

  // Kept referenced until after collection, so everything the load stores is
  // live while orphans are counted.
  let kept: unknown

  try {

    // A planted orphan per load, so a load whose finalizers never ran
    // cannot pass as clean. Of a class conway never constructs, so a real
    // orphan cannot stand in for it.
    ( () => {
      void new ( geometry.wasmModule as any )[ SENTINEL_CLASS ]()
    } )()

    const input = new ParsingBuffer( fs.readFileSync( path ) )

    if ( /\.ifc$/i.test( path ) ) {

      const parser = IfcStepParser.Instance
      const [ header ] = parser.parseHeader( input )
      const [ , model ] = parser.parseDataToModelForHeader( header, input )

      expect( model ).not.toBe( void 0 )

      const extraction = new IfcGeometryExtraction( geometry, model! )

      if ( loadPath !== 'walk' ) {

        const residency = model!.geometryResidency

        if ( loadPath === 'demand-evicting' ) {
          residency.setBudgetBytes( 1 )
        }

        extraction.prepareDemandExtraction()

        for ( const product of model!.types( IfcProduct ) ) {

          // What the proxy's pump does at the head of each batch.
          residency.evictToBudget()
          extraction.releaseReplacedGeometry()
          extraction.extractProductGeometryByLocalID( product.localID )
        }

        residency.evictToBudget()
        extraction.releaseReplacedGeometry()

      } else {
        extraction.extractIFCGeometryData()
      }

      // A replaced rel-void result still queued is referenced, so the
      // registry cannot see it; it would be orphaned all the same.
      expect( ( extraction as any ).replacedRelVoidResults_.length ).toBe( 0 )

      kept = [ model, extraction ]

    } else {

      const parser = AP214StepParser.Instance

      parser.parseHeader( input )

      const [ , model ] = parser.parseDataToModel( input )

      expect( model ).not.toBe( void 0 )

      const extraction = new AP214GeometryExtraction( geometry, model! )

      extraction.extractAP214GeometryData()
      kept = [ model, extraction ]
    }

    const orphans = await tracker.orphans(
        ( reported ) => reported.has( `new ${SENTINEL_CLASS}` ) )

    expect( orphans[ `new ${SENTINEL_CLASS}` ] ).toBe( 1 )
    delete orphans[ `new ${SENTINEL_CLASS}` ]

    return {
      orphans,
      deletedHandleErrors: logged.filter( ( line ) => DELETED_HANDLE_ERROR.test( line ) ),
    }

  } finally {

    tracker.uninstall()

    for ( const spy of spies ) {
      spy.mockRestore()
    }

    expect( kept ).not.toBe( void 0 )
  }
}

describe( 'native handles a load leaves behind (conway#816)', () => {

  // Each fixture reaches a different set of the paths that leaked; together
  // they cover every site the fix touches that a fixture can reach. The
  // synthetic native_handle_leaks.ifc is the IFC sweep (shared voided items,
  // half spaces, a revolved circle profile, an indexed poly curve with
  // segments, an advanced brep with a planar and a B-spline face).
  test.each( [
    'data/native_handle_leaks.ifc',
    'data/ifc4x3_road_geometry.ifc',
    'data/grid_placement.ifc',
    'data/aggregate_paged_prefetch.ifc',
    'data/as1-oc-214.stp',
    'data/ap214-assembly-root-unit-scale.step',
    'data/create-a-tube.step',
    'data/ap242-periodic-u-strip-face.step',
  ] )( '%s leaves no orphaned handle', async ( path ) => {

    expect( await orphansOfLoad( path ) ).toEqual( { orphans: {}, deletedHandleErrors: [] } )
  } )

  // The per-product path Share's IFC loads run, freeing replaced rel-void
  // results where the pump does. Unbudgeted, the shared voided item's
  // results replace each other in the store, so the release has something
  // to free; with a budget evicting before every product, eviction frees
  // the earlier result first.
  test.each( [
    [ 'data/native_handle_leaks.ifc', 'demand' ],
    [ 'data/native_handle_leaks.ifc', 'demand-evicting' ],
    [ 'data/mapped_shared_representation.ifc', 'demand' ],
    [ 'data/mapped_shared_representation.ifc', 'demand-evicting' ],
  ] as [ string, LoadPath ][] )( '%s on the %s path leaves no orphaned handle',
      async ( path, loadPath ) => {

        expect( await orphansOfLoad( path, loadPath ) )
            .toEqual( { orphans: {}, deletedHandleErrors: [] } )
      } )

  test( 'a planted orphan is reported, and a deleted one is not', async () => {

    const tracker = trackHandles( geometry.wasmModule )

    try {

      ( () => {
        void new ( geometry.wasmModule as any ).Glmdmat4()
      } )()

      new ( geometry.wasmModule as any ).Glmdmat4().delete()

      // A value property read: the copy's handle fields are counted too.
      const surface = new ( geometry.wasmModule as any ).IfcSurface()

      void surface.revolution

      surface.delete()

      expect( await tracker.orphans( ( reported ) => reported.size >= 3 ) ).toEqual( {
        'new Glmdmat4': 1,
        'IfcSurface.revolution.direction': 1,
        'IfcSurface.revolution.profile': 1,
      } )

    } finally {
      tracker.uninstall()
    }
  } )
} )

/**
 * Load data/native_handle_leaks.ifc for extraction.
 *
 * @return {Array} The model, an extraction over it, and a lookup of the
 * stored rel-void result of each wall.
 */
function loadSharedVoids() {

  const input = new ParsingBuffer( fs.readFileSync( 'data/native_handle_leaks.ifc' ) )
  const parser = IfcStepParser.Instance
  const [ header ] = parser.parseHeader( input )
  const [ , model ] = parser.parseDataToModelForHeader( header, input )
  const extraction = new IfcGeometryExtraction( geometry, model! )
  const resolve = ( expressID: number ) => model!.resolveExpressID( expressID )!

  // Express ID of the body both walls share, in data/native_handle_leaks.ifc.
  const SHARED_BODY_EXPRESS_ID = 112
  const SHARED_BODY = resolve( SHARED_BODY_EXPRESS_ID )

  // Each wall's result has a key of its own (conway#825), minted in the
  // order the walls are first voided — wall A's first, in file order and in
  // every test below.
  const resultOf = ( wall: 0 | 1 ) => {

    const keys = [ ...model!.geometry ]
        .map( ( mesh ) => mesh.localID )
        .filter( ( key ) =>
          model!.geometry.isDerivedLocalID( key ) &&
          model!.geometry.sourceLocalID( key ) === SHARED_BODY )
        .sort( ( a, b ) => a - b )

    return model!.geometry.peekByLocalID( keys[ wall ] )?.geometry as any
  }

  return { model: model!, extraction, resolve, resultOf }
}

describe( 'a replaced rel-void result outlives its product (conway#816)', () => {

  // Express IDs in data/native_handle_leaks.ifc.
  const WALL_A = 100
  const WALL_B = 102

  test( 'another product sharing the item does not replace a result (conway#825)', () => {
    // Two walls share one voided body (#112). Each wall's result is its own,
    // so voiding wall B leaves wall A's stored and queues nothing.
    const { extraction, resolve, resultOf } = loadSharedVoids()

    extraction.prepareDemandExtraction()
    expect( extraction.extractProductGeometryByLocalID( resolve( WALL_A ) ) ).toBe( true )

    const resultA = resultOf( 0 )

    expect( extraction.extractProductGeometryByLocalID( resolve( WALL_B ) ) ).toBe( true )

    expect( resultOf( 0 ) ).toBe( resultA )
    expect( resultOf( 1 ) ).not.toBe( resultA )
    expect( ( extraction as any ).replacedRelVoidResults_.length ).toBe( 0 )

    extraction.releaseReplacedGeometry()

    expect( resultA.isDeleted() ).toBe( false )
  } )

  test( 'freed by releaseReplacedGeometry, not when a re-extraction replaces it', () => {
    // Extracting wall A again (a rebuild, or the durable pass after another)
    // replaces its own result. A consumer may still hold the first (a scene
    // listener, an uncopied pump batch), so it must stay valid until the
    // pump's next batch head or the walk's end.
    const { extraction, resolve, resultOf } = loadSharedVoids()

    extraction.prepareDemandExtraction()
    expect( extraction.extractProductGeometryByLocalID( resolve( WALL_A ) ) ).toBe( true )

    const first = resultOf( 0 )

    expect( extraction.extractProductGeometryByLocalID( resolve( WALL_A ) ) ).toBe( true )

    const second = resultOf( 0 )

    expect( second ).not.toBe( first )
    expect( first.isDeleted() ).toBe( false )
    expect( first.getVertexCount() ).toBeGreaterThan( 0 )

    extraction.releaseReplacedGeometry()

    expect( first.isDeleted() ).toBe( true )
    expect( second.isDeleted() ).toBe( false )
  } )

  test( 'freed at the replacement on a walk with no scene listener (conway#827)', () => {
    // The whole-model walk hands meshes to nobody while it runs, so with no
    // listener attached nothing can hold a result once a re-walk replaces
    // it. Freed there, not queued to the walk's end: queued, a model's
    // replaced results all stay live at once and set the wasm heap's
    // high-water (D3D224: 429 MB against 357.5, when other products'
    // results still replaced each other before conway#825).
    const { extraction, resultOf } = loadSharedVoids()

    extraction.extractIFCGeometryData()

    const firstWalk = [ resultOf( 0 ), resultOf( 1 ) ]

    // Every handle each wall's key has held, and the queue's length at every
    // tick — sampled between products, while the second walk is running.
    const freedDuringWalk = new Set< any >()
    let maxQueued = 0

    const sample = () => {

      for ( const handle of firstWalk ) {
        if ( handle.isDeleted() ) {
          freedDuringWalk.add( handle )
        }
      }

      maxQueued = Math.max( maxQueued, ( extraction as any ).replacedRelVoidResults_.length )
    }

    extraction.extractIFCGeometryData( sample )

    const secondWalk = [ resultOf( 0 ), resultOf( 1 ) ]

    // The second walk's results replaced the first's under the same keys...
    expect( secondWalk[ 0 ] ).not.toBe( firstWalk[ 0 ] )
    expect( secondWalk[ 1 ] ).not.toBe( firstWalk[ 1 ] )
    // ...and the first's were freed before the walk ended, never queued.
    expect( maxQueued ).toBe( 0 )
    expect( freedDuringWalk.has( firstWalk[ 0 ] ) ).toBe( true )
    expect( secondWalk.every( ( handle ) => !handle.isDeleted() ) ).toBe( true )
    expect( secondWalk[ 1 ].getVertexCount() ).toBeGreaterThan( 0 )
  } )

  test( 'a finished walk leaves the demand path deferring (conway#827)', () => {
    // The walk's depth count must close when it ends: left open, the demand
    // call below would free the walk's result for wall A at the replacement,
    // while a pump batch could still hold it.
    const { extraction, resolve, resultOf } = loadSharedVoids()

    extraction.extractIFCGeometryData()
    extraction.prepareDemandExtraction()

    const walked = resultOf( 0 )

    expect( extraction.extractProductGeometryByLocalID( resolve( WALL_A ) ) ).toBe( true )

    expect( resultOf( 0 ) ).not.toBe( walked )
    expect( walked.isDeleted() ).toBe( false )
    expect( ( extraction as any ).replacedRelVoidResults_ ).toContain( walked )

    extraction.releaseReplacedGeometry()

    expect( walked.isDeleted() ).toBe( true )
  } )

  test( 'kept while a scene listener is attached, freed once it is gone', () => {
    // A listener may cache a heap view of a mesh it was handed
    // (SceneObject.getMeshItem), and is not re-notified on replacement.
    const { model, extraction } = loadSharedVoids()
    const handed: any[] = []
    const listener: any = {
      onTransformAdded() { /* not needed */ },
      onTransformRemoved() { /* not needed */ },
      onGeometryAdded( node: any ) {
        const mesh = model.geometry.getByLocalID( node.localID )
        if ( mesh !== void 0 ) {
          handed.push( mesh.geometry )
        }
      },
      onGeometryUpdated() { /* not needed */ },
      onGeometryRemoved() { /* not needed */ },
    }

    extraction.scene.addSceneListener( listener )

    // Walked twice: the second walk's two wall results replace the first's.
    extraction.extractIFCGeometryData()
    extraction.extractIFCGeometryData()

    // The walk's end did not free what the listener was handed.
    expect( handed.length ).toBeGreaterThan( 0 )
    expect( handed.every( ( handle ) => !handle.isDeleted() ) ).toBe( true )
    expect( ( extraction as any ).replacedRelVoidResults_.length ).toBe( 2 )

    extraction.scene.removeSceneListener( listener )
    extraction.releaseReplacedGeometry()

    expect( ( extraction as any ).replacedRelVoidResults_.length ).toBe( 0 )
    expect( handed.filter( ( handle ) => handle.isDeleted() ).length ).toBe( 2 )
  } )

  /**
   * Open the shared-voids fixture deferred through the web-ifc API, with
   * readers of the extraction's queue of replaced results and a way to
   * re-extract one product, which is what replaces a result now that each
   * product's is its own (conway#825).
   *
   * @return {Promise<object>} The API, the model ID, the queue reader and the
   * re-extraction.
   */
  async function openSharedVoids() {

    const api = new IfcAPI()

    await api.Init()

    const modelID = await api.OpenModelStreamed(
        new Uint8Array( fs.readFileSync( 'data/native_handle_leaks.ifc' ) ),
        { COORDINATE_TO_ORIGIN: true, USE_FAST_BOOLS: true, DEFER_GEOMETRY: true } )

    expect( modelID ).toBeGreaterThanOrEqual( 0 )

    const extraction = ( api as any ).models.get( modelID ).conwayGeometry_ as IfcGeometryExtraction

    const queued = () => ( extraction as any ).replacedRelVoidResults_.length as number

    const reextract = ( expressID: number ) => {
      const localID = extraction.model.resolveExpressID( expressID )!

      expect( extraction.extractProductGeometryByLocalID( localID ) ).toBe( true )
    }

    return { api, modelID, queued, reextract }
  }

  test( 'the pump frees a replacement at its next batch head', async () => {

    const { api, modelID, queued, reextract } = await openSharedVoids()

    while ( api.ExtractGeometryBatch( modelID, 1 ).remaining > 0 ) {
      // pump
    }

    reextract( WALL_A )

    expect( queued() ).toBe( 1 )

    // The next call's head frees it, even with nothing left to extract
    // (Share's loop ends on such a call).
    api.ExtractGeometryBatch( modelID, 1 )

    expect( queued() ).toBe( 0 )

    api.CloseModel( modelID )
  } )

  test( 'ReleaseModelGeometry frees a replacement the last batch made', async () => {

    const { api, modelID, queued, reextract } = await openSharedVoids()

    // Stops at `remaining === 0`, without the extra zero-work call Share's
    // loop makes, so no batch head runs after the last batch.
    while ( api.ExtractGeometryBatch( modelID, 1 ).remaining > 0 ) {
      // pump
    }

    reextract( WALL_A )

    expect( queued() ).toBe( 1 )
    expect( api.ReleaseModelGeometry( modelID ) ).toBe( true )
    expect( queued() ).toBe( 0 )

    api.CloseModel( modelID )
  } )
} )

describe( 'the gc hook does not leak into other test files', () => {

  test( 'a context created after the hook was captured has no gc of its own', () => {
    // V8 flags are process-wide; with --expose-gc left on, this fresh
    // context (like each later test file's) would get a non-deletable `gc`.
    expect( vm.runInNewContext( 'typeof gc' ) ).toBe( 'undefined' )
    expect( vm.runInNewContext( 'Object.getOwnPropertyNames( globalThis ).includes( "gc" )' ) )
        .toBe( false )
  } )
} )
