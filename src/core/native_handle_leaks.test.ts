import fs from 'fs'
import v8 from 'v8'
import vm from 'vm'
import { beforeAll, describe, expect, test } from '@jest/globals'
import { ConwayGeometry } from '../../dependencies/conway-geom'
import ParsingBuffer from '../parsing/parsing_buffer'
import IfcStepParser from '../ifc/ifc_step_parser'
import { IfcGeometryExtraction } from '../ifc/ifc_geometry_extraction'
import AP214StepParser from '../AP214E3_2010/ap214_step_parser'
import { AP214GeometryExtraction } from '../AP214E3_2010/ap214_geometry_extraction'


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
 * This counts exactly that: every handle C++ returns to JS (by the function
 * or method that returned it) and every handle JS constructs (by class) is
 * registered with a FinalizationRegistry, and one collected without having
 * been deleted is an orphan. The extraction and model stay referenced
 * throughout, so what they legitimately keep (scene transforms, stored
 * geometry, the curve and profile memos) is never collected and never
 * counted.
 *
 * A collection that has not run yet can only HIDE an orphan, never invent
 * one, so the first test plants a known orphan and requires the tracker to
 * report it — without that, a tracker whose finalizers never ran would pass
 * every fixture below vacuously.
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

        if ( method === 'constructor' || method === 'delete' ||
          typeof descriptor?.value !== 'function' ) {
          continue
        }

        patch( proto, method, ( original ) => function( this: any, ...args: any[] ) {
          const result = original.apply( this, args )
          return tag( result, `${name}.${method}->${className( result ?? {} )}` )
        } )
      }

      continue
    }

    // A free function: count the handles it returns.
    patch( wasmModule, name, ( original ) => function( this: any, ...args: any[] ) {
      const result = original.apply( this, args )
      return tag( result, `${name}->${className( result ?? {} )}` )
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

/**
 * Load one fixture with tracking installed and return the orphans.
 *
 * @param path The fixture.
 * @return {Promise<Record<string, number>>} Orphans by origin.
 */
async function orphansOfLoad( path: string ): Promise< Record< string, number > > {

  const tracker = trackHandles( geometry.wasmModule )

  // Kept referenced until after collection, so everything the load stores is
  // live while orphans are counted.
  let kept: unknown

  try {

    const input = new ParsingBuffer( fs.readFileSync( path ) )

    if ( /\.ifc$/i.test( path ) ) {

      const parser = IfcStepParser.Instance
      const [ header ] = parser.parseHeader( input )
      const [ , model ] = parser.parseDataToModelForHeader( header, input )

      expect( model ).not.toBe( void 0 )

      const extraction = new IfcGeometryExtraction( geometry, model! )

      extraction.extractIFCGeometryData()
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

    return await tracker.orphans()

  } finally {

    tracker.uninstall()
    expect( kept ).not.toBe( void 0 )
  }
}

describe( 'native handles a load leaves behind (conway#816)', () => {

  test( 'the tracker reports a planted orphan', async () => {

    const tracker = trackHandles( geometry.wasmModule )

    try {

      // A handle constructed and dropped without delete() — the defect.
      ( () => {
        void new ( geometry.wasmModule as any ).Glmdmat4()
      } )()

      // And one deleted properly, which must not be reported.
      new ( geometry.wasmModule as any ).Glmdmat4().delete()

      expect( await tracker.orphans() ).toEqual( { 'new Glmdmat4': 1 } )

    } finally {
      tracker.uninstall()
    }
  } )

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

    expect( await orphansOfLoad( path ) ).toEqual( {} )
  } )
} )
