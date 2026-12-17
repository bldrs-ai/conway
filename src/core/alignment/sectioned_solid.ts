/**
 * Sampling a linear-reference curve, and lofting cross sections along it:
 * the mesh of an IFC4X3 IfcSectionedSolidHorizontal (roadmap `ifc-111`,
 * design/new/core-extractor.md §6 step 5).
 *
 * Format-neutral like `alignment_curves.ts`: the caller hands in profile
 * loops as 2D points (from whatever profile extraction it has) and the
 * curve, and gets triangles back in the curve's coordinate system.
 *
 * THE SECTION FRAME. ADD2 IfcSectionedSolidHorizontal: "The profile normal
 * is derived from the associated IfcAxis2PlacementLinear, not necessarily
 * the tangent of the Directrix. The profile Y axis is oriented according to
 * the Axis attribute … and the X is derived from the cross product of the
 * Axis and RefDirection". With both omitted (the usual case), Axis is the
 * curve's `up` and RefDirection its tangent, so profile X is the curve's
 * `lateral` (left), Y is `up` and the profile plane is normal to the
 * tangent. A section's orientation is kept relative to the curve, so between
 * two sections the solid follows the curve's turning.
 *
 * Between two sections every profile point moves linearly with the distance
 * along. Untagged profiles need the same loops with the same point counts
 * (ADD2 informal proposition 2) and pair index for index; tagged points
 * (`IfcCartesianPointList2D.TagList`, `IfcOpenCrossProfileDef.Tags`, the
 * string lines) pair by tag, so tagged sections may differ in their point
 * counts. Open profiles (IfcSectionedSurface) loft to a surface.
 */

import { Point2, signedArea2, triangulatePolygon } from '../polygon_triangulation'
import {
  CantedCurve,
  LinearReferenceCurve,
  SpatialFrame,
  cross,
  dot,
  unit3,
} from './alignment_curves'


/** One cross section placed along the curve. */
export interface LoftSection {

  /** Distance along the curve. */
  distance: number

  /** The profile: outline first, then holes, each without a repeated end point. */
  loops: readonly ( readonly Point2[] )[]

  /** Per loop, per point, the string-line tag the point carries, if any. */
  tags?: readonly ( readonly ( string | undefined )[] )[]

  /**
   * The section's profile axes in the curve's (lateral, up, tangent)
   * coordinates, column-major 3×3; identity when the placement gives no
   * directions. See {@link sectionRotation}.
   */
  rotation?: readonly number[]

  /** OffsetLateral and OffsetVertical. */
  offsetLateral?: number
  offsetVertical?: number
}

/** A mesh in the layout conway-geom's triangulated face sets take. */
export interface LoftMesh {

  /** x, y, z per vertex. */
  points: Float64Array

  /** Three 1-based vertex indices per triangle. */
  indices: Uint32Array
}


/** Default largest turn between two samples of a curve, radians (1°). */
// eslint-disable-next-line no-magic-numbers
export const DEFAULT_ANGULAR_TOLERANCE = Math.PI / 180

/** Relative and absolute floors on what counts as two distinct distances. */
const DISTANCE_EPSILON = 1e-9
const RELATIVE_DISTANCE_EPSILON = 1e-12

/**
 * How far inside a span its end tangents are sampled, so a tangent break at
 * a breakpoint is measured on each side of it rather than across it.
 */
const SPAN_INSET = 1e-6

/** Below this a cross product is taken as parallel vectors. */
const PARALLEL_EPSILON = 1e-9

/** Points closer than this are one point (a repeated closing point). */
const POINT_EPSILON = 1e-12

/** Fractions of a chain's length closer than this pair as one point. */
const PAIRING_EPSILON = 1e-9

/**
 * Largest gap between a canted curve's deviating elevation and the straight
 * ramp between two samples, metres. The elevation is centimetres over tens
 * of metres, so the angular test never sees it curve; 1 mm takes a 0.1 m
 * cosine transition over 100 m in about eight steps.
 */
const CANT_ELEVATION_TOLERANCE = 1e-3

/** Fractions of a span at which the elevation is held to its ramp. */
// eslint-disable-next-line no-magic-numbers
const ELEVATION_PROBES = [ 0.25, 0.5, 0.75 ]

/** Bisection depth cap per span, so a bad curve can't sample without bound. */
const MAX_SAMPLE_DEPTH = 16


/**
 * @param a A unit vector.
 * @param b Another.
 * @return {number} The angle between two unit vectors.
 */
function angleBetween( a: readonly number[], b: readonly number[] ): number {
  return Math.acos( Math.min( 1, Math.max( -1, dot( a, b ) ) ) )
}


/** A curve that carries cant: a CantedCurve, or a frame built over one. */
interface Canted {
  cantAt( distance: number ): [ number, number ]
}

/**
 * @param curve A curve.
 * @return {Canted | undefined} Its cant, if it has one.
 */
function cantOf( curve: LinearReferenceCurve ): Canted | undefined {
  if ( curve instanceof CantedCurve ) {
    return curve
  }
  return curve instanceof ReferenceSweepCurve ? curve.canted : void 0
}


/**
 * The frame of a reference sweep along a curve, for `loftSections`: the
 * profile's X along the fixed reference projected normal to the tangent,
 * and its Y the tangent crossed with that, as conway-geom's
 * SweepWithReference sets them (ISO 10303-42 for
 * IfcFixedReferenceSweptAreaSolid). Lofting one profile at the start and
 * end of a range on this curve sweeps it.
 *
 * With `rollFrom` (IfcDirectrixDerivedReferenceSweptAreaSolid, ADD2), the
 * reference also turns with the directrix's tangent plane: on a canted
 * curve, by the change in roll ψ since `rollFrom`, the directrix's start,
 * in ψ's sense (up towards left). "The change in y direction at the start
 * of the directrix is defined to be 0 independent from StartParam value",
 * so the change is counted from the curve's start, not the sweep's.
 * Without cant the tangent plane is the vertical plane, which does not
 * turn about the tangent, and the sweep is a fixed-reference one.
 */
export class ReferenceSweepCurve implements LinearReferenceCurve {

  public readonly startDistance?: number

  /** The directrix's cant, when it has one and the reference follows it. */
  public readonly canted?: CantedCurve

  private readonly roll0: number

  /**
   * @param base The directrix.
   * @param reference The fixed reference, a direction.
   * @param rollFrom Where the derived roll is zero, for a
   * directrix-derived sweep; undefined for a fixed one.
   */
  constructor(
      public readonly base: LinearReferenceCurve,
      private readonly reference: readonly number[],
      rollFrom?: number ) {
    this.startDistance = base.startDistance
    this.canted = rollFrom !== void 0 && base instanceof CantedCurve ? base : void 0
    this.roll0 = this.canted !== void 0 ? Math.atan( this.canted.cantAt( rollFrom! )[ 1 ] ) : 0
  }

  /** @inheritdoc */
  public breakpoints(): number[] {
    return this.base.breakpoints()
  }

  /** @inheritdoc */
  public frameAt( distance: number ): SpatialFrame {

    const frame = this.base.frameAt( distance )
    const { tangent } = frame
    const along = dot( this.reference, tangent )
    let x: [ number, number, number ] = [
      this.reference[ 0 ] - ( along * tangent[ 0 ] ),
      this.reference[ 1 ] - ( along * tangent[ 1 ] ),
      this.reference[ 2 ] - ( along * tangent[ 2 ] ),
    ]

    if ( Math.hypot( x[ 0 ], x[ 1 ], x[ 2 ] ) < PARALLEL_EPSILON ) {
      // A reference along the tangent fixes nothing: keep the curve's left.
      x = [ ...frame.lateral ]
    }

    x = unit3( x )

    if ( this.canted !== void 0 ) {

      // Turn by the roll's change about the tangent, up towards left: the
      // right-handed turn about the tangent by −δ.
      const delta = Math.atan( this.canted.cantAt( distance )[ 1 ] ) - this.roll0
      const [ c, s ] = [ Math.cos( delta ), Math.sin( delta ) ]
      const turned = cross( tangent, x )

      x = unit3( [ 0, 1, 2 ].map( ( k ) => ( x[ k ] * c ) - ( turned[ k ] * s ) ) )
    }

    return { point: frame.point, tangent, lateral: x, up: cross( tangent, x ) }
  }
}


/**
 * Distances along at which to sample `curve` between `start` and `end` so
 * that the tangent, and `up`, turn at most `angularTolerance` between
 * neighbours, and a canted curve's deviating elevation stays within 1 mm of
 * a straight ramp between them. The curve's own breakpoints and `extra` are
 * always included.
 *
 * @param curve The curve.
 * @param start First distance.
 * @param end Last distance.
 * @param extra More distances to include (cross-section stations).
 * @param angularTolerance Largest turn between samples, radians.
 * @return {number[]} Sorted, distinct distances, from start to end.
 */
export function sampleDistances(
    curve: LinearReferenceCurve,
    start: number,
    end: number,
    extra: readonly number[] = [],
    angularTolerance: number = DEFAULT_ANGULAR_TOLERANCE ): number[] {

  const tolerance = Math.max( DISTANCE_EPSILON, Math.abs( end - start ) * RELATIVE_DISTANCE_EPSILON )
  const boundaries = [ start, end, ...curve.breakpoints(), ...extra ]
      .filter( ( distance ) => distance >= start && distance <= end )
      .sort( ( a, b ) => a - b )

  const distinct: number[] = []

  for ( const distance of boundaries ) {
    if ( distinct.length === 0 || distance - distinct[ distinct.length - 1 ] > tolerance ) {
      distinct.push( distance )
    }
  }

  const samples: number[] = distinct.length > 0 ? [ distinct[ 0 ] ] : []

  // A canted curve's deviating elevation moves the point along `up` without
  // turning the tangent: held to a chord tolerance of its own.
  const canted = cantOf( curve )
  const elevationIsStraight = ( a: number, mid: number, b: number ): boolean => {
    if ( canted === void 0 ) {
      return true
    }
    const [ ea, eb ] = [ canted.cantAt( a )[ 0 ], canted.cantAt( b )[ 0 ] ]
    // Quarters as well as the middle: a cosine transition is symmetric about
    // its middle, where it meets the ramp exactly.
    return ELEVATION_PROBES.every( ( t ) => Math.abs(
        canted.cantAt( a + ( ( mid - a ) * 2 * t ) )[ 0 ] - ( ea + ( ( eb - ea ) * t ) ) ) <=
        CANT_ELEVATION_TOLERANCE )
  }

  const refine = ( a: number, ta: SpatialFrame, b: number, tb: SpatialFrame, depth: number ) => {

    const mid = ( a + b ) / 2
    const tm = curve.frameAt( mid )

    // `up` too, for a canted curve's roll (CantedCurve). On an uncanted
    // curve `up` turns no more than the tangent does, so this adds no
    // sample there.
    if ( depth >= MAX_SAMPLE_DEPTH || b - a <= tolerance ||
      ( angleBetween( ta.tangent, tm.tangent ) <= angularTolerance &&
        angleBetween( tm.tangent, tb.tangent ) <= angularTolerance &&
        angleBetween( ta.up, tm.up ) <= angularTolerance &&
        angleBetween( tm.up, tb.up ) <= angularTolerance &&
        elevationIsStraight( a, mid, b ) ) ) {
      return
    }

    refine( a, ta, mid, tm, depth + 1 )
    samples.push( mid )
    refine( mid, tm, b, tb, depth + 1 )
  }

  for ( let i = 1; i < distinct.length; ++i ) {

    // Just inside each span, so a span's own tangent decides, not the
    // neighbour's across a tangent break.
    const a = distinct[ i - 1 ]
    const b = distinct[ i ]
    const inset = Math.min( ( b - a ) * SPAN_INSET, SPAN_INSET )

    refine( a, curve.frameAt( a + inset ), b, curve.frameAt( b - inset ), 0 )
    samples.push( b )
  }

  return samples
}


/**
 * The rotation of a section placed by IfcAxis2PlacementLinear Axis and
 * RefDirection, in the curve's (lateral, up, tangent) coordinates at the
 * section's station.
 *
 * @param frame The curve's frame at the section's station.
 * @param axis Axis, in the curve's coordinate system, if given.
 * @param refDirection RefDirection (the profile normal), if given.
 * @return {number[] | undefined} Column-major 3×3, or undefined (identity)
 * when neither is given.
 */
export function sectionRotation(
    frame: SpatialFrame,
    axis?: readonly number[],
    refDirection?: readonly number[] ): number[] | undefined {

  if ( axis === void 0 && refDirection === void 0 ) {
    return void 0
  }

  const y = axis !== void 0 ? unit3( axis ) : frame.up
  const normal = refDirection !== void 0 ? unit3( refDirection ) : frame.tangent
  let x = cross( y, normal )

  if ( Math.hypot( x[ 0 ], x[ 1 ], x[ 2 ] ) < PARALLEL_EPSILON ) {
    // Axis along the normal: keep the curve's lateral.
    const along = dot( frame.lateral, y )
    x = [
      frame.lateral[ 0 ] - ( along * y[ 0 ] ),
      frame.lateral[ 1 ] - ( along * y[ 1 ] ),
      frame.lateral[ 2 ] - ( along * y[ 2 ] ),
    ]
  }

  x = unit3( x )

  const z = cross( x, y )
  const toCurve = ( v: readonly number[] ) =>
    [ dot( v, frame.lateral ), dot( v, frame.up ), dot( v, frame.tangent ) ]

  return [ ...toCurve( x ), ...toCurve( y ), ...toCurve( z ) ]
}


/**
 * A section's loops as points in the curve's (lateral, up, tangent)
 * coordinates.
 *
 * @param section The section.
 * @return {number[][][]} Per loop, per point, [l, u, t].
 */
function relativeLoops( section: LoftSection ): number[][][] {

  const r = section.rotation ?? [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ]
  const ol = section.offsetLateral ?? 0
  const ov = section.offsetVertical ?? 0

  return section.loops.map( ( loop ) => loop.map( ( [ x, y ] ) => [
    ( r[ 0 ] * x ) + ( r[ 3 ] * y ) + ol,
    ( r[ 1 ] * x ) + ( r[ 4 ] * y ) + ov,
    ( r[ 2 ] * x ) + ( r[ 5 ] * y ),
  ] ) )
}


/**
 * Normalise a profile: drop a repeated end point, outline counter-clockwise
 * and holes clockwise, so side faces and caps wind outward.
 *
 * @param loops Outline first, then holes.
 * @return {Point2[][]} The normalised loops.
 */
export function normaliseLoops( loops: readonly ( readonly Point2[] )[] ): Point2[][] {
  return normaliseSection( loops ).map( ( loop ) => loop.points )
}


/** A loop's points with their tags, and whether it had to be reversed. */
interface TaggedLoop {
  points: Point2[]
  tags: ( string | undefined )[]
  reversed: boolean
  /** How far `alignStart` rotated the loop's start (0 when it didn't). */
  shift?: number
}


/**
 * Normalise a section's loops, keeping each point's tag with it. A loop
 * that is reversed keeps its first point first ([p0, pn-1, …, p1]), so
 * reversing it moves no other point than the winding needs.
 *
 * @param loops Outline first, then holes.
 * @param tags Per loop, per point, the tag, if any.
 * @param open Whether the loops are open polylines: left as written.
 * @return {TaggedLoop[]} The normalised loops.
 */
function normaliseSection(
    loops: readonly ( readonly Point2[] )[],
    tags?: readonly ( readonly ( string | undefined )[] )[],
    open: boolean = false ): TaggedLoop[] {

  return loops.map( ( loop, index ) => {

    let points = loop.slice()
    let loopTags = points.map( ( _point, k ) => tags?.[ index ]?.[ k ] )

    while ( !open && points.length > 1 ) {
      const first = points[ 0 ]
      const last = points[ points.length - 1 ]
      if ( Math.abs( first[ 0 ] - last[ 0 ] ) > POINT_EPSILON ||
        Math.abs( first[ 1 ] - last[ 1 ] ) > POINT_EPSILON ) {
        break
      }
      points = points.slice( 0, -1 )
      loopTags = loopTags.slice( 0, -1 )
    }

    const reversed = !open && ( signedArea2( points ) > 0 ) !== ( index === 0 )

    if ( reversed ) {
      points = [ points[ 0 ], ...points.slice( 1 ).reverse() ]
      loopTags = [ loopTags[ 0 ], ...loopTags.slice( 1 ).reverse() ]
    }

    return { points, tags: loopTags, reversed }
  } )
}


/**
 * Rotate a closed loop to the cyclic start that lies closest to `reference`
 * point for point. Used where a section was written in the opposite winding
 * to its neighbour: after the reversal its points still need a start, and
 * nothing in the file says which.
 *
 * @param loop The loop, normalised.
 * @param reference The neighbour's loop, the same length.
 * @return {TaggedLoop} The loop, rotated.
 */
function alignStart( loop: TaggedLoop, reference: readonly Point2[] ): TaggedLoop {

  const n = loop.points.length
  let best = 0
  let bestCost = Infinity

  for ( let shift = 0; shift < n; ++shift ) {
    let cost = 0
    for ( let k = 0; k < n; ++k ) {
      const [ x, y ] = loop.points[ ( k + shift ) % n ]
      cost += ( ( x - reference[ k ][ 0 ] ) ** 2 ) + ( ( y - reference[ k ][ 1 ] ) ** 2 )
    }
    if ( cost < bestCost - POINT_EPSILON ) {
      bestCost = cost
      best = shift
    }
  }

  return rotateStart( loop, best )
}


/**
 * @param loop A loop.
 * @param shift How many points to move its start forward by.
 * @return {TaggedLoop} The loop, starting at its point `shift`.
 */
function rotateStart( loop: TaggedLoop, shift: number ): TaggedLoop {

  const n = loop.points.length
  const by = ( ( shift % n ) + n ) % n
  const rotate = <T>( values: T[] ) => [ ...values.slice( by ), ...values.slice( 0, by ) ]

  return { ...loop, points: rotate( loop.points ), tags: rotate( loop.tags ), shift: by }
}


/**
 * A point on a section's loop: `points[ from ]` moved `t` of the way to
 * `points[ to ]`. Points the section writes have t = 0; points a span adds
 * to match its neighbour lie on the loop's edges.
 */
type LoopPoint = readonly [ from: number, to: number, t: number ]


/** How one span pairs the points of its two sections, per loop. */
interface SpanPairing {
  a: LoopPoint[][]
  b: LoopPoint[][]
}


/**
 * Points of a chain of loop indices at the given fractions of its length.
 *
 * @param points The loop.
 * @param chain Indices along the chain, in order.
 * @param fractions Fractions of the chain's length, ascending, in [0, 1].
 * @return {LoopPoint[]} One point per fraction.
 */
function pointsAlong(
    points: readonly Point2[], chain: readonly number[], fractions: readonly number[] ): LoopPoint[] {

  const lengths = [ 0 ]

  for ( let k = 1; k < chain.length; ++k ) {
    const [ ax, ay ] = points[ chain[ k - 1 ] ]
    const [ bx, by ] = points[ chain[ k ] ]
    lengths.push( lengths[ k - 1 ] + Math.hypot( bx - ax, by - ay ) )
  }

  const total = lengths[ lengths.length - 1 ]
  const result: LoopPoint[] = []
  let edge = 0

  for ( const fraction of fractions ) {

    const at = fraction * total

    while ( edge + 2 < chain.length && lengths[ edge + 1 ] < at ) {
      ++edge
    }

    if ( chain.length < 2 || total <= 0 ) {
      result.push( [ chain[ 0 ], chain[ 0 ], 0 ] )
      continue
    }

    const width = lengths[ edge + 1 ] - lengths[ edge ]
    const t = width > 0 ? Math.min( 1, Math.max( 0, ( at - lengths[ edge ] ) / width ) ) : 0

    result.push( t >= 1 ?
      [ chain[ edge + 1 ], chain[ edge + 1 ], 0 ] :
      [ chain[ edge ], chain[ edge + 1 ], t ] )
  }

  return result
}


/**
 * The fractions of a chain's length at its own vertices.
 *
 * @param points The loop.
 * @param chain Indices along the chain.
 * @return {number[]} One per chain index, 0 to 1.
 */
function chainFractions( points: readonly Point2[], chain: readonly number[] ): number[] {

  const lengths = [ 0 ]

  for ( let k = 1; k < chain.length; ++k ) {
    const [ ax, ay ] = points[ chain[ k - 1 ] ]
    const [ bx, by ] = points[ chain[ k ] ]
    lengths.push( lengths[ k - 1 ] + Math.hypot( bx - ax, by - ay ) )
  }

  const total = lengths[ lengths.length - 1 ]

  return lengths.map( ( length, k ) => total > 0 ? length / total : k / Math.max( 1, chain.length - 1 ) )
}


/**
 * Pair two chains point for point: each chain's own vertices, and a point
 * on the other at the same fraction of its length.
 *
 * @param a The first loop's points.
 * @param chainA Its chain.
 * @param b The second loop's points.
 * @param chainB Its chain.
 * @param dropLast Whether to leave out the chains' last point (it is the
 * next chain's first).
 * @return {[LoopPoint[], LoopPoint[]]} The paired points.
 */
function pairChains(
    a: readonly Point2[], chainA: readonly number[],
    b: readonly Point2[], chainB: readonly number[],
    dropLast: boolean ): [ LoopPoint[], LoopPoint[] ] {

  const fa = chainFractions( a, chainA )
  const fb = chainFractions( b, chainB )
  const merged: { fraction: number, own: 'a' | 'b' | 'both', index: number }[] = []
  let i = 0
  let j = 0

  while ( i < fa.length || j < fb.length ) {
    if ( j >= fb.length || ( i < fa.length && fa[ i ] < fb[ j ] - PAIRING_EPSILON ) ) {
      merged.push( { fraction: fa[ i ], own: 'a', index: i++ } )
    } else if ( i >= fa.length || fb[ j ] < fa[ i ] - PAIRING_EPSILON ) {
      merged.push( { fraction: fb[ j ], own: 'b', index: j++ } )
    } else {
      merged.push( { fraction: fa[ i ], own: 'both', index: i } )
      ++i
      ++j
    }
  }

  if ( dropLast ) {
    merged.pop()
  }

  const onA = pointsAlong( a, chainA, merged.map( ( entry ) => entry.fraction ) )
  const onB = pointsAlong( b, chainB, merged.map( ( entry ) => entry.fraction ) )

  // A chain's own vertex is exact, not a point found along it.
  merged.forEach( ( entry, k ) => {
    if ( entry.own !== 'b' ) {
      onA[ k ] = [ chainA[ entry.index ], chainA[ entry.index ], 0 ]
    }
  } )

  let jb = 0
  merged.forEach( ( entry, k ) => {
    if ( entry.own === 'b' ) {
      onB[ k ] = [ chainB[ entry.index ], chainB[ entry.index ], 0 ]
      jb = entry.index + 1
    } else if ( entry.own === 'both' ) {
      onB[ k ] = [ chainB[ jb ], chainB[ jb ], 0 ]
      ++jb
    }
  } )

  return [ onA, onB ]
}


/**
 * How two consecutive sections' loops pair up. Untagged loops of equal size
 * pair index for index, as ADD2 has it (informal proposition 2). Points
 * that carry a tag both sections have (`IfcCartesianPointList2D.TagList`,
 * `IfcOpenCrossProfileDef.Tags`) are paired with each other, and the points
 * between two such anchors are paired by their fraction of the length
 * between them, so the sections may differ in their point counts (ADD2's
 * branching string lines).
 *
 * @param a The first section's loops.
 * @param b The second's.
 * @param open Whether the loops are open polylines.
 * @return {SpanPairing | string} The pairing, or why there is none.
 */
function pairSections( a: readonly TaggedLoop[], b: readonly TaggedLoop[], open: boolean ): SpanPairing | string {

  if ( a.length !== b.length ) {
    return `cross sections differ in their loops (${a.length} against ${b.length})`
  }

  const pairing: SpanPairing = { a: [], b: [] }

  for ( let loop = 0; loop < a.length; ++loop ) {

    const la = a[ loop ]
    const lb = b[ loop ]
    const indexOf = ( tags: readonly ( string | undefined )[] ) => {
      const map = new Map< string, number >()
      tags.forEach( ( tag, k ) => {
        if ( tag !== void 0 ) {
          map.set( tag, map.has( tag ) ? -1 : k )
        }
      } )
      return map
    }
    const tagsA = indexOf( la.tags )
    const tagsB = indexOf( lb.tags )
    const anchors = [ ...tagsA.entries() ]
        .filter( ( [ tag, k ] ) => k >= 0 && ( tagsB.get( tag ) ?? -1 ) >= 0 )
        .map( ( [ tag, k ] ) => [ k, tagsB.get( tag )! ] as const )
        .sort( ( x, y ) => x[ 0 ] - y[ 0 ] )

    const sameTags = la.points.length === lb.points.length &&
      la.tags.every( ( tag, k ) => tag === lb.tags[ k ] )

    if ( anchors.length === 0 || sameTags ) {

      if ( la.points.length !== lb.points.length ) {
        return 'cross sections differ in their point counts ' +
          `(${la.points.length} against ${lb.points.length}) and share no tagged point to match them by`
      }

      const identity = la.points.map( ( _point, k ): LoopPoint => [ k, k, 0 ] )
      pairing.a.push( identity )
      pairing.b.push( identity.slice() )
      continue
    }

    // The anchors must run the same way round in both sections: in order
    // along an open polyline, and with at most one wrap round a closed loop.
    const order = anchors.map( ( anchor ) => anchor[ 1 ] )
    const descents = order.filter( ( value, k ) =>
      k > 0 ? value < order[ k - 1 ] : !open && value < order[ order.length - 1 ] ).length

    if ( open ? descents > 0 : descents > 1 ) {
      return 'tagged points of consecutive cross sections are in a different order'
    }

    const chain = ( count: number, from: number, to: number ) => {
      const indices = [ from ]
      let k = from
      do {
        k = ( k + 1 ) % count
        indices.push( k )
      } while ( k !== to )
      return indices
    }

    const outA: LoopPoint[] = []
    const outB: LoopPoint[] = []
    const append = ( [ pa, pb ]: [ LoopPoint[], LoopPoint[] ] ) => {
      outA.push( ...pa )
      outB.push( ...pb )
    }

    if ( open ) {
      const na = la.points.length
      const nb = lb.points.length
      const first = anchors[ 0 ]
      const last = anchors[ anchors.length - 1 ]
      const range = ( from: number, to: number ) =>
        Array.from( { length: to - from + 1 }, ( _value, k ) => from + k )

      // Before the first anchor and after the last, the ends pair with the
      // ends.
      if ( first[ 0 ] > 0 || first[ 1 ] > 0 ) {
        append( pairChains( la.points, range( 0, first[ 0 ] ), lb.points, range( 0, first[ 1 ] ), true ) )
      }
      for ( let k = 1; k < anchors.length; ++k ) {
        append( pairChains(
            la.points, range( anchors[ k - 1 ][ 0 ], anchors[ k ][ 0 ] ),
            lb.points, range( anchors[ k - 1 ][ 1 ], anchors[ k ][ 1 ] ), true ) )
      }
      append( pairChains(
          la.points, range( last[ 0 ], na - 1 ), lb.points, range( last[ 1 ], nb - 1 ), false ) )
    } else {
      for ( let k = 0; k < anchors.length; ++k ) {
        const from = anchors[ k ]
        const to = anchors[ ( k + 1 ) % anchors.length ]
        append( pairChains(
            la.points, chain( la.points.length, from[ 0 ], to[ 0 ] ),
            lb.points, chain( lb.points.length, from[ 1 ], to[ 1 ] ), true ) )
      }
    }

    pairing.a.push( outA )
    pairing.b.push( outB )
  }

  return pairing
}


/**
 * Whether a span side is the section's own loops, unchanged.
 *
 * @param side Per loop, the span's points on the section.
 * @param section The section's loops.
 * @return {boolean} True when the side lists exactly the section's points.
 */
function isOwnPoints( side: readonly ( readonly LoopPoint[] )[], section: readonly TaggedLoop[] ): boolean {
  return side.every( ( loop, index ) => loop.length === section[ index ].points.length &&
    loop.every( ( [ from, , t ], k ) => from === k && t === 0 ) )
}


/** Options for {@link loftSections}. */
export interface LoftOptions {

  /**
   * The sections are open polylines (IfcOpenCrossProfileDef, for an
   * IfcSectionedSurface): the result is the surface between them, with no
   * caps and no closing edge, and no winding is imposed.
   */
  open?: boolean
}


/**
 * Loft cross sections along a curve.
 *
 * Each span between two sections is lofted on its own pairing of their
 * points (see `pairSections`): index for index when the sections match, by
 * tag where they don't. Where two spans pair a section the same way, the
 * ring at it is shared; otherwise each span has its own ring there, on the
 * same edges.
 *
 * A closed section written in the opposite winding to the one before it is
 * reversed, and its start moved to the point nearest that section's first
 * (`alignStart`); ADD2 says nothing of which point leads.
 *
 * @param curve The directrix.
 * @param inputSections Two or more sections; sorted by distance here.
 * @param angularTolerance Largest turn between rings, radians.
 * @param options See {@link LoftOptions}.
 * @return {LoftMesh | string} The mesh, or why it couldn't be made.
 */
export function loftSections(
    curve: LinearReferenceCurve,
    inputSections: readonly LoftSection[],
    angularTolerance: number = DEFAULT_ANGULAR_TOLERANCE,
    options: LoftOptions = {} ): LoftMesh | string {

  const open = options.open ?? false

  if ( inputSections.length < 2 ) {
    return `needs at least two cross sections, has ${inputSections.length}`
  }

  const sorted = inputSections.slice().sort( ( a, b ) => a.distance - b.distance )
  const normalised: TaggedLoop[][] = []

  for ( const section of sorted ) {

    let loops = normaliseSection( section.loops, section.tags, open )
    const previous = normalised[ normalised.length - 1 ]

    if ( previous !== void 0 && !open ) {
      loops = loops.map( ( loop, index ) => {
        const before = previous[ index ]
        const untagged = loop.tags.every( ( tag ) => tag === void 0 )
        if ( before === void 0 || !untagged || loop.points.length !== before.points.length ) {
          return loop
        }
        // Wound against its neighbour: reversed, and started nearest it.
        // Wound like it: the file pairs the two index for index, so it
        // takes whatever start its neighbour was moved to (CCW, CW, CW: the
        // third follows the second's shift, codex on conway#892).
        return loop.reversed !== before.reversed ?
          alignStart( loop, before.points ) :
          ( before.shift ?? 0 ) !== 0 ? rotateStart( loop, before.shift! ) : loop
      } )
    }

    normalised.push( loops )
  }

  const sections = sorted.map( ( section, index ) => ( {
    ...section,
    loops: normalised[ index ].map( ( loop ) => loop.points ),
  } ) )

  const first = normalised[ 0 ]

  if ( first.length === 0 || first[ 0 ].points.length < ( open ? 2 : 3 ) ) {
    return open ? 'the first cross section has no polyline' : 'the first cross section has no outline'
  }

  const start = sections[ 0 ].distance
  const end = sections[ sections.length - 1 ].distance

  if ( !( end > start ) ) {
    return `the sections span no length (${start} to ${end})`
  }

  const pairings: SpanPairing[] = []

  for ( let span = 0; span + 1 < sections.length; ++span ) {
    const pairing = pairSections( normalised[ span ], normalised[ span + 1 ], open )
    if ( typeof pairing === 'string' ) {
      return pairing
    }
    pairings.push( pairing )
  }

  const relative = sections.map( relativeLoops )
  const stations = sections.map( ( section ) => section.distance )
  const distances = sampleDistances( curve, start, end, stations, angularTolerance )
  const coordinates: number[] = []
  const indices: number[] = []

  /** A ring's first vertex (1-based) and its loop sizes. */
  interface Ring {
    first: number
    shape: number[]
  }

  const resolve = ( loops: number[][][], loop: number, [ from, to, t ]: LoopPoint ) => {
    const p = loops[ loop ][ from ]
    const q = loops[ loop ][ to ]
    return [ p[ 0 ] + ( ( q[ 0 ] - p[ 0 ] ) * t ), p[ 1 ] + ( ( q[ 1 ] - p[ 1 ] ) * t ), p[ 2 ] + ( ( q[ 2 ] - p[ 2 ] ) * t ) ]
  }

  const addRing = ( span: number, distance: number ): Ring => {

    const pairing = pairings[ span ]
    const width = stations[ span + 1 ] - stations[ span ]
    const f = width > 0 ? Math.min( 1, Math.max( 0, ( distance - stations[ span ] ) / width ) ) : 0
    const { point, lateral, up, tangent } = curve.frameAt( distance )
    const ring: Ring = { first: ( coordinates.length / 3 ) + 1, shape: [] }

    for ( let loop = 0; loop < pairing.a.length; ++loop ) {
      ring.shape.push( pairing.a[ loop ].length )
      for ( let k = 0; k < pairing.a[ loop ].length; ++k ) {
        const pa = resolve( relative[ span ], loop, pairing.a[ loop ][ k ] )
        const pb = resolve( relative[ span + 1 ], loop, pairing.b[ loop ][ k ] )
        const l = pa[ 0 ] + ( ( pb[ 0 ] - pa[ 0 ] ) * f )
        const u = pa[ 1 ] + ( ( pb[ 1 ] - pa[ 1 ] ) * f )
        const t = pa[ 2 ] + ( ( pb[ 2 ] - pa[ 2 ] ) * f )
        for ( let axis = 0; axis < 3; ++axis ) {
          coordinates.push( point[ axis ] + ( lateral[ axis ] * l ) + ( up[ axis ] * u ) +
            ( tangent[ axis ] * t ) )
        }
      }
    }

    return ring
  }

  // Sides: for each loop edge (k, k+1), a quad between consecutive rings.
  // An outline wound counter-clockwise in (lateral, up), swept along the
  // tangent, faces outward with this winding; holes are clockwise, so
  // their faces point into the void, also outward.
  const join = ( a: Ring, b: Ring ) => {
    let offset = 0
    for ( const count of a.shape ) {
      for ( let k = 0; k < ( open ? count - 1 : count ); ++k ) {
        const k1 = ( k + 1 ) % count
        const a0 = a.first + offset + k
        const a1 = a.first + offset + k1
        const b1 = b.first + offset + k1
        const b0 = b.first + offset + k
        indices.push( a0, a1, b1, a0, b1, b0 )
      }
      offset += count
    }
  }

  let span = 0
  let sample = 0
  let previous: Ring | undefined
  let firstRing: Ring | undefined
  let lastRing: Ring | undefined

  for ( ; span < pairings.length; ++span ) {

    // A span reuses the ring the one before it ended on when both pair the
    // section between them as its own points.
    const shares = previous !== void 0 &&
      isOwnPoints( pairings[ span - 1 ].b, normalised[ span ] ) &&
      isOwnPoints( pairings[ span ].a, normalised[ span ] )

    let ring = shares ? previous! : addRing( span, stations[ span ] )
    firstRing ??= ring

    while ( sample < distances.length && distances[ sample ] <= stations[ span ] ) {
      ++sample
    }

    while ( sample < distances.length && distances[ sample ] <= stations[ span + 1 ] ) {
      const next = addRing( span, distances[ sample ] )
      join( ring, next )
      ring = next
      ++sample
      if ( distances[ sample - 1 ] >= stations[ span + 1 ] ) {
        break
      }
    }

    previous = ring
    lastRing = ring
  }

  if ( !open ) {

    // Caps: each end triangulated from its own ring's profile. The loop
    // structure is the same everywhere, but the shape isn't: a vertex that
    // moves between sections can change which diagonals lie inside, so the
    // first section's triangulation can fold over on the last section (an
    // ear of a convex square is not an ear once its neighbour dents in).
    // Counter-clockwise in (lateral, up) faces +tangent: the end cap as is,
    // the start cap reversed.
    const profile = ( loops: readonly Point2[][], side: readonly ( readonly LoopPoint[] )[] ) =>
      side.map( ( loop, index ) => loop.map( ( [ from, to, t ] ): Point2 => {
        const p = loops[ index ][ from ]
        const q = loops[ index ][ to ]
        return [ p[ 0 ] + ( ( q[ 0 ] - p[ 0 ] ) * t ), p[ 1 ] + ( ( q[ 1 ] - p[ 1 ] ) * t ) ]
      } ) )
    const startLoops = profile( sections[ 0 ].loops, pairings[ 0 ].a )
    const endLoops = profile( sections[ sections.length - 1 ].loops, pairings[ pairings.length - 1 ].b )
    const startCap = triangulatePolygon( startLoops[ 0 ], startLoops.slice( 1 ) )
    const endCap = triangulatePolygon( endLoops[ 0 ], endLoops.slice( 1 ) )

    for ( let i = 0; i < endCap.length; i += 3 ) {
      indices.push( lastRing!.first + endCap[ i ], lastRing!.first + endCap[ i + 1 ], lastRing!.first + endCap[ i + 2 ] )
    }

    for ( let i = 0; i < startCap.length; i += 3 ) {
      indices.push( firstRing!.first + startCap[ i ], firstRing!.first + startCap[ i + 2 ], firstRing!.first + startCap[ i + 1 ] )
    }
  }

  return { points: Float64Array.from( coordinates ), indices: Uint32Array.from( indices ) }
}
