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
let buffer: Uint8Array

beforeAll( () => {
  buffer = new Uint8Array( fs.readFileSync( FIXTURE ) )
} )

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
 * @param modelID The open model.
 * @param placements Every placement the load emitted.
 * @return {Map<number, Measure>} Per product express ID.
 */
function measure( modelID: number, placements: Placement[] ):
    Map< number, Measure > {

  const result = new Map< number, Measure >()

  for ( const placement of placements ) {

    const geometry = api.GetGeometry( modelID, placement.geometryExpressID )

    accumulate(
        result,
        placement.expressID,
        placement.flatTransformation,
        api.GetVertexArray( geometry.GetVertexData(), geometry.GetVertexDataSize() ),
        api.GetIndexArray( geometry.GetIndexData(), geometry.GetIndexDataSize() ) )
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

      expectClosedForm( measure( modelID, placements ) )

      // A voided placement's geometry is its own: a consumer that keys its
      // buffers on geometryExpressID (Share does) would otherwise draw one
      // product's cut for every product sharing the item.
      const voided = new Set( [ 100, 102, 106, 500, 502, 504 ] )
      const users = new Map< number, number >()

      for ( const placement of placements ) {
        users.set(
            placement.geometryExpressID,
            ( users.get( placement.geometryExpressID ) ?? 0 ) + 1 )
      }

      for ( const placement of placements ) {
        if ( voided.has( placement.expressID ) ) {
          expect( users.get( placement.geometryExpressID ) ).toBe( 1 )
        }
      }
    } finally {
      api.CloseModel( modelID )
    }
  }, 120000 )

  test( 'deferred load: each product renders with its own openings', async () => {

    const modelID = await api.OpenModelStreamed(
        buffer, { ...SETTINGS, DEFER_GEOMETRY: true, STREAMING_CONSUMER: true } )

    try {
      const measured = new Map< number, Measure >()

      for ( ; ; ) {

        // A streaming consumer's geometry is only promised for the duration
        // of the callback, so each batch is measured inside it.
        const { extracted, remaining } = api.ExtractGeometryBatch(
            modelID, 2, ( mesh ) => {

              const placements: Placement[] = []

              collect( mesh, placements )

              for ( const [ id, m ] of measure( modelID, placements ) ) {
                merge( measured, id, m )
              }
            } )

        if ( remaining === 0 && extracted === 0 ) {
          break
        }
      }

      expectClosedForm( measured )
    } finally {
      api.CloseModel( modelID )
    }
  }, 120000 )
} )
