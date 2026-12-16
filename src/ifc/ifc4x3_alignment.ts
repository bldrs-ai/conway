import {
  CantSpan,
  CantedCurve,
  CircleCurve,
  CurveSegment2,
  GradientCurve,
  HorizontalCurve,
  LevelCurve,
  LineCurve,
  LinearReferenceCurve,
  Placement2,
  PlanarCurve,
  PolylineCurve,
  PolynomialCurve,
  SpatialFrame,
  SpiralCurve,
  axis2PlacementLinearMatrix,
  cantShape,
  cosineSpiralFunctions,
  pointByDistance,
  polynomialSpiralFunctions,
  sineSpiralFunctions,
  unit2,
} from '../core/alignment/alignment_curves'
import { LoftSection, sectionRotation } from '../core/alignment/sectioned_solid'
import { Point2 } from '../core/polygon_triangulation'
import {
  IfcAxis2Placement2D,
  IfcAxis2Placement3D,
  IfcAxis2PlacementLinear,
  IfcCartesianPoint,
  IfcCircle,
  IfcClothoid,
  IfcCompositeCurve,
  IfcCosineSpiral,
  IfcCurve,
  IfcCurveSegment,
  IfcDirection,
  IfcGradientCurve,
  IfcLengthMeasure,
  IfcLine,
  IfcParameterValue,
  IfcPlacement,
  IfcPointByDistanceExpression,
  IfcPolyline,
  IfcPolynomialCurve,
  IfcProfileDef,
  IfcSecondOrderPolynomialSpiral,
  IfcSectionedSolidHorizontal,
  IfcSegment,
  IfcSegmentedReferenceCurve,
  IfcSeventhOrderPolynomialSpiral,
  IfcSineSpiral,
  IfcThirdOrderPolynomialSpiral,
} from './ifc4x3_gen'
import EntityTypesIfc4x3 from './ifc4x3_gen/entity_types_ifc4x3.gen'


/**
 * Builds the format-neutral alignment curves of `core/alignment` from
 * IFC4X3 entities read through the IFC4X3 overlay (ifc4x3_overlay.ts),
 * for roadmap ifc-111. Every curve maths decision is in
 * `alignment_curves.ts`, checked there against closed forms; this module
 * only reads attributes and says why it can't when it can't.
 *
 * A failure is a string (the reason), not a throw: one unreadable basis
 * curve should cost the products placed on it, with a warning that names
 * the entity, and never the load.
 *
 * Supported basis curves:
 * - IfcGradientCurve over an IfcCompositeCurve of IfcCurveSegment
 *   (horizontal) with its own IfcCurveSegment list (vertical);
 * - IfcSegmentedReferenceCurve: its base curve with the cant applied
 *   (core CantedCurve; see `AlignmentCurves.canted_` for how the
 *   segments are read);
 * - IfcCompositeCurve of IfcCurveSegment, as a horizontal curve at
 *   elevation 0;
 * - IfcPolyline (web-ifc's sectioned-solid fixture).
 *
 * Supported segment parents: IfcLine, IfcCircle, IfcClothoid, the
 * second-, third- and seventh-order polynomial spirals, IfcSineSpiral,
 * IfcCosineSpiral and IfcPolynomialCurve. Segment bounds must be
 * IfcLengthMeasure, except on an IfcLine, where an IfcParameterValue is a
 * multiple of the line's vector.
 */
export class AlignmentCurves {

  private readonly curves_ = new Map< number, LinearReferenceCurve | string >()

  /**
   * @param curve A basis curve or directrix.
   * @return {LinearReferenceCurve | string} The curve, or why not.
   */
  public curve( curve: IfcCurve ): LinearReferenceCurve | string {

    let result = this.curves_.get( curve.localID )

    if ( result === void 0 ) {

      try {
        result = this.build_( curve )
      } catch ( error ) {
        result = `#${curve.expressID} could not be read: ${( error as Error )?.message}`
      }

      this.curves_.set( curve.localID, result )
    }

    return result
  }

  /**
   * The placement of an IfcAxis2PlacementLinear, in its basis curve's
   * coordinate system.
   *
   * @param placement The placement.
   * @return {number[] | string} A column-major 4×4 matrix, or why not.
   */
  public placementMatrix( placement: IfcAxis2PlacementLinear ): number[] | string {

    const at = this.pointFrame( placement )

    if ( typeof at === 'string' ) {
      return at
    }

    return axis2PlacementLinearMatrix(
        at,
        directionOf( placement.Axis ),
        directionOf( placement.RefDirection ) )
  }

  /**
   * The frame at an IfcAxis2PlacementLinear's location.
   *
   * @param placement The placement.
   * @return {SpatialFrame | string} The frame at the point, or why not.
   */
  public pointFrame( placement: IfcAxis2PlacementLinear ): SpatialFrame | string {

    const location = placement.Location

    if ( !( location instanceof IfcPointByDistanceExpression ) ) {
      return `#${placement.expressID}: Location is ${EntityTypesIfc4x3[ location.type ]}, ` +
        'not an IfcPointByDistanceExpression'
    }

    const read = this.distanceExpression( location )

    if ( typeof read === 'string' ) {
      return read
    }

    const [ curve, distance ] = read

    return pointByDistance(
        curve,
        distance,
        location.OffsetLateral ?? 0,
        location.OffsetVertical ?? 0,
        location.OffsetLongitudinal ?? 0 )
  }

  /**
   * @param expression An IfcPointByDistanceExpression.
   * @return {[LinearReferenceCurve, number] | string} Its basis curve and
   * DistanceAlong as a length, or why not.
   */
  public distanceExpression(
      expression: IfcPointByDistanceExpression ): [ LinearReferenceCurve, number ] | string {

    const curve = this.curve( expression.BasisCurve )

    if ( typeof curve === 'string' ) {
      return curve
    }

    const along = expression.DistanceAlong

    if ( !( along instanceof IfcLengthMeasure ) ) {
      return `#${expression.expressID}: DistanceAlong is an IfcParameterValue, ` +
        'which is read only as a length yet'
    }

    return [ curve, along.Value ]
  }

  /**
   * @param curve The curve.
   * @return {LinearReferenceCurve | string} The curve, or why not.
   */
  private build_( curve: IfcCurve ): LinearReferenceCurve | string {

    if ( curve instanceof IfcSegmentedReferenceCurve ) {

      const base = curve.BaseCurve

      if ( !( base instanceof IfcCurve ) ) {
        return `#${curve.expressID}: BaseCurve is not a curve`
      }

      const baseCurve = this.curve( base )

      return typeof baseCurve === 'string' ? baseCurve : this.canted_( curve, baseCurve )
    }

    if ( curve instanceof IfcGradientCurve ) {

      const base = curve.BaseCurve

      if ( !( base instanceof IfcCompositeCurve ) ) {
        return `#${curve.expressID}: BaseCurve is ${EntityTypesIfc4x3[ base.type ]}, ` +
          'not an IfcCompositeCurve'
      }

      const horizontal = this.horizontal_( base )

      if ( typeof horizontal === 'string' ) {
        return horizontal
      }

      const vertical = this.segments_( curve.Segments, curve.expressID )

      if ( typeof vertical === 'string' ) {
        return vertical
      }

      return new GradientCurve( horizontal, vertical )
    }

    if ( curve instanceof IfcCompositeCurve ) {

      const horizontal = this.horizontal_( curve )

      return typeof horizontal === 'string' ? horizontal : new LevelCurve( horizontal )
    }

    if ( curve instanceof IfcPolyline ) {
      return new PolylineCurve( curve.Points.map( ( point ) => {
        const [ x, y, z ] = point.Coordinates
        return [ x, y, z ?? 0 ] as [ number, number, number ]
      } ) )
    }

    return `#${curve.expressID}: ${EntityTypesIfc4x3[ curve.type ]} is not read as a ` +
      'linear-referencing curve yet'
  }

  /**
   * The cant of an IfcSegmentedReferenceCurve over its base curve.
   *
   * Each IfcCurveSegment's Placement is read in the (distance along,
   * deviating elevation) plane ADD2 defines the cant in: Location's X is
   * where the segment starts along the base curve, its Y the deviating
   * elevation there, and an IfcAxis2Placement3D's Axis carries the roll,
   * (0, sin ψ, cos ψ) with tan ψ = D / b (the cant over the rail-head
   * distance; bSI's sample writes exactly this). A segment runs from its
   * placement to the next segment's, or to EndPoint after the last; its
   * parent curve gives the transition's shape (`cantShape`). An
   * IfcAxis2Placement2D carries no roll, so it reads as ψ = 0.
   *
   * @param curve The segmented reference curve.
   * @param base Its base curve.
   * @return {CantedCurve | string} The canted curve, or why not.
   */
  private canted_(
      curve: IfcSegmentedReferenceCurve,
      base: LinearReferenceCurve ): CantedCurve | string {

    const segments = curve.Segments
    const readings: CantReading[] = []

    for ( const segment of segments ) {

      if ( !( segment instanceof IfcCurveSegment ) ) {
        return `#${curve.expressID}: segment #${segment.expressID} is ` +
          `${EntityTypesIfc4x3[ segment.type ]}, not an IfcCurveSegment`
      }

      const reading = cantReading( segment.Placement )

      if ( typeof reading === 'string' ) {
        return `#${segment.expressID}: ${reading}`
      }

      readings.push( reading )
    }

    const endPoint = curve.EndPoint !== null ? cantReading( curve.EndPoint ) : void 0

    if ( typeof endPoint === 'string' ) {
      return `#${curve.expressID}: EndPoint ${endPoint}`
    }

    const spans: CantSpan[] = []

    for ( let index = 0; index < segments.length; ++index ) {

      const segment = segments[ index ] as IfcCurveSegment
      const start = readings[ index ]
      const end = readings[ index + 1 ] ?? endPoint ?? start
      const parent = segment.ParentCurve
      const scale = parent instanceof IfcLine ? parent.Dir.Magnitude : void 0
      const segmentStart = segmentBound( segment.SegmentStart, scale )
      const segmentLength = segmentBound( segment.SegmentLength, scale )

      if ( segmentStart === void 0 || segmentLength === void 0 ) {
        return `#${segment.expressID}: SegmentStart and SegmentLength must be ` +
          `IfcLengthMeasure on a ${EntityTypesIfc4x3[ parent.type ]} parent`
      }

      const length = Math.abs( segmentLength )
      const sense = segmentLength < 0 ? -1 : 1
      const curvature = parentCurvature( parent, length )

      if ( typeof curvature === 'string' ) {
        return `#${segment.expressID}: ${curvature}`
      }

      const shape = cantShape( ( s ) => curvature( segmentStart + ( sense * s ) ), length )

      if ( typeof shape === 'string' ) {
        return `#${segment.expressID}: ${shape}`
      }

      spans.push( {
        startDistance: start.distance,
        endDistance: start.distance + length,
        startElevation: start.elevation,
        endElevation: end.elevation,
        startRoll: start.roll,
        endRoll: end.roll,
        shape,
      } )
    }

    return new CantedCurve( base, spans )
  }

  /**
   * @param composite A composite of curve segments.
   * @return {HorizontalCurve | string} The horizontal curve, or why not.
   */
  private horizontal_( composite: IfcCompositeCurve ): HorizontalCurve | string {

    const segments = this.segments_( composite.Segments, composite.expressID )

    return typeof segments === 'string' ? segments : new HorizontalCurve( segments )
  }

  /**
   * @param segments A composite's segments.
   * @param owner The composite's express ID, for messages.
   * @return {CurveSegment2[] | string} The planar segments, or why not.
   */
  private segments_(
      segments: readonly IfcSegment[], owner: number | undefined ): CurveSegment2[] | string {

    const result: CurveSegment2[] = []

    for ( const segment of segments ) {

      if ( !( segment instanceof IfcCurveSegment ) ) {
        return `#${owner}: segment #${segment.expressID} is ` +
          `${EntityTypesIfc4x3[ segment.type ]}, not an IfcCurveSegment`
      }

      const planar = curveSegment( segment )

      if ( typeof planar === 'string' ) {
        return planar
      }

      result.push( planar )
    }

    return result
  }
}


/**
 * @param segment An IfcCurveSegment in the plane.
 * @return {CurveSegment2 | string} The segment, or why not.
 */
function curveSegment( segment: IfcCurveSegment ): CurveSegment2 | string {

  const placement = placement2( segment.Placement )

  if ( typeof placement === 'string' ) {
    return `#${segment.expressID}: ${placement}`
  }

  const parent = segment.ParentCurve
  const scale = parent instanceof IfcLine ? parent.Dir.Magnitude : void 0
  const start = segmentBound( segment.SegmentStart, scale )
  const length = segmentBound( segment.SegmentLength, scale )

  if ( start === void 0 || length === void 0 ) {
    return `#${segment.expressID}: SegmentStart and SegmentLength must be ` +
      `IfcLengthMeasure on a ${EntityTypesIfc4x3[ parent.type ]} parent`
  }

  const planar = parentCurve( parent, Math.abs( length ) )

  if ( typeof planar === 'string' ) {
    return `#${segment.expressID}: ${planar}`
  }

  return new CurveSegment2( placement, start, length, planar )
}


/**
 * @param bound SegmentStart or SegmentLength.
 * @param lineScale The parent line's vector magnitude, if the parent is
 * an IfcLine (a parameter there is that many lengths).
 * @return {number | undefined} The bound as a length, if it is one.
 */
function segmentBound(
    bound: IfcLengthMeasure | IfcParameterValue,
    lineScale: number | undefined ): number | undefined {

  if ( bound instanceof IfcLengthMeasure ) {
    return bound.Value
  }

  return lineScale !== void 0 ? bound.Value * lineScale : void 0
}


/**
 * @param curve A curve.
 * @param length The length of the segment it is the parent of, for the
 * trigonometric spirals, whose shape is defined over it.
 * @return {object | undefined} θ(s), κ(s) and the Position of an IfcSpiral
 * conway reads, or undefined for any other curve.
 */
function spiralOf( curve: IfcCurve, length: number ):
    { functions: [ ( s: number ) => number, ( s: number ) => number ], position: IfcPlacement } |
    undefined {
  let functions: [ ( s: number ) => number, ( s: number ) => number ] | undefined
  let position: IfcPlacement | undefined

  if ( curve instanceof IfcClothoid ) {
    functions = polynomialSpiralFunctions( [ void 0, curve.ClothoidConstant ] )
    position = curve.Position
  } else if ( curve instanceof IfcSecondOrderPolynomialSpiral ) {
    functions = polynomialSpiralFunctions(
        [ curve.ConstantTerm, curve.LinearTerm, curve.QuadraticTerm ].map( orUndefined ) )
    position = curve.Position
  } else if ( curve instanceof IfcThirdOrderPolynomialSpiral ) {
    functions = polynomialSpiralFunctions( [
      curve.ConstantTerm, curve.LinearTerm, curve.QuadraticTerm, curve.CubicTerm,
    ].map( orUndefined ) )
    position = curve.Position
  } else if ( curve instanceof IfcSeventhOrderPolynomialSpiral ) {
    functions = polynomialSpiralFunctions( [
      curve.ConstantTerm, curve.LinearTerm, curve.QuadraticTerm, curve.CubicTerm,
      curve.QuarticTerm, curve.QuinticTerm, curve.SexticTerm, curve.SepticTerm,
    ].map( orUndefined ) )
    position = curve.Position
  } else if ( curve instanceof IfcSineSpiral ) {
    functions = sineSpiralFunctions(
        curve.SineTerm, orUndefined( curve.LinearTerm ), orUndefined( curve.ConstantTerm ), length )
    position = curve.Position
  } else if ( curve instanceof IfcCosineSpiral ) {
    functions = cosineSpiralFunctions(
        curve.CosineTerm, orUndefined( curve.ConstantTerm ), length )
    position = curve.Position
  }

  return functions !== void 0 && position !== void 0 ? { functions, position } : void 0
}


/**
 * @param curve A segment's parent curve.
 * @param length The segment's length, for the trigonometric spirals, whose
 * shape is defined over it.
 * @return {PlanarCurve | string} The planar curve, or why not.
 */
function parentCurve( curve: IfcCurve, length: number ): PlanarCurve | string {

  if ( curve instanceof IfcLine ) {

    const [ x, y ] = curve.Pnt.Coordinates
    const [ dx, dy ] = curve.Dir.Orientation.DirectionRatios

    return new LineCurve( x, y, dx, dy )
  }

  if ( curve instanceof IfcCircle ) {

    const position = placement2( curve.Position )

    return typeof position === 'string' ? position : new CircleCurve( position, curve.Radius )
  }

  if ( curve instanceof IfcPolynomialCurve ) {

    const position = placement2( curve.Position )

    if ( typeof position === 'string' ) {
      return position
    }

    // Absent CoefficientsX is x = u, as IfcOpenShell reads it.
    return new PolynomialCurve(
        position, curve.CoefficientsX ?? [ 0, 1 ], curve.CoefficientsY ?? [ 0 ] )
  }

  const spiral = spiralOf( curve, length )
  const functions = spiral?.functions
  const position = spiral?.position

  if ( functions === void 0 || position === void 0 ) {
    return `${EntityTypesIfc4x3[ curve.type ]} #${curve.expressID} is not read as a ` +
      'curve segment parent yet'
  }

  const placement = placement2( position )

  if ( typeof placement === 'string' ) {
    return placement
  }

  return new SpiralCurve( EntityTypesIfc4x3[ curve.type ], placement, functions[ 0 ], functions[ 1 ] )
}


/**
 * @param value A nullable number.
 * @return {number | undefined} It, or undefined for null.
 */
function orUndefined( value: number | null ): number | undefined {
  return value ?? void 0
}


/**
 * A placement's origin and X direction in the plane. A 3D placement is
 * taken in its XY plane, which is where an alignment's 2D curves live.
 *
 * @param placement An IfcAxis2Placement2D or IfcAxis2Placement3D.
 * @return {Placement2 | string} The planar placement, or why not.
 */
function placement2( placement: IfcPlacement ): Placement2 | string {

  if ( !( placement instanceof IfcAxis2Placement2D ) &&
    !( placement instanceof IfcAxis2Placement3D ) ) {
    return `placement #${placement.expressID} is ${EntityTypesIfc4x3[ placement.type ]}`
  }

  const location = placement.Location

  if ( !( location instanceof IfcCartesianPoint ) ) {
    return `placement #${placement.expressID}'s Location is not a Cartesian point`
  }

  const coordinates = location.Coordinates

  const ratios = placement.RefDirection?.DirectionRatios ?? [ 1, 0 ]
  const [ dx, dy ] = unit2( ratios[ 0 ], ratios[ 1 ] )

  return { x: coordinates[ 0 ], y: coordinates[ 1 ], dx, dy }
}


/** A cant segment's placement, read in the (distance, elevation) plane. */
interface CantReading {
  distance: number
  elevation: number

  /** tan ψ (see CantSpan.startRoll). */
  roll: number
}


/**
 * @param placement A cant curve segment's Placement, or a segmented
 * reference curve's EndPoint.
 * @return {CantReading | string} Where it is and how it is rolled, or why
 * not.
 */
function cantReading( placement: IfcPlacement ): CantReading | string {

  if ( !( placement instanceof IfcAxis2Placement2D ) &&
    !( placement instanceof IfcAxis2Placement3D ) ) {
    return `placement #${placement.expressID} is ${EntityTypesIfc4x3[ placement.type ]}`
  }

  const location = placement.Location

  if ( !( location instanceof IfcCartesianPoint ) ) {
    return `placement #${placement.expressID}'s Location is not a Cartesian point`
  }

  const [ distance, elevation ] = location.Coordinates
  let roll = 0

  if ( placement instanceof IfcAxis2Placement3D && placement.Axis !== null ) {

    const [ , sine, cosine ] = placement.Axis.DirectionRatios

    if ( !( cosine > 0 ) ) {
      return `placement #${placement.expressID}'s Axis (0, ${sine}, ${cosine}) ` +
        'rolls the frame a quarter turn or more'
    }

    roll = ( sine ?? 0 ) / cosine
  }

  return { distance, elevation: elevation ?? 0, roll }
}


/**
 * @param curve A cant segment's parent curve.
 * @param length The segment's length.
 * @return {((t: number) => number) | string} Its curvature by arc length
 * along it, or why not.
 */
function parentCurvature(
    curve: IfcCurve, length: number ): ( ( t: number ) => number ) | string {

  if ( curve instanceof IfcLine ) {
    return ( _t ) => 0
  }

  if ( curve instanceof IfcCircle ) {
    return ( _t ) => 1 / curve.Radius
  }

  const spiral = spiralOf( curve, length )

  if ( spiral === void 0 ) {
    return `${EntityTypesIfc4x3[ curve.type ]} #${curve.expressID} is not read as a ` +
      'cant transition yet'
  }

  return spiral.functions[ 1 ]
}


/**
 * @param direction A nullable direction.
 * @return {number[] | undefined} Its ratios, as 3D.
 */
function directionOf( direction: IfcDirection | null ): number[] | undefined {

  if ( direction === null ) {
    return void 0
  }

  const [ x, y, z ] = direction.DirectionRatios

  return [ x, y, z ?? 0 ]
}



/**
 * The directrix and cross sections of an IfcSectionedSolidHorizontal, ready
 * for `loftSections` (core/alignment/sectioned_solid.ts).
 *
 * Each CrossSectionPosition is read on the Directrix (ADD2: the positions
 * are distances along it); OffsetLongitudinal is added to the distance,
 * which is exact on a straight and a sub-millimetre approximation on any
 * curve an alignment uses. Axis and RefDirection, when given, turn the
 * section (see `sectionRotation`).
 *
 * @param solid The solid.
 * @param curves The curve builder.
 * @param profileLoops The profile's loops (outline, then holes) as 2D
 * points, or why not; the caller extracts profiles with its own pipeline.
 * @return {{ curve: LinearReferenceCurve, sections: LoftSection[] } | string}
 * The curve and sections, or why not.
 */
export function sectionedSolidSections(
    solid: IfcSectionedSolidHorizontal,
    curves: AlignmentCurves,
    profileLoops: ( profile: IfcProfileDef ) => Point2[][] | string ):
    { curve: LinearReferenceCurve, sections: LoftSection[] } | string {

  const curve = curves.curve( solid.Directrix )

  if ( typeof curve === 'string' ) {
    return curve
  }

  const profiles = solid.CrossSections
  const positions = solid.CrossSectionPositions

  if ( profiles.length !== positions.length ) {
    return `#${solid.expressID}: ${profiles.length} cross sections but ` +
      `${positions.length} positions`
  }

  const sections: LoftSection[] = []

  for ( let index = 0; index < profiles.length; ++index ) {

    const position = positions[ index ]
    const location = position.Location

    if ( !( location instanceof IfcPointByDistanceExpression ) ) {
      return `#${position.expressID}: Location is not an IfcPointByDistanceExpression`
    }

    const along = location.DistanceAlong

    if ( !( along instanceof IfcLengthMeasure ) ) {
      return `#${location.expressID}: DistanceAlong is an IfcParameterValue, ` +
        'which is read only as a length yet'
    }

    const loops = profileLoops( profiles[ index ] )

    if ( typeof loops === 'string' ) {
      return loops
    }

    const distance = along.Value + ( location.OffsetLongitudinal ?? 0 )
    const axis = directionOf( position.Axis )
    const refDirection = directionOf( position.RefDirection )

    sections.push( {
      distance,
      loops,
      rotation: sectionRotation( curve.frameAt( distance ), axis, refDirection ),
      offsetLateral: location.OffsetLateral ?? 0,
      offsetVertical: location.OffsetVertical ?? 0,
    } )
  }

  return { curve, sections }
}
