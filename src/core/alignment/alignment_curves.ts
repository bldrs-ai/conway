/**
 * Alignment curve geometry (roadmap `ifc-111`, design/new/core-extractor.md
 * §6 steps 2–3): the parent curves an IFC4X3 `IfcCurveSegment` cuts from,
 * the segment itself, and the curves built from segments — a horizontal
 * composite curve, a gradient curve over it, and a 3D polyline used as a
 * linear-referencing basis.
 *
 * Pure TypeScript and format-neutral: it reads plain numbers, never an IFC
 * class, so the IFC adapter (`ifc/ifc4x3_alignment.ts`) builds these from
 * the generated IFC4X3 entities and a later schema with linear referencing
 * can build them from its own. No STEP schema we read has alignment today
 * (roadmap §5, "Differences that stay": alignment is IFC-only), which is why
 * this is a core module with one caller rather than a shared extractor.
 *
 * PARAMETERS. Every curve here is evaluated by ARC LENGTH. ADD2's
 * IfcCurveSegment informal proposition 1 requires SegmentStart and
 * SegmentLength to be IfcLengthMeasure "until implementer agreements have
 * resulted in a defined parametric space"; the adapter refuses anything
 * else rather than guess a parameterisation.
 *
 * FRAMES. A planar frame is a point and the unit tangent in the direction of
 * travel. A gradient frame adds the 3D unit tangent, the horizontal unit
 * normal to the left (`lateral`), and `up`, the unit normal in the vertical
 * plane through the tangent with positive Z — ADD2 IfcAxis2PlacementLinear's
 * default Axis, and the direction OffsetVertical is measured along
 * (IfcPointByDistanceExpression).
 *
 * Checked against closed forms, not against another engine
 * (`alignment_curves.test.ts`): web-ifc's alignment code has open bugs
 * (#2463, ovoid clothoids up to 30 m off; #2464, a vertical curve on a
 * straight), so agreeing with it proves little.
 */


/** A point on a planar curve and the unit tangent in the direction of travel. */
export interface PlanarFrame {
  x: number
  y: number
  tx: number
  ty: number
}

/** A planar placement: an origin and the unit X direction (IfcAxis2Placement2D). */
export interface Placement2 {
  x: number
  y: number
  dx: number
  dy: number
}

/** A point on a 3D curve with an orthonormal frame (see the module comment). */
export interface SpatialFrame {
  point: [number, number, number]
  tangent: [number, number, number]
  lateral: [number, number, number]
  up: [number, number, number]
}

/**
 * A planar curve evaluated by arc length from its own origin. `t` may be
 * negative where the curve is defined there (lines, circles and spirals
 * are; ADD2 gives their parametric range as -∞ < u < ∞).
 */
export interface PlanarCurve {

  /** The curve's kind, for diagnostics (`line`, `circle`, `clothoid`, …). */
  readonly kind: string

  frameAt( t: number ): PlanarFrame
}


/** Below this a direction is degenerate. */
const DEGENERATE_LENGTH = 1e-12

/**
 * @param x
 * @param y
 * @return {[number, number]} The unit vector, or +X for a degenerate one.
 */
export function unit2( x: number, y: number ): [ number, number ] {

  const length = Math.hypot( x, y )

  return length > DEGENERATE_LENGTH ? [ x / length, y / length ] : [ 1, 0 ]
}


/**
 * Map a frame given in a placement's own coordinates to its parent's.
 *
 * @param placement The placement.
 * @param frame The frame in the placement's coordinates.
 * @return {PlanarFrame} The frame in the parent's coordinates.
 */
export function placeFrame( placement: Placement2, frame: PlanarFrame ): PlanarFrame {

  const { dx, dy } = placement

  return {
    x: placement.x + dx * frame.x - dy * frame.y,
    y: placement.y + dy * frame.x + dx * frame.y,
    tx: dx * frame.tx - dy * frame.ty,
    ty: dy * frame.tx + dx * frame.ty,
  }
}


// ------------------------------------------------------------- line, circle


/** IfcLine: a point and a direction; the vector's magnitude is not a scale for a length measure. */
export class LineCurve implements PlanarCurve {

  public readonly kind = 'line'

  private readonly dx: number
  private readonly dy: number

  /**
   * @param x Origin.
   * @param y Origin.
   * @param dx Direction, any length.
   * @param dy Direction, any length.
   */
  constructor( private readonly x: number, private readonly y: number, dx: number, dy: number ) {
    [ this.dx, this.dy ] = unit2( dx, dy )
  }

  /** @inheritdoc */
  public frameAt( t: number ): PlanarFrame {
    return { x: this.x + this.dx * t, y: this.y + this.dy * t, tx: this.dx, ty: this.dy }
  }
}


/**
 * IfcCircle: counter-clockwise in its Position, starting on the Position's
 * X axis. Arc length t is angle t / radius.
 */
export class CircleCurve implements PlanarCurve {

  public readonly kind = 'circle'

  /**
   * @param position The circle's centre and X axis.
   * @param radius Its radius, positive.
   */
  constructor( private readonly position: Placement2, private readonly radius: number ) {}

  /** @inheritdoc */
  public frameAt( t: number ): PlanarFrame {

    const angle = t / this.radius
    const cos = Math.cos( angle )
    const sin = Math.sin( angle )

    return placeFrame( this.position,
        { x: this.radius * cos, y: this.radius * sin, tx: -sin, ty: cos } )
  }
}


// ------------------------------------------------------------------ spirals


// Gauss–Legendre nodes and weights on [-1, 1], 10 points: exact for
// polynomials to degree 19. With the per-interval turning capped below, the
// heading's cosine and sine are integrated to near machine precision.
/* eslint-disable no-magic-numbers */
const GL_NODES = [
  -0.9739065285171717, -0.8650633666889845, -0.6794095682990244, -0.4333953941292472,
  -0.1488743389816312, 0.1488743389816312, 0.4333953941292472, 0.6794095682990244,
  0.8650633666889845, 0.9739065285171717,
]
const GL_WEIGHTS = [
  0.0666713443086881, 0.1494513491505806, 0.2190863625159820, 0.2692667193099963,
  0.2955242247147529, 0.2955242247147529, 0.2692667193099963, 0.2190863625159820,
  0.1494513491505806, 0.0666713443086881,
]
/* eslint-enable no-magic-numbers */

// eslint-disable-next-line no-magic-numbers
const HALF = 0.5

/** Largest heading change integrated in one Gauss–Legendre interval, radians. */
const MAX_TURN_PER_INTERVAL = 0.1

/** Points at which a spiral's curvature is sampled to size its intervals. */
const CURVATURE_PROBES = 8


/**
 * ∫ (cos θ, sin θ) dt over [a, b] by composite Gauss–Legendre, with enough
 * intervals that the heading turns at most {@link MAX_TURN_PER_INTERVAL}
 * across each (estimated from the curvature at a few probes).
 *
 * @param heading θ(t).
 * @param curvature dθ/dt.
 * @param a Start.
 * @param b End.
 * @return {[number, number]} The displacement.
 */
export function integrateHeading(
    heading: ( t: number ) => number,
    curvature: ( t: number ) => number,
    a: number,
    b: number ): [ number, number ] {

  if ( a === b ) {
    return [ 0, 0 ]
  }

  let maxCurvature = 0

  for ( let probe = 0; probe <= CURVATURE_PROBES; ++probe ) {
    maxCurvature = Math.max( maxCurvature,
        Math.abs( curvature( a + ( ( b - a ) * probe ) / CURVATURE_PROBES ) ) )
  }

  const intervals = Math.max( 1,
      Math.ceil( ( maxCurvature * Math.abs( b - a ) ) / MAX_TURN_PER_INTERVAL ) )

  const width = ( b - a ) / intervals
  const half = width / 2
  let x = 0
  let y = 0

  for ( let interval = 0; interval < intervals; ++interval ) {

    const mid = a + ( interval * width ) + half

    for ( let node = 0; node < GL_NODES.length; ++node ) {

      const theta = heading( mid + ( half * GL_NODES[ node ] ) )

      x += GL_WEIGHTS[ node ] * Math.cos( theta )
      y += GL_WEIGHTS[ node ] * Math.sin( theta )
    }
  }

  return [ x * half, y * half ]
}


/**
 * A spiral given by its heading θ(t) and curvature κ(t) = dθ/dt, with
 * θ(0) = 0 at its Position's origin (ADD2 IfcSpiral: x = ∫cos θ dl,
 * y = ∫sin θ dl). Every IfcSpiral subtype is one of these.
 *
 * Evaluation integrates from the nearest point already evaluated, so a
 * sampler walking the curve in order pays for each step once rather than
 * re-integrating from the origin.
 */
export class SpiralCurve implements PlanarCurve {

  private lastT = 0
  private lastX = 0
  private lastY = 0

  /**
   * @param kind A name for diagnostics.
   * @param position The spiral's origin and X axis.
   * @param heading θ(t), θ(0) = 0.
   * @param curvature κ(t).
   */
  constructor(
      public readonly kind: string,
      private readonly position: Placement2,
      public readonly heading: ( t: number ) => number,
      public readonly curvature: ( t: number ) => number ) {}

  /** @inheritdoc */
  public frameAt( t: number ): PlanarFrame {

    // From the origin or from the last point, whichever is nearer.
    const fromLast = Math.abs( t - this.lastT ) < Math.abs( t )
    const [ startT, startX, startY ] = fromLast ?
      [ this.lastT, this.lastX, this.lastY ] : [ 0, 0, 0 ]

    const [ dx, dy ] = integrateHeading( this.heading, this.curvature, startT, t )
    const x = startX + dx
    const y = startY + dy

    this.lastT = t
    this.lastX = x
    this.lastY = y

    const theta = this.heading( t )

    return placeFrame( this.position, { x, y, tx: Math.cos( theta ), ty: Math.sin( theta ) } )
  }
}


/**
 * The polynomial spirals' curvature (ADD2 IfcSecondOrderPolynomialSpiral,
 * IfcThirdOrderPolynomialSpiral, IfcSeventhOrderPolynomialSpiral, and
 * IfcClothoid as the linear term alone), one term per coefficient A_i:
 *
 *   odd i:  A_i s^i / |A_i|^(i+2)       even i:  s^i / A_i^(i+1)
 *
 * so A_0 is a radius (κ = 1/A_0), A_1 is a clothoid constant
 * (κ = A s / |A|^3), and every term's coefficient is a length. A term whose
 * coefficient is absent (`undefined`) or zero contributes nothing, as
 * IfcOpenShell reads them.
 *
 * @param terms A_0, A_1, … (index = power of s).
 * @return {[(s: number) => number, (s: number) => number]} θ(s) and κ(s).
 */
export function polynomialSpiralFunctions(
    terms: readonly ( number | undefined )[] ):
    [ ( s: number ) => number, ( s: number ) => number ] {

  // κ(s) = Σ c_i s^i, θ(s) = Σ c_i s^(i+1) / (i+1).
  const coefficients = terms.map( ( term, power ) => {

    if ( term === void 0 || term === 0 || !Number.isFinite( term ) ) {
      return 0
    }

    return ( power % 2 ) === 1 ?
      term / Math.pow( Math.abs( term ), power + 2 ) :
      1 / Math.pow( term, power + 1 )
  } )

  const curvature = ( s: number ) => {
    let value = 0
    for ( let power = coefficients.length - 1; power >= 0; --power ) {
      value = ( value * s ) + coefficients[ power ]
    }
    return value
  }

  const heading = ( s: number ) => {
    let value = 0
    for ( let power = coefficients.length - 1; power >= 0; --power ) {
      value = ( value * s ) + ( coefficients[ power ] / ( power + 1 ) )
    }
    return value * s
  }

  return [ heading, curvature ]
}


/**
 * ADD2 IfcSineSpiral, with L the length of the curve segment that uses it:
 *
 *   θ(s) = s/A0 + ½ sgn(A1) (s/A1)² − L/(2π A2) (cos(2πs/L) − 1)
 *
 * The specification's κ(s) line disagrees with this θ by a factor in both
 * of its last two terms; κ here is dθ/ds, because the positions come from θ.
 *
 * @param sineTerm A2.
 * @param linearTerm A1, optional.
 * @param constantTerm A0, optional.
 * @param length L.
 * @return {[(s: number) => number, (s: number) => number]} θ(s) and κ(s).
 */
export function sineSpiralFunctions(
    sineTerm: number,
    linearTerm: number | undefined,
    constantTerm: number | undefined,
    length: number ): [ ( s: number ) => number, ( s: number ) => number ] {

  const a0 = constantTerm !== void 0 && constantTerm !== 0 ? 1 / constantTerm : 0
  const a1 = linearTerm !== void 0 && linearTerm !== 0 ?
    Math.sign( linearTerm ) / ( linearTerm * linearTerm ) : 0
  const omega = ( 2 * Math.PI ) / length

  return [
    ( s ) => ( a0 * s ) + ( HALF * a1 * s * s ) - ( ( Math.cos( omega * s ) - 1 ) / ( omega * sineTerm ) ),
    ( s ) => a0 + ( a1 * s ) + ( Math.sin( omega * s ) / sineTerm ),
  ]
}


/**
 * ADD2 IfcCosineSpiral, with L the length of the curve segment that uses it:
 *
 *   θ(s) = s/A0 + L/(π A1) sin(πs/L),   κ(s) = 1/A0 + cos(πs/L)/A1
 *
 * @param cosineTerm A1.
 * @param constantTerm A0, optional.
 * @param length L.
 * @return {[(s: number) => number, (s: number) => number]} θ(s) and κ(s).
 */
export function cosineSpiralFunctions(
    cosineTerm: number,
    constantTerm: number | undefined,
    length: number ): [ ( s: number ) => number, ( s: number ) => number ] {

  const a0 = constantTerm !== void 0 && constantTerm !== 0 ? 1 / constantTerm : 0
  const omega = Math.PI / length

  return [
    ( s ) => ( a0 * s ) + ( Math.sin( omega * s ) / ( omega * cosineTerm ) ),
    ( s ) => a0 + ( Math.cos( omega * s ) / cosineTerm ),
  ]
}


// ------------------------------------------------------- polynomial curve


/** Newton steps for arc length → parameter; quadratic convergence needs few. */
const NEWTON_STEPS = 50

/** Arc-length tolerance for the Newton solve, relative to the length. */
const NEWTON_TOLERANCE = 1e-12


/**
 * IfcPolynomialCurve in the plane: P(u) = Σ (cx_i, cy_i) u^i in its
 * Position. Evaluated by arc length from u = 0, through a Newton solve of
 * s(u) = ∫₀ᵘ |P'(v)| dv. IfcOpenShell assumes CoefficientsX = (0, 1), so
 * that u is x; this reads any CoefficientsX, and agrees with it there.
 */
export class PolynomialCurve implements PlanarCurve {

  public readonly kind = 'polynomial'

  /**
   * @param position The curve's placement.
   * @param coefficientsX cx_0, cx_1, …
   * @param coefficientsY cy_0, cy_1, …
   */
  constructor(
      private readonly position: Placement2,
      private readonly coefficientsX: readonly number[],
      private readonly coefficientsY: readonly number[] ) {}

  /**
   * @param u The polynomial's parameter.
   * @return {PlanarFrame} The frame at u, in the curve's own coordinates.
   */
  private localFrame( u: number ): PlanarFrame {

    const [ x, dx ] = evaluatePolynomial( this.coefficientsX, u )
    const [ y, dy ] = evaluatePolynomial( this.coefficientsY, u )
    const [ tx, ty ] = unit2( dx, dy )

    return { x, y, tx, ty }
  }

  /**
   * @param u The polynomial's parameter.
   * @return {number} |P'(u)|.
   */
  private speed( u: number ): number {
    return Math.hypot(
        evaluatePolynomial( this.coefficientsX, u )[ 1 ],
        evaluatePolynomial( this.coefficientsY, u )[ 1 ] )
  }

  /**
   * @param u The polynomial's parameter.
   * @return {number} Signed arc length from u = 0.
   */
  public arcLength( u: number ): number {

    if ( u === 0 ) {
      return 0
    }

    let length = 0

    // Polynomial speed is smooth; 4 intervals of 10-point Gauss–Legendre
    // are exact well past the cubic parabolas alignments use.
    const intervals = 4
    const width = u / intervals

    for ( let interval = 0; interval < intervals; ++interval ) {

      const mid = ( interval + HALF ) * width

      for ( let node = 0; node < GL_NODES.length; ++node ) {
        length += GL_WEIGHTS[ node ] * this.speed( mid + ( width * HALF * GL_NODES[ node ] ) )
      }
    }

    return length * width * HALF
  }

  /**
   * @param s Signed arc length from u = 0.
   * @return {number} The parameter at s.
   */
  public parameterAt( s: number ): number {

    let u = s

    for ( let step = 0; step < NEWTON_STEPS; ++step ) {

      const error = this.arcLength( u ) - s
      const speed = this.speed( u )

      if ( Math.abs( error ) <= NEWTON_TOLERANCE * Math.max( 1, Math.abs( s ) ) || speed === 0 ) {
        break
      }

      u -= error / speed
    }

    return u
  }

  /** @inheritdoc */
  public frameAt( t: number ): PlanarFrame {
    return placeFrame( this.position, this.localFrame( this.parameterAt( t ) ) )
  }
}


/**
 * @param coefficients c_0, c_1, …
 * @param u The variable.
 * @return {[number, number]} The value and the derivative at u.
 */
function evaluatePolynomial( coefficients: readonly number[], u: number ): [ number, number ] {

  let value = 0
  let derivative = 0

  for ( let power = coefficients.length - 1; power >= 0; --power ) {
    derivative = ( derivative * u ) + value
    value = ( value * u ) + coefficients[ power ]
  }

  return [ value, derivative ]
}


// ------------------------------------------------------------ curve segment


/**
 * IfcCurveSegment in the plane: the part of `parent` from SegmentStart for
 * |SegmentLength|, in the sense of SegmentLength's sign, moved so that its
 * start lands on Placement's origin heading along Placement's X axis.
 *
 * ADD2 IfcCurveSegment.Placement: "As insertion point SegmentStart is the
 * reference point of Placement. RefDirection of Placement also specifies
 * the sense of the trimmed segment". So the parent's frame at SegmentStart,
 * taken in the direction of travel, is mapped rigidly onto Placement — the
 * parent is NOT simply placed by Placement. The two readings agree only
 * when the parent starts at its own origin heading +X (a line through the
 * origin, a spiral from its inflection point); a circle, or a spiral that
 * starts at a radius, tells them apart. buildingSMART's sample
 * `sectioned-solid-horizontal.ifc` (a −400 m arc after a clothoid) is only
 * continuous under this reading.
 */
export class CurveSegment2 {

  /** |SegmentLength|. */
  public readonly length: number

  private readonly sense: number
  private readonly startT: number

  // The rigid map from the parent's start frame to Placement: rotate by
  // (cos, sin) about the parent's start point, then move it to Placement.
  private readonly cos: number
  private readonly sin: number
  private readonly parentStartX: number
  private readonly parentStartY: number

  /**
   * @param placement Placement (origin and X direction).
   * @param segmentStart SegmentStart, as an arc length along `parent`.
   * @param segmentLength SegmentLength, signed.
   * @param parent The parent curve.
   */
  constructor(
      public readonly placement: Placement2,
      segmentStart: number,
      segmentLength: number,
      public readonly parent: PlanarCurve ) {

    this.length = Math.abs( segmentLength )
    this.sense = segmentLength < 0 ? -1 : 1
    this.startT = segmentStart

    const start = parent.frameAt( segmentStart )
    const tx = start.tx * this.sense
    const ty = start.ty * this.sense

    // Rotation taking the start tangent (tx, ty) onto (dx, dy).
    this.cos = ( tx * placement.dx ) + ( ty * placement.dy )
    this.sin = ( tx * placement.dy ) - ( ty * placement.dx )
    this.parentStartX = start.x
    this.parentStartY = start.y
  }

  /**
   * @param s Arc length from the segment's start, in [0, length].
   * @return {PlanarFrame} The segment's frame there.
   */
  public frameAt( s: number ): PlanarFrame {

    const frame = this.parent.frameAt( this.startT + ( this.sense * s ) )
    const px = frame.x - this.parentStartX
    const py = frame.y - this.parentStartY
    const tx = frame.tx * this.sense
    const ty = frame.ty * this.sense
    const { cos, sin } = this

    return {
      x: this.placement.x + ( cos * px ) - ( sin * py ),
      y: this.placement.y + ( sin * px ) + ( cos * py ),
      tx: ( cos * tx ) - ( sin * ty ),
      ty: ( sin * tx ) + ( cos * ty ),
    }
  }
}


// ---------------------------------------------------- composite (horizontal)


/** Where a distance falls in a list of segments laid end to end. */
function segmentAt( ends: Float64Array, distance: number ): number {

  // The last segment whose start is at or before the distance; ends[i] is
  // the cumulative length after segment i.
  let low = 0
  let high = ends.length - 1

  while ( low < high ) {

    const mid = ( low + high ) >> 1

    if ( ends[ mid ] < distance ) {
      low = mid + 1
    } else {
      high = mid
    }
  }

  return low
}


/**
 * IfcCompositeCurve of IfcCurveSegments in the plane (an alignment's
 * horizontal layout): the segments laid end to end, evaluated by the
 * distance along from the first segment's start.
 *
 * Each segment carries its own Placement, so a segment starts where its
 * Placement says even if the previous one ended elsewhere: a DISCONTINUOUS
 * transition, or an exporter's rounding, shows as a step, not as drift
 * carried into every later segment. The zero-length end segment the
 * alignment concept template requires contributes no length.
 */
export class HorizontalCurve {

  /** Total length. */
  public readonly length: number

  /** Cumulative length at the end of each segment. */
  private readonly ends: Float64Array

  /**
   * @param segments The segments, in order.
   */
  constructor( public readonly segments: readonly CurveSegment2[] ) {

    this.ends = new Float64Array( segments.length )

    let total = 0

    segments.forEach( ( segment, index ) => {
      total += segment.length
      this.ends[ index ] = total
    } )

    this.length = total
  }

  /**
   * @return {number[]} Distances along where one segment ends and the next starts.
   */
  public breakpoints(): number[] {
    return [ 0, ...this.ends ]
  }

  /**
   * @param distance Distance along, clamped to [0, length].
   * @return {PlanarFrame} The frame there.
   */
  public frameAt( distance: number ): PlanarFrame {

    if ( this.segments.length === 0 ) {
      return { x: 0, y: 0, tx: 1, ty: 0 }
    }

    const clamped = Math.min( Math.max( distance, 0 ), this.length )
    let index = segmentAt( this.ends, clamped )

    // At a boundary, prefer the segment that starts there (but never the
    // zero-length end segment past the curve's last real point).
    while ( index > 0 && this.segments[ index ].length === 0 ) {
      --index
    }

    const start = index === 0 ? 0 : this.ends[ index - 1 ]

    return this.segments[ index ].frameAt( clamped - start )
  }
}


// ---------------------------------------------------------- gradient curve


/**
 * One vertical segment of a gradient curve: a {@link CurveSegment2} in the
 * (distance along, elevation) plane, with the distance-along span it
 * covers. ADD2 measures the segment's SegmentLength along the 2D vertical
 * curve, while the gradient curve is parameterised by the horizontal
 * distance along its base curve, so a distance is turned into an arc
 * length by a Newton solve of x(s) = distance (dx/ds = cos of the grade
 * angle, far from zero on any road or railway).
 */
class VerticalSpan {

  public readonly startDistance: number
  public readonly endDistance: number

  /**
   * @param segment The vertical segment.
   */
  constructor( public readonly segment: CurveSegment2 ) {
    this.startDistance = segment.frameAt( 0 ).x
    this.endDistance = segment.frameAt( segment.length ).x
  }

  /**
   * @param distance A horizontal distance along, within the span.
   * @return {PlanarFrame} The (distance, elevation) frame there.
   */
  public frameAtDistance( distance: number ): PlanarFrame {

    const segment = this.segment
    const span = this.endDistance - this.startDistance

    let s = span !== 0 ?
      ( ( distance - this.startDistance ) / span ) * segment.length : 0
    let frame = segment.frameAt( s )

    for ( let step = 0; step < NEWTON_STEPS; ++step ) {

      const error = frame.x - distance

      if ( Math.abs( error ) <= NEWTON_TOLERANCE * Math.max( 1, Math.abs( distance ) ) ||
          Math.abs( frame.tx ) < DEGENERATE_LENGTH ) {
        break
      }

      s -= error / frame.tx
      frame = segment.frameAt( s )
    }

    return frame
  }
}


/**
 * IfcGradientCurve: a horizontal curve with an elevation from its vertical
 * segments, parameterised by the distance along the horizontal curve ("The
 * value of the parameter equals the parameter value of BaseCurve", ADD2).
 *
 * The vertical segments' x coordinate IS that distance, so a distance is
 * looked up in the span each segment covers rather than by laying segment
 * lengths end to end. A distance outside every span takes the nearest
 * span's end (the curve is defined where both layouts are).
 */
export class GradientCurve {

  private readonly spans: VerticalSpan[]

  /** Where the gradient curve's domain starts and ends, as distances along. */
  public readonly startDistance: number
  public readonly endDistance: number

  /**
   * @param horizontal The base curve.
   * @param vertical The vertical segments, in order.
   */
  constructor(
      public readonly horizontal: HorizontalCurve,
      vertical: readonly CurveSegment2[] ) {

    this.spans = vertical.map( ( segment ) => new VerticalSpan( segment ) )

    const real = this.spans.filter( ( span ) => span.segment.length > 0 )
    const first = real[ 0 ] ?? this.spans[ 0 ]
    const last = real[ real.length - 1 ] ?? this.spans[ this.spans.length - 1 ]

    this.startDistance = Math.max( 0, first?.startDistance ?? 0 )
    this.endDistance = Math.min( horizontal.length, last?.endDistance ?? horizontal.length )
  }

  /**
   * @return {number[]} Distances along where either layout has a breakpoint, sorted, within the domain.
   */
  public breakpoints(): number[] {

    const points = new Set< number >( [ this.startDistance, this.endDistance ] )

    for ( const distance of this.horizontal.breakpoints() ) {
      points.add( distance )
    }

    for ( const span of this.spans ) {
      points.add( span.startDistance )
      points.add( span.endDistance )
    }

    return [ ...points ]
        .filter( ( distance ) => distance >= this.startDistance && distance <= this.endDistance )
        .sort( ( a, b ) => a - b )
  }

  /**
   * @param distance A horizontal distance along.
   * @return {PlanarFrame} The vertical (distance, elevation) frame there.
   */
  public verticalAt( distance: number ): PlanarFrame {

    const spans = this.spans

    if ( spans.length === 0 ) {
      return { x: distance, y: 0, tx: 1, ty: 0 }
    }

    let chosen = spans[ 0 ]

    for ( const span of spans ) {

      if ( span.segment.length === 0 ) {
        continue
      }

      chosen = span

      if ( distance < span.endDistance ) {
        break
      }
    }

    const clamped = Math.min( Math.max( distance, chosen.startDistance ), chosen.endDistance )

    return chosen.frameAtDistance( clamped )
  }

  /**
   * @param distance A horizontal distance along.
   * @return {SpatialFrame} The 3D frame there.
   */
  public frameAt( distance: number ): SpatialFrame {
    return spatialFrame( this.horizontal.frameAt( distance ), this.verticalAt( distance ) )
  }
}


/**
 * Combine a horizontal frame with a vertical (distance, elevation) one.
 *
 * @param horizontal The horizontal frame.
 * @param vertical The vertical frame, or undefined for a level curve at 0.
 * @return {SpatialFrame} The 3D frame.
 */
export function spatialFrame(
    horizontal: PlanarFrame, vertical?: PlanarFrame ): SpatialFrame {

  const { tx, ty } = horizontal
  const elevation = vertical?.y ?? 0
  // Grade: rise per unit of horizontal distance.
  const grade = vertical !== void 0 && vertical.tx !== 0 ? vertical.ty / vertical.tx : 0
  const norm = Math.sqrt( 1 + ( grade * grade ) )

  return {
    point: [ horizontal.x, horizontal.y, elevation ],
    tangent: [ tx / norm, ty / norm, grade / norm ],
    lateral: [ -ty, tx, 0 ],
    up: [ ( -grade * tx ) / norm, ( -grade * ty ) / norm, 1 / norm ],
  }
}


// --------------------------------------------------------------- polyline


/**
 * A 3D polyline evaluated by arc length, for an IfcPolyline used as a
 * linear-referencing basis curve (web-ifc's `sectioned-solid` fixture
 * sweeps along one). The frame of an edge is its direction, with `up` in
 * the vertical plane through it; a vertical edge takes +X as its lateral's
 * reference, which no linear-referencing basis should have.
 */
export class PolylineCurve {

  public readonly length: number
  private readonly ends: Float64Array

  /**
   * @param points The vertices; 2D points have z = 0.
   */
  constructor( private readonly points: readonly ( readonly [ number, number, number ] )[] ) {

    this.ends = new Float64Array( Math.max( 0, points.length - 1 ) )

    let total = 0

    for ( let edge = 0; edge + 1 < points.length; ++edge ) {
      const [ ax, ay, az ] = points[ edge ]
      const [ bx, by, bz ] = points[ edge + 1 ]
      total += Math.hypot( bx - ax, by - ay, bz - az )
      this.ends[ edge ] = total
    }

    this.length = total
  }

  /**
   * @return {number[]} Distances along at the vertices.
   */
  public breakpoints(): number[] {
    return [ 0, ...this.ends ]
  }

  /**
   * @param distance Distance along, clamped to [0, length].
   * @return {SpatialFrame} The frame there.
   */
  public frameAt( distance: number ): SpatialFrame {

    const points = this.points

    if ( points.length < 2 ) {
      const [ x, y, z ] = points[ 0 ] ?? [ 0, 0, 0 ]
      return { point: [ x, y, z ], tangent: [ 1, 0, 0 ], lateral: [ 0, 1, 0 ], up: [ 0, 0, 1 ] }
    }

    const clamped = Math.min( Math.max( distance, 0 ), this.length )
    const edge = segmentAt( this.ends, clamped )
    const start = edge === 0 ? 0 : this.ends[ edge - 1 ]
    const edgeLength = this.ends[ edge ] - start
    const [ ax, ay, az ] = points[ edge ]
    const [ bx, by, bz ] = points[ edge + 1 ]
    const f = edgeLength > 0 ? ( clamped - start ) / edgeLength : 0
    const horizontal = Math.hypot( bx - ax, by - ay )

    if ( horizontal <= DEGENERATE_LENGTH ) {
      return {
        point: [ ax + ( ( bx - ax ) * f ), ay + ( ( by - ay ) * f ), az + ( ( bz - az ) * f ) ],
        tangent: [ 0, 0, Math.sign( bz - az ) || 1 ],
        lateral: [ 0, 1, 0 ],
        up: [ -1, 0, 0 ],
      }
    }

    return spatialFrame(
        {
          x: ax + ( ( bx - ax ) * f ),
          y: ay + ( ( by - ay ) * f ),
          tx: ( bx - ax ) / horizontal,
          ty: ( by - ay ) / horizontal,
        },
        { x: 0, y: az + ( ( bz - az ) * f ), tx: horizontal, ty: bz - az } )
  }
}


/** A curve a linear placement or a sectioned solid can be referenced along. */
export interface LinearReferenceCurve {
  readonly startDistance?: number
  frameAt( distance: number ): SpatialFrame
  breakpoints(): number[]
}


/**
 * A horizontal curve as a linear-reference curve, at elevation 0.
 */
export class LevelCurve implements LinearReferenceCurve {

  /**
   * @param horizontal The horizontal curve.
   */
  constructor( public readonly horizontal: HorizontalCurve ) {}

  /** @inheritdoc */
  public frameAt( distance: number ): SpatialFrame {
    return spatialFrame( this.horizontal.frameAt( distance ) )
  }

  /** @inheritdoc */
  public breakpoints(): number[] {
    return this.horizontal.breakpoints()
  }
}


/**
 * One segment of a cant layout: how far the reference point is raised
 * above its base curve (the "deviating elevation") and how far the frame is
 * rolled about the tangent, over a span of distance along.
 *
 * Both are given at the span's two ends, read from the placements of this
 * segment and of the next one (ADD2 IfcSegmentedReferenceCurve: "the axes
 * … are interpolated between the initial curve segment placement and the
 * placement of the subsequent curve segment"), and the parent curve's
 * curvature gives the shape between them (see {@link cantShape}).
 */
export interface CantSpan {

  /** Distance along the base curve where the span starts and ends. */
  startDistance: number
  endDistance: number

  /** Deviating elevation at each end. */
  startElevation: number
  endElevation: number

  /**
   * tan ψ at each end, ψ the roll about the tangent, positive when the
   * frame's `up` turns towards its `lateral` (left), as it does when the
   * right rail is the raised one. tan ψ is the cant over the rail-head
   * distance, D / b, so a value interpolated as tan ψ is the cant itself
   * interpolated.
   */
  startRoll: number
  endRoll: number

  /**
   * The transition's shape: 0 at the start, 1 at the end, as a function of
   * the distance from the span's start.
   */
  shape: ( s: number ) => number
}


/**
 * The transition shape of a cant segment from its parent curve's curvature
 * κ, normalised to run 0 → 1 over the segment:
 *
 *   f(s) = (κ(s) − κ(0)) / (κ(L) − κ(0))
 *
 * A cant layout reuses the spirals as transition functions: the cant, and
 * the deviating elevation with it, is affine in the parent's curvature. A
 * clothoid (κ linear in s) gives ADD2's LINEARTRANSITION, a cosine spiral
 * (κ = 1/A0 + cos(πs/L)/A1) its COSINECURVE ½(1 − cos πξ), and so on; bSI's
 * segmented-reference-curve sample bears this out exactly (deviating
 * elevation L·κ(s), cant D/b in its placement's Axis). A parent of constant
 * curvature (a line, a circle) is a linear transition, which is constant
 * when its two ends agree.
 *
 * @param curvature κ at a distance s from the segment's start.
 * @param length The segment's length L.
 * @return {((s: number) => number) | string} The shape, or why not: a
 * parent whose curvature varies but ends where it started has no
 * normalisation.
 */
export function cantShape(
    curvature: ( s: number ) => number, length: number ): ( ( s: number ) => number ) | string {

  if ( !( length > 0 ) ) {
    return ( _s ) => 0
  }

  const k0 = curvature( 0 )
  const k1 = curvature( length )
  const probes = CANT_SHAPE_PROBES.map( ( probe ) => curvature( probe * length ) )
  // Relative to the largest curvature seen, so ends that agree only to
  // rounding (sin 2π) still read as agreeing.
  const scale = Math.max(
      Math.abs( k0 ), Math.abs( k1 ), ...probes.map( Math.abs ), DEGENERATE_LENGTH )

  if ( Math.abs( k1 - k0 ) > CANT_SHAPE_EPSILON * scale ) {
    return ( s ) => ( curvature( s ) - k0 ) / ( k1 - k0 )
  }

  // Constant curvature: linear. Probe the middle so a curvature that varies
  // and comes back (no normalisation) is refused, not drawn as linear.
  for ( const probe of probes ) {
    if ( Math.abs( probe - k0 ) > CANT_SHAPE_EPSILON * scale ) {
      return 'its parent curve\'s curvature varies but ends where it started, ' +
        'so it gives no transition shape'
    }
  }

  return ( s ) => s / length
}

/** Relative curvature difference below which a parent is taken as constant. */
const CANT_SHAPE_EPSILON = 1e-9

/** Fractions of a segment at which a "constant" curvature is checked. */
// eslint-disable-next-line no-magic-numbers
const CANT_SHAPE_PROBES = [ 0.25, 0.5, 0.75 ]


/**
 * IfcSegmentedReferenceCurve: a base curve (an alignment's gradient curve)
 * with its cant applied. At a distance along, the base frame is raised by
 * the deviating elevation along its `up`, and rolled by ψ about its tangent
 * (`up` towards `lateral` for positive ψ). Parameterised like its base
 * ("The parameterization … is based on the parameterization of the
 * BaseCurve and is not altered by the Segments", ADD2).
 *
 * Outside every span the nearest span's end holds, as the gradient curve
 * does with its vertical layout.
 */
export class CantedCurve implements LinearReferenceCurve {

  public readonly startDistance?: number

  /**
   * @param base The base curve.
   * @param spans The cant spans, in order of distance.
   */
  constructor(
      public readonly base: LinearReferenceCurve,
      public readonly spans: readonly CantSpan[] ) {
    this.startDistance = base.startDistance
  }

  /**
   * @param distance A distance along.
   * @return {[number, number]} The deviating elevation and tan ψ there.
   */
  public cantAt( distance: number ): [ number, number ] {

    const spans = this.spans

    if ( spans.length === 0 ) {
      return [ 0, 0 ]
    }

    let span = spans[ 0 ]

    for ( const candidate of spans ) {

      if ( candidate.endDistance <= candidate.startDistance && span !== candidate ) {
        // A zero-length span (the end marker) only holds its own point.
        continue
      }

      span = candidate

      if ( distance < candidate.endDistance ) {
        break
      }
    }

    const width = span.endDistance - span.startDistance
    const s = Math.min( Math.max( distance - span.startDistance, 0 ), Math.max( width, 0 ) )
    const f = width > 0 ? span.shape( s ) : 0

    return [
      span.startElevation + ( ( span.endElevation - span.startElevation ) * f ),
      span.startRoll + ( ( span.endRoll - span.startRoll ) * f ),
    ]
  }

  /** @inheritdoc */
  public frameAt( distance: number ): SpatialFrame {

    const { point, tangent, lateral, up } = this.base.frameAt( distance )
    const [ elevation, roll ] = this.cantAt( distance )
    const norm = Math.sqrt( 1 + ( roll * roll ) )
    const cos = 1 / norm
    const sin = roll / norm

    return {
      point: [
        point[ 0 ] + ( up[ 0 ] * elevation ),
        point[ 1 ] + ( up[ 1 ] * elevation ),
        point[ 2 ] + ( up[ 2 ] * elevation ),
      ],
      tangent,
      lateral: [
        ( lateral[ 0 ] * cos ) - ( up[ 0 ] * sin ),
        ( lateral[ 1 ] * cos ) - ( up[ 1 ] * sin ),
        ( lateral[ 2 ] * cos ) - ( up[ 2 ] * sin ),
      ],
      up: [
        ( up[ 0 ] * cos ) + ( lateral[ 0 ] * sin ),
        ( up[ 1 ] * cos ) + ( lateral[ 1 ] * sin ),
        ( up[ 2 ] * cos ) + ( lateral[ 2 ] * sin ),
      ],
    }
  }

  /** @inheritdoc */
  public breakpoints(): number[] {

    const points = new Set< number >( this.base.breakpoints() )
    const all = [ ...points ]
    const start = Math.min( ...all )
    const end = Math.max( ...all )

    for ( const span of this.spans ) {
      for ( const distance of [ span.startDistance, span.endDistance ] ) {
        if ( distance >= start && distance <= end ) {
          points.add( distance )
        }
      }
    }

    return [ ...points ].sort( ( a, b ) => a - b )
  }
}


/**
 * The frame of IfcPointByDistanceExpression on a basis curve: the curve's
 * frame at DistanceAlong, moved OffsetLateral along `lateral` (positive to
 * the left), OffsetVertical along `up`, and OffsetLongitudinal along the
 * tangent (ADD2 IfcPointByDistanceExpression).
 *
 * @param curve The basis curve.
 * @param distanceAlong DistanceAlong, as a length.
 * @param offsetLateral OffsetLateral, or 0.
 * @param offsetVertical OffsetVertical, or 0.
 * @param offsetLongitudinal OffsetLongitudinal, or 0.
 * @return {SpatialFrame} The frame at the point.
 */
export function pointByDistance(
    curve: LinearReferenceCurve,
    distanceAlong: number,
    offsetLateral: number,
    offsetVertical: number,
    offsetLongitudinal: number ): SpatialFrame {

  const frame = curve.frameAt( distanceAlong )
  const { point, tangent, lateral, up } = frame

  return {
    point: [
      point[ 0 ] + ( lateral[ 0 ] * offsetLateral ) + ( up[ 0 ] * offsetVertical ) +
        ( tangent[ 0 ] * offsetLongitudinal ),
      point[ 1 ] + ( lateral[ 1 ] * offsetLateral ) + ( up[ 1 ] * offsetVertical ) +
        ( tangent[ 1 ] * offsetLongitudinal ),
      point[ 2 ] + ( lateral[ 2 ] * offsetLateral ) + ( up[ 2 ] * offsetVertical ) +
        ( tangent[ 2 ] * offsetLongitudinal ),
    ],
    tangent,
    lateral,
    up,
  }
}


/**
 * The placement matrix of an IfcAxis2PlacementLinear, column-major 4×4
 * (the layout conway-geom's transforms take): X = RefDirection, Z = Axis,
 * Y = Z × X, origin at the point.
 *
 * ADD2 IfcAxis2PlacementLinear: when Axis is omitted it is the curve's
 * normal in the vertical plane through RefDirection, with positive Z; when
 * RefDirection is omitted it is the curve's tangent. Given directions are
 * in the basis curve's coordinate system (as IfcOpenShell reads them), and
 * RefDirection is made orthogonal to Axis.
 *
 * @param frame The frame at the point (see {@link pointByDistance}).
 * @param axis Axis, if given.
 * @param refDirection RefDirection, if given.
 * @return {number[]} The 16 matrix values, column-major.
 */
export function axis2PlacementLinearMatrix(
    frame: SpatialFrame,
    axis?: readonly number[],
    refDirection?: readonly number[] ): number[] {

  const x = unit3( refDirection ?? frame.tangent )
  let z: [ number, number, number ]

  if ( axis !== void 0 ) {
    z = unit3( axis )
  } else if ( refDirection === void 0 ) {
    z = frame.up
  } else {
    // Normal to x in the vertical plane through it, positive Z:
    // x × (Z × x).
    z = unit3( cross( x, cross( [ 0, 0, 1 ], x ) ) )
  }

  // Orthogonalise x against z.
  const along = dot( x, z )
  const xo = unit3( [ x[ 0 ] - ( along * z[ 0 ] ), x[ 1 ] - ( along * z[ 1 ] ), x[ 2 ] - ( along * z[ 2 ] ) ] )
  const y = cross( z, xo )
  const [ px, py, pz ] = frame.point

  return [
    xo[ 0 ], xo[ 1 ], xo[ 2 ], 0,
    y[ 0 ], y[ 1 ], y[ 2 ], 0,
    z[ 0 ], z[ 1 ], z[ 2 ], 0,
    px, py, pz, 1,
  ]
}


/**
 * @param v A vector.
 * @return {[number, number, number]} It, normalised; +Z if degenerate.
 */
export function unit3( v: readonly number[] ): [ number, number, number ] {

  const x = v[ 0 ] ?? 0
  const y = v[ 1 ] ?? 0
  const z = v[ 2 ] ?? 0
  const length = Math.hypot( x, y, z )

  return length > DEGENERATE_LENGTH ? [ x / length, y / length, z / length ] : [ 0, 0, 1 ]
}

/**
 * @param a
 * @param b
 * @return {[number, number, number]} a × b.
 */
export function cross( a: readonly number[], b: readonly number[] ): [ number, number, number ] {
  return [
    ( a[ 1 ] * b[ 2 ] ) - ( a[ 2 ] * b[ 1 ] ),
    ( a[ 2 ] * b[ 0 ] ) - ( a[ 0 ] * b[ 2 ] ),
    ( a[ 0 ] * b[ 1 ] ) - ( a[ 1 ] * b[ 0 ] ),
  ]
}

/**
 * @param a
 * @param b
 * @return {number} a · b.
 */
export function dot( a: readonly number[], b: readonly number[] ): number {
  return ( a[ 0 ] * b[ 0 ] ) + ( a[ 1 ] * b[ 1 ] ) + ( a[ 2 ] * b[ 2 ] )
}
