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

    async orphans(): Promise< Record< string, number > > {

      // Collect, then yield so the registry's cleanup tasks can run. A few
      // rounds: finalization is not promised to complete in one.
      for ( let round = 0; round < 4; ++round ) {

        gc()
        await new Promise( ( resolve ) => setTimeout( resolve, 0 ) )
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
type LoadPath = 'walk' | 'demand'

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
 * demand path the web-ifc proxy's pumps run, with a one-byte geometry budget
 * evicting before every product.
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
    // cannot pass as clean.
    ( () => {
      void new ( geometry.wasmModule as any ).Glmdmat4()
    } )()

    const input = new ParsingBuffer( fs.readFileSync( path ) )

    if ( /\.ifc$/i.test( path ) ) {

      const parser = IfcStepParser.Instance
      const [ header ] = parser.parseHeader( input )
      const [ , model ] = parser.parseDataToModelForHeader( header, input )

      expect( model ).not.toBe( void 0 )

      const extraction = new IfcGeometryExtraction( geometry, model! )

      if ( loadPath === 'demand' ) {

        const residency = model!.geometryResidency

        residency.setBudgetBytes( 1 )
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

    const orphans = await tracker.orphans()

    expect( orphans[ 'new Glmdmat4' ] ).toBe( 1 )
    delete orphans[ 'new Glmdmat4' ]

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

  // The per-product path Share's IFC loads run, under a budget that evicts
  // everything before each product, freeing replaced rel-void results where
  // the pump does. Shared voided items are replaced on this path too.
  test.each( [
    'data/native_handle_leaks.ifc',
    'data/mapped_shared_representation.ifc',
  ] )( '%s on the demand path leaves no orphaned handle', async ( path ) => {

    expect( await orphansOfLoad( path, 'demand' ) )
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

      expect( await tracker.orphans() ).toEqual( {
        'new Glmdmat4': 1,
        'IfcSurface.revolution.direction': 1,
        'IfcSurface.revolution.profile': 1,
      } )

    } finally {
      tracker.uninstall()
    }
  } )
} )

describe( 'a replaced rel-void result outlives its product (conway#816)', () => {

  test( 'freed by releaseReplacedGeometry, not when the next product replaces it', () => {
    // Two walls share one voided body (#112): each wall's result is stored
    // under the item's local ID, so wall B's replaces wall A's. A consumer
    // may still hold A's (a scene listener, an uncopied pump batch), so it
    // must stay valid until the pump's next batch head or the walk's end.
    const input = new ParsingBuffer( fs.readFileSync( 'data/native_handle_leaks.ifc' ) )
    const parser = IfcStepParser.Instance
    const [ header ] = parser.parseHeader( input )
    const [ , model ] = parser.parseDataToModelForHeader( header, input )
    const extraction = new IfcGeometryExtraction( geometry, model! )
    const resolve = ( expressID: number ) => model!.resolveExpressID( expressID )!

    // Express IDs in data/native_handle_leaks.ifc.
    const WALL_A = 100
    const WALL_B = 102
    const SHARED_BODY = 112

    extraction.prepareDemandExtraction()
    expect( extraction.extractProductGeometryByLocalID( resolve( WALL_A ) ) ).toBe( true )

    const resultA = model!.geometry.getByLocalID( resolve( SHARED_BODY ) )!.geometry

    expect( extraction.extractProductGeometryByLocalID( resolve( WALL_B ) ) ).toBe( true )

    const resultB = model!.geometry.getByLocalID( resolve( SHARED_BODY ) )!.geometry

    expect( resultB ).not.toBe( resultA )
    expect( ( resultA as any ).isDeleted() ).toBe( false )
    expect( resultA.getVertexCount() ).toBeGreaterThan( 0 )

    extraction.releaseReplacedGeometry()

    expect( ( resultA as any ).isDeleted() ).toBe( true )
    expect( ( resultB as any ).isDeleted() ).toBe( false )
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
