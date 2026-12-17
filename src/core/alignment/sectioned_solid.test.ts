/* eslint-disable no-magic-numbers */
// Lofting cross sections along a linear-reference curve (roadmap ifc-111,
// IfcSectionedSolidHorizontal), checked by closed forms: a prism's volume,
// Pappus's theorem on an arc, and the linear taper between two sections.
import { describe, expect, test } from '@jest/globals'

import { triangulatePolygon } from '../polygon_triangulation'
import {
  CantedCurve,
  CircleCurve,
  CurveSegment2,
  HorizontalCurve,
  LevelCurve,
  LineCurve,
  PolylineCurve,
} from './alignment_curves'
import { LoftMesh, loftSections, sampleDistances, sectionRotation } from './sectioned_solid'


/** Signed volume by the divergence theorem; positive when faces wind outward. */
function volume( mesh: LoftMesh ): number {

  const { points, indices } = mesh
  let total = 0

  for ( let i = 0; i < indices.length; i += 3 ) {
    const a = ( indices[ i ] - 1 ) * 3
    const b = ( indices[ i + 1 ] - 1 ) * 3
    const c = ( indices[ i + 2 ] - 1 ) * 3
    total += (
      ( points[ a ] * ( ( points[ b + 1 ] * points[ c + 2 ] ) - ( points[ b + 2 ] * points[ c + 1 ] ) ) ) -
      ( points[ a + 1 ] * ( ( points[ b ] * points[ c + 2 ] ) - ( points[ b + 2 ] * points[ c ] ) ) ) +
      ( points[ a + 2 ] * ( ( points[ b ] * points[ c + 1 ] ) - ( points[ b + 1 ] * points[ c ] ) ) ) ) / 6
  }

  return total
}

/** Every undirected edge used exactly twice. */
function isClosed( mesh: LoftMesh ): boolean {

  const uses = new Map< string, number >()
  const { indices } = mesh

  for ( let i = 0; i < indices.length; i += 3 ) {
    for ( let k = 0; k < 3; ++k ) {
      const a = indices[ i + k ]
      const b = indices[ i + ( ( k + 1 ) % 3 ) ]
      const key = a < b ? `${a},${b}` : `${b},${a}`
      uses.set( key, ( uses.get( key ) ?? 0 ) + 1 )
    }
  }

  return [ ...uses.values() ].every( ( count ) => count === 2 )
}

function bounds( mesh: LoftMesh ): [ number[], number[] ] {
  const min = [ Infinity, Infinity, Infinity ]
  const max = [ -Infinity, -Infinity, -Infinity ]
  for ( let i = 0; i < mesh.points.length; i += 3 ) {
    for ( let k = 0; k < 3; ++k ) {
      min[ k ] = Math.min( min[ k ], mesh.points[ i + k ] )
      max[ k ] = Math.max( max[ k ], mesh.points[ i + k ] )
    }
  }
  return [ min, max ]
}

const RECTANGLE: [ number, number ][] = [ [ -1, -1.5 ], [ 1, -1.5 ], [ 1, 1.5 ], [ -1, 1.5 ] ]

/** A loft that must succeed. */
function solid( mesh: LoftMesh | string ): LoftMesh {
  if ( typeof mesh === 'string' ) {
    throw new Error( mesh )
  }
  return mesh
}

/** Total triangle area. */
function area( mesh: LoftMesh ): number {
  const { points, indices } = mesh
  let total = 0
  for ( let i = 0; i < indices.length; i += 3 ) {
    const [ a, b, c ] = [ 0, 1, 2 ].map( ( k ) => ( indices[ i + k ] - 1 ) * 3 )
    const u = [ 0, 1, 2 ].map( ( k ) => points[ b + k ] - points[ a + k ] )
    const v = [ 0, 1, 2 ].map( ( k ) => points[ c + k ] - points[ a + k ] )
    total += Math.hypot(
        ( u[ 1 ] * v[ 2 ] ) - ( u[ 2 ] * v[ 1 ] ),
        ( u[ 2 ] * v[ 0 ] ) - ( u[ 0 ] * v[ 2 ] ),
        ( u[ 0 ] * v[ 1 ] ) - ( u[ 1 ] * v[ 0 ] ) ) / 2
  }
  return total
}


describe( 'Polygon triangulation', () => {

  test( 'a square with a square hole has the annulus\'s area', () => {

    const outer: [ number, number ][] = [ [ 0, 0 ], [ 4, 0 ], [ 4, 4 ], [ 0, 4 ] ]
    const hole: [ number, number ][] = [ [ 1, 1 ], [ 1, 3 ], [ 3, 3 ], [ 3, 1 ] ]
    const all = [ ...outer, ...hole ]
    const triangles = triangulatePolygon( outer, [ hole ] )
    let area = 0

    for ( let i = 0; i < triangles.length; i += 3 ) {
      const [ a, b, c ] = [ all[ triangles[ i ] ], all[ triangles[ i + 1 ] ], all[ triangles[ i + 2 ] ] ]
      const twice = ( ( b[ 0 ] - a[ 0 ] ) * ( c[ 1 ] - a[ 1 ] ) ) - ( ( b[ 1 ] - a[ 1 ] ) * ( c[ 0 ] - a[ 0 ] ) )
      expect( twice ).toBeGreaterThan( 0 )
      area += twice / 2
    }

    expect( area ).toBeCloseTo( 12, 12 )
  } )

  test( 'a concave outline (an L) is covered once', () => {

    const outline: [ number, number ][] = [ [ 0, 0 ], [ 3, 0 ], [ 3, 1 ], [ 1, 1 ], [ 1, 3 ], [ 0, 3 ] ]
    const triangles = triangulatePolygon( outline )
    let area = 0

    for ( let i = 0; i < triangles.length; i += 3 ) {
      const [ a, b, c ] = [ outline[ triangles[ i ] ], outline[ triangles[ i + 1 ] ], outline[ triangles[ i + 2 ] ] ]
      area += ( ( ( b[ 0 ] - a[ 0 ] ) * ( c[ 1 ] - a[ 1 ] ) ) - ( ( b[ 1 ] - a[ 1 ] ) * ( c[ 0 ] - a[ 0 ] ) ) ) / 2
    }

    expect( triangles.length ).toBe( 12 )
    expect( area ).toBeCloseTo( 5, 12 )
  } )
} )


describe( 'Loft', () => {

  test( 'a constant rectangle along a straight is a closed prism of the exact volume', () => {

    // web-ifc's sectioned-solid fixture: 2 × 3 along a 10 m polyline.
    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 10, 0, 0 ] ] )
    const mesh = loftSections( curve, [
      { distance: 0, loops: [ RECTANGLE ] },
      { distance: 10, loops: [ RECTANGLE ] },
    ] )

    if ( typeof mesh === 'string' ) {
      throw new Error( mesh )
    }

    expect( isClosed( mesh ) ).toBe( true )
    expect( volume( mesh ) ).toBeCloseTo( 60, 10 )

    // Profile X is the curve's left (+Y here), profile Y is up.
    const [ min, max ] = bounds( mesh )
    expect( min ).toEqual( [ 0, -1, -1.5 ] )
    expect( max ).toEqual( [ 10, 1, 1.5 ] )
  } )

  test( 'two different sections taper linearly (the frustum volume)', () => {

    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 12, 0, 0 ] ] )
    const square = ( half: number ): [ number, number ][] =>
      [ [ -half, -half ], [ half, -half ], [ half, half ], [ -half, half ] ]
    const mesh = loftSections( curve, [
      { distance: 2, loops: [ square( 1 ) ] },
      { distance: 8, loops: [ square( 2 ) ] },
    ] )

    if ( typeof mesh === 'string' ) {
      throw new Error( mesh )
    }

    // Square frustum: h/3 (A1 + A2 + √(A1A2)) = 6/3 (4 + 16 + 8).
    expect( volume( mesh ) ).toBeCloseTo( 56, 10 )
    expect( bounds( mesh )[ 0 ][ 0 ] ).toBe( 2 )
    expect( bounds( mesh )[ 1 ][ 0 ] ).toBe( 8 )
  } )

  test( 'each end cap is triangulated from its own section (codex on conway#872)', () => {

    // A convex square whose last section dents its first vertex in to
    // (3, 3). Reusing the start cap's diagonals on that end folds a
    // triangle over (signed areas -4 and 8, summing to the right 4 but
    // covering the wrong region); the end cap must be the dented quad's
    // own triangulation: area 4, every triangle facing +tangent.
    const square: [ number, number ][] = [ [ 0, 0 ], [ 4, 0 ], [ 4, 4 ], [ 0, 4 ] ]
    const dented: [ number, number ][] = [ [ 3, 3 ], [ 4, 0 ], [ 4, 4 ], [ 0, 4 ] ]
    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 10, 0, 0 ] ] )
    const mesh = loftSections( curve, [
      { distance: 0, loops: [ square ] },
      { distance: 10, loops: [ dented ] },
    ] )

    if ( typeof mesh === 'string' ) {
      throw new Error( mesh )
    }

    // Along +X the section's (lateral, up) is world (y, z), so an end-cap
    // triangle facing +X has a positive signed area in (y, z).
    const { points, indices } = mesh
    const capAreas: number[] = []

    for ( let i = 0; i < indices.length; i += 3 ) {
      const [ a, b, c ] = [ 0, 1, 2 ].map( ( k ) => ( indices[ i + k ] - 1 ) * 3 )
      if ( points[ a ] !== 10 || points[ b ] !== 10 || points[ c ] !== 10 ) {
        continue
      }
      capAreas.push( ( ( ( points[ b + 1 ] - points[ a + 1 ] ) * ( points[ c + 2 ] - points[ a + 2 ] ) ) -
        ( ( points[ b + 2 ] - points[ a + 2 ] ) * ( points[ c + 1 ] - points[ a + 1 ] ) ) ) / 2 )
    }

    expect( capAreas.length ).toBe( 2 )
    expect( capAreas.every( ( area ) => area > 0 ) ).toBe( true )
    expect( capAreas.reduce( ( sum, area ) => sum + area, 0 ) ).toBeCloseTo( 4, 12 )
    expect( isClosed( mesh ) ).toBe( true )
  } )

  test( 'a rectangle along an arc has Pappus\'s volume', () => {

    // A quarter circle of R = 50, swept profile 2 wide (lateral) × 3 high.
    // Pappus: V = A · (centroid path) = 6 · R · π/2, for an exact arc; the
    // chorded loft is within the sagitta of it.
    const radius = 50
    const arc = new CurveSegment2(
        { x: 0, y: 0, dx: 1, dy: 0 }, 0, ( radius * Math.PI ) / 2,
        new CircleCurve( { x: 0, y: 0, dx: 1, dy: 0 }, radius ) )
    const curve = new LevelCurve( new HorizontalCurve( [ arc ] ) )
    const mesh = loftSections( curve, [
      { distance: 0, loops: [ RECTANGLE ] },
      { distance: ( radius * Math.PI ) / 2, loops: [ RECTANGLE ] },
    ] )

    if ( typeof mesh === 'string' ) {
      throw new Error( mesh )
    }

    expect( isClosed( mesh ) ).toBe( true )

    const exact = 6 * radius * ( Math.PI / 2 )
    expect( Math.abs( volume( mesh ) - exact ) / exact ).toBeLessThan( 2e-4 )
  } )

  test( 'offsets and a RefDirection rotate and move the section', () => {

    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 10, 0, 0 ] ] )
    const frame = curve.frameAt( 0 )

    // Axis along the tangent's left, so profile Y lies along −Y... instead,
    // a profile turned a quarter about the tangent: Axis = lateral.
    const rotation = sectionRotation( frame, frame.lateral, void 0 )
    const mesh = loftSections( curve, [
      { distance: 0, loops: [ RECTANGLE ], rotation, offsetLateral: 5, offsetVertical: 1 },
      { distance: 10, loops: [ RECTANGLE ], rotation, offsetLateral: 5, offsetVertical: 1 },
    ] )

    if ( typeof mesh === 'string' ) {
      throw new Error( mesh )
    }

    // Profile Y (±1.5) now runs along the left, profile X (±1) along −up.
    const [ min, max ] = bounds( mesh )
    expect( min[ 1 ] ).toBeCloseTo( 3.5, 12 )
    expect( max[ 1 ] ).toBeCloseTo( 6.5, 12 )
    expect( min[ 2 ] ).toBeCloseTo( 0, 12 )
    expect( max[ 2 ] ).toBeCloseTo( 2, 12 )
    expect( volume( mesh ) ).toBeCloseTo( 60, 10 )
  } )

  test( 'mismatched loops are refused with a reason', () => {

    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 10, 0, 0 ] ] )
    const result = loftSections( curve, [
      { distance: 0, loops: [ RECTANGLE ] },
      { distance: 10, loops: [ RECTANGLE.slice( 0, 3 ) ] },
    ] )

    expect( typeof result ).toBe( 'string' )
  } )

  test( 'a section written the other way round is lofted as the same prism, not a twist', () => {

    // The second rectangle clockwise, from another corner: reversed and
    // started at the corner nearest the first's.
    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 10, 0, 0 ] ] )
    const clockwise = [ RECTANGLE[ 2 ], RECTANGLE[ 1 ], RECTANGLE[ 0 ], RECTANGLE[ 3 ] ]
    const mesh = solid( loftSections( curve, [
      { distance: 0, loops: [ RECTANGLE ] },
      { distance: 10, loops: [ clockwise ] },
    ] ) )

    expect( isClosed( mesh ) ).toBe( true )
    expect( volume( mesh ) ).toBeCloseTo( 60, 10 )
  } )

  test( 'a section wound like a re-aligned neighbour keeps its pairing (CCW, CW, CW)', () => {

    // The second and third are the same clockwise list: the third pairs
    // with the second index for index, so it takes the second's new start.
    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 20, 0, 0 ] ] )
    const clockwise = [ RECTANGLE[ 2 ], RECTANGLE[ 1 ], RECTANGLE[ 0 ], RECTANGLE[ 3 ] ]
    const mesh = solid( loftSections( curve, [
      { distance: 0, loops: [ RECTANGLE ] },
      { distance: 10, loops: [ clockwise ] },
      { distance: 20, loops: [ clockwise ] },
    ] ) )

    expect( isClosed( mesh ) ).toBe( true )
    expect( volume( mesh ) ).toBeCloseTo( 120, 10 )
  } )

  test( 'tagged sections with different point counts pair by tag (a frustum)', () => {

    // A 2 × 2 square to a 4 × 4 one over 10 m; the second has an untagged
    // point half way along an edge, which pairs with the same fraction of
    // the first's edge. Frustum: h/3 (A1 + A2 + √(A1 A2)).
    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 10, 0, 0 ] ] )
    const square = ( half: number ): [ number, number ][] =>
      [ [ -half, -half ], [ half, -half ], [ half, half ], [ -half, half ] ]
    const corners = [ 'a', 'b', 'c', 'd' ]
    const big = square( 2 )
    const mesh = solid( loftSections( curve, [
      { distance: 0, loops: [ square( 1 ) ], tags: [ corners ] },
      { distance: 10, loops: [ [ big[ 0 ], [ 0, -2 ], ...big.slice( 1 ) ] ],
        tags: [ [ 'a', void 0, 'b', 'c', 'd' ] ] },
    ] ) )

    expect( volume( mesh ) ).toBeCloseTo( ( 10 / 3 ) * ( 4 + 16 + 8 ), 9 )

    const [ min, max ] = bounds( mesh )
    expect( min ).toEqual( [ 0, -2, -2 ] )
    expect( max ).toEqual( [ 10, 2, 2 ] )
  } )

  test( 'a tag starts the match, wherever each section starts its list', () => {

    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 10, 0, 0 ] ] )
    const shifted = [ ...RECTANGLE.slice( 2 ), ...RECTANGLE.slice( 0, 2 ) ]
    const mesh = solid( loftSections( curve, [
      { distance: 0, loops: [ RECTANGLE ], tags: [ [ 'a', 'b', 'c', 'd' ] ] },
      { distance: 10, loops: [ shifted ], tags: [ [ 'c', 'd', 'a', 'b' ] ] },
    ] ) )

    expect( volume( mesh ) ).toBeCloseTo( 60, 10 )
  } )

  test( 'tags in a different order round the loop are refused', () => {

    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 10, 0, 0 ] ] )
    const result = loftSections( curve, [
      { distance: 0, loops: [ RECTANGLE ], tags: [ [ 'a', 'b', 'c', 'd' ] ] },
      { distance: 10, loops: [ RECTANGLE ], tags: [ [ 'a', 'c', 'b', 'd' ] ] },
    ] )

    expect( result ).toMatch( /different order/ )
  } )

  test( 'open sections loft to the surface between them, with no caps', () => {

    // A 10 m wide strip rising 1 m over 10 m: a parallelogram of
    // |(0, 10, 0) × (10, 0, 1)| = √10100. The first section has a centre
    // point the second lacks (a branching string line), tagged at the ends.
    const curve = new PolylineCurve( [ [ 0, 0, 0 ], [ 10, 0, 0 ] ] )
    const mesh = solid( loftSections( curve, [
      { distance: 0, loops: [ [ [ -5, 0 ], [ 0, 0 ], [ 5, 0 ] ] ], tags: [ [ 'L', 'C', 'R' ] ] },
      { distance: 10, loops: [ [ [ -5, 1 ], [ 5, 1 ] ] ], tags: [ [ 'L', 'R' ] ] },
    ], void 0, { open: true } ) )

    expect( area( mesh ) ).toBeCloseTo( Math.sqrt( 10100 ), 9 )

    const [ min, max ] = bounds( mesh )
    expect( min ).toEqual( [ 0, -5, 0 ] )
    expect( max ).toEqual( [ 10, 5, 1 ] )
  } )

  test( 'sampling keeps the turn per step within tolerance', () => {

    const radius = 100
    const arc = new CurveSegment2(
        { x: 0, y: 0, dx: 1, dy: 0 }, 0, radius * Math.PI,
        new CircleCurve( { x: 0, y: 0, dx: 1, dy: 0 }, radius ) )
    const distances = sampleDistances(
        new LevelCurve( new HorizontalCurve( [ arc ] ) ), 0, radius * Math.PI, [ 33.3 ] )

    expect( distances[ 0 ] ).toBe( 0 )
    expect( distances[ distances.length - 1 ] ).toBeCloseTo( radius * Math.PI, 12 )
    expect( distances ).toContain( 33.3 )

    for ( let i = 1; i < distances.length; ++i ) {
      expect( ( distances[ i ] - distances[ i - 1 ] ) / radius ).toBeLessThanOrEqual( Math.PI / 180 * 2 + 1e-9 )
    }
  } )

  test( 'a canted curve\'s elevation is sampled to 1 mm of its ramp, though the frame barely turns', () => {

    // A straight with a 100 m cosine transition from elevation 0 to 0.1 m
    // and roll 0 to 0.01: the tangent never turns, `up` by 0.6°.
    const straight = new LevelCurve( new HorizontalCurve( [ new CurveSegment2(
        { x: 0, y: 0, dx: 1, dy: 0 }, 0, 100, new LineCurve( 0, 0, 1, 0 ) ) ] ) )
    const cosine = ( s: number ) => 0.5 * ( 1 - Math.cos( Math.PI * s / 100 ) )
    const canted = new CantedCurve( straight, [ {
      startDistance: 0, endDistance: 100, startElevation: 0, endElevation: 0.1,
      startRoll: 0, endRoll: 0.01, shape: cosine,
    } ] )
    const distances = sampleDistances( canted, 0, 100 )

    // The straight alone needs no samples between its ends.
    expect( sampleDistances( straight, 0, 100 ) ).toEqual( [ 0, 100 ] )
    expect( distances.length ).toBeGreaterThan( 2 )

    for ( let i = 1; i < distances.length; ++i ) {
      const [ a, b ] = [ distances[ i - 1 ], distances[ i ] ]
      for ( const t of [ 0.25, 0.5, 0.75 ] ) {
        const d = a + ( ( b - a ) * t )
        const ramp = ( 0.1 * cosine( a ) ) + ( ( 0.1 * ( cosine( b ) - cosine( a ) ) ) * t )
        expect( Math.abs( ( 0.1 * cosine( d ) ) - ramp ) ).toBeLessThanOrEqual( 1e-3 )
      }
    }
  } )
} )
