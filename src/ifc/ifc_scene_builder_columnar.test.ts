/* eslint-disable no-magic-numbers */
import fs from 'fs'
import { beforeAll, describe, expect, test } from '@jest/globals'
import { ConwayGeometry, NativeTransform4x4 } from '../../dependencies/conway-geom'
import { NativeTransformScratch } from '../core/native_transform_scratch'
import { SceneNodeModelType } from '../core/scene_node'
import ParsingBuffer from '../parsing/parsing_buffer'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import { IfcSceneBuilder } from './ifc_scene_builder'
import IfcStepParser from './ifc_step_parser'
import IfcStepModel from './ifc_step_model'


/*
 * The IFC scene builder stores its placement graph in columns and keeps no
 * native matrix per node (conway#817). These pin what that must not change:
 * the stored absolute transforms are exactly the doubles the old per-node
 * natives held, natives handed to the scene are freed, and the few it keeps
 * are bounded.
 */

const MATRIX_ELEMENTS = 16
const NATIVE_CACHE_CAPACITY = 16

let conwayGeometry: ConwayGeometry
let model: IfcStepModel
let extraction: IfcGeometryExtraction

beforeAll( async () => {

  conwayGeometry = new ConwayGeometry()

  expect( await conwayGeometry.initialize() ).toBe( true )

  const input = new ParsingBuffer( fs.readFileSync( 'data/native_handle_leaks.ifc' ) )
  const parser = IfcStepParser.Instance
  const [ header ] = parser.parseHeader( input )
  const [ , parsed ] = parser.parseDataToModelForHeader( header, input )

  model = parsed!
  extraction = new IfcGeometryExtraction( conwayGeometry, model )
} )

/**
 * A deterministic pseudo-random affine matrix with values that do not round
 * trip through float32, as a native.
 *
 * @param seed
 * @return {NativeTransform4x4} A new native, owned by the caller.
 */
function randomNative( seed: number ): NativeTransform4x4 {

  let state = seed * 2654435761 % 4294967296

  const next = () => {
    state = ( state * 1664525 + 1013904223 ) % 4294967296
    return ( state / 4294967296 ) * 2 - 1
  }

  const values = new Array< number >( MATRIX_ELEMENTS ).fill( 0 )

  for ( let column = 0; column < 3; ++column ) {
    for ( let row = 0; row < 3; ++row ) {
      values[ column * 4 + row ] = next() + ( column === row ? 1 / 3 : 0 )
    }
  }

  values[ 12 ] = next() * 1234567.891
  values[ 13 ] = next() * 7654321.123
  values[ 14 ] = next() * 0.000123
  values[ 15 ] = 1

  const native = conwayGeometry.getIdentityTransform()

  native.setValues( values )

  return native
}

describe( 'IfcSceneBuilder columnar transforms (conway#817)', () => {

  test( 'stores exactly the doubles a native composition chain produces, ' +
        'past the native cache', () => {

    const scene = new IfcSceneBuilder( model, conwayGeometry, extraction.materials )

    // Reference: compose each node onto its parent with fresh natives, the
    // way the scene did before it stored columns (one retained native per
    // node, never rebuilt from stored values).
    const reference = new Map< number, NativeTransform4x4 >()
    const locals: NativeTransform4x4[] = []
    const passed: NativeTransform4x4[] = []

    try {

      // A tree wide and deep enough that composing onto a parent often
      // misses the bounded native cache: 8 roots, each with a chain of 6,
      // each chain link with 3 leaves, visited depth first and then
      // revisited through pushTransform.
      let seed = 1
      const added: number[] = []

      const add = ( localID: number ) => {

        const local = randomNative( seed++ )
        const parent = scene.currentTransformIndex
        const referenceLocal = conwayGeometry.getIdentityTransform()

        referenceLocal.setValues( local.getValues() )
        locals.push( referenceLocal )

        const node = scene.addTransform( localID, local )

        // The scene owns the native it is given: composed onto a parent it
        // is freed at once; a root's is kept as its cached absolute.
        if ( parent !== void 0 ) {
          expect( ( local as any ).isDeleted() ).toBe( true )
        }

        passed.push( local )

        const absolute = parent === void 0 ?
          referenceLocal :
          conwayGeometry.getLocalPlacement( {
            useRelPlacement: true,
            axis2Placement: referenceLocal,
            relPlacement: reference.get( parent )!,
          } )

        reference.set( node.index, absolute )
        added.push( node.index )

        return node.index
      }

      let localID = 1000000

      for ( let root = 0; root < 8; ++root ) {

        scene.clearParentStack()

        const chain: number[] = []

        for ( let depth = 0; depth < 6; ++depth ) {
          chain.push( add( localID++ ) )
        }

        for ( const link of chain ) {

          for ( let leaf = 0; leaf < 3; ++leaf ) {
            scene.clearParentStack()
            scene.pushTransform( link )
            add( localID++ )
          }
        }
      }

      expect( added.length ).toBeGreaterThan( NATIVE_CACHE_CAPACITY * 4 )

      for ( const nodeIndex of added ) {

        const node = scene.getByNodeIndex( nodeIndex )!

        expect( node.type ).toBe( SceneNodeModelType.TRANSFORM )

        if ( node.type !== SceneNodeModelType.TRANSFORM ) {
          continue
        }

        // toEqual on Float64Array compares every element with Object.is
        // semantics, so a float32 column or a reordered composition fails.
        expect( Array.from( node.absoluteTransform ) )
            .toEqual( Array.from( reference.get( nodeIndex )!.getValues() ) )

        // And a native rebuilt from the column holds the same doubles.
        expect( Array.from( scene.absoluteNativeTransform( nodeIndex ).getValues() ) )
            .toEqual( Array.from( reference.get( nodeIndex )!.getValues() ) )
      }

      expect( ( scene as any ).nativeCache_.size ).toBeLessThanOrEqual( NATIVE_CACHE_CAPACITY )

      scene.releaseNatives()

      expect( ( scene as any ).nativeCache_.size ).toBe( 0 )

      // Every native handed to the scene is freed by now: none is retained
      // per node.
      expect( passed.filter( ( native ) => !( native as any ).isDeleted() ) ).toEqual( [] )

    } finally {

      const freed = new Set< NativeTransform4x4 >()

      for ( const native of [ ...locals, ...reference.values() ] ) {
        if ( !freed.has( native ) ) {
          freed.add( native )
          native.delete()
        }
      }

      scene.releaseNatives()
    }
  } )

  test( 'a repeated placement reuses its node and frees the native passed in', () => {

    const scene = new IfcSceneBuilder( model, conwayGeometry, extraction.materials )

    const first = scene.addTransform( 7, randomNative( 11 ) )

    scene.clearParentStack()

    const repeat = randomNative( 12 )
    const again = scene.addTransform( 7, repeat )

    expect( again.index ).toBe( first.index )
    expect( scene.currentTransformIndex ).toBe( first.index )
    expect( ( repeat as any ).isDeleted() ).toBe( true )
    expect( scene.nodeCount ).toBe( 1 )

    scene.releaseNatives()
  } )

  test( 'a whole-model walk leaves no scene native behind and places like the stored rows', () => {

    const input = new ParsingBuffer( fs.readFileSync( 'data/native_handle_leaks.ifc' ) )
    const parser = IfcStepParser.Instance
    const [ header ] = parser.parseHeader( input )
    const [ , walked ] = parser.parseDataToModelForHeader( header, input )
    const walkExtraction = new IfcGeometryExtraction( conwayGeometry, walked! )

    walkExtraction.extractIFCGeometryData()

    const scene = walkExtraction.scene

    expect( scene.transformCount ).toBeGreaterThan( 0 )
    expect( ( scene as any ).nativeCache_.size ).toBe( 0 )
    expect( ( walkExtraction.voidScene as any ).nativeCache_.size ).toBe( 0 )

    let placed = 0

    for ( const [ absoluteTransform, mesh ] of scene.walk() ) {

      expect( mesh ).toBeDefined()

      if ( absoluteTransform !== void 0 ) {
        expect( absoluteTransform ).toBeInstanceOf( Float64Array )
        expect( absoluteTransform.length ).toBe( MATRIX_ELEMENTS )
        ++placed
      }
    }

    expect( placed ).toBeGreaterThan( 0 )
  } )

  test( 'replay visits nodes in the order the per-node children arrays did', () => {

    const scene = new IfcSceneBuilder( model, conwayGeometry, extraction.materials )

    // root A { child B { leaf }, leaf }, root C { leaf }, a root leaf
    const a = scene.addTransform( 1, randomNative( 21 ) ).index
    const b = scene.addTransform( 2, randomNative( 22 ) ).index

    scene.addGeometry( 100 )
    scene.popTransform()
    scene.addGeometry( 101 )
    scene.clearParentStack()

    const c = scene.addTransform( 3, randomNative( 23 ) ).index

    scene.addGeometry( 102 )
    scene.clearParentStack()
    scene.addGeometry( 103 )

    const seen: number[] = []

    scene.addSceneListener( {
      onTransformAdded( node ) {
        seen.push( node.index )
      },
      onTransformUpdated() { /* unused */ },
      onTransformRemoved() { /* unused */ },
      onGeometryAdded( node ) {
        seen.push( node.index )
      },
      onGeometryUpdated() { /* unused */ },
      onGeometryRemoved() { /* unused */ },
    }, { replayCurrentScene: true, disableGeometryEvents: true, disableTransformEvents: false } )

    // The old replay: a stack seeded with the roots, popping the last and
    // pushing each transform's children in insertion order.
    expect( seen ).toEqual( [ c, a, b ] )

    scene.releaseNatives()
  } )
} )

describe( 'NativeTransformScratch (conway#817)', () => {

  test( 'loads values exactly, reuses one native, and tells -0 from +0', () => {

    const scratch = new NativeTransformScratch( conwayGeometry )

    try {

      const values = new Float64Array( MATRIX_ELEMENTS )

      values[ 0 ] = 0.1
      values[ 5 ] = 1 / 3
      values[ 10 ] = 1
      values[ 12 ] = 2600000.123456789
      values[ 15 ] = 1

      const first = scratch.set( values )

      expect( Array.from( first.getValues() ) ).toEqual( Array.from( values ) )

      const other = Float64Array.from( values )

      other[ 13 ] = -0

      const second = scratch.set( other )

      expect( second ).toBe( first )
      expect( Object.is( second.getValues()[ 13 ], -0 ) ).toBe( true )

    } finally {
      scratch.delete()
    }
  } )
} )
