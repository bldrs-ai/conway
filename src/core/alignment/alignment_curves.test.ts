/* eslint-disable no-magic-numbers */
// Alignment curve maths (roadmap ifc-111) against closed forms: Fresnel
// integrals for clothoids, circle chords, and the parabola of a vertical
// curve. Not against web-ifc: its alignment code has open bugs (#2463, an
// ovoid clothoid up to 30 m off; #2464, a vertical curve on a straight).
import { describe, expect, test } from '@jest/globals'

import {
  CantedCurve,
  CircleCurve,
  CurveSegment2,
  GradientCurve,
  HorizontalCurve,
  LineCurve,
  PolylineCurve,
  PolynomialCurve,
  SpiralCurve,
  axis2PlacementLinearMatrix,
  cantShape,
  cosineSpiralFunctions,
  pointByDistance,
  polynomialSpiralFunctions,
  sineSpiralFunctions,
} from './alignment_curves'


const ORIGIN = { x: 0, y: 0, dx: 1, dy: 0 }

/**
 * Fresnel integrals C(z) = ∫₀ᶻ cos(πt²/2) dt and S(z) = ∫₀ᶻ sin(πt²/2) dt
 * by their power series, independent of the code under test. Converges to
 * double precision for the |z| < 2 used here.
 */
function fresnel( z: number ): [ number, number ] {

  let c = 0
  let s = 0
  const half = Math.PI / 2

  for ( let n = 0; n < 30; ++n ) {

    let factorial2n = 1
    for ( let k = 2; k <= 2 * n; ++k ) {
      factorial2n *= k
    }

    const sign = n % 2 === 0 ? 1 : -1

    c += ( sign * Math.pow( half, 2 * n ) * Math.pow( z, ( 4 * n ) + 1 ) ) /
      ( factorial2n * ( ( 4 * n ) + 1 ) )
    s += ( sign * Math.pow( half, ( 2 * n ) + 1 ) * Math.pow( z, ( 4 * n ) + 3 ) ) /
      ( factorial2n * ( ( 2 * n ) + 1 ) * ( ( 4 * n ) + 3 ) )
  }

  return [ c, s ]
}

/**
 * The clothoid with constant A from its inflection point (ADD2 IfcClothoid:
 * λ(u) = A√π (C(u), S(u)) for A > 0, arc length s = A√π u).
 */
function clothoidPoint( a: number, s: number ): [ number, number ] {

  const scale = Math.abs( a ) * Math.sqrt( Math.PI )
  const [ c, sn ] = fresnel( s / scale )

  return [ scale * c, Math.sign( a ) * scale * sn ]
}

/** ∫₀ᵗ (cos θ, sin θ) by composite Simpson with many steps: an independent integrator. */
function simpson( heading: ( t: number ) => number, t: number, steps = 20000 ): [ number, number ] {

  const h = t / steps
  let x = 0
  let y = 0

  for ( let i = 0; i <= steps; ++i ) {
    const w = i === 0 || i === steps ? 1 : ( i % 2 === 1 ? 4 : 2 )
    const theta = heading( i * h )
    x += w * Math.cos( theta )
    y += w * Math.sin( theta )
  }

  return [ ( x * h ) / 3, ( y * h ) / 3 ]
}

function clothoid( a: number, position = ORIGIN ): SpiralCurve {
  const [ heading, curvature ] = polynomialSpiralFunctions( [ void 0, a ] )
  return new SpiralCurve( 'clothoid', position, heading, curvature )
}


describe( 'Clothoid', () => {

  test( 'from its inflection point matches the Fresnel integrals', () => {

    // A = √(RL): R = 1000 at L = 250.
    const a = Math.sqrt( 1000 * 250 )
    const curve = clothoid( a )

    for ( const s of [ 10, 125, 250 ] ) {
      const frame = curve.frameAt( s )
      const [ x, y ] = clothoidPoint( a, s )
      expect( frame.x ).toBeCloseTo( x, 9 )
      expect( frame.y ).toBeCloseTo( y, 9 )
      // θ = s²/(2A²)
      expect( Math.atan2( frame.ty, frame.tx ) ).toBeCloseTo( ( s * s ) / ( 2 * a * a ), 12 )
    }
  } )

  test( 'a negative constant turns right, mirrored', () => {

    const a = -273.861278752584
    const left = clothoid( -a ).frameAt( 150 )
    const right = clothoid( a ).frameAt( 150 )

    expect( right.x ).toBeCloseTo( left.x, 10 )
    expect( right.y ).toBeCloseTo( -left.y, 10 )
    // R = A²/L = 500 at L = 150, so θ = L/(2R) = 0.15 to the right.
    expect( Math.atan2( right.ty, right.tx ) ).toBeCloseTo( -0.15, 12 )
  } )

  test( 'an ovoid segment between two radii (web-ifc #2463) is the Fresnel difference', () => {

    // R 1000 → R 500 over L = 250: 1/R grows by L/A², so A² = 250 · 1000 and
    // the segment runs from s = A²/1000 = 250 to s = A²/500 = 500.
    const a = Math.sqrt( 250 * 1000 )
    const start = 250
    const length = 250
    const placement = { x: 100, y: 50, dx: Math.cos( 0.3 ), dy: Math.sin( 0.3 ) }
    const segment = new CurveSegment2( placement, start, length, clothoid( a ) )

    // Closed form: the parent's points relative to its start point, rotated
    // so the start tangent (heading θ(250)) lies along the placement.
    const theta0 = ( start * start ) / ( 2 * a * a )
    const [ x0, y0 ] = clothoidPoint( a, start )
    const [ x1, y1 ] = clothoidPoint( a, start + length )
    const rotate = 0.3 - theta0
    const dx = x1 - x0
    const dy = y1 - y0
    const endX = 100 + ( Math.cos( rotate ) * dx ) - ( Math.sin( rotate ) * dy )
    const endY = 50 + ( Math.sin( rotate ) * dx ) + ( Math.cos( rotate ) * dy )

    const begin = segment.frameAt( 0 )
    const end = segment.frameAt( length )

    expect( begin.x ).toBeCloseTo( 100, 12 )
    expect( begin.y ).toBeCloseTo( 50, 12 )
    expect( end.x ).toBeCloseTo( endX, 8 )
    expect( end.y ).toBeCloseTo( endY, 8 )

    // The heading turns by θ(500) − θ(250) = (500² − 250²)/(2A²) = 0.375.
    expect( Math.atan2( end.ty, end.tx ) ).toBeCloseTo( 0.3 + 0.375, 12 )

    // Curvature runs 1/1000 → 1/500, read off the frames by finite differences.
    const h = 1e-3
    const curvatureAt = ( s: number ) => {
      const a0 = segment.frameAt( s - h )
      const a1 = segment.frameAt( s + h )
      return ( Math.atan2( a1.ty, a1.tx ) - Math.atan2( a0.ty, a0.tx ) ) / ( 2 * h )
    }
    expect( curvatureAt( h ) ).toBeCloseTo( 1 / 1000, 7 )
    expect( curvatureAt( length - h ) ).toBeCloseTo( 1 / 500, 7 )
  } )

  test( 'evaluated out of order gives the same points', () => {

    const curve = clothoid( 300 )
    const forward = [ 10, 50, 120, 200 ].map( ( s ) => curve.frameAt( s ) )
    const fresh = clothoid( 300 )
    const backward = [ 200, 120, 50, 10 ].map( ( s ) => fresh.frameAt( s ) ).reverse()

    forward.forEach( ( frame, index ) => {
      expect( frame.x ).toBeCloseTo( backward[ index ].x, 10 )
      expect( frame.y ).toBeCloseTo( backward[ index ].y, 10 )
    } )
  } )
} )


describe( 'Circle and line segments', () => {

  test( 'a clockwise arc (negative SegmentLength) lands on its chord', () => {

    // R = 500, 400 m clockwise from a placement heading along +X.
    const circle = new CircleCurve( { x: 7, y: -3, dx: 0, dy: 1 }, 500 )
    const segment = new CurveSegment2( { x: 10, y: 20, dx: 1, dy: 0 }, 0, -400, circle )
    const end = segment.frameAt( 400 )
    const angle = 400 / 500

    expect( end.x ).toBeCloseTo( 10 + ( 500 * Math.sin( angle ) ), 9 )
    expect( end.y ).toBeCloseTo( 20 - ( 500 * ( 1 - Math.cos( angle ) ) ), 9 )
    expect( Math.atan2( end.ty, end.tx ) ).toBeCloseTo( -angle, 12 )
  } )

  test( 'a line ignores its vector magnitude for a length measure', () => {

    const line = new LineCurve( 0, 0, 3, 4 )
    const segment = new CurveSegment2( { x: 1, y: 1, dx: 0, dy: 1 }, 2, 10, line )
    const end = segment.frameAt( 10 )

    expect( end.x ).toBeCloseTo( 1, 12 )
    expect( end.y ).toBeCloseTo( 11, 12 )
  } )

  test( 'a composite of line, clothoid and arc is continuous', () => {

    // Line 400, clothoid to R = −500 over 150, arc of R 500 to the right.
    const a = -Math.sqrt( 500 * 150 )
    const line = new CurveSegment2( ORIGIN, 0, 400, new LineCurve( 0, 0, 1, 0 ) )
    const spiral = new CurveSegment2( { x: 400, y: 0, dx: 1, dy: 0 }, 0, 150, clothoid( a ) )
    const spiralEnd = spiral.frameAt( 150 )

    // The arc's placement is wherever the spiral ends, as an exporter writes it.
    const arc = new CurveSegment2(
        { x: spiralEnd.x, y: spiralEnd.y, dx: spiralEnd.tx, dy: spiralEnd.ty },
        0, -400, new CircleCurve( ORIGIN, 500 ) )
    const curve = new HorizontalCurve( [ line, spiral, arc ] )

    expect( curve.length ).toBeCloseTo( 950, 12 )

    // Fresnel endpoint of the spiral, then the arc's chord from there.
    const [ sx, sy ] = clothoidPoint( a, 150 )
    expect( spiralEnd.x ).toBeCloseTo( 400 + sx, 9 )
    expect( spiralEnd.y ).toBeCloseTo( sy, 9 )

    for ( const d of [ 400, 550 ] ) {
      const before = curve.frameAt( d - 1e-9 )
      const after = curve.frameAt( d + 1e-9 )
      expect( after.x ).toBeCloseTo( before.x, 6 )
      expect( after.y ).toBeCloseTo( before.y, 6 )
      expect( after.tx ).toBeCloseTo( before.tx, 6 )
    }

    const end = curve.frameAt( 950 )
    const heading0 = -0.15
    const turn = 400 / 500
    // Arc from heading −0.15 turning right by 0.8 rad on R = 500.
    const cx = spiralEnd.x + ( 500 * Math.sin( heading0 ) )
    const cy = spiralEnd.y - ( 500 * Math.cos( heading0 ) )
    expect( end.x ).toBeCloseTo( cx - ( 500 * Math.sin( heading0 - turn ) ), 7 )
    expect( end.y ).toBeCloseTo( cy + ( 500 * Math.cos( heading0 - turn ) ), 7 )
  } )
} )


describe( 'Polynomial and trigonometric spirals', () => {

  test( 'a constant-term-only polynomial spiral is a circle', () => {

    const [ heading, curvature ] = polynomialSpiralFunctions( [ 200, void 0, void 0 ] )
    const spiral = new SpiralCurve( 'second', ORIGIN, heading, curvature )
    const frame = spiral.frameAt( 100 )

    expect( frame.x ).toBeCloseTo( 200 * Math.sin( 0.5 ), 10 )
    expect( frame.y ).toBeCloseTo( 200 * ( 1 - Math.cos( 0.5 ) ), 10 )
  } )

  test( 'the seventh-order terms follow the specification\'s θ(t)', () => {

    // θ = A1 t²/(2|A1|³) + t³/(3A2³) + A3 t⁴/(4|A3|⁵) + t⁸… (ADD2 figure).
    const terms = [ 1000, 300, -400, 250, void 0, void 0, void 0, 700 ]
    const [ heading, curvature ] = polynomialSpiralFunctions( terms )
    const expected = ( t: number ) =>
      ( t / 1000 ) +
      ( ( 300 * t * t ) / ( 2 * Math.pow( 300, 3 ) ) ) +
      ( Math.pow( t, 3 ) / ( 3 * Math.pow( -400, 3 ) ) ) +
      ( ( 250 * Math.pow( t, 4 ) ) / ( 4 * Math.pow( 250, 5 ) ) ) +
      ( ( 700 * Math.pow( t, 8 ) ) / ( 8 * Math.pow( 700, 9 ) ) )

    for ( const t of [ 0, 20, 80 ] ) {
      expect( heading( t ) ).toBeCloseTo( expected( t ), 14 )
      const h = 1e-4
      expect( curvature( t ) ).toBeCloseTo( ( expected( t + h ) - expected( t - h ) ) / ( 2 * h ), 9 )
    }

    const spiral = new SpiralCurve( 'seventh', ORIGIN, heading, curvature )
    const [ x, y ] = simpson( expected, 80 )
    const frame = spiral.frameAt( 80 )
    expect( frame.x ).toBeCloseTo( x, 9 )
    expect( frame.y ).toBeCloseTo( y, 9 )
  } )

  test( 'a cosine spiral without a constant term returns to its start heading', () => {

    // κ = cos(πs/L)/A1: from 1/A1 to −1/A1, θ(L) = 0.
    const length = 120
    const [ heading, curvature ] = cosineSpiralFunctions( 400, void 0, length )
    const spiral = new SpiralCurve( 'cosine', ORIGIN, heading, curvature )

    expect( curvature( 0 ) ).toBeCloseTo( 1 / 400, 15 )
    expect( curvature( length ) ).toBeCloseTo( -1 / 400, 15 )
    expect( heading( length ) ).toBeCloseTo( 0, 14 )

    const [ x, y ] = simpson( heading, length )
    const frame = spiral.frameAt( length )
    expect( frame.x ).toBeCloseTo( x, 9 )
    expect( frame.y ).toBeCloseTo( y, 9 )
  } )

  test( 'a sine spiral\'s curvature is its heading\'s derivative', () => {

    const length = 100
    const [ heading, curvature ] = sineSpiralFunctions( 900, 300, 2000, length )

    for ( const s of [ 0, 25, 60, 100 ] ) {
      const h = 1e-4
      expect( curvature( s ) ).toBeCloseTo( ( heading( s + h ) - heading( s - h ) ) / ( 2 * h ), 9 )
    }

    // A sine spiral from a straight (no constant term) to the linear term's
    // curvature: κ(0) = 0 and κ(L) = L/A1², as a clothoid would reach.
    const [ , fromStraight ] = sineSpiralFunctions( 900, 300, void 0, length )
    expect( fromStraight( 0 ) ).toBeCloseTo( 0, 15 )
    expect( fromStraight( length ) ).toBeCloseTo( length / ( 300 * 300 ), 15 )
  } )
} )


describe( 'Polynomial curve', () => {

  test( 'a cubic parabola is evaluated by arc length', () => {

    // y = x³/(6RL), the cubic parabola transition, R = 300, L = 80.
    const c = 1 / ( 6 * 300 * 80 )
    const curve = new PolynomialCurve( ORIGIN, [ 0, 1 ], [ 0, 0, 0, c ] )

    // Arc length to x = 80 by Simpson on √(1 + y'²).
    const steps = 20000
    const hx = 80 / steps
    let s = 0
    for ( let i = 0; i <= steps; ++i ) {
      const x = i * hx
      const w = i === 0 || i === steps ? 1 : ( i % 2 === 1 ? 4 : 2 )
      s += w * Math.sqrt( 1 + Math.pow( 3 * c * x * x, 2 ) )
    }
    s *= hx / 3

    const frame = curve.frameAt( s )
    expect( frame.x ).toBeCloseTo( 80, 8 )
    expect( frame.y ).toBeCloseTo( c * Math.pow( 80, 3 ), 10 )
  } )
} )


describe( 'Gradient curve', () => {

  /** Horizontal: a straight line along +X, 1000 long. */
  function straight(): HorizontalCurve {
    return new HorizontalCurve(
        [ new CurveSegment2( ORIGIN, 0, 1000, new LineCurve( 0, 0, 1, 0 ) ) ] )
  }

  test( 'a parabolic vertical curve on a straight (web-ifc #2464) has the parabola\'s elevation', () => {

    // Grade −1% to +2% over 200 m starting at x = 300, elevation 50 there:
    // z(x) = 50 + g0 (x − 300) + (g1 − g0)(x − 300)²/(2L).
    const g0 = -0.01
    const g1 = 0.02
    const length = 200
    const k = ( g1 - g0 ) / ( 2 * length )

    // A parabola as ADD2 writes one: IfcPolynomialCurve in (distance, z)
    // with its placement at the segment start, heading along the start grade.
    const parabola = new PolynomialCurve( ORIGIN, [ 0, 1 ], [ 0, g0, k ] )
    const startHeading = Math.atan( g0 )
    const tangentIn = new CurveSegment2(
        { x: 0, y: 53, dx: Math.cos( startHeading ), dy: Math.sin( startHeading ) },
        0, 300 / Math.cos( startHeading ), new LineCurve( 0, 0, 1, 0 ) )

    // SegmentLength is along the parabola: its arc length to x = 200.
    const arc = parabola.arcLength( parabola.parameterAt( 0 ) + 200 )
    const curveLength = arcLengthOfParabola( g0, k, length )
    expect( arc ).toBeGreaterThan( 0 )

    const vertical = new CurveSegment2(
        { x: 300, y: 50, dx: Math.cos( startHeading ), dy: Math.sin( startHeading ) },
        0, curveLength, parabola )
    const gradient = new GradientCurve( straight(), [ tangentIn, vertical ] )

    for ( const x of [ 0, 150, 300, 350, 400, 499 ] ) {
      const frame = gradient.frameAt( x )
      const u = x - 300
      const expected = x < 300 ? 50 - ( g0 * ( 300 - x ) ) : 50 + ( g0 * u ) + ( k * u * u )
      expect( frame.point[ 0 ] ).toBeCloseTo( x, 9 )
      expect( frame.point[ 1 ] ).toBeCloseTo( 0, 12 )
      expect( frame.point[ 2 ] ).toBeCloseTo( expected, 8 )
    }

    // The grade at the end of the curve is g1.
    const end = gradient.frameAt( 500 )
    expect( end.tangent[ 2 ] / end.tangent[ 0 ] ).toBeCloseTo( g1, 8 )
  } )

  test( 'a circular sag curve has the circle\'s elevation', () => {

    // R = 10000 sag between −0.5% and +0.5% centred at x = 500.
    const radius = 10000
    const h0 = Math.atan( -0.005 )
    const sStart = ( ( 3 * Math.PI ) / 2 + h0 ) * radius
    const length = ( Math.atan( 0.005 ) - h0 ) * radius
    const x0 = 500 - ( radius * Math.sin( -h0 ) )
    const circle = new CircleCurve( ORIGIN, radius )
    const vertical = new CurveSegment2(
        { x: x0, y: 20, dx: Math.cos( h0 ), dy: Math.sin( h0 ) }, sStart, length, circle )
    const gradient = new GradientCurve( straight(), [ vertical ] )

    // Lowest point at x = 500, z = 20 − R(1 − cos h0).
    const lowest = 20 - ( radius * ( 1 - Math.cos( h0 ) ) )
    expect( gradient.frameAt( 500 ).point[ 2 ] ).toBeCloseTo( lowest, 9 )
    const x = 520
    expect( gradient.frameAt( x ).point[ 2 ] )
        .toBeCloseTo( lowest + radius - Math.sqrt( ( radius * radius ) - ( ( x - 500 ) ** 2 ) ), 9 )
  } )

  test( 'the frame\'s up is the curve normal in the vertical plane', () => {

    const grade = 0.04
    const heading = Math.atan( grade )
    const vertical = new CurveSegment2(
        { x: 0, y: 0, dx: Math.cos( heading ), dy: Math.sin( heading ) },
        0, 2000, new LineCurve( 0, 0, 1, 0 ) )
    const frame = new GradientCurve( straight(), [ vertical ] ).frameAt( 100 )

    expect( frame.point[ 2 ] ).toBeCloseTo( 4, 10 )
    expect( frame.up[ 0 ] ).toBeCloseTo( -grade / Math.hypot( 1, grade ), 12 )
    expect( frame.up[ 2 ] ).toBeCloseTo( 1 / Math.hypot( 1, grade ), 12 )
    expect( frame.lateral ).toEqual( [ -0, 1, 0 ] )

    // IfcPointByDistanceExpression's offsets and the linear placement axes.
    const placed = pointByDistance( { frameAt: ( d ) => new GradientCurve(
        straight(), [ vertical ] ).frameAt( d ), breakpoints: () => [] }, 100, 2, 1, 0 )
    expect( placed.point[ 1 ] ).toBeCloseTo( 2, 12 )
    expect( placed.point[ 2 ] ).toBeCloseTo( 4 + frame.up[ 2 ], 12 )

    const matrix = axis2PlacementLinearMatrix( placed )
    expect( matrix.slice( 0, 3 ).map( ( v ) => +v.toFixed( 12 ) ) )
        .toEqual( frame.tangent.map( ( v ) => +v.toFixed( 12 ) ) )
    expect( matrix[ 9 ] ).toBeCloseTo( 0, 12 )
    expect( matrix[ 10 ] ).toBeCloseTo( frame.up[ 2 ], 12 )
  } )
} )


describe( 'Cant (IfcSegmentedReferenceCurve)', () => {

  const straight = new HorizontalCurve(
      [ new CurveSegment2( ORIGIN, 0, 1000, new LineCurve( 0, 0, 1, 0 ) ) ] )
  const flat = new GradientCurve( straight, [ new CurveSegment2(
      { x: 0, y: 10, dx: 1, dy: 0 }, 0, 1000, new LineCurve( 0, 0, 1, 0 ) ) ] )

  // Rail head distance b and cant D: the frame rolls by ψ = atan(D / b) (the
  // placement Axis (0, sin ψ, cos ψ) ADD2 writes) and rises by the deviating
  // elevation, here half the cant as bSI's sample has it.
  const b = 1.5

  test( 'a cosine transition rolls the frame by ½(1 − cos πξ) of the cant', () => {

    const length = 100
    const cant = 0.16
    // An IfcCosineSpiral parent: κ = 1/A0 + cos(πs/L)/A1.
    const shape = cantShape( ( s ) => ( 1 / 2500 ) + ( Math.cos( Math.PI * s / length ) / 2500 ), length )
    expect( typeof shape ).toBe( 'function' )

    const canted = new CantedCurve( flat, [ {
      startDistance: 200,
      endDistance: 200 + length,
      startElevation: 0,
      endElevation: cant / 2,
      startRoll: 0,
      endRoll: cant / b,
      shape: shape as ( s: number ) => number,
    } ] )

    for ( const d of [ 0, 200, 225, 250, 290, 300, 600 ] ) {
      const xi = Math.min( Math.max( ( d - 200 ) / length, 0 ), 1 )
      const cantHere = cant * 0.5 * ( 1 - Math.cos( Math.PI * xi ) )
      const psi = Math.atan( cantHere / b )
      const frame = canted.frameAt( d )

      expect( frame.point[ 0 ] ).toBeCloseTo( d, 12 )
      expect( frame.point[ 1 ] ).toBeCloseTo( 0, 12 )
      expect( frame.point[ 2 ] ).toBeCloseTo( 10 + ( cantHere / 2 ), 12 )
      // Positive cant raises the right rail: up leans left (+Y here).
      expect( frame.up[ 1 ] ).toBeCloseTo( Math.sin( psi ), 12 )
      expect( frame.up[ 2 ] ).toBeCloseTo( Math.cos( psi ), 12 )
      expect( frame.lateral[ 2 ] ).toBeCloseTo( -Math.sin( psi ), 12 )
      expect( frame.tangent ).toEqual( flat.frameAt( d ).tangent )
    }

    expect( canted.breakpoints() ).toEqual( expect.arrayContaining( [ 200, 300 ] ) )
  } )

  test( 'a line or circle parent is a linear transition', () => {

    const shape = cantShape( () => 1 / 300, 40 ) as ( s: number ) => number
    expect( shape( 10 ) ).toBeCloseTo( 0.25, 15 )

    const canted = new CantedCurve( flat, [ {
      startDistance: 0, endDistance: 40, startElevation: 0.1, endElevation: 0.1,
      startRoll: 0.1 / b, endRoll: 0.1 / b, shape,
    } ] )
    expect( canted.frameAt( 20 ).up[ 1 ] ).toBeCloseTo( Math.sin( Math.atan( 0.1 / b ) ), 12 )
  } )

  test( 'a parent whose curvature varies and returns is refused, not drawn', () => {

    expect( typeof cantShape( ( s ) => Math.sin( Math.PI * s / 50 ), 100 ) ).toBe( 'string' )
  } )
} )


describe( 'Polyline basis', () => {

  test( 'distance along a sloped polyline', () => {

    const polyline = new PolylineCurve( [ [ 0, 0, 0 ], [ 3, 4, 0 ], [ 3, 4, 10 ], [ 3, 10, 10 ] ] )
    expect( polyline.length ).toBeCloseTo( 21, 12 )
    expect( polyline.frameAt( 2.5 ).point ).toEqual( [ 1.5, 2, 0 ] )
    expect( polyline.frameAt( 18 ).point[ 1 ] ).toBeCloseTo( 7, 12 )
  } )
} )


/**
 * Arc length of z = g0 u + k u² over u in [0, L], closed form.
 */
function arcLengthOfParabola( g0: number, k: number, length: number ): number {

  // ∫ √(1 + (g0 + 2ku)²) du; with w = g0 + 2ku: (1/2k)·½[w√(1+w²) + asinh w].
  const f = ( w: number ) => 0.5 * ( ( w * Math.sqrt( 1 + ( w * w ) ) ) + Math.asinh( w ) )

  return ( f( g0 + ( 2 * k * length ) ) - f( g0 ) ) / ( 2 * k )
}
