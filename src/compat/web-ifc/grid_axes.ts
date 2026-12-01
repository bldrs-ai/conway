import type IfcStepModel from '../../ifc/ifc_step_model'
import {
  IfcCartesianPoint,
  IfcCartesianPointList2D,
  IfcCartesianPointList3D,
  IfcCurve,
  IfcGrid,
  IfcGridAxis,
  IfcIndexedPolyCurve,
  IfcLine,
  IfcLineIndex,
  IfcPolyline,
  IfcProductRepresentation,
  IfcRepresentationMap,
  IfcTrimmedCurve,
} from '../../ifc/ifc4_gen'
import Logger from '../../logging/logger'
import { StepSourceReadError } from '../../step/step_buffer_provider'
import { placementTransform_ } from './spatial_imposter'


/**
 * IfcGrid axes as line data (bldrs-ai/Share#2421).
 *
 * A grid is drawn by its consumer on demand, not streamed: nothing here
 * enters the mesh pipeline. No FlatMesh, no geometry express ID, no picking
 * BVH, no GLB mesh export and no regression digest sees a grid axis, because
 * this module is only reached through `IfcAPI.GetGridAxes`, which none of
 * those paths call. It reads the schema layer and composes placements in
 * TypeScript; it never touches conway-geom or the scene.
 *
 * **Frame.** Every point is in the model's AUTHORED world space: the file's
 * own coordinates, in its own length unit, Z-up, un-recentred. That is the
 * `world` of `IfcAPI.GetAppliedCoordinationMatrix`'s contract, so a consumer
 * places a grid beside the meshes exactly as it maps any authored point:
 *
 *   rendered = A * world
 *
 * with `A` the applied coordination. Returning authored coordinates rather
 * than rendered ones keeps the answer independent of how far the load has
 * got (`A` is derived at the first geometry, so a rendered answer would be
 * wrong before it) and lets a consumer that holds `A` from elsewhere (Share's
 * GLB cache carries it) place the lines without the engine's frame at all.
 * The points are float64 numbers; a georeferenced file's millions of metres
 * survive until the consumer composes them under `A`.
 *
 * **What is drawn.** Each IfcGridAxis's AxisCurve, in the coordinate system
 * of its IfcGrid's ObjectPlacement, as a polyline:
 *
 *   - IfcPolyline: its points, any number of them.
 *   - IfcLine: from `Pnt` along `Dir` for `Dir.Magnitude`. IfcLine is
 *     unbounded in the schema; the vector's magnitude is the only length the
 *     file gives, and it is what the exporters that write one put there.
 *   - IfcTrimmedCurve over an IfcLine, trimmed by IfcCartesianPoint: the
 *     two trim points.
 *   - IfcIndexedPolyCurve, with no Segments or with IfcLineIndex ones: its
 *     points in segment order (the form real exports write; see
 *     indexedPolyCurvePoints_).
 *
 * Anything else (circles and arcs of a radial grid, parameter trims,
 * indexed curves with arc segments) is counted in `skippedAxes`, warned
 * once per grid, and left out. Grid axes are straight in practice; the
 * placement resolver (`IfcGeometryExtraction.gridAxisLine`) makes the same
 * call.
 *
 * `SameSense` is ignored: it orients the axis for placement and offset
 * arithmetic, and a drawn line has no direction.
 *
 * **Schemas.** IFC2x3 and IFC4 parse into the IFC4 schema classes, so both
 * are covered here. IFC4X3 is not claimed: its geometry is gated, a 4X3
 * file the gate refuses never opens (so `GetGridAxes` answers `[]` for its
 * unknown model ID), and grids on the IFC4-compatible 4X3 route
 * (ifc4x3_ifc4_compat.ts) are untested — a named follow-up of Share#2421.
 *
 * **Windowed sources.** Each grid's forward-reference closure (its axes,
 * their curves and points, its placement chain) is pinned resident for the
 * duration of its read, leaving representation roots out: an IfcGrid's
 * Representation is a footprint this does not read. A source read failure
 * (StepSourceReadError) propagates; it is not a missing grid.
 */


/** Which of an IfcGrid's axis lists an axis came from. */
export type GridAxisFamily = 'U' | 'V' | 'W'


/** One IfcGridAxis, as a polyline in authored world space. */
export interface GridAxisLine {

  /** The IfcGridAxis's express ID (-1 for an inline record). */
  expressID: number

  /** Its AxisTag (the label "A", "1", …), or null when the file has none. */
  tag: string | null

  /** The grid axis list it belongs to. */
  family: GridAxisFamily

  /**
   * Flat `[x0, y0, z0, x1, y1, z1, …]`, at least two points, in the model's
   * authored world space (source units, Z-up) — see the module header.
   */
  points: number[]
}


/** One IfcGrid and the axes of it this could draw. */
export interface GridAxes {

  /** The IfcGrid's express ID. */
  expressID: number

  /** Its GlobalId, or null when unreadable. */
  globalId: string | null

  /** Its Name, or null. */
  name: string | null

  /** The axes drawn, U then V then W, each list in file order. */
  axes: GridAxisLine[]

  /** Axes left out because their curve is not one drawn here. */
  skippedAxes: number
}


/* eslint-disable no-magic-numbers */
const IDENTITY: readonly number[] =
  [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
/* eslint-enable no-magic-numbers */


/**
 * Every IfcGrid in the model, with its axes as polylines in authored world
 * space. An empty array for a model without grids.
 *
 * @param model The parsed model, resident or windowed.
 * @return {Promise<GridAxes[]>} One record per IfcGrid, in type-index order.
 */
export async function extractGridAxes( model: IfcStepModel ): Promise< GridAxes[] > {

  const result: GridAxes[] = []
  const seen = new Set< number >()

  // Express IDs straight from the type index: safe on a spilled source,
  // where materialising an entity would read its bytes.
  for ( const expressID of model.expressIDsOfTypes( IfcGrid ) ) {

    if ( seen.has( expressID ) ) {
      continue
    }

    seen.add( expressID )

    const localID = model.resolveExpressID( expressID )

    if ( localID === void 0 ) {
      continue
    }

    const pinned = new Set< number >()

    try {

      if ( model.isSourceExternal ) {

        await model.ensureResidentClosureByLocalID(
            localID, void 0, pinned, void 0, void 0, void 0, void 0,
            ( id ) => isRepresentationRoot_( model, id ) )
      }

      const grid = model.getElementByLocalID( localID )

      if ( !( grid instanceof IfcGrid ) ) {
        continue
      }

      const record = await gridRecord_( model, grid, expressID )

      if ( record !== void 0 ) {
        result.push( record )
      }

    } catch ( error ) {

      if ( error instanceof StepSourceReadError ) {
        throw error
      }

      // One unreadable grid must not cost the others.
      Logger.warning(
          `GetGridAxes: grid could not be read (${String( error )})`, expressID )

    } finally {

      if ( model.isSourceExternal ) {
        model.unpinLocalIDs( pinned )
        model.releaseSourceViews( pinned )
        model.trimSourceResidency()
      }
    }
  }

  return result
}


/**
 * @param model The model.
 * @param localID A record's local ID.
 * @return {boolean} Whether it is a representation root, which the residency
 * walk leaves out (the grid's footprint, never read here).
 */
function isRepresentationRoot_( model: IfcStepModel, localID: number ): boolean {

  const typeID = model.typeIDOf( localID )

  return typeID !== void 0 &&
    ( model.typeIDIsA( typeID, IfcProductRepresentation ) ||
      model.typeIDIsA( typeID, IfcRepresentationMap ) )
}


/**
 * One grid's record: its placement composed once, each axis's curve mapped
 * through it.
 *
 * @param model The model.
 * @param grid The grid, its closure resident.
 * @param expressID The grid's express ID.
 * @return {Promise<GridAxes | undefined>} The record.
 */
async function gridRecord_(
    model: IfcStepModel,
    grid: IfcGrid,
    expressID: number ): Promise< GridAxes | undefined > {

  const placement = grid.ObjectPlacement
  let transform: readonly number[] = IDENTITY

  if ( placement !== null ) {

    const composed = await placementTransform_(
        model, placement.localID, new Map() )

    if ( composed !== void 0 ) {
      transform = composed
    } else {
      // An IfcGridPlacement as a grid's own placement, or a chain that does
      // not compose: draw it in the file's world frame rather than not at all.
      Logger.warning(
          'GetGridAxes: the grid\'s placement does not compose - drawing ' +
          'it in the model\'s world frame.', grid.expressID )
    }
  }

  const axes: GridAxisLine[] = []
  let skippedAxes = 0

  const families: [GridAxisFamily, IfcGridAxis[]][] = [
    ['U', grid.UAxes],
    ['V', grid.VAxes],
    ['W', grid.WAxes ?? []],
  ]

  for ( const [family, list] of families ) {

    for ( const axis of list ) {

      let local: number[] | undefined

      try {
        local = axisCurvePoints_( axis.AxisCurve )
      } catch ( error ) {

        if ( error instanceof StepSourceReadError ) {
          throw error
        }

        local = void 0
      }

      if ( local === void 0 ) {
        ++skippedAxes
        continue
      }

      axes.push( {
        // An inline IfcGridAxis has no express ID; a schema-valid file never
        // writes one (an axis is referenced from its grid's lists).
        expressID: axis.expressID ?? -1,
        tag: axis.AxisTag,
        family: family,
        points: transformPoints_( transform, local ),
      } )
    }
  }

  if ( skippedAxes > 0 ) {
    Logger.warning(
        `GetGridAxes: ${skippedAxes} grid axis curve(s) are not drawn ` +
        '(only polylines, lines, point-trimmed lines and indexed polycurves ' +
        'of line segments are)', grid.expressID )
  }

  return {
    expressID: expressID,
    globalId: readOr_( () => grid.GlobalId, null ),
    name: readOr_( () => grid.Name, null ),
    axes: axes,
    skippedAxes: skippedAxes,
  }
}


/**
 * @param read A field read that may throw on a malformed record.
 * @param fallback What to answer when it does.
 * @return {T} The field, or the fallback.
 */
function readOr_< T >( read: () => T, fallback: T ): T {

  try {
    return read()
  } catch {
    return fallback
  }
}


/**
 * @param coordinates A cartesian point's coordinates, 2D or 3D.
 * @return {number[]} Them as `[x, y, z]`, z defaulting to 0.
 */
function xyz_( coordinates: number[] ): number[] {

  return [coordinates[ 0 ], coordinates[ 1 ], coordinates[ 2 ] ?? 0]
}


/**
 * An axis curve as flat local points, or undefined for a curve this does
 * not draw (see the module header for which).
 *
 * @param curve The IfcGridAxis's AxisCurve.
 * @return {number[] | undefined} `[x, y, z, …]`, at least two points.
 */
function axisCurvePoints_( curve: IfcCurve ): number[] | undefined {

  let points: number[] | undefined

  if ( curve instanceof IfcPolyline ) {

    points = curve.Points.flatMap( ( point ) => xyz_( point.Coordinates ) )

  } else if ( curve instanceof IfcLine ) {

    points = boundedLine_( curve )

  } else if ( curve instanceof IfcTrimmedCurve ) {

    const basis = curve.BasisCurve

    if ( basis instanceof IfcLine ) {

      // Trim1 / Trim2 may each list a point and a parameter; only the point
      // is used, and a parameter-only trim leaves the axis undrawn.
      const start = curve.Trim1.find( ( trim ) => trim instanceof IfcCartesianPoint )
      const end = curve.Trim2.find( ( trim ) => trim instanceof IfcCartesianPoint )

      if ( start instanceof IfcCartesianPoint && end instanceof IfcCartesianPoint ) {
        points = [...xyz_( start.Coordinates ), ...xyz_( end.Coordinates )]
      }
    }

  } else if ( curve instanceof IfcIndexedPolyCurve ) {

    points = indexedPolyCurvePoints_( curve )
  }

  // eslint-disable-next-line no-magic-numbers
  if ( points === void 0 || points.length < 6 || !points.every( Number.isFinite ) ) {
    return
  }

  return points
}


/**
 * An IfcIndexedPolyCurve's points, in segment order.
 *
 * Without Segments, the point list is the polyline. With them, each
 * IfcLineIndex lists 1-based indices into it, and consecutive segments share
 * their end point, which is written once. This is the form Revit and Tekla
 * IFC4 exports write grid axes in: one `IFCLINEINDEX((1,2))` over a two-point
 * list (every axis of the D3D224 shard, 272 of them). An IfcArcIndex segment
 * leaves the whole axis undrawn, as an arc axis is elsewhere.
 *
 * @param curve The indexed poly curve.
 * @return {number[] | undefined} `[x, y, z, …]`, or undefined.
 */
function indexedPolyCurvePoints_( curve: IfcIndexedPolyCurve ): number[] | undefined {

  const list = curve.Points

  if ( !( list instanceof IfcCartesianPointList2D ||
      list instanceof IfcCartesianPointList3D ) ) {
    return
  }

  const coordinates = list.CoordList
  const segments = curve.Segments

  if ( segments === null ) {
    return coordinates.flatMap( xyz_ )
  }

  const points: number[] = []
  let last = -1

  for ( const segment of segments ) {

    if ( !( segment instanceof IfcLineIndex ) ) {
      return
    }

    for ( const oneBased of segment.Value ) {

      const coordinate = coordinates[ oneBased - 1 ]

      if ( coordinate === void 0 ) {
        return
      }

      if ( oneBased !== last ) {
        points.push( ...xyz_( coordinate ) )
        last = oneBased
      }
    }
  }

  return points
}


/**
 * @param line An IfcLine axis.
 * @return {number[] | undefined} `Pnt` and `Pnt + Magnitude * unit(Dir)`, or
 * undefined when the direction or magnitude gives no length.
 */
function boundedLine_( line: IfcLine ): number[] | undefined {

  const origin = xyz_( line.Pnt.Coordinates )
  const vector = line.Dir
  const ratios = xyz_( vector.Orientation.DirectionRatios )
  const length = Math.hypot( ratios[ 0 ], ratios[ 1 ], ratios[ 2 ] )
  const magnitude = vector.Magnitude

  if ( !( length > 0 ) || !( magnitude > 0 ) ) {
    return
  }

  const scale = magnitude / length

  return [
    ...origin,
    origin[ 0 ] + ratios[ 0 ] * scale,
    origin[ 1 ] + ratios[ 1 ] * scale,
    origin[ 2 ] + ratios[ 2 ] * scale,
  ]
}


/**
 * @param transform Column-major 4x4, float64 (gl-matrix's layout, as
 * coordination_f64 composes).
 * @param local Flat `[x, y, z, …]`.
 * @return {number[]} The points mapped through it, float64.
 */
function transformPoints_( transform: readonly number[], local: number[] ): number[] {

  const out = new Array< number >( local.length )
  const m = transform

  /* eslint-disable no-magic-numbers */
  for ( let i = 0; i < local.length; i += 3 ) {

    const x = local[ i ]
    const y = local[ i + 1 ]
    const z = local[ i + 2 ]

    out[ i ] = m[ 0 ] * x + m[ 4 ] * y + m[ 8 ] * z + m[ 12 ]
    out[ i + 1 ] = m[ 1 ] * x + m[ 5 ] * y + m[ 9 ] * z + m[ 13 ]
    out[ i + 2 ] = m[ 2 ] * x + m[ 6 ] * y + m[ 10 ] * z + m[ 14 ]
  }
  /* eslint-enable no-magic-numbers */

  return out
}

