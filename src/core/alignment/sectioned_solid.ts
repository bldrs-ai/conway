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
 * along, which needs the two profiles to have the same loops with the same
 * point counts (ADD2 informal proposition 2). Tag-matched string lines
 * (`TagList`) are not read yet.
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
  const canted = curve instanceof CantedCurve ? curve : void 0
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

  return loops.map( ( loop, index ) => {

    let points = loop.slice()

    while ( points.length > 1 ) {
      const first = points[ 0 ]
      const last = points[ points.length - 1 ]
      if ( Math.abs( first[ 0 ] - last[ 0 ] ) > POINT_EPSILON ||
        Math.abs( first[ 1 ] - last[ 1 ] ) > POINT_EPSILON ) {
        break
      }
      points = points.slice( 0, -1 )
    }

    const counterClockwise = signedArea2( points ) > 0

    if ( counterClockwise !== ( index === 0 ) ) {
      points.reverse()
    }

    return points
  } )
}


/**
 * Loft cross sections along a curve.
 *
 * @param curve The directrix.
 * @param inputSections Two or more sections; sorted by distance here.
 * @param angularTolerance Largest turn between rings, radians.
 * @return {LoftMesh | string} The mesh, or why it couldn't be made.
 */
export function loftSections(
    curve: LinearReferenceCurve,
    inputSections: readonly LoftSection[],
    angularTolerance: number = DEFAULT_ANGULAR_TOLERANCE ): LoftMesh | string {

  if ( inputSections.length < 2 ) {
    return `needs at least two cross sections, has ${inputSections.length}`
  }

  const sections = inputSections
      .map( ( section ) => ( { ...section, loops: normaliseLoops( section.loops ) } ) )
      .sort( ( a, b ) => a.distance - b.distance )

  const shape = sections[ 0 ].loops.map( ( loop ) => loop.length )

  if ( shape.length === 0 || shape[ 0 ] < 3 ) {
    return 'the first cross section has no outline'
  }

  for ( const section of sections ) {
    if ( section.loops.length !== shape.length ||
      section.loops.some( ( loop, index ) => loop.length !== shape[ index ] ) ) {
      return 'cross sections differ in their loops or point counts ' +
        `(${shape.join( '+' )} against ${section.loops.map( ( loop ) => loop.length ).join( '+' )}), ` +
        'and tag-matched profiles are not read yet'
    }
  }

  const start = sections[ 0 ].distance
  const end = sections[ sections.length - 1 ].distance

  if ( !( end > start ) ) {
    return `the sections span no length (${start} to ${end})`
  }

  const relative = sections.map( relativeLoops )
  const stations = sections.map( ( section ) => section.distance )
  const distances = sampleDistances( curve, start, end, stations, angularTolerance )
  const ringSize = shape.reduce( ( sum, count ) => sum + count, 0 )
  const points = new Float64Array( distances.length * ringSize * 3 )

  let span = 0
  let write = 0

  for ( const distance of distances ) {

    while ( span + 2 < sections.length && distance > stations[ span + 1 ] ) {
      ++span
    }

    const a = relative[ span ]
    const b = relative[ span + 1 ]
    const width = stations[ span + 1 ] - stations[ span ]
    const f = width > 0 ? Math.min( 1, Math.max( 0, ( distance - stations[ span ] ) / width ) ) : 0
    const { point, lateral, up, tangent } = curve.frameAt( distance )

    for ( let loop = 0; loop < a.length; ++loop ) {
      for ( let k = 0; k < a[ loop ].length; ++k ) {

        const pa = a[ loop ][ k ]
        const pb = b[ loop ][ k ]
        const l = pa[ 0 ] + ( ( pb[ 0 ] - pa[ 0 ] ) * f )
        const u = pa[ 1 ] + ( ( pb[ 1 ] - pa[ 1 ] ) * f )
        const t = pa[ 2 ] + ( ( pb[ 2 ] - pa[ 2 ] ) * f )

        for ( let axis = 0; axis < 3; ++axis ) {
          points[ write++ ] = point[ axis ] + ( lateral[ axis ] * l ) + ( up[ axis ] * u ) +
            ( tangent[ axis ] * t )
        }
      }
    }
  }

  const indices: number[] = []
  const vertex = ( ring: number, offset: number ) => ( ring * ringSize ) + offset + 1

  // Sides: for each loop edge (k, k+1), a quad between consecutive rings.
  // An outline wound counter-clockwise in (lateral, up), swept along the
  // tangent, faces outward with this winding; holes are clockwise, so
  // their faces point into the void, also outward.
  for ( let ring = 0; ring + 1 < distances.length; ++ring ) {

    let loopStart = 0

    for ( const count of shape ) {
      for ( let k = 0; k < count; ++k ) {
        const k1 = ( k + 1 ) % count
        const a0 = vertex( ring, loopStart + k )
        const a1 = vertex( ring, loopStart + k1 )
        const b1 = vertex( ring + 1, loopStart + k1 )
        const b0 = vertex( ring + 1, loopStart + k )
        indices.push( a0, a1, b1, a0, b1, b0 )
      }
      loopStart += count
    }
  }

  // Caps: each end triangulated from its own section's profile. The loop
  // structure is the same everywhere, but the shape isn't: a vertex that
  // moves between sections can change which diagonals lie inside, so the
  // first section's triangulation can fold over on the last section (an
  // ear of a convex square is not an ear once its neighbour dents in).
  // Counter-clockwise in (lateral, up) faces +tangent: the end cap as is,
  // the start cap reversed.
  const first = sections[ 0 ]
  const final = sections[ sections.length - 1 ]
  const startCap = triangulatePolygon( first.loops[ 0 ], first.loops.slice( 1 ) )
  const endCap = triangulatePolygon( final.loops[ 0 ], final.loops.slice( 1 ) )
  const last = distances.length - 1

  for ( let i = 0; i < endCap.length; i += 3 ) {
    indices.push(
        vertex( last, endCap[ i ] ), vertex( last, endCap[ i + 1 ] ), vertex( last, endCap[ i + 2 ] ) )
  }

  for ( let i = 0; i < startCap.length; i += 3 ) {
    indices.push( vertex( 0, startCap[ i ] ), vertex( 0, startCap[ i + 2 ] ), vertex( 0, startCap[ i + 1 ] ) )
  }

  return { points, indices: Uint32Array.from( indices ) }
}
