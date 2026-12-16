/* eslint-disable no-magic-numbers */
// conway#825: a representation item that several products share is voided
// once per product, and each product must render with ITS OWN openings.
//
// The voided result used to be stored under the item's local ID, so every
// product's scene node resolved to whichever product voided the item last:
// earlier products showed another product's openings, and a product with no
// openings at all that shares the item showed someone else's (or the reverse,
// depending on walk order). Downstream, the shared `geometryExpressID` made
// Share build one buffer for all of them as well.
//
// The fixture's volumes are closed form (see the comment at the top of
// data/shared_voided_items.ifc), so each product is checked against its own
// expected volume and extent rather than against another load path.

import * as fs from 'fs'

import { beforeAll, beforeEach, describe, expect, test } from '@jest/globals'

import { ConwayGeometry } from '../../../dependencies/conway-geom'
import { IfcGeometryExtraction } from '../../ifc/ifc_geometry_extraction'
import IfcStepParser from '../../ifc/ifc_step_parser'
import ParsingBuffer from '../../parsing/parsing_buffer'
import { FlatMesh, IfcAPI } from './ifc_api'


const FIXTURE = 'data/shared_voided_items.ifc'

const SETTINGS = { COORDINATE_TO_ORIGIN: false, USE_FAST_BOOLS: true }

/** Interleaved position + normal, as GetVertexArray serves it. */
const FLOATS_PER_VERTEX = 6

/** Volume of each product, from the fixture's closed-form boxes. */
const EXPECTED_VOLUME: ReadonlyMap< number, number > = new Map( [
  [ 100, 2.0 ],
  [ 102, 1.6 ],
  [ 104, 2.4 ],
  [ 106, 2.2 ],
  [ 108, 2.4 ],
  [ 500, 2.0 ],
  [ 502, 1.2 ],
  [ 504, 4.4 ],
] )

/**
 * Each product's offset along y; its body spans y .. y + 0.2, and z 0 .. 3
 * (no coordination frame is applied, so these are source coordinates).
 */
const SOURCE_Y: ReadonlyMap< number, number > = new Map( [
  [ 100, 0 ],
  [ 102, 2 ],
  [ 104, 4 ],
  [ 106, 6 ],
  [ 108, 8 ],
  [ 500, 10 ],
  [ 502, 12 ],
  [ 504, 14 ],
] )

interface Placement {
  expressID: number
  geometryExpressID: number
  flatTransformation: number[]
}

interface Measure {
  volume: number
  min: number[]
  max: number[]
}

let api: IfcAPI
let conwayGeometry: ConwayGeometry
let buffer: Uint8Array

beforeAll( async () => {
  buffer = new Uint8Array( fs.readFileSync( FIXTURE ) )

  conwayGeometry = new ConwayGeometry()
  expect( await conwayGeometry.initialize() ).toBe( true )
}, 120000 )

// A fresh IfcAPI per load: a second deferred open on one IfcAPI reads
// placements back zeroed (conway#768), which is not what this tests.
beforeEach( async () => {
  api = new IfcAPI()
  await api.Init()
}, 120000 )


/**
 * Measure placed triangles into a product's running total.
 *
 * @param into The running totals.
 * @param expressID The product.
 * @param transform Its placement, column-major.
 * @param vertices Interleaved position + normal.
 * @param indices Triangle indices.
 */
function accumulate(
    into: Map< number, Measure >,
    expressID: number,
    transform: ArrayLike< number >,
    vertices: ArrayLike< number >,
    indices: ArrayLike< number > ) {

  let entry = into.get( expressID )

  if ( entry === void 0 ) {
    entry = {
      volume: 0,
      min: [ Infinity, Infinity, Infinity ],
      max: [ -Infinity, -Infinity, -Infinity ],
    }
    into.set( expressID, entry )
  }

  const world = ( index: number ) => transformPoint(
      transform,
      [
        vertices[ index * FLOATS_PER_VERTEX ],
        vertices[ index * FLOATS_PER_VERTEX + 1 ],
        vertices[ index * FLOATS_PER_VERTEX + 2 ],
      ] )

  for ( let at = 0; at + 2 < indices.length; at += 3 ) {

    const a = world( indices[ at ] )
    const b = world( indices[ at + 1 ] )
    const c = world( indices[ at + 2 ] )

    entry.volume +=
      ( a[ 0 ] * ( b[ 1 ] * c[ 2 ] - b[ 2 ] * c[ 1 ] ) -
        a[ 1 ] * ( b[ 0 ] * c[ 2 ] - b[ 2 ] * c[ 0 ] ) +
        a[ 2 ] * ( b[ 0 ] * c[ 1 ] - b[ 1 ] * c[ 0 ] ) ) / 6

    for ( const p of [ a, b, c ] ) {
      for ( let axis = 0; axis < 3; ++axis ) {
        entry.min[ axis ] = Math.min( entry.min[ axis ], p[ axis ] )
        entry.max[ axis ] = Math.max( entry.max[ axis ], p[ axis ] )
      }
    }
  }
}

/**
 * Collect a FlatMesh's placements.
 *
 * @param mesh The mesh the API streamed.
 * @param into Where to add them.
 */
function collect( mesh: FlatMesh, into: Placement[] ) {

  for ( let where = 0; where < mesh.geometries.size(); ++where ) {

    const placed = mesh.geometries.get( where )

    into.push( {
      expressID: mesh.expressID,
      geometryExpressID: placed.geometryExpressID,
      flatTransformation: [ ...placed.flatTransformation ],
    } )
  }
}

/**
 * Apply a column-major 4x4 to a point.
 *
 * @param m The transform.
 * @param p The point.
 * @return {number[]} The transformed point.
 */
function transformPoint( m: ArrayLike< number >, p: number[] ): number[] {
  return [
    m[ 0 ] * p[ 0 ] + m[ 4 ] * p[ 1 ] + m[ 8 ] * p[ 2 ] + m[ 12 ],
    m[ 1 ] * p[ 0 ] + m[ 5 ] * p[ 1 ] + m[ 9 ] * p[ 2 ] + m[ 13 ],
    m[ 2 ] * p[ 0 ] + m[ 6 ] * p[ 1 ] + m[ 10 ] * p[ 2 ] + m[ 14 ],
  ]
}

/**
 * Sum, per product, the enclosed volume (divergence theorem over the
 * placed triangles) and the world extent of every placement.
 *
 * @param on The API the model is open on.
 * @param modelID The open model.
 * @param placements Every placement the load emitted.
 * @return {Map<number, Measure>} Per product express ID.
 */
function measure( on: IfcAPI, modelID: number, placements: Placement[] ):
    Map< number, Measure > {

  const result = new Map< number, Measure >()

  for ( const placement of placements ) {

    const geometry = on.GetGeometry( modelID, placement.geometryExpressID )

    accumulate(
        result,
        placement.expressID,
        placement.flatTransformation,
        on.GetVertexArray( geometry.GetVertexData(), geometry.GetVertexDataSize() ),
        on.GetIndexArray( geometry.GetIndexData(), geometry.GetIndexDataSize() ) )
  }

  return result
}

/**
 * Fold one batch's measure of a product into the running total.
 *
 * @param into The running totals.
 * @param expressID The product.
 * @param m Its measure from one batch.
 */
function merge( into: Map< number, Measure >, expressID: number, m: Measure ) {

  const entry = into.get( expressID )

  if ( entry === void 0 ) {
    into.set( expressID, m )
    return
  }

  entry.volume += m.volume

  for ( let axis = 0; axis < 3; ++axis ) {
    entry.min[ axis ] = Math.min( entry.min[ axis ], m.min[ axis ] )
    entry.max[ axis ] = Math.max( entry.max[ axis ], m.max[ axis ] )
  }
}

/**
 * Pump a deferred open to the end, measuring each product inside the
 * callback (a streaming consumer's geometry is only promised for its
 * duration).
 *
 * @param on The API to open on.
 * @param shard Extract only this shard of the model, if given.
 * @return {Promise<object>} Per product, its measure and its sorted
 * geometry IDs.
 */
async function pumpDeferred( on: IfcAPI, shard?: { index: number, count: number } ) {

  const modelID = await on.OpenModelStreamed(
      buffer, { ...SETTINGS, DEFER_GEOMETRY: true, STREAMING_CONSUMER: true } )

  const measured = new Map< number, Measure >()
  const geometryIDs = new Map< number, number[] >()

  try {
    if ( shard !== void 0 ) {
      expect( on.SetGeometryShard( modelID, shard ) ).toBe( true )
    }

    for ( ; ; ) {

      const { extracted, remaining } = on.ExtractGeometryBatch(
          modelID, 2, ( mesh ) => {

            const placements: Placement[] = []

            collect( mesh, placements )

            for ( const placement of placements ) {
              geometryIDs.set( placement.expressID, [
                ...( geometryIDs.get( placement.expressID ) ?? [] ),
                placement.geometryExpressID,
              ].sort( ( a, b ) => a - b ) )
            }

            for ( const [ id, m ] of measure( on, modelID, placements ) ) {
              merge( measured, id, m )
            }
          } )

      if ( remaining === 0 && extracted === 0 ) {
        break
      }
    }
  } finally {
    on.CloseModel( modelID )
  }

  return { measured, geometryIDs }
}

/**
 * Every voided product's geometry is its own: a consumer that keys its
 * buffers on geometryExpressID (Share does) would otherwise draw one
 * product's cut for every product sharing the item.
 *
 * @param geometryIDs Per product, its geometry IDs.
 */
function expectOwnGeometry( geometryIDs: Map< number, number[] > ) {

  const voided = new Set( [ 100, 102, 106, 500, 502, 504 ] )
  const users = new Map< number, number >()

  for ( const ids of geometryIDs.values() ) {
    for ( const id of ids ) {
      users.set( id, ( users.get( id ) ?? 0 ) + 1 )
    }
  }

  for ( const [ product, ids ] of geometryIDs ) {
    if ( voided.has( product ) ) {
      for ( const id of ids ) {
        expect( users.get( id ) ).toBe( 1 )

        // Derived, so in the band above the file's express IDs...
        expect( id ).toBeGreaterThanOrEqual( 2 ** 31 )
      }

      // ...built from the product's express ID and its ordinal among the
      // product's results, so no two stores can give two results one ID.
      expect( ids ).toEqual(
          ids.map( ( _, ordinal ) => 2 ** 31 + ordinal * 2 ** 26 + product ) )
    }
  }

  // ...and every ID fits the Uint32Arrays consumers pack them into (Share's
  // engine-worker placement stream and GLB instance tables): a wider one is
  // truncated there and can collide with another.
  const all = [ ...users.keys() ]

  for ( const id of all ) {
    expect( Number.isInteger( id ) ).toBe( true )
    expect( id ).toBeLessThanOrEqual( 0xFFFFFFFF )
  }

  expect( [ ...Uint32Array.from( all ) ] ).toEqual( all )
}

/**
 * Check each product against the fixture's closed form.
 *
 * @param measured Per product.
 */
function expectClosedForm( measured: Map< number, Measure > ) {

  expect( [ ...measured.keys() ].sort( ( a, b ) => a - b ) )
      .toEqual( [ ...EXPECTED_VOLUME.keys() ] )

  // Compared as one object so a failure shows every product at once.
  const volumes = Object.fromEntries(
      [ ...measured ].map( ( [ id, m ] ) => [ id, Math.round( m.volume * 1000 ) / 1000 ] ) )
  const expected = Object.fromEntries( EXPECTED_VOLUME )

  expect( volumes ).toEqual( expected )

  for ( const [ expressID, m ] of measured ) {

    const y = SOURCE_Y.get( expressID )!

    expect( m.min[ 1 ] ).toBeCloseTo( y, 4 )
    expect( m.max[ 1 ] ).toBeCloseTo( y + 0.2, 4 )
    expect( m.min[ 2 ] ).toBeCloseTo( 0, 4 )
    expect( m.max[ 2 ] ).toBeCloseTo( 3, 4 )
    expect( m.min[ 0 ] ).toBeCloseTo( 0, 4 )
    // H's second placement of the map is 5 along x.
    expect( m.max[ 0 ] ).toBeCloseTo( expressID === 504 ? 9 : 4, 4 )
  }
}


describe( 'shared representation items voided per product (conway#825)', () => {

  test( 'classic load: each product renders with its own openings', () => {

    const modelID = api.OpenModel( buffer, SETTINGS )

    try {
      const placements: Placement[] = []

      api.StreamAllMeshes( modelID, ( mesh ) => collect( mesh, placements ) )

      expectClosedForm( measure( api, modelID, placements ) )

      const geometryIDs = new Map< number, number[] >()

      for ( const placement of placements ) {
        geometryIDs.set( placement.expressID,
            [ ...( geometryIDs.get( placement.expressID ) ?? [] ), placement.geometryExpressID ] )
      }

      expectOwnGeometry( geometryIDs )
    } finally {
      api.CloseModel( modelID )
    }
  }, 120000 )

  test( 'deferred load: each product renders with its own openings', async () => {

    const { measured } = await pumpDeferred( api )

    expectClosedForm( measured )
  }, 120000 )

  test( 'shards union to each product\'s own cut, under the same IDs', async () => {

    // SetGeometryShard workers each extract part of the model, with a
    // geometry store of their own, for the consumer to union. A derived
    // geometry ID has to mean the same cut in every one of them: numbered
    // in each store's allocation order, two shards handed different
    // products' cuts the same ID (codex on bldrs-ai/conway#884).
    const whole = await pumpDeferred( api )
    const voided = [ 100, 102, 106, 500, 502, 504 ]

    // Shards are dispatched by shared geometry (geometryDispatchKey), so the
    // direct walls go together and the mapped ones go together; their keys
    // differ by 60, so only a count that does not divide 60 splits the two
    // groups across shards, and only then can two stores' IDs collide.
    // Checked below, so a fixture edit cannot make this vacuous.
    let split = false

    for ( const count of [ 2, 7 ] ) {

      const union = new Map< number, Measure >()
      const unionIDs = new Map< number, number[] >()
      let shardsWithVoids = 0

      for ( let index = 0; index < count; ++index ) {

        const shardAPI = new IfcAPI()

        await shardAPI.Init()

        const shard = await pumpDeferred( shardAPI, { index, count } )

        for ( const [ id, m ] of shard.measured ) {
          merge( union, id, m )
        }

        for ( const [ id, ids ] of shard.geometryIDs ) {
          unionIDs.set( id, [ ...( unionIDs.get( id ) ?? [] ), ...ids ].sort( ( a, b ) => a - b ) )
        }

        if ( voided.some( ( id ) => shard.geometryIDs.has( id ) ) ) {
          ++shardsWithVoids
        }
      }

      split ||= shardsWithVoids > 1

      expectClosedForm( union )
      expect( unionIDs ).toEqual( whole.geometryIDs )
      expectOwnGeometry( unionIDs )
    }

    expect( split ).toBe( true )
  }, 240000 )
} )


describe( 'derived geometry IDs do not depend on extraction order (conway#825)', () => {

  test( 'two stores built over the file agree, whatever order they extract in', () => {

    // What a streamed preview's prefix-generation rebuild, or a shard
    // worker, amounts to: a geometry store built afresh over the same file,
    // reaching the products in another order.
    const idsByOwner = ( reverse: boolean ) => {

      const input = new ParsingBuffer( buffer )
      const parser = IfcStepParser.Instance
      const [ header ] = parser.parseHeader( input )
      const [ , model ] = parser.parseDataToModelForHeader( header, input )
      const extraction = new IfcGeometryExtraction( conwayGeometry, model! )

      extraction.prepareDemandExtraction()

      const products = [ ...EXPECTED_VOLUME.keys() ]

      if ( reverse ) {
        products.reverse()
      }

      for ( const expressID of products ) {
        expect( extraction.extractProductGeometryByLocalID(
            model!.resolveExpressID( expressID )! ) ).toBe( true )
      }

      const byOwner = new Map< number, number[] >()
      const scene = extraction.scene

      for ( let index = 0; index < scene.nodeCount; ++index ) {

        const node = scene.walkNode( index )

        if ( node === void 0 || node[ 1 ] === void 0 || node[ 3 ] === void 0 ) {
          continue
        }

        const owner = node[ 3 ].expressID!
        const geometryID = model!.geometry.expressIDOf( node[ 1 ].localID )!

        byOwner.set( owner, [ ...( byOwner.get( owner ) ?? [] ), geometryID ].sort( ( a, b ) => a - b ) )
      }

      return byOwner
    }

    const forward = idsByOwner( false )

    expect( forward.size ).toBe( EXPECTED_VOLUME.size )
    expect( idsByOwner( true ) ).toEqual( forward )
    expectOwnGeometry( forward )
  }, 120000 )
} )
