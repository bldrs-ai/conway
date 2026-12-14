/**
 * Ear-clipping triangulation of a simple polygon with holes, in the plane.
 *
 * For the caps of meshes built in TypeScript (`core/alignment/sectioned_solid.ts`),
 * which have a profile outline and its voids and no native profile object to
 * hand to conway-geom. Holes are joined to the outline by a bridge from each
 * hole's rightmost vertex to a visible outline vertex (Eberly, "Triangulation
 * by Ear Clipping", §3), rightmost hole first, then the merged ring is
 * clipped. O(n²), which is fine for cross-section profiles (tens to hundreds
 * of points); it is not meant for terrain.
 */

/** A 2D point. */
export type Point2 = readonly [ number, number ]


/**
 * @param ring A closed ring (without a repeated end point).
 * @return {number} Twice its signed area, positive counter-clockwise.
 */
export function signedArea2( ring: readonly Point2[] ): number {

  let area = 0

  for ( let i = 0, j = ring.length - 1; i < ring.length; j = i++ ) {
    area += ( ring[ j ][ 0 ] * ring[ i ][ 1 ] ) - ( ring[ i ][ 0 ] * ring[ j ][ 1 ] )
  }

  return area
}


/**
 * @param a
 * @param b
 * @param c
 * @return {number} Twice the signed area of abc, positive counter-clockwise.
 */
function orient( a: Point2, b: Point2, c: Point2 ): number {
  return ( ( b[ 0 ] - a[ 0 ] ) * ( c[ 1 ] - a[ 1 ] ) ) - ( ( b[ 1 ] - a[ 1 ] ) * ( c[ 0 ] - a[ 0 ] ) )
}


/**
 * @param p
 * @param a
 * @param b
 * @param c A counter-clockwise triangle.
 * @return {boolean} Whether p is inside abc or on its boundary.
 */
function inTriangle( p: Point2, a: Point2, b: Point2, c: Point2 ): boolean {
  return orient( a, b, p ) >= 0 && orient( b, c, p ) >= 0 && orient( c, a, p ) >= 0
}


/**
 * Join one hole into the ring (indices into `points`), bridging from the
 * hole's rightmost vertex to a visible ring vertex.
 *
 * @param points All points.
 * @param ring The outline so far (counter-clockwise), as indices.
 * @param hole The hole (clockwise), as indices.
 * @return {number[]} The merged ring.
 */
function bridgeHole( points: readonly Point2[], ring: number[], hole: readonly number[] ): number[] {

  // The hole's rightmost vertex M.
  let mIndex = 0

  for ( let i = 1; i < hole.length; ++i ) {
    if ( points[ hole[ i ] ][ 0 ] > points[ hole[ mIndex ] ][ 0 ] ) {
      mIndex = i
    }
  }

  const m = points[ hole[ mIndex ] ]

  // Cast a ray from M toward +X and find the nearest ring edge it hits.
  let bestX = Infinity
  let bestEdge = -1

  for ( let i = 0; i < ring.length; ++i ) {

    const a = points[ ring[ i ] ]
    const b = points[ ring[ ( i + 1 ) % ring.length ] ]

    if ( ( a[ 1 ] > m[ 1 ] ) === ( b[ 1 ] > m[ 1 ] ) ) {
      continue
    }

    const x = a[ 0 ] + ( ( ( m[ 1 ] - a[ 1 ] ) * ( b[ 0 ] - a[ 0 ] ) ) / ( b[ 1 ] - a[ 1 ] ) )

    if ( x >= m[ 0 ] && x < bestX ) {
      bestX = x
      bestEdge = i
    }
  }

  let bridge: number

  if ( bestEdge < 0 ) {

    // No edge to the right (a degenerate hole on the outline): bridge to
    // the nearest ring vertex.
    bridge = 0
    let bestDistance = Infinity

    ring.forEach( ( index, at ) => {
      const p = points[ index ]
      const distance = Math.hypot( p[ 0 ] - m[ 0 ], p[ 1 ] - m[ 1 ] )
      if ( distance < bestDistance ) {
        bestDistance = distance
        bridge = at
      }
    } )
  } else {

    // The hit edge's endpoint with the larger x is a candidate P; any ring
    // vertex inside triangle (M, I, P) that is reflex blocks it, and the one
    // making the smallest angle with the ray is taken instead.
    const a = ring[ bestEdge ]
    const b = ring[ ( bestEdge + 1 ) % ring.length ]
    const pAt = points[ a ][ 0 ] > points[ b ][ 0 ] ? bestEdge : ( bestEdge + 1 ) % ring.length
    const p = points[ ring[ pAt ] ]
    const hit: Point2 = [ bestX, m[ 1 ] ]

    bridge = pAt

    let bestAngle = Infinity
    const triangle: [ Point2, Point2, Point2 ] =
      orient( m, hit, p ) >= 0 ? [ m, hit, p ] : [ m, p, hit ]

    for ( let i = 0; i < ring.length; ++i ) {

      if ( i === pAt ) {
        continue
      }

      const q = points[ ring[ i ] ]

      if ( !inTriangle( q, triangle[ 0 ], triangle[ 1 ], triangle[ 2 ] ) ) {
        continue
      }

      const angle = Math.abs( Math.atan2( q[ 1 ] - m[ 1 ], q[ 0 ] - m[ 0 ] ) )

      if ( angle < bestAngle ) {
        bestAngle = angle
        bridge = i
      }
    }
  }

  // ring[0..bridge], hole from M around and back to M, ring[bridge..].
  const merged = ring.slice( 0, bridge + 1 )

  for ( let i = 0; i <= hole.length; ++i ) {
    merged.push( hole[ ( mIndex + i ) % hole.length ] )
  }

  merged.push( ...ring.slice( bridge ) )

  return merged
}


/**
 * Triangulate a polygon with holes.
 *
 * @param outer The outline, either orientation, no repeated end point.
 * @param holes The holes, either orientation.
 * @return {number[]} Triangles as indices into [outer, ...holes]
 * concatenated, counter-clockwise when the outline is counter-clockwise
 * (that is, wound like the outline as given after normalising it CCW).
 */
export function triangulatePolygon(
    outer: readonly Point2[], holes: readonly ( readonly Point2[] )[] = [] ): number[] {

  const points: Point2[] = [ ...outer ]
  let ring = outer.map( ( _, index ) => index )

  if ( signedArea2( outer ) < 0 ) {
    ring.reverse()
  }

  const holeRings: number[][] = []

  for ( const hole of holes ) {

    if ( hole.length < 3 ) {
      continue
    }

    const base = points.length
    points.push( ...hole )

    const indices = hole.map( ( _, index ) => base + index )

    if ( signedArea2( hole ) > 0 ) {
      indices.reverse()
    }

    holeRings.push( indices )
  }

  // Rightmost holes first, so later bridges can't cross earlier ones.
  const rightmost = ( hole: number[] ) => Math.max( ...hole.map( ( i ) => points[ i ][ 0 ] ) )

  holeRings.sort( ( a, b ) => rightmost( b ) - rightmost( a ) )

  for ( const hole of holeRings ) {
    ring = bridgeHole( points, ring, hole )
  }

  return clipEars( points, ring )
}


/**
 * @param points All points.
 * @param ring A counter-clockwise ring as indices, possibly with bridge seams.
 * @return {number[]} Triangles.
 */
function clipEars( points: readonly Point2[], ring: number[] ): number[] {

  const triangles: number[] = []
  const remaining = ring.slice()
  let guard = remaining.length * remaining.length

  while ( remaining.length > 3 && guard-- > 0 ) {

    let clipped = false

    for ( let i = 0; i < remaining.length; ++i ) {

      const ia = remaining[ ( i + remaining.length - 1 ) % remaining.length ]
      const ib = remaining[ i ]
      const ic = remaining[ ( i + 1 ) % remaining.length ]
      const a = points[ ia ]
      const b = points[ ib ]
      const c = points[ ic ]

      if ( orient( a, b, c ) <= 0 ) {
        continue
      }

      let blocked = false

      for ( const other of remaining ) {

        if ( other === ia || other === ib || other === ic ) {
          continue
        }

        const p = points[ other ]

        // A bridge seam repeats points; a duplicate of a corner doesn't block.
        if ( ( p[ 0 ] === a[ 0 ] && p[ 1 ] === a[ 1 ] ) ||
          ( p[ 0 ] === b[ 0 ] && p[ 1 ] === b[ 1 ] ) ||
          ( p[ 0 ] === c[ 0 ] && p[ 1 ] === c[ 1 ] ) ) {
          continue
        }

        if ( inTriangle( p, a, b, c ) ) {
          blocked = true
          break
        }
      }

      if ( blocked ) {
        continue
      }

      triangles.push( ia, ib, ic )
      remaining.splice( i, 1 )
      clipped = true
      break
    }

    if ( !clipped ) {

      // Only collinear or self-touching corners are left: drop a flat one,
      // or fan what remains rather than lose the cap.
      const flat = remaining.findIndex( ( _, i ) => orient(
          points[ remaining[ ( i + remaining.length - 1 ) % remaining.length ] ],
          points[ remaining[ i ] ],
          points[ remaining[ ( i + 1 ) % remaining.length ] ] ) === 0 )

      if ( flat >= 0 ) {
        remaining.splice( flat, 1 )
        continue
      }

      for ( let i = 1; i + 1 < remaining.length; ++i ) {
        triangles.push( remaining[ 0 ], remaining[ i ], remaining[ i + 1 ] )
      }

      return triangles
    }
  }

  if ( remaining.length === 3 &&
    orient( points[ remaining[ 0 ] ], points[ remaining[ 1 ] ], points[ remaining[ 2 ] ] ) > 0 ) {
    triangles.push( remaining[ 0 ], remaining[ 1 ], remaining[ 2 ] )
  }

  return triangles
}
