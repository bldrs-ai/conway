import {
  ConwayGeometry,
  ParamsGetSweptDiskSolid,
  ParamsGetSweptAreaWithReference,
  GeometryObject,
  ParamsAxis2Placement3D,
  ParamsCartesianTransformationOperator3D,
  Vector3,
  Segment,
  ParamsGetIfcIndexedPolyCurve,
  ParamsGetIfcIndexedPolyCurve3D,
  CurveObject,
  ParamsGetAxis2Placement2D,
  ParamsGetCircleCurve,
  ParamsCreateNativeIfcProfile,
  ParamsGetExtrudedAreaSolid,
  ParamsGetRevolvedAreaSolid,
  ParamsGetBooleanResult,
  BlendMode,
  Vector2,
  ParamsGetIfcCircle,
  ParamsGetIfcTrimmedCurve,
  ParamsGetHalfspaceSolid,
  ParamsGetLoop,
  Bound3DObject,
  ParamsCreateBound3D,
  ParamsAddFaceToGeometry,
  ParamsAddFaceToGeometrySimple,
  SurfaceObject,
  ParamsGetRectangleProfileCurve,
  ParamsRelVoidSubtract,
  StdVector,
  ParamsAxis1Placement3D,
  ParamsGetBSplineCurve,
  BSplineSurface,
  TrimmingArguments,
  TrimmingSelect,
  ParamsGetEllipseCurve,
  ParamsTransformProfile,
  ParamsGetCShapeCurve,
  ParamsGetIShapeCurve,
  ParamsGetLShapeCurve,
  ParamsGetTShapeCurve,
  ParamsGetUShapeCurve,
  ParamsGetZShapeCurve,
  ParamsGetTriangulatedFaceSetGeometry,
  ParamsGetPolyCurve,
  ParamsGetPolygonalBoundedHalfspace,
  ParamsGetIfcLine,
  NativeTransform4x4,
  NativeTransform3x3,
  FlattenedPointsResult,
} from '../../dependencies/conway-geom'
import { Uint32Sink } from '../step/parsing/uint32_sink'
import { StepBufferNotResidentError, StepSourceReadError } from '../step/step_buffer_provider'
import {
  DanglingReferenceError,
  isUnresolvedReferenceError,
  unresolvedReferenceError,
} from '../step/dangling_reference_error'
import { DanglingPlacementError } from './dangling_placement_error'
import { CanonicalMaterial, ColorRGBA, exponentToRoughness } from '../core/canonical_material'
import { CanonicalMesh, CanonicalMeshType } from '../core/canonical_mesh'
import type { IfcModelGeometry } from './ifc_model_geometry'
import { freeBSplineSurfaceVectors } from '../core/free_bspline_surface'
import { CanonicalProfile } from '../core/canonical_profile'
import {
  NamedUnitView,
  conicParameterToDegrees,
  planeAngleToRadians,
  siBaseUnitsPerUnit,
} from '../core/named_units'
import { unitDirection } from '../core/unit_direction'
import {
  ParameterKnot,
  TrimPoint,
  parametersFromKnots,
  trimByParameter,
} from '../core/curve_parameter_trim'
import {
  PrimitiveMesh,
  coneMesh,
  cylinderMesh,
  rectangularPyramidMesh,
  sphereMesh,
} from '../core/csg_primitives'
import { CountProgressCallback, yieldToEventLoop } from '../core/progress'
import { ObjectPool } from '../core/native_pool'
import {
  NativeULongVector,
  NativeUintVector,
  NativeVectorBound3D,
  NativeVectorCurve,
  NativeVectorGeometry,
  NativeVectorGeometryCollection,
  NativeVectorGlmVec2,
  NativeVectorGlmVec3,
  NativeVectorIndexedPolygonalFace,
  NativeVectorProfile,
  NativeVectorSegment,
  WasmModule,
} from '../core/native_types'
import { ExtractResult } from '../core/shared_constants'
import {
  IfcArbitraryClosedProfileDef,
  IfcAxis2Placement2D,
  IfcAxis2Placement3D,
  IfcBooleanResult,
  IfcArcIndex,
  IfcCartesianPointList2D,
  IfcCartesianPointList3D,
  IfcCartesianTransformationOperator3D,
  IfcCircleProfileDef,
  IfcColourRgb,
  IfcCompositeProfileDef,
  IfcDirection,
  IfcExtrudedAreaSolid,
  IfcGrid,
  IfcGridAxis,
  IfcGridPlacement,
  IfcIndexedPolyCurve,
  IfcIndexedPolygonalFaceWithVoids,
  IfcLocalPlacement,
  IfcMappedItem,
  IfcNormalisedRatioMeasure,
  IfcObjectPlacement,
  IfcPolygonalFaceSet,
  IfcProduct,
  IfcReflectanceMethodEnum,
  IfcProfileDef,
  IfcRepresentation,
  IfcRepresentationItem,
  IfcSpace,
  IfcSpecularExponent,
  IfcSpecularRoughness,
  IfcStyledItem,
  IfcSurfaceStyle,
  IfcSurfaceStyleRefraction,
  IfcSurfaceStyleRendering,
  IfcSurfaceStyleShading,
  IfcPresentationStyleAssignment,
  IfcSurfaceSide,
  IfcBooleanClippingResult,
  IfcCompositeCurve,
  IfcPolyline,
  IfcTrimmedCurve,
  IfcCartesianPoint,
  IfcParameterValue,
  IfcCurve,
  IfcTrimmingPreference,
  IfcCircle,
  IfcHalfSpaceSolid,
  IfcPlane,
  IfcBoundingBox,
  IfcShellBasedSurfaceModel,
  IfcFace,
  IfcPolyLoop,
  IfcFacetedBrep,
  IfcRelAssociatesMaterial,
  IfcShapeRepresentation,
  IfcMaterialList,
  IfcMaterialDefinitionRepresentation,
  IfcMaterialLayerSetUsage,
  IfcMaterial,
  IfcRelVoidsElement,
  IfcRectangleProfileDef,
  IfcFeatureElementSubtraction,
  IfcMaterialProfileSet,
  IfcMaterialConstituentSet,
  IfcMaterialConstituent,
  IfcMaterialProfile,
  IfcProject,
  IfcUnitAssignment,
  IfcDerivedUnit,
  IfcMonetaryUnit,
  IfcNamedUnit,
  IfcSIUnit,
  IfcSIPrefix,
  IfcUnitEnum,
  IfcSIUnitName,
  IfcConversionBasedUnit,
  IfcFaceBasedSurfaceModel,
  IfcConnectedFaceSet,
  IfcArbitraryProfileDefWithVoids,
  IfcAdvancedBrep,
  IfcAdvancedFace,
  IfcBSplineCurve,
  IfcBSplineSurface,
  IfcBSplineSurfaceWithKnots,
  IfcRationalBSplineSurfaceWithKnots,
  IfcCylindricalSurface,
  IfcSurfaceOfRevolution,
  IfcSurfaceOfLinearExtrusion,
  IfcRationalBSplineCurveWithKnots,
  IfcAxis1Placement,
  IfcArbitraryOpenProfileDef,
  IfcBSplineCurveWithKnots,
  IfcEdgeLoop,
  IfcEdgeCurve,
  IfcVertexPoint,
  IfcRectangleHollowProfileDef,
  IfcEllipseProfileDef,
  IfcCircleHollowProfileDef,
  IfcIShapeProfileDef,
  IfcUShapeProfileDef,
  IfcDerivedProfileDef,
  IfcCartesianTransformationOperator2D,
  IfcCartesianTransformationOperator2DnonUniform,
  IfcLShapeProfileDef,
  IfcCShapeProfileDef,
  IfcTShapeProfileDef,
  IfcZShapeProfileDef,
  IfcRelAggregates,
  IfcRelDefinesByType,
  IfcTypeObject,
  IfcObjectDefinition,
  IfcTriangulatedFaceSet,
  IfcPolygonalBoundedHalfSpace,
  IfcSurface,
  IfcLine,
  IfcEllipse,
  IfcMaterialLayerSet,
  IfcSweptDiskSolid,
  IfcFixedReferenceSweptAreaSolid,
  IfcSurfaceCurveSweptAreaSolid,
  IfcBlock,
  IfcCsgPrimitive3D,
  IfcCsgSolid,
  IfcSphere,
  IfcRightCircularCone,
  IfcRightCircularCylinder,
  IfcRectangularPyramid,
  IfcFacetedBrepWithVoids,
  IfcSolidModel,
  IfcTessellatedFaceSet,
  IfcRoundedRectangleProfileDef,
  IfcMaterialProfileSetUsage,
  IfcCompositeCurveSegment,
  IfcRevolvedAreaSolid,
  IfcFaceSurface,
  IfcVirtualGridIntersection,
  IfcBooleanOperator,
} from './ifc4_gen'
import EntityTypesIfc from './ifc4_gen/entity_types_ifc.gen'
import { IfcMaterialCache } from './ifc_material_cache'
import { IfcSceneBuilder, IfcSceneTransform } from './ifc_scene_builder'
import IfcStepModel from './ifc_step_model'
import * as Ifc4x3 from './ifc4x3_gen'
import EntityTypesIfc4x3 from './ifc4x3_gen/entity_types_ifc4x3.gen'
import { AlignmentCurves, sectionedSections } from './ifc4x3_alignment'
import {
  LoftMesh,
  ReferenceSweepCurve,
  loftSections,
  sampleDistances,
} from '../core/alignment/sectioned_solid'
import { Point2 } from '../core/polygon_triangulation'
import Logger, { DATA_DEFECT } from '../logging/logger'
import {
  arraysToWasmHeap, arrayToWasmHeap, freeAll, wasmHeapView, withRelease,
} from '../core/wasm_heap'
// import fs from 'fs'
import Environment, { EnvironmentType } from '../utilities/environment'
import { REFLECTANCE_METHOD_PERMISSIVE,
  MATERIAL_RELATED_OBJECTS_PERMISSIVE } from './ifc_parser_quirks'
import IfcModelCurves from './ifc_model_curves'
import { CsgMemoization, CsgOperationType } from '../core/csg_operations'
import { MemoizationCapture, RegressionCaptureState } from '../core/regression_capture_state'
import { ParamsGetBlock } from '../../dependencies/conway-geom/interface/parameters/params_get_block'
import { GEOMETRY_MEMOIZATION_BUDGET } from '../step/step_model_base'


type Mutable<T> = { -readonly [P in keyof T]: T[P] }

// Await cadence for extractIFCGeometryDataAsync: long enough that yielding
// doesn't dominate, short enough that browser paint + watchdogs stay live.
const DEFAULT_GEOMETRY_YIELD_INTERVAL_MS = 50

// IfcVirtualGridIntersection.IntersectingAxes is LIST [2:2] and
// OffsetDistances LIST [2:3], the third entry displacing the intersection
// along the grid placement's z axis.
const GRID_INTERSECTION_AXIS_COUNT = 2
const GRID_INTERSECTION_Z_OFFSET = 2

// Sine of the smallest angle two grid axes may cross at and still be treated
// as intersecting. Grid axes cross at architectural angles, so this only has
// to separate "crossing" from "drawn along each other" (or from an axis with
// no length at all).
const GRID_AXIS_PARALLEL_EPSILON = 1e-9


/**
 * Extract a specular highlight, converting specular exponents to a roughness value.
 *
 * @param from The scalar of either an exponent or a roughness to extract.
 * @return {number} A roughness value 1 (roughest) to zero (full specular/mirror).
 */
export function extractSpecularHighlight(
    from: IfcSpecularExponent | IfcSpecularRoughness | null): number | undefined {

  if (from === null) {
    return void 0
  }

  if (from instanceof IfcSpecularExponent) {

    return exponentToRoughness(from.Value)
  }

  return from.Value
}

/**
 * Extract an IFC Colour into our RGBA color, using premultiplied alpha.
 *
 * Transparency is usually handled via pre-multiplied alpha, and this is what
 * gltf (for example) expects.
 *
 * @param from The color to extract.
 * @param alpha The alpha value to be associated with the colour.
 * @return {ColorRGBA} The created colour.
 */
export function extractColorRGBPremultiplied(from: IfcColourRgb, alpha: number = 1): ColorRGBA {
  return [from.Red * alpha, from.Green * alpha, from.Blue * alpha, alpha]
}

/**
 * Extract an IFC Colour into our RGBA color.
 *
 * @param from The color to extract.
 * @param alpha The alpha value to be associated with the colour.
 * @return {ColorRGBA} The created colour.
 */
export function extractColorRGB(from: IfcColourRgb, alpha: number = 1): ColorRGBA {

  return [from.Red, from.Green, from.Blue, alpha]
}

/**
 * Use to extract a color or a factor from a color/factor select.
 *
 * @param from The color or factor to extract this from.
 * @param surfaceColor The surface color (if this is a factor), which will be used to
 * create the factor.
 * @param alpha The alpha to use for this.
 * @return {ColorRGBA}
 */
export function extractColorOrFactor(
    from: IfcColourRgb | IfcNormalisedRatioMeasure,
    surfaceColor: ColorRGBA, alpha: number = 1): ColorRGBA {

  if (from instanceof IfcColourRgb) {
    return extractColorRGB(from, alpha)
  } else {

    const factor = from.Value

    return [
      factor * surfaceColor[0],
      factor * surfaceColor[1],
      factor * surfaceColor[2],
      alpha * surfaceColor[3],
    ]
  }
}

/**
 * Use to extract a color or a factor from a color/factor select.
 *
 * @param from The color or factor to extract this from.
 * @param surfaceColor The surface color (if this is a factor), which will be used to
 * create the factor.
 * @param alpha The alpha to use for this.
 * @return {ColorRGBA}
 */
export function extractColorOrFactorMultiply(
    from: IfcColourRgb | IfcNormalisedRatioMeasure,
    surfaceColor: ColorRGBA, alpha: number = 1): ColorRGBA {

  if (from instanceof IfcColourRgb) {
    const extracted = extractColorRGB(from, alpha)

    return [
      extracted[ 0 ] * surfaceColor[ 0 ],
      extracted[ 1 ] * surfaceColor[ 1 ],
      extracted[ 2 ] * surfaceColor[ 2 ],
      extracted[ 3 ] * surfaceColor[ 3 ],
    ]
  } else {

    const factor = from.Value

    return [
      factor * surfaceColor[0],
      factor * surfaceColor[1],
      factor * surfaceColor[2],
      alpha * surfaceColor[3],
    ]
  }
}

/**
 * Handles Geometry data extraction from a populated IfcStepModel
 * Can export to OBJ, GLTF (Draco), GLB (Draco)
 */
/**
 * Starting capacities for the reused polygonal-faceset sinks: enough that a
 * typical faceset never reallocates, while still growing for outliers.
 */
/**
 * Vtable coordinates of IfcPolygonalFaceSet.Faces and
 * IfcIndexedPolygonalFace.CoordIndex, mirroring their generated
 * getters. The equivalence test in uint32_sink.test.ts fails loudly if
 * codegen ever moves them.
 */
const FACES_FIELD_OFFSET = 2
const FACES_FIELD_BASE_OFFSET = 1
const FACES_FIELD_DEPTH = 4

/** IfcRelAggregates.RelatedObjects — see IfcRelAggregates.gen.ts. */
const REL_AGGREGATES_RELATED_OFFSET = 5
const REL_AGGREGATES_RELATED_BASE = 4
const REL_AGGREGATES_RELATED_DEPTH = 3

/** IfcRelAggregates.RelatingObject — see IfcRelAggregates.gen.ts. */
const REL_AGGREGATES_RELATING_OFFSET = 4
const REL_AGGREGATES_RELATING_BASE = 4
const REL_AGGREGATES_RELATING_DEPTH = 3

/** IfcRelAssociates.RelatedObjects — see IfcRelAssociates.gen.ts. */
const REL_ASSOCIATES_RELATED_OFFSET = 4
const REL_ASSOCIATES_RELATED_BASE = 4
const REL_ASSOCIATES_RELATED_DEPTH = 2

/** IfcRelDefinesByType.RelatedObjects — see IfcRelDefinesByType.gen.ts. */
const REL_DEFINES_BY_TYPE_RELATED_OFFSET = 4
const REL_DEFINES_BY_TYPE_RELATED_BASE = 4
const REL_DEFINES_BY_TYPE_RELATED_DEPTH = 3

/** IfcRelDefinesByType.RelatingType — see IfcRelDefinesByType.gen.ts. */
const REL_DEFINES_BY_TYPE_RELATING_OFFSET = 5
const REL_DEFINES_BY_TYPE_RELATING_BASE = 4
const REL_DEFINES_BY_TYPE_RELATING_DEPTH = 3
const COORD_INDEX_FIELD_OFFSET = 0

const POLYGONAL_INDEX_SINK_CAPACITY = 65536
const POLYGONAL_FACE_SINK_CAPACITY = 16384

/** What an IfcBooleanResult's FirstOperand / SecondOperand can be. */
type BooleanOperand =
  IfcBooleanResult |
  IfcCsgPrimitive3D |
  IfcHalfSpaceSolid |
  IfcSolidModel |
  IfcTessellatedFaceSet


export { RELEASED_TOPOLOGY_EXIT_CODE } from './released_topology_exit'

export class IfcGeometryExtraction {
  /* Reused across polygonal-faceset extractions; see extractPolygonalFaceSet. */
  private readonly polygonalIndexSink_ = new Uint32Sink( POLYGONAL_INDEX_SINK_CAPACITY )
  private readonly polygonalStartIndexSink_ = new Uint32Sink( POLYGONAL_FACE_SINK_CAPACITY )
  private readonly polygonalFaceOffsetSink_ = new Uint32Sink( POLYGONAL_FACE_SINK_CAPACITY )
  private readonly polygonalStartOffsetSink_ = new Uint32Sink( POLYGONAL_FACE_SINK_CAPACITY )

  /* Guards the sinks against a re-entrant faceset extraction. */
  private polygonalSinksInUse_ = false


   
  private readonly TWO_DIMENSIONS: number = 2
  private readonly THREE_DIMENSIONS: number = 3

  private wasmModule: WasmModule

  public readonly scene: IfcSceneBuilder

  public readonly voidScene: IfcSceneBuilder

  public readonly materials: IfcMaterialCache

  public readonly voidMaterials: IfcMaterialCache

  private readonly relVoidsMap: Map<number, number>

  public readonly curves: IfcModelCurves

  public readonly csgOperations: CsgMemoization

  private readonly productToVoidGeometryMap: Map<number, number[]>

  /**
   * The natives relVoidSubtract made, so {@link applyRelVoidToRepresentation}
   * can tell one it is replacing from a mesh someone else stored (conway#816).
   */
  private readonly relVoidResults_ = new WeakSet< GeometryObject >()

  /**
   * relVoidSubtract results a later product's result replaced in the store,
   * waiting to be freed by {@link releaseReplacedGeometry}.
   */
  private replacedRelVoidResults_: GeometryObject[] = []

  /**
   * How many whole-model walks ({@link extractIFCGeometryDataIncremental})
   * are open; non-zero while one runs. The walk has no pump consumer, so
   * with no scene listener attached a replaced rel-void result is freed at
   * the replacement rather than queued (conway#827). A count, not a flag,
   * so walks that end out of order (one abandoned while another runs)
   * cannot leave it set, like StepModelBase's bounded memoization scopes.
   */
  private wholeModelWalkDepth_: number = 0

  /**
   * Alignment curves read through the model's IFC4X3 overlay (ifc-111),
   * built on first use; undefined for every model without one.
   */
  private alignmentCurves_?: AlignmentCurves

  private linearScalingFactor: number

  /**
   * Radians per unit of the project's PLANEANGLEUNIT, or undefined when it
   * declares none (or one that can't be read). Undefined keeps the angle
   * conventions this extractor had before it read the unit: conic trim
   * parameters as degrees, IfcRevolvedAreaSolid.Angle as radians. Those
   * conventions are each right for one unit and wrong for the other, so a
   * declared unit replaces both (roadmap ifc-121; web-ifc fixtures
   * surface-curve-swept, fixed-reference-swept).
   */
  private planeAngleRadiansPerUnit: number | undefined

  private ifcProjectName:string | null

  private circleSegments: number = 12

  private paramsGetBooleanResultPool: ObjectPool<ParamsGetBooleanResult> | undefined
  private paramsTransformProfilePool: ObjectPool<ParamsTransformProfile> | undefined
  private paramsGetTriangulatedFaceSetPool:
  ObjectPool<ParamsGetTriangulatedFaceSetGeometry> | undefined

  private paramsGetPolyCurvePool: ObjectPool<ParamsGetPolyCurve> | undefined

  public pointBuffer: FlattenedPointsResult | null = null

  private identity2DNativeMatrix: NativeTransform3x3
  private identity3DNativeMatrix: NativeTransform4x4

  private csgMemoization: boolean = true

  /**
   * Count of newly-extracted representation items by IFC entity type name
   * (e.g. IFCEXTRUDEDAREASOLID, IFCFACETEDBREP, IFCBOOLEANCLIPPINGRESULT) —
   * the geometry breakdown for the load report (issue #301 follow-up).
   * Copied into Statistics by the loader/proxies after extraction.
   */
  public readonly geometryTypeCounts = new Map<string, number>()

  private csgDepth: number = 0

  /**
   * IfcGridAxis local ID -> local ID of the IfcGrid that lists it, built on
   * the first IfcGridPlacement a model contains (see `gridByAxis`).
   *
   * IDs rather than entities: an entity held here outlives the model's
   * descriptor cache, and its memoised placement and axis curves keep their
   * descriptors' views of the source, which pinned a buffered open's whole
   * source past `spillSourceToExternalStore` (bldrs-ai/Share#2139).
   */
  private gridByAxis_?: Map<number, number>

  /**
   * Construct a geometry extraction from an IFC step model and conway model
   *
   * @param conwayModel The ConwayGeometry instance to use for geometry operations.
   * @param model The IfcStepModel instance representing the IFC model.
   * @param limitCSGDepth Whether to limit the depth of CSG operations.
   * @param csgDepthLimit The maximum depth for CSG operations when limit CSG depth is used,
   * or the maximum level for CSG memoization if it is not.
   * @param lowMemoryMode Whether to enable low memory mode for geometry extraction.
   */
  /** When true, per-record recoverable extraction errors (a
   * representation item whose style/select references aren't populated
   * yet) are not logged. Set by the parse-time preview channel's
   * throwaway PREFIX extractions, where a truncated-tail prefix makes
   * those errors expected by construction — a large IFC otherwise
   * floods the load report with thousands of them (DOWA: 1164). The
   * durable extraction keeps full logging. Mirrors AP214's flag. */
  public quietRecoverableLogging!: boolean

  /** When true, a product whose ObjectPlacement — or any record in its
   * placement chain — is a dangling forward reference is treated as not
   * yet extractable (the extraction throws, and the caller skips the
   * product) instead of being silently extracted UNPLACED.
   *
   * Set by the parse-time preview channel's PREFIX extractions. A
   * mid-parse prefix nulls dangling optional references
   * (`nullOnErrors`), so a product whose placement record sits beyond
   * the prefix — Revit writes placements near the end of the file, e.g.
   * Snowdon's first door is record #5014 with its IFCLOCALPLACEMENT at
   * #789283 — read as "no placement" and extracted at the origin. On a
   * georeferenced model the preview then composed
   * coordination x identity, emitting geometry ~425km from the model
   * (Share#1744). The durable extraction runs on the full model, where
   * nothing dangles, and keeps the classic lenient read. */
  public deferDanglingPlacements: boolean = false

  /**
   * When true, the full-model walk ({@link extractIFCGeometryData} and its
   * async twin) frees each stored geometry's canonical topology — `dvec3`
   * vertices, triangles, connectivity — once its product is done, keeping
   * only the reified float stream (`Geometry::ReleaseTopology`, conway#818).
   * Off by default. Set it before the walk starts.
   *
   * **What this is a statement about.** The consumer: that nothing it does
   * after the walk reads canonical topology. The CLI and the regression
   * mains qualify — the digest hashes `dumpToOBJ` (the stream), the native
   * GLB writer reads the stream, and statistics read stream sizes. The
   * web-ifc compat layer does NOT: its scene walk `normalize()`s and
   * `getPoint(0)`s every placed geometry (geometry_recentre.ts,
   * coordination_f64.ts), and both need the canonical form. A released
   * geometry throws on those rather than answering as if empty, so a
   * consumer that sets this wrongly gets an error, not geometry that is
   * quietly wrong. (The JS side sees a native wasm exception, which the
   * item-level catches log as "Unknown error extracting representation
   * item"; the message naming conway#818 is on the C++ `std::logic_error`.)
   *
   * **Why a product boundary, and which geometry.** Within the walk, the
   * canonical form of a geometry in `model.geometry` is read again only when
   * that geometry is a boolean operand (`getOperandGeometry` hands it to the
   * CSG kernel, `passThroughFirstOperand` clones it). Rel-void hosts and
   * openings come from `model.voidGeometry` and are cloned per product, and
   * a host with no openings shares its void-store native into
   * `model.geometry` under the same local ID. So a geometry is released only
   * when its item is an operand of no `IfcBooleanResult` anywhere in the
   * model (see {@link prepareTopologyRelease_}) and its native is not the
   * one the void store holds under that local ID. (Every other add site in
   * this file stores a fresh native, so that is the only sharing there is.) Releasing at the next product boundary rather than at
   * `add()` keeps the rule to that one invariant instead of also having to
   * reason about what the rest of the same product reads.
   *
   * **Why during the walk rather than after.** The wasm heap is grow-only: a
   * release after the walk frees bytes the high-water has already counted.
   * Released early, a product's canonical bytes go back to the allocator in
   * time for the next products' geometry to reuse them.
   *
   * **Not combined with a residency budget.** `getAllocationSize()`
   * deliberately keeps reporting a released geometry's pre-release
   * footprint (conway-geom#226), because GLB export chunks on it and chunk
   * boundaries must not move with the release. So it OVERSTATES a released
   * geometry's resident bytes, by its canonical half. A residency budget
   * charges by that figure (`GeometryResidency.noteAdded`, at `add()`) and
   * would keep counting bytes that are gone, evicting early. Neither main
   * that sets this sets a budget.
   *
   * **A consumer that sets this must also check
   * {@link releasedTopologyViolations} after the walk** and fail on a
   * non-zero count; that is what turns a wrong release into a failure rather
   * than a digest change.
   */
  public releaseCanonicalTopology: boolean = false

  /**
   * When true (the default), the full-model walk frees each product's
   * temporary geometry — CSG operands and intermediate boolean results,
   * stored `temporary` in `model.geometry` and `model.voidGeometry` — at
   * the next product boundary, instead of keeping all of it to the walk's
   * end for {@link IfcModelGeometry.deleteTemporaries}.
   *
   * **Why.** The wasm heap is grow-only, so what the walk keeps sets its
   * high-water, and the walk kept every operand it ever built. On ILNA250
   * that was 217 MB of vertex and index data (82 K meshes) late in the
   * walk, against 136 MB of scene geometry: a wasm heap of 440 MB at the
   * end, most of it temporaries the end-of-walk delete then freed after
   * the high-water had counted them (conway#870).
   *
   * **Why it is safe.** A temporary is read again only through the CSG
   * memo: `extractBooleanOperand` / `getOperandGeometry` look an operand up
   * by local ID and build it when absent. A released one is absent, so a
   * later product that shares the operand builds it again, from the same
   * records, and gets the same geometry; only the time to build it is
   * repeated. Within a product nothing changes, since the release runs at
   * the boundary. A temporary a representation item has claimed is no
   * longer temporary (`extractRepresentationItem` clears the flag) and is
   * kept, and so is any native the other store, or either scene, still
   * holds under that local ID.
   *
   * Off under `MemoizationCapture.FULL`, which keeps temporaries so a
   * diagnostic regression digest can hash each one
   * (`CONWAY_REGRESSION_CAPTURE=full`), as the end-of-walk delete is. The
   * blessed regression runs at OPTIMAL, so they exercise this (conway#874).
   */
  public releaseTemporariesPerProduct: boolean = true

  /**
   * When true (the default), a left-deep chain of DIFFERENCE booleans is
   * evaluated as one subtraction of all its cutters from its base, instead
   * of link by link ({@link flattenDifferenceChain}, conway#800). Such a
   * chain is then never cut off by the CSG depth budget. False restores the
   * link-by-link evaluation, for A/B runs.
   */
  public flattenCsgChains: boolean = true

  /**
   * Chains {@link flattenCsgChains} flattened in this extraction, and the
   * cutters they carried.
   */
  public flattenedCsgChainCount: number = 0
  public flattenedCsgCutterCount: number = 0

  /**
   * Booleans the CSG depth budget passed through as their first operand, in
   * this extraction: cuts that were not applied. Zero when no chain
   * outgrows the budget after flattening.
   */
  public csgDepthLimitSkipCount: number = 0

  /**
   * Temporaries {@link releaseTemporariesPerProduct} freed in this
   * extraction's walks.
   */
  public temporariesReleasedCount: number = 0

  // Depth-dependent records {@link releaseTemporariesPerProduct} keeps
  // because more than one path reaches them (see prepareTemporaryRelease_),
  // for the length of one walk. Undefined outside a walk, or when the scan
  // could not resolve every reference (then every depth-dependent record is
  // kept).
  private sharedDepthDependentLocalIDs_?: Set< number >

  /**
   * Geometries {@link releaseCanonicalTopology} released in this extraction.
   */
  public topologyReleasedCount: number = 0

  /**
   * How many times a released geometry's canonical topology was asked for
   * since this walk started, i.e. how many wrong releases something tripped
   * over (conway#818). Reset when a walk with release on begins. Every such
   * request also threw, but the item-level catches log the native exception
   * generically and carry on, so a consumer that sets
   * {@link releaseCanonicalTopology} must check this after the walk and
   * fail on any non-zero value — see RELEASED_TOPOLOGY_EXIT_CODE.
   *
   * @return {number} The count (0 on an engine without the counter).
   */
  public get releasedTopologyViolations(): number {
    return this.conwayModel.releasedTopologyViolations()
  }

  /* Local IDs that are the FirstOperand or SecondOperand of some
   * IfcBooleanResult / IfcBooleanClippingResult in the model: the store
   * entries whose canonical form a later boolean may read. Built by
   * prepareTopologyRelease_; undefined while release is off. */
  private booleanOperandLocalIDs_?: Set< number >

  constructor(
    private readonly conwayModel: ConwayGeometry,
    public readonly model: IfcStepModel,
    private readonly limitCSGDepth: boolean = true,
    private readonly csgDepthLimit: number = 20,
    private readonly lowMemoryMode: boolean = false ) {

    this.csgMemoization = !this.lowMemoryMode
    this.quietRecoverableLogging = false

    this.materials = model.materials
    this.scene = new IfcSceneBuilder(model, conwayModel, this.materials)

    this.voidMaterials = model.voidMaterials
    this.voidScene = new IfcSceneBuilder(model, conwayModel, this.voidMaterials)

    this.relVoidsMap = new Map<number, number>()
    this.productToVoidGeometryMap = new Map<number, number[]>()
    this.linearScalingFactor = 1
    this.wasmModule = conwayModel.wasmModule
    this.ifcProjectName = null
    this.identity2DNativeMatrix = this.wasmModule.getIdentity2DMatrix()
    this.identity3DNativeMatrix = this.wasmModule.getIdentity3DMatrix()
    this.initializeMemoryPools()
    this.curves = model.curves
    this.csgOperations = model.csgOperations
  }

  /**
   * Initializes memory pools for various parameter objects.
   */
  initializeMemoryPools() {
    this.createParamsGetBooleanResultPool()
    this.createParamsTransformProfilePool()
    this.createParamsGetTriangulatedFaceSetPool()
    this.createParamsGetPolyCurvePool()
  }

  /**
   * Creates a memory pool for `ParamsGetPolyCurve` objects if it does not exist.
   */
  createParamsGetPolyCurvePool() {
    if (this.paramsGetPolyCurvePool === void 0) {
      // Create a pool for ParamsTransformProfile
      this.paramsGetPolyCurvePool = new
      ObjectPool<ParamsGetPolyCurve>(
          () => new (this.wasmModule.ParamsGetPolyCurve)() as
           ParamsGetPolyCurve,
          (obj) => obj.delete(),
      )
    }
  }

  /**
   * Creates a memory pool for `ParamsGetTriangulatedFaceSet` objects if it does not exist.
   */
  createParamsGetTriangulatedFaceSetPool() {
    if (this.paramsGetTriangulatedFaceSetPool === void 0) {
      // Create a pool for ParamsTransformProfile
      this.paramsGetTriangulatedFaceSetPool = new
      ObjectPool<ParamsGetTriangulatedFaceSetGeometry>(
          () => new (this.wasmModule.ParamsGetTriangulatedFaceSetGeometry)() as
           ParamsGetTriangulatedFaceSetGeometry,
          (obj) => obj.delete(),
      )
    }
  }

  /**
   * Creates a memory pool for `ParamsTransformProfile` objects if it does not exist.
   */
  createParamsTransformProfilePool() {
    if (this.paramsTransformProfilePool === void 0) {
      // Create a pool for ParamsTransformProfile
      this.paramsTransformProfilePool = new ObjectPool<ParamsTransformProfile>(
          () => new (this.wasmModule.ParamsTransformProfile)() as ParamsTransformProfile,
          (obj) => obj.delete(),
      )
    }
  }

  /**
   * Creates a memory pool for `ParamsGetBooleanResult` objects if it does not exist.
   */
  createParamsGetBooleanResultPool() {
    if (this.paramsGetBooleanResultPool === void 0) {
      // Create a pool for ParamsGetBooleanResult
      this.paramsGetBooleanResultPool = new ObjectPool<ParamsGetBooleanResult>(
          () => new (this.wasmModule.ParamsGetBooleanResult)() as ParamsGetBooleanResult,
          (obj) => obj.delete(),
      )
    }
  }

  /**
   *
   * @return {number} linear matrix scaling factor for geometry
   */
  getLinearScalingFactor(): number {
    return this.linearScalingFactor
  }

  /**
   *
   * @return {string | null} - Ifc Project Name or null
   */
  getIfcProjectName(): string | null {
    return this.ifcProjectName
  }

  /**
   *
   * @return {WasmModule} - A handle to the loaded wasm module
   */
  getWasmModule(): WasmModule {
    return this.wasmModule
  }


  /**
   *
   * @param initialSize number - initial size of the vector (optional)
   * @return {NativeVectorGeometry} - a native std::vector<GeometryObject> from the wasm module
   */
  nativeVectorGeometry(initialSize?: number): StdVector<GeometryObject> {
    const nativeVectorGeometry_ =
       
      (new (this.wasmModule.geometryArray)()) as StdVector<GeometryObject>

    if (initialSize) {
      const defaultGeometry = (new (this.wasmModule.IfcGeometry)) as GeometryObject
      // resize has a required second parameter to set default values
      nativeVectorGeometry_.resize(initialSize, defaultGeometry)
      // resize copies the value into each slot; the handle's own object is
      // ours to free (conway#816).
      defaultGeometry.delete()
    }

    return nativeVectorGeometry_
  }

  /**
   * Create a native vector of geometry collections.
   *
   * @return {NativeVectorGeometryCollection} A newly initialised native
   * vector of geometry collections
   */
  nativeVectorGeometryCollection(): NativeVectorGeometryCollection {
    const nativeVectorGeometryCollection =
       
      (new (this.wasmModule.geometryCollectionArray)()) as NativeVectorGeometryCollection

    return nativeVectorGeometryCollection
  }


  /**
   *
   * @param initialSize number - initial size of the vector (optional)
   * @return {NativeVectorGlmVec2} - a native std::vector<glm::vec2> from the wasm module
   */
  nativeVectorGlmVec2(initialSize?: number): NativeVectorGlmVec2 {
     
    const nativeVectorGlmVec2_ = new (this.wasmModule.vec2Array)() as NativeVectorGlmVec2

    if (initialSize) {
      // resize has a required second parameter to set default values
      nativeVectorGlmVec2_.resize(initialSize, { x: 0, y: 0 })
    }

    return nativeVectorGlmVec2_
  }

  /**
   * Create a native vector profile to pass across the boundary.
   *
   * @param initialSize number - initial size of the vector (optional)
   * @return {NativeVectorProfile} - a native std::vector<IfcProfile> from the wasm module
   */
  nativeVectorProfile(initialSize?: number): NativeVectorProfile {
     
    const nativeVectorProfile_ = new (this.wasmModule.profileArray)() as NativeVectorProfile

    if (initialSize) {
      // resize has a required second parameter to set default values
      const defaultProfile = new (this.wasmModule.IfcProfile as any)
      nativeVectorProfile_.resize(initialSize, defaultProfile)
      defaultProfile.delete()
    }

    return nativeVectorProfile_
  }

  /**
   * Create a native version of a vector curve to parse across the boundary.
   *
   * @param initialSize number - initial size of the vector (optional)
   * @return {NativeVectorCurve} - a native std::vector<IfcCurve> from the wasm module
   */
  nativeVectorCurve(initialSize?: number): StdVector<CurveObject> {
     
    const nativeVectorCurve_ = new (this.wasmModule.curveArray)() as NativeVectorCurve

    if (initialSize) {
      // resize has a required second parameter to set default values
      const defaultCurve = new (this.wasmModule.IfcCurve as any)
      nativeVectorCurve_.resize(initialSize, defaultCurve)
      defaultCurve.delete()
    }

    return nativeVectorCurve_
  }

  /**
   *
   * @param initialSize number - initial size of the vector (optional)
   * @return {NativeVectorGlmVec3} - a native std::vector<glm::vec3> from the wasm module
   */
  nativeVectorGlmVec3(initialSize?: number): NativeVectorGlmVec3 {
    const nativeVectorGlmVec3_ =
       
      (new (this.wasmModule.glmVec3Array)()) as NativeVectorGlmVec3

    if (initialSize) {
      // resize has a required second parameter to set default values
      nativeVectorGlmVec3_.resize(initialSize, { x: 0, y: 0, z: 0 })
    }

    return nativeVectorGlmVec3_
  }

  /**
   *
   * @return {StdVector<NativeVectorGlmVec3>} - a native std::vector<glm::vec3> from the wasm module
   */
  nativeVectorVectorGlmdVec3(): StdVector<NativeVectorGlmVec3> {
    const nativeVectorVectorGlmdVec3_ =
       
      (new (this.wasmModule.glmdVec3ArrayArray)()) as StdVector<NativeVectorGlmVec3>

    return nativeVectorVectorGlmdVec3_
  }

  /**
   *
   * @param initialSize number - initial size of the vector (optional)
   * @return {NativeVectorGlmVec3} - a native std::vector<glm::vec3> from the wasm module
   */
  nativeVectorGlmdVec3(initialSize?: number): NativeVectorGlmVec3 {
    const nativeVectorGlmdVec3_ =
       
      (new (this.wasmModule.glmdVec3Array)()) as NativeVectorGlmVec3

    if (initialSize) {
      // resize has a required second parameter to set default values
      nativeVectorGlmdVec3_.resize(initialSize, { x: 0, y: 0, z: 0 })
    }

    return nativeVectorGlmdVec3_
  }


  /**
   *
   * @param initialSize number - initial size of the vector (optional)
   * @return {NativeVectorGlmVec3} - a native std::vector<glm::vec3> from the wasm module
   */
  nativeVectorGlmdVec2(initialSize?: number): NativeVectorGlmVec2 {
    const nativeVectorGlmdVec2_ =
       
      (new (this.wasmModule.glmdVec2Array)()) as NativeVectorGlmVec2

    if (initialSize) {
      // resize has a required second parameter to set default values
      nativeVectorGlmdVec2_.resize(initialSize, { x: 0, y: 0 })
    }

    return nativeVectorGlmdVec2_
  }

  /**
   * Create a native 32bit uint vector.
   *
   * @param initialSize number - initial size of the vector (optional)
   * @return {NativeUintVector} - a native std::vector<uint32_t> from the wasm module
   */
  nativeUintVector(initialSize?: number): NativeUintVector {
    const nativeUintVector_ = (new (this.wasmModule.UintVector)()) as NativeUintVector

    if (initialSize) {
      // resize has a required second parameter to set default values
      nativeUintVector_.resize(initialSize, 0)
    }

    return nativeUintVector_
  }

  /**
   * Create a native 32bit size_t vector.
   *
   * @param initialSize number - initial size of the vector (optional)
   * @return {NativeULongVector} - a native std::vector<size_t> from the wasm module
   */
  nativeULongVector(initialSize?: number): NativeULongVector {
    const nativeULongVector_ = new (this.wasmModule.ULongVector)() as NativeULongVector

    if (initialSize) {
      // resize has a required second parameter to set default values
      nativeULongVector_.resize(initialSize, 0)
    }

    return nativeULongVector_
  }

  private readonly freeVectorPolygonalFaces_: NativeVectorIndexedPolygonalFace[] = []

  /**
   * Drop and delete all the indexed polygonal face vectors.
   */
  dropAllNativeIndexedPolygonalFaceVector(): void {

    while (this.freeVectorPolygonalFaces_.length > 0) {

      this.freeVectorPolygonalFaces_.pop()?.delete()
    }
  }

  /**
   * Free the native indexed polygon face.
   *
   * @param nativeVectorIndexedPolygonalFace The native item to free.
   */
  freeNativeIndexedPolygonalFaceVector(
      nativeVectorIndexedPolygonalFace: NativeVectorIndexedPolygonalFace): void {

    this.freeVectorPolygonalFaces_.push(nativeVectorIndexedPolygonalFace)
  }

  /**
   * Create a native vector of indexed polygonal faces uint vector.
   *
   * @param initialSize number - initial size of the vector (optional)
   * @return {NativeVectorIndexedPolygonalFace} - a native object from the wasm module
   */
  nativeIndexedPolygonalFaceVector(initialSize?: number): NativeVectorIndexedPolygonalFace {
    let nativeVectorIndexedPolygonalFace: NativeVectorIndexedPolygonalFace

    if (this.freeVectorPolygonalFaces_.length > 0) {
      nativeVectorIndexedPolygonalFace = this.freeVectorPolygonalFaces_.pop() as
        NativeVectorIndexedPolygonalFace

      if (nativeVectorIndexedPolygonalFace.size() > 0) {

        nativeVectorIndexedPolygonalFace.resize(0, nativeVectorIndexedPolygonalFace.get(0))
      }
    } else {
      nativeVectorIndexedPolygonalFace = new
        (this.wasmModule.VectorIndexedPolygonalFace)() as NativeVectorIndexedPolygonalFace
    }

    if (initialSize) {
      // resize has a required second parameter to set default values
      nativeVectorIndexedPolygonalFace.resize(initialSize)
    }

    return nativeVectorIndexedPolygonalFace
  }

  /**
   * Create a native vector of segments.
   *
   * @param initialize number - initial size of the vector (optional)
   * @return {NativeVectorSegment} - a native object from the wasm module
   */
  nativeSegmentVector(initialize?: number): NativeVectorSegment {
    const nativeVectorSegment =
      new (this.wasmModule.VectorSegment)() as NativeVectorSegment

    if (initialize) {
      // resize has a required second parameter to set default values
      nativeVectorSegment.resize(initialize)
    }

    return nativeVectorSegment
  }

  /**
   *
   * @param initializeSize
   * @return {NativeVectorBound3D}
   */
  nativeBound3DVector(initializeSize?: number): NativeVectorBound3D {
    const nativeVectorBound3D =
      new (this.wasmModule.Bound3DArray)() as NativeVectorBound3D

    if (initializeSize) {
      // resize has a required second parameter to set default values
      nativeVectorBound3D.resize(initializeSize)
    }

    return nativeVectorBound3D
  }


  /**
   * Has the wasm module been initialised?
   *
   * @return {boolean} indicating if the wasm module has been initialized
   */
  isInitialized(): boolean {
    if (this.conwayModel !== void 0) {
      return this.conwayModel.initialized
    }

    return false
  }

  /**
   * Destroy geometry processor and deinitialize
   *
   * @param modelId
   */
  destroy(modelId: number = 0) {
    if (this.conwayModel !== void 0) {
      this.conwayModel.destroy()
      this.conwayModel.initialized = false
    }
  }

  /**
   *
   * @param arr - a 2D number array
   * @return {number} - total length of all 2D array elements
   */
  private getTotalLength(arr: number[][]): number {
    return arr.reduce((totalLength, innerArray) => totalLength + innerArray.length, 0)
  }

  /**
   *
   * @param indices
   * @return {NativeUintVector}
   */
  private createAndPopulateNativeIndices(indices: number[]): NativeUintVector {
    // Create native indices array
    const indexArray: NativeUintVector = this.nativeUintVector(indices.length)

    // Populate the array
    for (let j = 0; j < indices.length; j++) {
      indexArray.set(j, indices[j])
    }

    return indexArray
  }

  /**
   * Create and populate a list of native profiles from an array of canonical profiles.
   *
   * @param profiles The profiles to convert to native profiles.
   * @return {NativeVectorProfile} The populated native profiles.
   */
  private createAndPopulateNativeProfiles(profiles: CanonicalProfile[]): NativeVectorProfile {
    // Create native indices array
    const profileArray: NativeVectorProfile = this.nativeVectorProfile(profiles.length)

    // Populate the array
    for (let j = 0; j < profiles.length; j++) {
      profileArray.set(j, profiles[j].nativeProfile!)
    }

    return profileArray
  }

  /**
   *
   * @param entity - the IfcTriangulatedFaceSet from the data model
   * @param temporary - is this geometry temporary?
   * @param isRelVoid - is this geometry a relvoid?
   */
  private extractTriangulatedFaceSet(entity:IfcTriangulatedFaceSet,
      temporary:boolean = false,
      isRelVoid:boolean = false ) {

    const conwayModel      = this.conwayModel
    const geometry         = conwayModel.nativeGeometry()
    const coordParseBuffer = conwayModel.nativeParseBuffer()
    const faceParseBuffer  = conwayModel.nativeParseBuffer()

    if ( !entity.Coordinates.extractParseBuffer(
        0, 0, 0, coordParseBuffer, this.wasmModule, true ) ) {

      coordParseBuffer.resize( 0 )
    }

    if ( !entity.extractParseBuffer(
        3, 0, 0, faceParseBuffer, this.wasmModule, true ) ) {

      faceParseBuffer.resize( 0 )
    }

    geometry.extractVerticesAndTriangles( coordParseBuffer, faceParseBuffer )

    conwayModel.freeParseBuffer( coordParseBuffer )
    conwayModel.freeParseBuffer( faceParseBuffer )

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry: geometry,
      localID: entity.localID,
      model: this.model,
      temporary: temporary,
    }

    // add mesh to the list of mesh objects
    if (!isRelVoid) {
      this.model.geometry.add(canonicalMesh)
    } else {
      this.model.voidGeometry.add(canonicalMesh)
    }
  }

  /**
   * Hand a faceset's accumulated indices to wasm and register the
   * resulting mesh. Shared by the fast reference-level path and the
   * generated-getter fallback so they cannot diverge.
   *
   * @param entity The faceset.
   * @param temporary Is this a temporary (preview//operand) extraction?
   * @param isRelVoid Is this geometry a rel-void operand?
   * @param allIndices Face indices, concatenated.
   * @param allStartIndices Per-face start indices.
   * @param polygonalFaceBufferOffsets Per-face offsets into allIndices.
   * @param startIndicesBufferOffsets Per-face offsets into allStartIndices.
   * @return {ExtractResult} The extraction result.
   */
  private finishPolygonalFaceSet_(
      entity: IfcPolygonalFaceSet,
      temporary: boolean,
      isRelVoid: boolean,
      allIndices: Uint32Sink,
      allStartIndices: Uint32Sink,
      polygonalFaceBufferOffsets: Uint32Sink,
      startIndicesBufferOffsets: Uint32Sink ): ExtractResult {

    // Add the final entry
    polygonalFaceBufferOffsets.push(allIndices.length)
    startIndicesBufferOffsets.push(allStartIndices.length)


    // Views over exactly the appended elements — no intermediate copy.
    const indicesArray = allIndices.view
    const startIndicesArray = allStartIndices.view
    const polygonalFaceBufferOffsetsArray = polygonalFaceBufferOffsets.view
    const startIndicesBufferOffsetsArray = startIndicesBufferOffsets.view

    // All four together, so a failed allocation part-way through cannot strand
    // the ones already taken. Everything after this point is inside the
    // try/finally below, which is what actually guarantees they come back.
    const [
      indicesArrayPtr,
      startIndicesArrayPtr,
      polygonalFaceBufferOffsetsArrayPtr,
      startIndicesBufferOffsetsArrayPtr,
    ] = arraysToWasmHeap( this.wasmModule, [
      indicesArray,
      startIndicesArray,
      polygonalFaceBufferOffsetsArray,
      startIndicesBufferOffsetsArray,
    ] )

    // A throw here used to strand all four heap pointers plus the pooled
    // parse buffer, once per faceset (15,777 on PSB — a leak large enough
    // to cause the exhaustion it would then be blamed on). withRelease
    // reclaims them; it suppresses a release failure only while something
    // is already unwinding, so a wasm-runtime fault is not replaced by a
    // generic teardown error in the per-record catch upstream.
    const geometry = withRelease(
      () => {

          const pointsParseBuffer = this.conwayModel.nativeParseBuffer()

          // Packed triangulation: the four heap buffers are already the
          // face index layout. Unpacking them into 9.1M IndexedPolygonalFace
          // std::vectors was the rest of the PSB pump after #448, and is
          // why feeding the ThreadPool lost (the pool was paying to copy
          // those vectors).
          const pointsArrayNative = withRelease(
            () => {

              if ( !entity.Coordinates.extractParseBuffer(
                  0,
                  0,
                  0,
                  pointsParseBuffer,
                  this.wasmModule,
                  true ) ) {

                pointsParseBuffer.resize( 0 )
              }

              return this.wasmModule.parseVertexVector( pointsParseBuffer )
            },
            () => this.conwayModel.freeParseBuffer( pointsParseBuffer ) )

          return withRelease(
            () => this.conwayModel.getPolygonalFaceSetGeometryPacked(
                pointsArrayNative,
                indicesArrayPtr,
                polygonalFaceBufferOffsetsArrayPtr,
                polygonalFaceBufferOffsetsArray.length,
                startIndicesArrayPtr,
                startIndicesBufferOffsetsArrayPtr ),
            () => pointsArrayNative.delete() )
      },
      // freeAll, not four statements in one closure: there the first
      // failure would abandon the other three.
      () => freeAll( this.wasmModule, [
        indicesArrayPtr,
        startIndicesArrayPtr,
        polygonalFaceBufferOffsetsArrayPtr,
        startIndicesBufferOffsetsArrayPtr,
      ] ) )

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry: geometry,
      localID: entity.localID,
      model: this.model,
      temporary: temporary,
    }

    if ( !isRelVoid ) {
      this.model.geometry.add( canonicalMesh )
    } else {
      this.model.voidGeometry.add( canonicalMesh )
    }

    return ExtractResult.COMPLETE
  }


  /**
   * Extract a polygonal faceset.
   *
   * The index sinks are extractor-scoped, so a nested faceset extraction
   * reached from inside this one would silently clobber them. Nothing
   * recurses there today, so this guards the invariant rather than a
   * live bug — but the release must survive a throw: per-record
   * extraction errors are caught upstream and are expected on malformed
   * models, and a leaked flag would turn one bad record into a failure
   * for every remaining faceset.
   *
   * @param entity The faceset.
   * @param temporary Is this a temporary (preview/operand) extraction?
   * @param isRelVoid Is this geometry a rel-void operand?
   * @return {ExtractResult} The extraction result.
   */
  private extractPolygonalFaceSet(entity: IfcPolygonalFaceSet,
      temporary: boolean = false,
      isRelVoid: boolean = false): ExtractResult {

    if ( this.polygonalSinksInUse_ ) {
      throw new Error(
          'extractPolygonalFaceSet re-entered: the shared index sinks are already in use' )
    }

    this.polygonalSinksInUse_ = true

    try {
      return this.extractPolygonalFaceSetGuarded_( entity, temporary, isRelVoid )
    } finally {
      this.polygonalSinksInUse_ = false
    }
  }


  /**
   * @param entity
   * @param temporary
   * @param isRelVoid
   * @return {ExtractResult}
   */
  private extractPolygonalFaceSetGuarded_(entity: IfcPolygonalFaceSet,
      temporary: boolean,
      isRelVoid: boolean): ExtractResult {
    const result: ExtractResult = ExtractResult.COMPLETE

    // Reusable typed sinks. A tessellated model can carry millions of
    // IfcIndexedPolygonalFace records, and the boxed `Array< number >`
    // this loop used to build per face — which the generated CoordIndex
    // getter also cached on the face, keeping it alive — dominated both
    // GC time and retained heap during extraction. Indices are parsed
    // straight from the STEP buffer into these instead, reused across
    // facesets.
    const allIndices = this.polygonalIndexSink_
    const allStartIndices = this.polygonalStartIndexSink_
    const polygonalFaceBufferOffsets = this.polygonalFaceOffsetSink_
    const startIndicesBufferOffsets = this.polygonalStartOffsetSink_

    allIndices.reset()
    allStartIndices.reset()
    polygonalFaceBufferOffsets.reset()
    startIndicesBufferOffsets.reset()

    // Fast path: read each face's CoordIndex straight from its record,
    // never constructing the 9M+ IfcIndexedPolygonalFace entities a
    // large tessellated model would otherwise materialise (and retain,
    // since the generated Faces getter caches them). It handles only
    // plain, single-class IFCINDEXEDPOLYGONALFACE records; anything
    // else (voided faces, inline elements, multi-mapped records)
    // abandons the whole faceset back to the getter path below, so
    // correctness never depends on the fast path's coverage.
    let fastPathOk = true
    let hintLocalID: number | undefined

    const facesWalked = entity.forEachReferenceInField(
        FACES_FIELD_OFFSET,
        FACES_FIELD_BASE_OFFSET,
        FACES_FIELD_DEPTH,
        (expressID) => {

          if (expressID === void 0) {
            fastPathOk = false
            return false
          }

          const localID = this.model.resolveExpressID( expressID, hintLocalID )

          if ( localID === void 0 ) {
            fastPathOk = false
            return false
          }

          const count = this.model.extractIntegerArrayByLocalIDInto(
              localID,
              COORD_INDEX_FIELD_OFFSET,
              EntityTypesIfc.IFCINDEXEDPOLYGONALFACE,
              allIndices)

          if (count === void 0) {
            fastPathOk = false
            return false
          }

          hintLocalID = localID

          polygonalFaceBufferOffsets.push(allIndices.length - count)
          startIndicesBufferOffsets.push(allStartIndices.length)
          allStartIndices.push(0)

          return true
        })

    if (fastPathOk && facesWalked) {
      this.finishPolygonalFaceSet_(
          entity, temporary, isRelVoid,
          allIndices, allStartIndices,
          polygonalFaceBufferOffsets, startIndicesBufferOffsets)

      return result
    }

    // Fallback: something in this faceset needs the generated getters.
    allIndices.reset()
    allStartIndices.reset()
    polygonalFaceBufferOffsets.reset()
    startIndicesBufferOffsets.reset()

    // Prepare indices and start indices for all faces
    entity.Faces.forEach((polygonalFace) => {

      // set the offets for the memory buffers so we can rebuild the
      // indexed polygonal face vector later
      polygonalFaceBufferOffsets.push(allIndices.length)
      startIndicesBufferOffsets.push(allStartIndices.length)

      let coordIndex:number = 0

      if (polygonalFace instanceof IfcIndexedPolygonalFaceWithVoids) {
        // Voided faces are rare; keep the straightforward getter path.
        const indicesPerFace = polygonalFace.CoordIndex.length

        allStartIndices.push(0)
        coordIndex += indicesPerFace

        for (const index of polygonalFace.CoordIndex) {
          allIndices.push(index)
        }

        polygonalFace.InnerCoordIndices.forEach((innerIndices) => {
          allStartIndices.push(coordIndex)

          for (const index of innerIndices) {
            allIndices.push(index)
          }

          coordIndex += innerIndices.length
        })
      } else {
        // CoordIndex is vtable offset 0 on IfcIndexedPolygonalFace (see
        // its generated getter) — parsed in place, never allocated or cached.
        polygonalFace.extractIntegerArrayInto(0, 0, 3, allIndices)
        allStartIndices.push(0)
      }
    })

    this.finishPolygonalFaceSet_(
        entity, temporary, isRelVoid,
        allIndices, allStartIndices,
        polygonalFaceBufferOffsets, startIndicesBufferOffsets)

    return result
  }



  /**
   * @param array
   * @return {number} Pointer/memory address
   */
  arrayToWasmHeap(array:Float32Array | Float64Array | Uint32Array): any {
    return arrayToWasmHeap(this.wasmModule, array)
  }

  /**
   * @param array
   * @return {Uint8Array}
   */
  arrayToSharedHeap(array:Float64Array | Float32Array | Uint32Array): Uint8Array {
    // Allocate memory for the array within the Wasm module
    const bytesPerElement = array.BYTES_PER_ELEMENT
    const numBytes = array.length * bytesPerElement
    // const arrayPtr = this.wasmModule._malloc(numBytes);
    const sharedBuffer = new SharedArrayBuffer(numBytes)


    // Create a new Uint8Array view on the Wasm memory buffer, then set the array to it
    const arrayWasm = new Uint8Array(sharedBuffer)
    arrayWasm.set(new Uint8Array(array.buffer))

    return arrayWasm
  }

  /**
   *
   * @param entities - IfcPolygonalFaceSet array
   * @param modelId - the modelId
   * @return {ExtractResult} - Extraction status result
   */
  private extractPolygonalFaceSets(entities: IfcPolygonalFaceSet[]): ExtractResult {

    let result: ExtractResult = ExtractResult.COMPLETE
    let faceSetResult: ExtractResult = ExtractResult.INCOMPLETE

    for (const entity of entities) {
      faceSetResult = this.extractPolygonalFaceSet(entity)

      if (faceSetResult !== ExtractResult.COMPLETE) {
        Logger.warning(`Face set express ID: ${entity.expressID} extraction incomplete.`)
        result = ExtractResult.INCOMPLETE
      }
    }

    return result
  }

  /**
   * Extract a 3D direction vector from an IFC direction.
   *
   * @param from The IFC direction to extract the vector from.
   * @return {Vector3 | undefined} The vector, or undefined if it can't be extracted.
   */
  static extractDirection(from: IfcDirection | null): Vector3 | undefined {

    if (from === null) {
      return void 0
    }

    return {
      x: from.DirectionRatios[0],
      y: from.DirectionRatios[1],

      z: (from.DirectionRatios.length > 2) ? from.DirectionRatios[2] : 0,
    }
  }

  /**
   * Extract an IFC 3D cartesian transform operator as a transform matrix.
   *
   * @param from The IFC cartesian transform to extract from.
   * @return {any} The internal matrix type extract.
   */
  extractCartesianTransformOperator3D(from: IfcCartesianTransformationOperator3D) {

    const conwayModel = this.conwayModel

    const position: Vector3 = {
      x: from.LocalOrigin.Coordinates[0],
      y: from.LocalOrigin.Coordinates[1],
      z: from.LocalOrigin.Coordinates[2],
    }

    const axis1Ref: Vector3 =
      IfcGeometryExtraction.extractDirection(from.Axis1) ?? { x: 1, y: 0, z: 0 }
    const axis2Ref: Vector3 =
      IfcGeometryExtraction.extractDirection(from.Axis2) ?? { x: 0, y: 1, z: 0 }
    const axis3Ref: Vector3 =
      IfcGeometryExtraction.extractDirection(from.Axis3) ?? { x: 0, y: 0, z: 1 }

    const scale = from.Scl

    const parameters: ParamsCartesianTransformationOperator3D = {
      position: position,
      axis1Ref: axis1Ref,
      axis2Ref: axis2Ref,
      axis3Ref: axis3Ref,
      normalizeAxis1: true,
      normalizeAxis2: true,
      normalizeAxis3: true,
      nonUniform: false,
      realScale: true,
      scale1_: scale,
      scale2_: scale,
      scale3_: scale,
    }

    return conwayModel.getCartesianTransformationOperator3D(parameters)
  }

  /**
   * Drop geometry that isn't in the scene.
   *
   * @param localID The id of the mesh to drop.
   */
  dropNonSceneGeometry( localID: number ) {

    if ( !this.scene.hasGeometry( localID ) ) {
      this.model.geometry.delete( localID )
    }
  }

  getOperandGeometry( from:
    IfcBooleanResult |
    IfcCsgPrimitive3D |
    IfcHalfSpaceSolid |
    IfcSolidModel |
    IfcTessellatedFaceSet,
    isSecondOperand: boolean,
    isRelVoid: boolean = false,
    representationItem?: IfcRepresentationItem ): CanonicalMesh | undefined {

    if (from instanceof IfcExtrudedAreaSolid ||
      from instanceof IfcPolygonalFaceSet ||
      from instanceof IfcBooleanClippingResult ||
      from instanceof IfcBooleanResult ||
      from instanceof IfcPolygonalBoundedHalfSpace ||
      from instanceof IfcHalfSpaceSolid ||
      from instanceof IfcFacetedBrep ||
      from instanceof IfcCsgPrimitive3D ||
      from instanceof IfcCsgSolid ||
      from instanceof IfcRevolvedAreaSolid ||
      from instanceof IfcSweptDiskSolid ||
      from instanceof IfcFixedReferenceSweptAreaSolid ||
      from instanceof IfcSurfaceCurveSweptAreaSolid) {
      // IfcRevolvedAreaSolid and IfcSweptDiskSolid were handled by
      // extractBooleanOperand but never routed to it, so such an operand
      // was dropped from its boolean.
      this.extractBooleanOperand(from, isRelVoid, representationItem, isSecondOperand )
    }

    if ( isRelVoid ) {
      return this.model.voidGeometry.getByLocalID(from.localID)
    }

    return this.model.geometry.getByLocalID(from.localID)
  }

  getFirstBooleanOperandGeometry( 
    from: IfcBooleanResult,
    isRelVoid: boolean = false,
    representationItem?:IfcRepresentationItem ): CanonicalMesh | undefined {

    return this.getOperandGeometry( from.FirstOperand, false, isRelVoid, representationItem )
  }

  getSecondBooleanOperandGeometry( 
    from: IfcBooleanResult,
    isRelVoid: boolean = false ): CanonicalMesh | undefined {

    return this.getOperandGeometry( from.SecondOperand, true, isRelVoid, undefined )
  }

  /**
   * Flatten a left-deep chain of DIFFERENCE booleans into its base and its
   * cutters, so the whole chain is one kernel call instead of one per link
   * (conway#800).
   *
   * `((A - B1) - B2) - ... - Bn` is `A - B1 - ... - Bn`. Evaluated link by
   * link it was n kernel passes, each re-processing the whole accumulated
   * result, so its cost grew roughly as n^2 and the CSG depth budget cut
   * it off: a chain longer than the budget lost its innermost cuts. One call
   * with n cutters lets conway-geom batch the disjoint ones into a single
   * pass each (operations/cutter_batching.h), so a 712-link chain is a
   * handful of passes and nothing is dropped.
   *
   * The walk goes down first operands and stops at:
   * - a clipping result: its half-space trim keeps the clip-specific
   *   handling (exempt from the budget, repeat detection);
   * - a link of another operator (a union or an intersection is not a cut);
   * - a link with its own style: its result is what the style applies to;
   * - a link already extracted (shared with another representation): its
   *   stored result is reused, as the memo would.
   *
   * The intermediate links are never built or stored. A half-space cutter
   * that repeats one already in the chain, or the one the clip at its base
   * just cut, is dropped: `(A - H) - H` is `A - H`, and re-cutting the face
   * the same plane just made is a fully coplanar boolean the kernel does not
   * survive (see isRepeatedHalfSpaceCut).
   *
   * @param from The outermost boolean of the chain.
   * @param isRelVoid Whether this is void geometry.
   * @return {object | undefined} The base and the cutters, innermost
   * first, or undefined when `from` is not a chain of at least two links.
   */
  private flattenDifferenceChain( from: IfcBooleanResult, isRelVoid: boolean ):
    { base: BooleanOperand, cutters: BooleanOperand[] } | undefined {

    if ( !this.flattenCsgChains ||
      from instanceof IfcBooleanClippingResult ||
      from.Operator !== IfcBooleanOperator.DIFFERENCE ) {
      return void 0
    }

    const cache = isRelVoid ? this.model.voidGeometry : this.model.geometry
    const outermostFirst: BooleanOperand[] = [ from.SecondOperand ]

    let base: BooleanOperand = from.FirstOperand

    while ( base instanceof IfcBooleanResult &&
      !( base instanceof IfcBooleanClippingResult ) &&
      base.Operator === IfcBooleanOperator.DIFFERENCE &&
      !this.materials.styledItemMap.has( base.localID ) &&
      cache.getByLocalID( base.localID ) === void 0 ) {

      outermostFirst.push( base.SecondOperand )
      base = base.FirstOperand
    }

    if ( outermostFirst.length < 2 ) {
      return void 0
    }

    // Innermost first, the order the links would have been evaluated in.
    const ordered = outermostFirst.reverse()
    const halfSpacesSeen = new Set< string >()

    const halfSpaceIdentity = ( cutter: unknown ): string | undefined => {

      if ( !( cutter instanceof IfcHalfSpaceSolid ) ) {
        return void 0
      }

      return this.halfSpaceKey( cutter ) ?? `id;${cutter.localID}`
    }

    if ( this.isHalfSpaceClip( base ) &&
      ( base as IfcBooleanClippingResult ).Operator === IfcBooleanOperator.DIFFERENCE ) {

      const clipIdentity =
        halfSpaceIdentity( ( base as IfcBooleanClippingResult ).SecondOperand )

      if ( clipIdentity !== void 0 ) {
        halfSpacesSeen.add( clipIdentity )
      }
    }

    const cutters: BooleanOperand[] = []

    for ( const cutter of ordered ) {

      const identity = halfSpaceIdentity( cutter )

      if ( identity !== void 0 ) {

        if ( halfSpacesSeen.has( identity ) ) {
          continue
        }

        halfSpacesSeen.add( identity )
      }

      cutters.push( cutter )
    }

    return { base, cutters }
  }

  /**
   * Gather the cutter meshes of a flattened chain into a native vector.
   *
   * A cutter that fails to extract is skipped with an error, as a link
   * whose second operand failed was before (that link was then left out of
   * its result), rather than failing the whole chain.
   *
   * A chain longer than the remaining CSG depth budget applies only its
   * closed cutters (every edge shared by two triangles); its open ones are
   * left out and counted in {@link csgDepthLimitSkipCount}. The kernel has a
   * cost cliff on open faceted cutters cut into an already heavily cut
   * solid: web-ifc's deep-faceted-difference fixture (53 cuts, 24 open) did
   * not finish in 7 minutes with all of them, nor with its 29 closed cutters
   * plus the 19 outermost open ones, while the 29 closed ones alone batch in
   * 3.6 s. The budget used to drop every link past it, open or closed;
   * now only open ones, which are rare in long chains (25 of 19,039 sampled
   * chain cutters on one private model). A chain within the budget applies
   * everything, as before.
   *
   * @param cutters The cutter operands, innermost first.
   * @param isRelVoid Whether this is void geometry.
   * @return {object} The vector (the caller deletes it) and the meshes in it.
   */
  private gatherCutterMeshes( cutters: BooleanOperand[], isRelVoid: boolean ):
    { vector: StdVector<GeometryObject>, meshes: CanonicalMesh[] } {

    const vector = this.nativeVectorGeometry()
    const meshes: CanonicalMesh[] = []

    const applyOpenCutters = !this.limitCSGDepth ||
      cutters.length <= Math.max( 0, this.csgDepthLimit - this.csgDepth )

    for ( const cutter of cutters ) {

      const mesh = this.getOperandGeometry( cutter, true, isRelVoid, undefined )

      if ( mesh !== void 0 && mesh.type === CanonicalMeshType.BUFFER_GEOMETRY ) {

        // A half-space is open by construction and a single bounded trim;
        // it is never budgeted (as isBeyondCsgDepthLimit exempts clips).
        // undefined (an older wasm) counts as closed: nothing is dropped.
        if ( !( cutter instanceof IfcHalfSpaceSolid ) &&
          this.conwayModel.isClosedMesh( mesh.geometry ) === false ) {

          if ( !applyOpenCutters ) {
            ++this.csgDepthLimitSkipCount
            continue
          }
        }

        vector.push_back( mesh.geometry )
        meshes.push( mesh )
      } else {

        Logger.error(
            `Error extracting boolean cutter geometry for expressID: ${cutter.expressID} - ` +
            `type: ${EntityTypesIfc[cutter.type]} - isRelVoid: ${isRelVoid ? 'True' : 'False'}`)
      }
    }

    return { vector, meshes }
  }

  /**
   * The second-operand meshes of one boolean evaluation: a flattened
   * chain's cutters, or the boolean's own second operand.
   *
   * @param from The boolean being evaluated.
   * @param flat Its flattened chain, if it is one.
   * @param isRelVoid Whether this is void geometry.
   * @return {object} The vector (the caller deletes it) and the meshes in
   * it; no meshes when nothing could be extracted.
   */
  private gatherSecondOperandMeshes_(
      from: IfcBooleanResult,
      flat: { cutters: BooleanOperand[] } | undefined,
      isRelVoid: boolean ):
    { vector: StdVector<GeometryObject>, meshes: CanonicalMesh[] } {

    if ( flat !== void 0 ) {

      ++this.flattenedCsgChainCount
      this.flattenedCsgCutterCount += flat.cutters.length

      return this.gatherCutterMeshes( flat.cutters, isRelVoid )
    }

    const vector = this.nativeVectorGeometry()
    const secondMesh = this.getSecondBooleanOperandGeometry(from, isRelVoid)

    if ( secondMesh !== void 0 && secondMesh.type === CanonicalMeshType.BUFFER_GEOMETRY ) {

      vector.push_back( secondMesh.geometry )

      return { vector, meshes: [ secondMesh ] }
    }

    return { vector, meshes: [] }
  }

  /**
   * Is this boolean past the CSG depth budget, so that it is passed through
   * as its first operand instead of evaluated?
   *
   * The budget exists for long chains of solid subtractions (hundreds of
   * faceted-brep cuts on one wall layer), and is spent from the
   * representation item downwards, so a chain longer than the budget skips
   * its innermost operations. An IfcBooleanClippingResult is never skipped:
   * its second operand is a half-space, a single bounded trim rather than
   * an open-ended mesh boolean, and exporters put these clips innermost
   * (the extrusion is trimmed to the roof or slab first, then joins and
   * openings are cut into the trimmed result). Skipping them left the whole
   * untrimmed extrusion behind as soon as the chain above them was one link
   * longer than the budget, e.g. wall layers standing metres up through the
   * roof that was meant to trim them.
   *
   * @param from The boolean result to check.
   * @return {boolean} True if the operation should be skipped.
   */
  private isBeyondCsgDepthLimit( from: IfcBooleanResult ): boolean {

    return this.limitCSGDepth &&
      this.csgDepth >= this.csgDepthLimit &&
      !this.isHalfSpaceClip( from )
  }

  /**
   * Is this a clipping result whose cutter really is a half-space?
   *
   * Only these are exempt from the depth budget. The exemption is for a
   * single bounded trim, so a malformed clipping result whose second
   * operand is a solid (the schema forbids it, the parser does not
   * enforce it) is budgeted like any other mesh boolean.
   *
   * @param from The boolean result to check.
   * @return {boolean} True for a clip against a half-space.
   */
  private isHalfSpaceClip( from: unknown ): boolean {

    return from instanceof IfcBooleanClippingResult &&
      ( from.SecondOperand as unknown ) instanceof IfcHalfSpaceSolid
  }

  /**
   * A structural key for a plane half-space, so that two separately written
   * but identical half-spaces compare equal.
   *
   * Covers IfcHalfSpaceSolid and IfcPolygonalBoundedHalfSpace on an IfcPlane,
   * the latter bounded by an IfcPolyline; anything else has no key.
   *
   * @param from The half-space solid.
   * @return {string | undefined} The key, or undefined if not keyable.
   */
  private halfSpaceKey( from: IfcHalfSpaceSolid ): string | undefined {

    const surface: unknown = from.BaseSurface

    if ( !( surface instanceof IfcPlane ) ) {
      return void 0
    }

    const placementKey = ( placement: IfcAxis2Placement3D ): string | undefined => {

      const location: unknown = placement.Location

      if ( !( location instanceof IfcCartesianPoint ) ) {
        return void 0
      }

      return `${location.Coordinates.join( ',' )}` +
        `|${placement.Axis?.DirectionRatios.join( ',' ) ?? '-'}` +
        `|${placement.RefDirection?.DirectionRatios.join( ',' ) ?? '-'}`
    }

    const surfaceKey = placementKey( surface.Position )

    if ( surfaceKey === void 0 ) {
      return void 0
    }

    const baseKey = `${from.AgreementFlag ? 'T' : 'F'};${surfaceKey}`

    if ( from instanceof IfcPolygonalBoundedHalfSpace ) {

      const boundary: unknown = from.PolygonalBoundary
      const positionKey = placementKey( from.Position )

      if ( !( boundary instanceof IfcPolyline ) || positionKey === void 0 ) {
        return void 0
      }

      const points = boundary.Points.map( ( point ) => point.Coordinates.join( ',' ) ).join( ';' )

      return `pbhs;${baseKey};${positionKey};${points}`
    }

    // An IfcBoxedHalfSpace removes the same region as a plain one (its
    // enclosure is only a bounding hint) and is extracted the same way
    // (extractHalfspaceSolid), so it takes the same key (conway#800).
    if ( from.type !== EntityTypesIfc.IFCHALFSPACESOLID &&
      from.type !== EntityTypesIfc.IFCBOXEDHALFSPACE ) {
      return void 0
    }

    return `hs;${baseKey}`
  }

  /**
   * Is this boolean a repeat of the cut directly beneath it — a difference
   * by a half-space identical to the one its first operand just subtracted?
   *
   * `(A - H) - H` is `A - H`, so the repeat is passed through rather than
   * evaluated. ArchiCAD writes runs of the same roof-trim clip (eight in a
   * row on one wall layer), and re-cutting the face the previous clip just
   * made is a fully coplanar boolean the kernel does not survive: after a
   * few repeats it emits stray triangles well outside the solid.
   *
   * @param from The boolean result to check.
   * @return {boolean} True if the operation repeats the one beneath it.
   */
  private isRepeatedHalfSpaceCut( from: IfcBooleanResult ): boolean {

    const first: unknown = from.FirstOperand
    const second: unknown = from.SecondOperand

    // The operand must be a half-space clip, never a plain boolean: clips
    // are exempt from the depth budget, so its cut was really applied. A
    // plain boolean past the budget was passed through as ITS first
    // operand, and treating the clip above it as a repeat would drop the
    // trim altogether.
    if ( from.Operator !== IfcBooleanOperator.DIFFERENCE ||
      !this.isHalfSpaceClip( first ) ||
      ( first as IfcBooleanResult ).Operator !== IfcBooleanOperator.DIFFERENCE ||
      !( second instanceof IfcHalfSpaceSolid ) ) {
      return false
    }

    const previous: unknown = ( first as IfcBooleanResult ).SecondOperand

    if ( !( previous instanceof IfcHalfSpaceSolid ) ) {
      return false
    }

    if ( previous.localID === second.localID ) {
      return true
    }

    const key = this.halfSpaceKey( second )

    return key !== void 0 && key === this.halfSpaceKey( previous )
  }

  /**
   * Stand a copy of a boolean's first operand in for its result, for a
   * boolean skipped by the CSG depth limit.
   *
   * @param from The skipped boolean result.
   * @param firstMesh Its first operand's geometry.
   * @param isRelVoid Is this part of a relative void subtraction?
   * @param temporary Mark the stand-in geometry temporary.
   * @param representationItem The item to associate an inherited style with.
   * @param styleOperand The operand whose style `from` inherits when it has
   * none of its own: its first operand, or a flattened chain's base.
   */
  private passThroughFirstOperand(
      from: IfcBooleanResult,
      firstMesh: CanonicalMesh,
      isRelVoid: boolean,
      temporary: boolean,
      representationItem?: IfcRepresentationItem,
      styleOperand: BooleanOperand = from.FirstOperand ) {

    if ( firstMesh.type !== CanonicalMeshType.BUFFER_GEOMETRY ) {
      return
    }

    const maximumCsgMemoizationDepth = this.csgDepthLimit

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry: firstMesh.geometry.clone(),
      localID: from.localID,
      model: this.model,
      temporary: temporary,
    }

    const dropOperand =
      ( !this.csgMemoization &&
        RegressionCaptureState.memoization !== MemoizationCapture.FULL ) ||
      this.csgDepth > maximumCsgMemoizationDepth

    if (!isRelVoid) {

      if ( dropOperand ) {
        this.dropNonSceneGeometry(firstMesh.localID)
      }

      this.model.geometry.add(canonicalMesh)
    } else {

      if ( dropOperand ) {
        this.model.voidGeometry.delete(firstMesh.localID)
      }

      this.model.voidGeometry.add(canonicalMesh)
    }

    const styledItemLocalID_ = this.materials.styledItemMap.get(from.localID)

    if (styledItemLocalID_ !== undefined) {
      const styledItem_ = this.model.getElementByLocalID(styledItemLocalID_) as IfcStyledItem
      this.extractStyledItem(styledItem_)
    } else {
      // get material from first operand
      const firstOperandStyledItemLocalID_ =
      this.materials.styledItemMap.get(styleOperand.localID)
      if (firstOperandStyledItemLocalID_ !== undefined) {
        const firstOperandStyledItem =
        this.model.getElementByLocalID(firstOperandStyledItemLocalID_) as IfcStyledItem
        this.extractStyledItem(firstOperandStyledItem, representationItem)
      }
    }
  }

  /**
   * Accepts IfcBooleanResult and IfcBooleanClippingResult
   *
   * @param from
   * @param isRelVoid
   */
  extractBooleanResult(from: IfcBooleanResult | IfcBooleanClippingResult,
      isRelVoid: boolean = false) {

    if ( this.csgMemoization ) {
      const geometry =
        ( isRelVoid ? this.model.voidGeometry : this.model.geometry ).getByLocalID( from.localID )

      if ( geometry !== void 0 ) {

        return
      }
    }

    ++this.csgDepth

    try {

      this.csgOperations.add(
          from.localID,
          {
            type: CsgOperationType.DIFFERENCE,
            operand1ID: from.FirstOperand.localID,
            operand2ID: from.SecondOperand.localID,
          },
          true )

      // get geometry
      let flatFirstMeshVector: StdVector<GeometryObject>// = this.nativeVectorGeometry()
      const flat = this.flattenDifferenceChain( from, isRelVoid )
      const firstMesh = flat !== void 0 ?
        this.getOperandGeometry( flat.base, false, isRelVoid, from ) :
        this.getFirstBooleanOperandGeometry(from, isRelVoid, from)

      if (firstMesh !== void 0 && firstMesh.type === CanonicalMeshType.BUFFER_GEOMETRY) {

        /* const _testEntity = this.model.getElementByLocalID(firstMesh.localID)!
        const outputFilePath_ =
        `${_testEntity.expressID}_${EntityTypesIfc[_testEntity.type]}FIRST_MESH.obj`

        this.dumpGeometry(outputFilePath_, firstMesh.geometry) */

        // const geometryParts = firstMesh.geometry.getParts()

        // if (geometryParts.size() > 0) {
        //   /* for (let geometryPartIndex = 0;
        //     geometryPartIndex < geometryParts.size(); ++geometryPartIndex) {
        //     flatFirstMeshVector.push_back(geometryParts.get(geometryPartIndex))
        //   }*/
        //   flatFirstMeshVector = geometryParts
        //   flatFirstMeshVectorFromParts = true
        // } else {
        flatFirstMeshVector = this.nativeVectorGeometry()
        flatFirstMeshVector.push_back(firstMesh.geometry)
        // }
      } else {
        Logger.error(
            `Error extracting firstOperand geometry for expressID: 
          ${from.FirstOperand.expressID} - type: 
          ${EntityTypesIfc[from.FirstOperand.type]} - isRelVoid: ${isRelVoid ? 'True' : 'False'}`)
        return
      }

      // A flattened chain has already dropped its repeated half-space
      // cutters (flattenDifferenceChain).
      if ( flat === void 0 && this.isRepeatedHalfSpaceCut( from ) ) {

        flatFirstMeshVector.delete()
        this.passThroughFirstOperand( from, firstMesh, isRelVoid, false, from )

        return
      }

      const { vector: flatSecondMeshVector, meshes: secondMeshes } =
        this.gatherSecondOperandMeshes_( from, flat, isRelVoid )

      if ( secondMeshes.length === 0 ) {

        flatFirstMeshVector.delete()
        flatSecondMeshVector.delete()

        if ( flat !== void 0 ) {

          // No cutter is left (each repeated a cut already made, was open
          // past the budget, or failed to extract): the chain is its base.
          this.passThroughFirstOperand( from, firstMesh, isRelVoid, false, from, flat.base )
          return
        }

        Logger.error(
            `Error extracting secondOperand geometry for expressID: 
          ${from.SecondOperand.localID} - type:
          ${EntityTypesIfc[from.SecondOperand.type]} - isRelVoid: ${isRelVoid ? 'True' : 'False'}`)
        return
      }

      const parameters = this.paramsGetBooleanResultPool!.acquire()

      let booleanGeometryObject: GeometryObject

      try {

        parameters.flatFirstMesh = flatFirstMeshVector
        parameters.flatSecondMesh = flatSecondMeshVector
        parameters.operatorType = from.Operator.valueOf()
        parameters.isSubtractOperand = isRelVoid

        booleanGeometryObject = this.conwayModel.getBooleanResult(parameters)

      } catch ( error ) {

        // The kernel can throw (a CDT failure, or an operand whose topology
        // was released, conway#818): free what the success path below frees,
        // rather than leak both operand vectors and a pooled parameter
        // object per failed boolean.
        flatFirstMeshVector.delete()
        flatSecondMeshVector.delete()
        this.paramsGetBooleanResultPool!.release(parameters)

        throw error
      }

      {

        const canonicalMesh: CanonicalMesh = {
          type: CanonicalMeshType.BUFFER_GEOMETRY,
          geometry: booleanGeometryObject,
          localID: from.localID,
          model: this.model,
          temporary: false,
        }

        const styledItemLocalID_ = this.materials.styledItemMap.get(from.localID)
        if (styledItemLocalID_ !== undefined) {
          const styledItem_ = this.model.getElementByLocalID(styledItemLocalID_) as IfcStyledItem
          this.extractStyledItem(styledItem_)
        } else {
          // get material from first operand; for a flattened chain, from its
          // base, which the links in between (unstyled, or the walk would
          // have stopped at them) used to pass up one at a time.
          const firstOperandStyledItemLocalID_ =
          this.materials.styledItemMap.get((flat?.base ?? from.FirstOperand).localID)
          if (firstOperandStyledItemLocalID_ !== undefined) {
            const firstOperandStyledItem =
            this.model.getElementByLocalID(firstOperandStyledItemLocalID_) as IfcStyledItem
            this.extractStyledItem(firstOperandStyledItem, from)
          }
        }

        // add mesh to the list of mesh objects
        if (!isRelVoid) {
          if ( ( !this.csgMemoization &&
            RegressionCaptureState.memoization !== MemoizationCapture.FULL ) ) {
            this.dropNonSceneGeometry(firstMesh.localID)

            for ( const secondMesh of secondMeshes ) {
              this.dropNonSceneGeometry(secondMesh.localID)
            }
          }

          this.model.geometry.add(canonicalMesh)
        } else {

          if ( !this.csgMemoization &&
            RegressionCaptureState.memoization !== MemoizationCapture.FULL ) {
            this.model.voidGeometry.delete(firstMesh.localID)

            for ( const secondMesh of secondMeshes ) {
              this.model.voidGeometry.delete(secondMesh.localID)
            }
          }

          this.model.voidGeometry.add(canonicalMesh)
        }
      }

      flatFirstMeshVector.delete()
      flatSecondMeshVector.delete()

      this.paramsGetBooleanResultPool!.release(parameters)

    } finally {

      --this.csgDepth
    }
  }

   
  /**
   * Extract a boolean operand from a boolean result.
   *
   * @param from The operand to extract.
   * @param isRelVoid
   * @param representationItem
   * @param isSecondOperand
   * @return {void}
   */
  extractBooleanOperand(from: IfcExtrudedAreaSolid |
    IfcPolygonalFaceSet |
    IfcBooleanResult |
    IfcHalfSpaceSolid |
    IfcBooleanClippingResult |
    IfcFacetedBrep |
    IfcCsgPrimitive3D |
    IfcCsgSolid |
    IfcRevolvedAreaSolid |
    IfcSweptDiskSolid |
    IfcFixedReferenceSweptAreaSolid |
    IfcSurfaceCurveSweptAreaSolid,
  isRelVoid: boolean = false,
  representationItem?:IfcRepresentationItem,
  isSecondOperand: boolean = false ) {

    if ( this.csgMemoization ) {
      const geometry =
        ( isRelVoid ? this.model.voidGeometry : this.model.geometry ).getByLocalID( from.localID )

      if ( geometry !== void 0 ) {

        return
      }
    }

    if (from instanceof IfcExtrudedAreaSolid) {
      // mark as temporary
      this.extractExtrudedAreaSolid(from, true, isRelVoid)
    } else if (from instanceof IfcRevolvedAreaSolid) {
      // mark as temporary
      this.extractRevolvedAreaSolid(from, true, isRelVoid)
    } else if (from instanceof IfcFixedReferenceSweptAreaSolid ||
      from instanceof IfcSurfaceCurveSweptAreaSolid) {
      this.extractSweptAreaWithReference(from, true, isRelVoid)
    } else if (from instanceof IfcPolygonalFaceSet) {
      // mark as temporary
      const faceSetResult: ExtractResult =
        this.extractPolygonalFaceSet(from, true, isRelVoid)

      if (faceSetResult !== ExtractResult.COMPLETE) {
        Logger.warning(`Warning, face set express ID: ${from.expressID} extraction incomplete.`)
      }

    } else if (from instanceof IfcPolygonalBoundedHalfSpace) {
      this.extractPolygonalBoundedHalfSpace(from, true, isRelVoid)
    } else if (from instanceof IfcHalfSpaceSolid) {
      this.extractHalfspaceSolid(from, true, isRelVoid)
    } else if (from instanceof IfcSweptDiskSolid) {
      this.extractSweptDiskSolid(from, true, isRelVoid)
    } else if (from instanceof IfcCsgPrimitive3D) {
      this.extractCsgPrimitive(from, true, isRelVoid)
    } else if (from instanceof IfcCsgSolid) {
      this.extractCsgSolid(from, true, isRelVoid, representationItem)
    } else if (from instanceof IfcFacetedBrep) {
      this.extractIfcFacetedBrep(from, true, isRelVoid)
    } else if (from instanceof IfcBooleanResult) {

      ++this.csgDepth

      try {

        const maximumCsgMemoizationDepth = this.csgDepthLimit

        // A flattened chain is one subtraction whatever its length, so the
        // depth budget, which exists to bound chains evaluated link by link,
        // does not cut it off; and it has already dropped its repeated
        // half-space cutters (flattenDifferenceChain).
        const flat = this.flattenDifferenceChain( from, isRelVoid )
        const firstMesh = flat !== void 0 ?
          this.getOperandGeometry( flat.base, false, isRelVoid, representationItem ) :
          this.getFirstBooleanOperandGeometry(from, isRelVoid, representationItem)

        if ( flat === void 0 &&
          ( this.isBeyondCsgDepthLimit( from ) || this.isRepeatedHalfSpaceCut( from ) ) ) {

          if ( !this.isRepeatedHalfSpaceCut( from ) ) {
            ++this.csgDepthLimitSkipCount
          }

          if ( firstMesh !== void 0 ) {
            this.passThroughFirstOperand( from, firstMesh, isRelVoid, true, representationItem )
          }

          return
        }

        let flatFirstMeshVector: StdVector<GeometryObject>// = this.nativeVectorGeometry()

        if (firstMesh !== void 0 && firstMesh.type === CanonicalMeshType.BUFFER_GEOMETRY) {

          flatFirstMeshVector = this.nativeVectorGeometry()
          flatFirstMeshVector.push_back(firstMesh.geometry)
        } else {
          Logger.error(
              `(Operand) Error extracting firstOperand geometry for expressID: 
            ${from.FirstOperand.expressID} - type: 
            ${EntityTypesIfc[from.FirstOperand.type]} - isRelVoid: ${isRelVoid ? 'True' : 'False'}`)
          return
        }

        const { vector: flatSecondMeshVector, meshes: secondMeshes } =
          this.gatherSecondOperandMeshes_( from, flat, isRelVoid )

        if ( secondMeshes.length === 0 ) {

          flatFirstMeshVector.delete()
          flatSecondMeshVector.delete()

          if ( flat !== void 0 ) {

            // No cutter is left (each repeated a cut already made, was open
            // past the budget, or failed to extract): the chain is its base.
            this.passThroughFirstOperand(
                from, firstMesh, isRelVoid, true, representationItem, flat.base )
            return
          }

          Logger.error(
              `(Operand) Error extracting secondOperand geometry for expressID: 
            ${from.SecondOperand.expressID} - type:
            ${EntityTypesIfc[from.SecondOperand.type]} - isRelVoid: ${isRelVoid ? 'True' : 'False'}`)
          return
        }

        const parameters = this.paramsGetBooleanResultPool!.acquire()

        parameters.flatFirstMesh = flatFirstMeshVector
        parameters.flatSecondMesh = flatSecondMeshVector
        parameters.operatorType = from.Operator.valueOf()
        parameters.isSubtractOperand = isSecondOperand

        const booleanGeometryObject: GeometryObject = this.conwayModel.getBooleanResult(parameters)

        const canonicalMesh: CanonicalMesh = {
          type: CanonicalMeshType.BUFFER_GEOMETRY,
          geometry: booleanGeometryObject,
          localID: from.localID,
          model: this.model,
          temporary: true,
        }

        const styledItemLocalID_ = this.materials.styledItemMap.get(from.localID)
        if (styledItemLocalID_ !== undefined) {
          const styledItem_ = this.model.getElementByLocalID(styledItemLocalID_) as IfcStyledItem
          this.extractStyledItem(styledItem_)
        } else {
          // get material from first operand; for a flattened chain, from its
          // base, which the links in between (unstyled, or the walk would
          // have stopped at them) used to pass up one at a time.
          const firstOperandStyledItemLocalID_ =
          this.materials.styledItemMap.get((flat?.base ?? from.FirstOperand).localID)
          if (firstOperandStyledItemLocalID_ !== undefined) {
            const firstOperandStyledItem =
            this.model.getElementByLocalID(firstOperandStyledItemLocalID_) as IfcStyledItem
            this.extractStyledItem(firstOperandStyledItem, representationItem)
          }
        }

        // add mesh to the list of mesh objects
        if (!isRelVoid) {

          if ( ( !this.csgMemoization &&
            RegressionCaptureState.memoization !== MemoizationCapture.FULL ) ||
            this.csgDepth > maximumCsgMemoizationDepth ) {
            this.dropNonSceneGeometry(firstMesh.localID)

            for ( const secondMesh of secondMeshes ) {
              this.dropNonSceneGeometry(secondMesh.localID)
            }
          }

          this.model.geometry.add(canonicalMesh)
        } else {

          if ( ( !this.csgMemoization &&
            RegressionCaptureState.memoization !== MemoizationCapture.FULL ) ||
            this.csgDepth > maximumCsgMemoizationDepth ) {
            this.model.voidGeometry.delete(firstMesh.localID)

            for ( const secondMesh of secondMeshes ) {
              this.model.voidGeometry.delete(secondMesh.localID)
            }
          }

          this.model.voidGeometry.add(canonicalMesh)
        }

        flatFirstMeshVector.delete()
        flatSecondMeshVector.delete()

        this.paramsGetBooleanResultPool!.release(parameters)
      } finally {
        --this.csgDepth
      }
    }
  }
   

  /* eslint-disable no-magic-numbers */ // No magic numbers disabled
  // Cos we have *lots* of default material values.
  /**
   * Extract a canonical material from a surface style.
   *
   * @param from The surface style to extract a material from.
   */
  extractSurfaceStyle(from: IfcSurfaceStyle) {

    const materials = this.materials

    const material = materials.get(from.localID)

    if (material === void 0) {

      const readDoubleSided = from.Side === IfcSurfaceSide.BOTH

      const newMaterial: Mutable<CanonicalMaterial> = {
        name: `#${from.expressID}`,
        baseColor: [0.8, 0.8, 0.8, 1],
        legacyColor: [0.8, 0.8, 0.8, 1],
        doubleSided: readDoubleSided,
        blend: BlendMode.OPAQUE,
      }

      for (const style of from.Styles) {

        if (style instanceof IfcSurfaceStyleRefraction) {

          newMaterial.ior = style.RefractionIndex ?? newMaterial.ior

        } else if (style instanceof IfcSurfaceStyleRendering) {

          let transparency = 0

          // TODO(conor) - this will go away with more general schema skew handling
          try {
            transparency = style.Transparency ?? transparency
          } catch (e) {
            // TODO(conor) - This is hiding a version difference with IFC 2x3 (better skew
            // handling)
          }

          const surfaceColor = extractColorRGBPremultiplied(style.SurfaceColour, 1 - transparency)

          newMaterial.baseColor = style.DiffuseColour !== null ?
            extractColorOrFactorMultiply(style.DiffuseColour, surfaceColor) : surfaceColor

          // baseColor and legacyColor have different consumers, so both must be
          // written: the GLB/native export path reads baseColor, while the
          // web-ifc compat layer builds `PlacedGeometry.color` from legacyColor
          // (ifc_api_proxy_ifc.ts, streamed_preview_channel.ts) — that is the
          // API Share consumes. Leaving either at its constructed default hands
          // that consumer 0.8 grey for a fully styled model.
          newMaterial.legacyColor = surfaceColor
          newMaterial.roughness = extractSpecularHighlight(style.SpecularHighlight)
          newMaterial.specular = style.SpecularColour !== null ?
            extractColorOrFactorMultiply(style.SpecularColour, surfaceColor) : void 0

          let reflectanceMethod = IfcReflectanceMethodEnum.NOTDEFINED

          try {
            reflectanceMethod = style.ReflectanceMethod
          } catch (ex) {
            if (ex instanceof Error) {
              if (REFLECTANCE_METHOD_PERMISSIVE) {
                Logger.error(
                    `Found null for nonnullable field IfcReflectanceMethodEnum. expressID: ${
                      style.expressID}`,
                )
              } else {
                throw ex
              }
            }
          }

          switch (reflectanceMethod) {

            case IfcReflectanceMethodEnum.NOTDEFINED:
            case IfcReflectanceMethodEnum.PHONG:
            case IfcReflectanceMethodEnum.BLINN: {

              newMaterial.metalness = 0.0
              newMaterial.ior ??= 1.4
              break
            }

            case IfcReflectanceMethodEnum.FLAT: {

              newMaterial.metalness = 0.0
              newMaterial.roughness ??= 0.9
              newMaterial.ior ??= 1.5
              break

            }

            case IfcReflectanceMethodEnum.GLASS: {

              newMaterial.metalness = 0.0
              newMaterial.roughness ??= 0
              newMaterial.ior ??= 1.52
              break

            }

            case IfcReflectanceMethodEnum.MATT:

              newMaterial.metalness = 0
              newMaterial.roughness ??= 1
              break

            case IfcReflectanceMethodEnum.METAL:

              newMaterial.metalness = 1
              newMaterial.roughness ??= 0.2
              break

            case IfcReflectanceMethodEnum.MIRROR:

              newMaterial.metalness = 1
              newMaterial.roughness ??= 0
              newMaterial.ior ??= 1.52
              break

            case IfcReflectanceMethodEnum.PLASTIC:

              newMaterial.metalness = 0.0
              newMaterial.roughness ??= 0
              newMaterial.ior ??= 1.47
              break

            case IfcReflectanceMethodEnum.STRAUSS:

              newMaterial.metalness = 1.0
              newMaterial.roughness ??= 0.95
              newMaterial.ior ??= 1.47
              break

            default:

          }

        } else if (style instanceof IfcSurfaceStyleShading) {

          let transparency = 0

          // TODO(conor) - this will go away with more general schema skew handling
          try {
            transparency = style.Transparency ?? transparency
          } catch (e) {
            // TODO(conor) - This is hiding a version difference with IFC 2x3 (better skew
            // handling)
          }

          const surfaceColor =
            extractColorRGBPremultiplied(style.SurfaceColour, 1 - transparency)

          // Both, for the same reason as the rendering branch above: the
          // native/GLB path reads baseColor and the web-ifc compat layer reads
          // legacyColor. This branch used to set baseColor alone, so a model
          // whose styles are all plain IFCSURFACESTYLESHADING (no
          // IfcSurfaceStyleRendering — legal, and what Renga emits) exported
          // correct GLB colours while Share rendered every placement at the
          // 0.8-grey default and auto-coloured the model
          // (bldrs-ai/test-models-private#61). Shading carries no diffuse
          // factor, so the two are the same premultiplied surface colour; the
          // rendering branch keeps legacyColor as the *undiffused* surface
          // colour, which is the same quantity.
          newMaterial.baseColor = surfaceColor
          newMaterial.legacyColor = surfaceColor

        }

      }

      const isTransparent = newMaterial.baseColor[3] < 1.0

      newMaterial.metalness ??= 0
      newMaterial.roughness ??= isTransparent ? 0.05 : 0.9
      newMaterial.ior ??= isTransparent ? 1.52 : 1.4
      newMaterial.doubleSided = isTransparent || newMaterial.doubleSided
      newMaterial.blend = isTransparent ? BlendMode.BLEND : BlendMode.OPAQUE

      materials.add(from.localID, newMaterial)
    }

  }
  /* eslint-enable no-magic-numbers */
   

  /**
   * Extract a style item.
   *
   * @param from The styled item to extract from
   * @param representationItem
   * @param mappedItem
   * @return {number | undefined}
   */
  extractStyledItem(from: IfcStyledItem,
      representationItem?: IfcRepresentationItem,
      mappedItem?:IfcMappedItem): number | undefined {

    let surfaceStyleID: number | undefined = void 0

    for (const style of from.Styles) {

      if (style instanceof IfcPresentationStyleAssignment) {

        for (const innerStyle of style.Styles) {
          if (innerStyle instanceof IfcSurfaceStyle) {

            surfaceStyleID = innerStyle.localID
            this.extractSurfaceStyle(innerStyle)
            break
          }
        }

      } else if (style instanceof IfcSurfaceStyle) {

        surfaceStyleID = style.localID
        this.extractSurfaceStyle(style)
      }
    }

    if (surfaceStyleID === void 0) {
      return
    }

    if (representationItem !== undefined) {
      this.materials.addGeometryMapping(representationItem.localID, surfaceStyleID)
    } else if (from.Item !== null) {
      this.materials.addGeometryMapping(from.Item.localID, surfaceStyleID)

      if (mappedItem !== void 0) {
        this.materials.addGeometryMapping(mappedItem.localID, surfaceStyleID)
      }
    }

    return surfaceStyleID
  }

  /**
   *
   * @param from ifc type to extract
   * @param temporary is geometry temporary
   * @param isRelVoid  is it a relative void
   */
  extractSweptDiskSolid(
      from: IfcSweptDiskSolid,
      temporary: boolean = false,
      isRelVoid: boolean = false): void {
    const directrix = this.extractCurve(from.Directrix)
    if (!directrix) {
      Logger.error(`Directrix extraction failed for IFCSWEPTDISKSOLID, expressID: 
        ${from.expressID}`)
      return
    }

    const radius = from.Radius
    const innerRadius = from.InnerRadius ?? -1
    const startParam = from.StartParam ?? -1
    const endParam = from.EndParam ?? -1
    const closed = false

    // conway-geom sweeps the whole directrix and ignores the parameter pair,
    // so the trim happens here, on the sampled curve (curve_parameter_trim.ts).
    const trimmedDirectrix =
      (from.StartParam !== null && from.EndParam !== null) ?
        this.trimDirectrixByParameter(from.Directrix, directrix, from.StartParam, from.EndParam) :
        void 0

    const parameters: ParamsGetSweptDiskSolid = {
      directrix: trimmedDirectrix ?? directrix,
      radius,
      innerRadius,
      startParam,
      endParam,
      closed,
      circleSegments: this.circleSegments,
      scalingFactor: this.linearScalingFactor,
    }

    const geometry = this.conwayModel.getSweptDiskSolid(parameters)

    // The parameters struct holds its own copy of the curve.
    trimmedDirectrix?.delete()

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry,
      localID: from.localID,
      model: this.model,
      temporary,
    }

    // add mesh to the list of mesh objects
    if (!isRelVoid) {
      this.model.geometry.add(canonicalMesh)
    } else {
      this.model.voidGeometry.add(canonicalMesh)
    }
  }


  /**
   * IfcFixedReferenceSweptAreaSolid and IfcSurfaceCurveSweptAreaSolid: the
   * profile swept along a directrix, its X axis held by a reference
   * direction (conway-geom SweepWithReference). Both had no extraction path
   * and dropped the element (roadmap ifc-121, web-ifc fixtures
   * fixed-reference-swept and surface-curve-swept).
   *
   * ISO 10303-42 sets the swept profile's axis1 (X) to the FixedReference
   * projected normal to the directrix, or to the reference surface's normal.
   * For an IfcSurfaceOfLinearExtrusion that normal is the extrusion direction
   * crossed with the directrix tangent; for an IfcPlane it is the plane's
   * normal everywhere. Other reference surfaces are not read yet.
   *
   * @param from The solid.
   * @param temporary Whether the mesh is a boolean operand.
   * @param isRelVoid Whether the mesh is an opening's.
   */
  extractSweptAreaWithReference(
      from: IfcFixedReferenceSweptAreaSolid | IfcSurfaceCurveSweptAreaSolid,
      temporary: boolean = false,
      isRelVoid: boolean = false): void {
    let reference: { x: number, y: number, z: number }
    let crossWithTangent: boolean

    if (from instanceof IfcFixedReferenceSweptAreaSolid) {
      reference = unitDirection(from.FixedReference.DirectionRatios, { x: 1, y: 0, z: 0 })
      crossWithTangent = false
    } else {
      const surface = from.ReferenceSurface
      if (surface instanceof IfcSurfaceOfLinearExtrusion) {
        // The extrusion direction is in the surface's own Position frame.
        const local = unitDirection(surface.ExtrudedDirection.DirectionRatios, { x: 0, y: 0, z: 1 })
        reference = this.directionInPlacement(surface.Position, local)
        crossWithTangent = true
      } else if (surface instanceof IfcPlane) {
        reference = this.directionInPlacement(surface.Position, { x: 0, y: 0, z: 1 })
        crossWithTangent = false
      } else {
        Logger.warning(`IfcSurfaceCurveSweptAreaSolid ${from.expressID}: reference surface ` +
          `${EntityTypesIfc[surface.type]} is not supported`)
        return
      }
    }

    // An IFC4X3 sweep along an alignment (ifc-111): its directrix is a
    // foreign curve, or its range a distance along. Read through the
    // overlay; IFC4 would read neither.
    const alongCurve = this.alongCurveDirectrix_(from)

    if (alongCurve === null) {
      return
    }

    const profile: CanonicalProfile | undefined = this.extractProfile(from.SweptArea)
    if (profile?.nativeProfile === void 0) {
      alongCurve?.delete()
      return
    }

    let directrix: CurveObject
    let trimmed: CurveObject | undefined

    if (alongCurve !== void 0) {
      directrix = alongCurve
    } else {
      const sampled = this.extractCurve(from.Directrix)
      if (sampled === void 0) {
        Logger.error(`Directrix extraction failed for ${EntityTypesIfc[from.type]}, expressID: ` +
          `${from.expressID}`)
        return
      }

      trimmed =
        (from.StartParam !== null && from.EndParam !== null &&
          !this.isNormalisedWholeRange(from.Directrix, from.StartParam, from.EndParam)) ?
          this.trimDirectrixByParameter(from.Directrix, sampled, from.StartParam, from.EndParam) :
          void 0
      directrix = trimmed ?? sampled
    }

    const parameters: ParamsGetSweptAreaWithReference = {
      profile: profile.nativeProfile,
      directrix,
      reference,
      crossWithTangent,
    }

    const geometry: GeometryObject = this.conwayModel.getSweptAreaWithReference(parameters)

    trimmed?.delete()
    alongCurve?.delete()

    const position = from.Position
    if (position !== null) {
      const placement = this.conwayModel.getAxis2Placement3D(
          this.extractAxis2Placement3D(position, from.localID, true))
      geometry.applyTransform(placement)
      // applyTransform reads the matrix; nothing keeps the handle (conway#816).
      placement.delete()
    }

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry,
      localID: from.localID,
      model: this.model,
      temporary,
    }

    if (!isRelVoid) {
      this.model.geometry.add(canonicalMesh)
    } else {
      this.model.voidGeometry.add(canonicalMesh)
    }
  }


  /**
   * The directrix of an IFC4X3 reference sweep that runs along an alignment
   * curve (ifc-111), sampled in the solid's frame between its start and end
   * distances: when the compat index listed it as a distance-along sweep
   * (`Ifc4x3Overlay.isAlongCurve`), or its directrix is a foreign record (an
   * IfcGradientCurve, IfcSegmentedReferenceCurve, or a composite of curve
   * segments). It is read through the overlay, since IFC4 reads neither the
   * IfcLengthMeasure range nor the foreign directrix.
   *
   * The range is a distance along, in the curve's own parameterisation: for
   * a gradient curve the horizontal distance, as for a linear placement. An
   * absent bound is the curve's own end. An IfcParameterValue on an
   * alignment curve is refused: ADD2 leaves its scale to the curve, and a
   * guess would draw a solid of the wrong length (#713's rule).
   *
   * The samples hold the tangent to within 1° between neighbours
   * (`sampleDistances`), and conway-geom's SweepWithReference sets each
   * section from the reference, as for any other directrix.
   *
   * @param from The solid, as IFC4 reads it.
   * @return {CurveObject | null | undefined} A new curve the caller
   * deletes; null when the sweep is along an alignment but can't be read
   * (warned); undefined when it is an ordinary IFC4 sweep.
   */
  private alongCurveDirectrix_(
      from: IfcFixedReferenceSweptAreaSolid | IfcSurfaceCurveSweptAreaSolid):
      CurveObject | null | undefined {

    const overlay = this.model.ifc4x3Overlay

    if (overlay === void 0) {
      return
    }

    const twin = overlay.model.getElementByExpressID(from.expressID!)

    if (!(twin instanceof Ifc4x3.IfcDirectrixCurveSweptAreaSolid)) {
      return
    }

    const listed = overlay.isAlongCurve(from.expressID!)

    if (!listed && overlay.foreignType(twin.Directrix.expressID!) === void 0) {
      return
    }

    const name = `${EntityTypesIfc[from.type]} #${from.expressID}`
    const curve = this.alignmentCurves.curve(twin.Directrix)

    if (typeof curve === 'string') {
      Logger.warning(`${name}: ${curve}`)
      return null
    }

    const bounds = curve.breakpoints()
    const range: number[] = []

    for (const [param, fallback] of [
      [twin.StartParam, bounds[0]],
      [twin.EndParam, bounds[bounds.length - 1]],
    ] as const) {

      if (param === null) {
        range.push(fallback)
      } else if (param instanceof Ifc4x3.IfcLengthMeasure) {
        range.push(param.Value)
      } else {
        Logger.warning(`${name}: an IfcParameterValue on an alignment directrix is not ` +
          'read; only a distance along (IfcLengthMeasure) is')
        return null
      }
    }

    const [start, end] = range

    if (!(end > start)) {
      Logger.warning(`${name}: its range along the directrix is empty (${start} to ${end})`)
      return null
    }

    const directrix = new (this.wasmModule.IfcCurve) as CurveObject

    for (const distance of sampleDistances(curve, start, end)) {
      const [x, y, z] = curve.frameAt(distance).point
      directrix.add3d({ x, y, z })
    }

    return directrix
  }


  /**
   * Whether a reference sweep's StartParam..EndParam is the producers' "whole
   * curve" rather than a range in the directrix's own parameterisation.
   *
   * ISO 10303-42 counts a polyline 1 per edge (and an indexed polycurve 1 per
   * segment, a composite its segments end to end), so 0..1 on a longer one is
   * strictly its first edge. IfcOpenShell writes exactly 0..1 on these
   * sweeps meaning the whole directrix, and other viewers draw it so: web-ifc
   * ignores the pair on IfcSurfaceCurveSweptAreaSolid, and its older sweep
   * (conway-geom geometry/IfcGeometryProcessor.cpp,
   * IFCSURFACECURVESWEPTAREASOLID) takes `startParam == 0 && endParam == 1`
   * with coincident ends as a closed whole-curve sweep. Read strictly, a
   * parapet or cornice swept round a roof outline comes out as one edge.
   *
   * Only an exact 0..1 on a directrix whose own span is longer than 1 is read
   * this way; any other range is still trimmed (trimDirectrixByParameter),
   * and a curve whose parameter is an angle or a distance (a conic, a line,
   * a trimmed curve) keeps 0..1 as stated. A closed directrix swept whole
   * comes out a closed ring: SweepWithReference joins coincident ends.
   *
   * @param curve The directrix.
   * @param start StartParam.
   * @param end EndParam.
   * @return {boolean} True to sweep the whole directrix.
   */
  private isNormalisedWholeRange(curve: IfcCurve, start: number, end: number): boolean {
    if (start !== 0 || end !== 1) {
      return false
    }
    const span = this.directrixParameterSpan(curve)
    return span !== void 0 && span > 1
  }


  /**
   * @param curve A directrix.
   * @return {number | undefined} Its parameter span for the curves counted
   * per edge or segment (polyline, indexed polycurve, a composite of
   * curves with known spans), else undefined.
   */
  private directrixParameterSpan(curve: IfcCurve): number | undefined {
    if (curve instanceof IfcPolyline || curve instanceof IfcIndexedPolyCurve) {
      return this.curveParameterSpan(curve)
    }
    if (curve instanceof IfcCompositeCurve) {
      let span = 0
      for (const segment of curve.Segments) {
        const parent = segment.ParentCurve
        const segmentSpan = parent instanceof IfcCompositeCurve ?
          this.directrixParameterSpan(parent) : this.curveParameterSpan(parent)
        if (segmentSpan === void 0) {
          return
        }
        span += segmentSpan
      }
      return span
    }
    return
  }


  /**
   * @param placement An axis placement, or null for the identity.
   * @param direction A unit direction in that placement's frame.
   * @param direction.x Its X.
   * @param direction.y Its Y.
   * @param direction.z Its Z.
   * @return {{x: number, y: number, z: number}} The direction in the parent
   * frame (rotation only).
   */
  private directionInPlacement(
      placement: IfcAxis2Placement3D | null,
      direction: { x: number, y: number, z: number }): { x: number, y: number, z: number } {
    if (placement === null) {
      return direction
    }
    const zAxis = unitDirection(placement.Axis?.DirectionRatios ?? [0, 0, 1], { x: 0, y: 0, z: 1 })
    // X is RefDirection made normal to Z, or any axis normal to Z when the
    // reference runs along it; Y completes the right-handed frame.
    const PARALLEL_COSINE = 0.9
    // eslint-disable-next-line no-magic-numbers
    const ALONG_COSINE = 1 - 1e-9
    const ref = unitDirection(placement.RefDirection?.DirectionRatios ?? [1, 0, 0], { x: 1, y: 0, z: 0 })
    const refAlongZ = Math.abs(ref.x * zAxis.x + ref.y * zAxis.y + ref.z * zAxis.z) > ALONG_COSINE
    const seed = !refAlongZ ? ref :
      (Math.abs(zAxis.x) < PARALLEL_COSINE ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 })
    const dot = seed.x * zAxis.x + seed.y * zAxis.y + seed.z * zAxis.z
    const xAxis = unitDirection(
        [seed.x - (dot * zAxis.x), seed.y - (dot * zAxis.y), seed.z - (dot * zAxis.z)],
        { x: 1, y: 0, z: 0 })
    const yAxis = {
      x: (zAxis.y * xAxis.z) - (zAxis.z * xAxis.y),
      y: (zAxis.z * xAxis.x) - (zAxis.x * xAxis.z),
      z: (zAxis.x * xAxis.y) - (zAxis.y * xAxis.x),
    }
    return {
      x: (xAxis.x * direction.x) + (yAxis.x * direction.y) + (zAxis.x * direction.z),
      y: (xAxis.y * direction.x) + (yAxis.y * direction.y) + (zAxis.y * direction.z),
      z: (xAxis.z * direction.x) + (yAxis.z * direction.y) + (zAxis.z * direction.z),
    }
  }


  /**
   * The part of a swept disk's directrix between its StartParam and EndParam.
   *
   * Parameters follow each curve's own parameterisation (ISO 10303-42):
   * 1 per polyline edge or indexed-polycurve segment, a trimmed curve's trim
   * span, and a composite curve's segments end to end. See
   * core/curve_parameter_trim.ts for how the sampled curve is cut.
   *
   * @param curve The directrix entity.
   * @param sampled Its extracted (cached) curve; never modified.
   * @param start StartParam.
   * @param end EndParam.
   * @return {CurveObject | undefined} A new curve the caller deletes, or
   * undefined to sweep the whole directrix (the range covers it, or the
   * curve's parameterisation isn't one read here).
   */
  trimDirectrixByParameter(
      curve: IfcCurve,
      sampled: CurveObject,
      start: number,
      end: number): CurveObject | undefined {
    // A line's parameter is distance along Dir in units of its magnitude
    // (ISO 10303-42), so the range is just two points.
    if (curve instanceof IfcLine) {
      const origin = curve.Pnt.Coordinates
      const direction = unitDirection(curve.Dir.Orientation.DirectionRatios, { x: 1, y: 0, z: 0 })
      const magnitude = curve.Dir.Magnitude
      const result = new (this.wasmModule.IfcCurve) as CurveObject
      for (const parameter of [start, end]) {
        const distance = parameter * magnitude
        result.add3d({
          x: (origin[0] ?? 0) + distance * direction.x,
          y: (origin[1] ?? 0) + distance * direction.y,
          z: (origin[2] ?? 0) + distance * direction.z,
        })
      }
      return result
    }

    // A bare conic has no knots among its samples (it is sampled whole), so
    // its range is drawn directly as an arc instead of cut from the samples.
    if (curve instanceof IfcCircle || curve instanceof IfcEllipse) {
      return this.conicArc(curve, start, end)
    }

    // A trimmed curve keeps its basis curve's parameterisation (ISO
    // 10303-42), so on a trimmed conic run forwards the range is that arc of
    // the basis. Its own samples carry no knots either. A reversed one
    // (SenseAgreement false) falls through and is swept whole, as before.
    if (curve instanceof IfcTrimmedCurve && curve.SenseAgreement &&
        (curve.BasisCurve instanceof IfcCircle || curve.BasisCurve instanceof IfcEllipse)) {
      const trim1 = curve.Trim1.find((value) => value instanceof IfcParameterValue)
      const trim2 = curve.Trim2.find((value) => value instanceof IfcParameterValue)
      // A range that covers the trim keeps conway-geom's own (finer) samples.
      // The trim is unwrapped first: 270 to 0 forwards ends at 360, so
      // 270..315 is half of it, not all.
      if (trim1 instanceof IfcParameterValue && trim2 instanceof IfcParameterValue) {
        const period = this.planeAngleRadiansPerUnit === void 0 ?
          // eslint-disable-next-line no-magic-numbers
          360 : (2 * Math.PI) / this.planeAngleRadiansPerUnit
        let trimEnd = trim2.Value
        while (trimEnd < trim1.Value) {
          trimEnd += period
        }
        // eslint-disable-next-line no-magic-numbers
        const tolerance = 1e-9 * Math.max(1, Math.abs(trim1.Value), Math.abs(trimEnd))
        if (start <= trim1.Value + tolerance && end >= trimEnd - tolerance) {
          return
        }
      }
      return this.conicArc(curve.BasisCurve, start, end)
    }

    const pointCount = sampled.getPointsSize()
    const points: TrimPoint[] = []
    for (let i = 0; i < pointCount; ++i) {
      const point = sampled.get3d(i)
      points.push({ x: point.x, y: point.y, z: point.z })
    }

    const knots = this.directrixKnots(curve, points)
    if (knots === void 0) {
      return
    }

    let extent = 0
    for (let i = 1; i < points.length; ++i) {
      extent = Math.max(extent, Math.hypot(
          points[i].x - points[0].x, points[i].y - points[0].y, points[i].z - points[0].z))
    }
    // eslint-disable-next-line no-magic-numbers
    const epsilon = Math.max(extent * 1e-9, 1e-12)
    const parameters = parametersFromKnots(points, knots, epsilon)
    if (parameters === void 0) {
      Logger.warning(`Swept disk ${curve.expressID}: directrix parameters not matched, ` +
        'sweeping the whole curve')
      return
    }

    const kept = trimByParameter(points, parameters, start, end)
    if (kept === void 0) {
      return
    }

    const result = new (this.wasmModule.IfcCurve) as CurveObject
    for (const point of kept) {
      result.add3d(point)
    }
    return result
  }


  /**
   * A circle or ellipse sampled from one parameter to another, for a sweep
   * whose StartParam..EndParam runs along a bare conic directrix.
   *
   * The conic's parameter is the angle from its placement's X axis toward
   * its Y axis, in the model's plane angle unit (ISO 10303-42; degrees when
   * none is declared, as conicParameterToDegrees reads trims). Points are in model
   * units, like the sampled curve they replace.
   *
   * @param curve The conic.
   * @param start StartParam.
   * @param end EndParam.
   * @return {CurveObject | undefined} A new curve the caller deletes, or
   * undefined for an empty range.
   */
  private conicArc(curve: IfcCircle | IfcEllipse, start: number, end: number):
      CurveObject | undefined {
    // Read like a trim parameter (conicParameterToDegrees: degrees when the
    // model declares no plane angle unit), so a range and the trim it sits
    // in agree.
    const toRadians = (value: number) =>
      // eslint-disable-next-line no-magic-numbers
      conicParameterToDegrees(value, this.planeAngleRadiansPerUnit) * Math.PI / 180
    const from = toRadians(start)
    const to = toRadians(end)
    const span = to - from
    if (!(Math.abs(span) > 0) || !Number.isFinite(span)) {
      return
    }

    const position = curve.Position
    const origin = position.Location.Coordinates
    const zAxis = position instanceof IfcAxis2Placement3D && position.Axis !== null ?
      unitDirection(position.Axis.DirectionRatios, { x: 0, y: 0, z: 1 }) :
      { x: 0, y: 0, z: 1 }
    const reference = position.RefDirection !== null ?
      unitDirection(position.RefDirection.DirectionRatios, { x: 1, y: 0, z: 0 }) :
      { x: 1, y: 0, z: 0 }
    // X is the reference made normal to Z; Y completes the right-handed frame.
    const along = reference.x * zAxis.x + reference.y * zAxis.y + reference.z * zAxis.z
    const xAxis = unitDirection([
      reference.x - along * zAxis.x,
      reference.y - along * zAxis.y,
      reference.z - along * zAxis.z ], { x: 1, y: 0, z: 0 })
    const yAxis = {
      x: zAxis.y * xAxis.z - zAxis.z * xAxis.y,
      y: zAxis.z * xAxis.x - zAxis.x * xAxis.z,
      z: zAxis.x * xAxis.y - zAxis.y * xAxis.x,
    }

    const radiusX = curve instanceof IfcCircle ? curve.Radius : curve.SemiAxis1
    const radiusY = curve instanceof IfcCircle ? curve.Radius : curve.SemiAxis2

    // circleSegments per full turn, at least one segment.
    const segments = Math.max(1, Math.ceil(this.circleSegments * Math.abs(span) / (2 * Math.PI)))

    const result = new (this.wasmModule.IfcCurve) as CurveObject
    for (let i = 0; i <= segments; ++i) {
      const angle = from + (span * i) / segments
      const c = radiusX * Math.cos(angle)
      const d = radiusY * Math.sin(angle)
      result.add3d({
        x: (origin[0] ?? 0) + c * xAxis.x + d * yAxis.x,
        y: (origin[1] ?? 0) + c * xAxis.y + d * yAxis.y,
        z: (origin[2] ?? 0) + c * xAxis.z + d * yAxis.z,
      })
    }
    return result
  }


  /**
   * Points of a directrix whose parameter is known, in curve order.
   *
   * @param curve The directrix entity.
   * @param points Its samples, for the polyline cases that index them.
   * @return {ParameterKnot[] | undefined} The knots, or undefined for a curve
   * whose parameterisation isn't read here.
   */
  private directrixKnots(curve: IfcCurve, points: readonly TrimPoint[]):
      ParameterKnot[] | undefined {
    if (curve instanceof IfcPolyline) {
      return points.map((point, index) => ({ point, parameter: index }))
    }

    if (curve instanceof IfcIndexedPolyCurve) {
      return this.indexedPolyCurveKnots(curve, points)
    }

    if (curve instanceof IfcCompositeCurve) {
      const knots: ParameterKnot[] = []
      let parameter = 0
      for (const segment of curve.Segments) {
        const parent = segment.ParentCurve
        const segmentCurve = this.extractCurve(parent, true)
        if (segmentCurve === void 0) {
          return
        }
        const count = segmentCurve.getPointsSize()
        if (count < 2) {
          return
        }
        const parentPoints: TrimPoint[] = []
        for (let i = 0; i < count; ++i) {
          const point = segmentCurve.get3d(i)
          parentPoints.push({ x: point.x, y: point.y, z: point.z })
        }

        // A parent with knots of its own (a polyline, an indexed polycurve
        // mixing arcs and lines) keeps them: its parameter isn't spread
        // evenly over its samples, so its two ends alone would misplace a
        // trim inside it. Other parents (trimmed conics) are uniform in
        // parameter between their ends.
        let parentKnots: ParameterKnot[] | undefined =
          parent instanceof IfcCompositeCurve ? void 0 : this.directrixKnots(parent, parentPoints)
        if (parentKnots === void 0 || parentKnots.length < 2) {
          const span = this.curveParameterSpan(parent)
          if (span === void 0) {
            return
          }
          parentKnots = [
            { point: parentPoints[0], parameter: 0 },
            { point: parentPoints[count - 1], parameter: span },
          ]
        }

        const span = parentKnots[parentKnots.length - 1].parameter
        const ordered = segment.SameSense ? parentKnots : [...parentKnots].reverse()
        for (const knot of ordered) {
          const local = segment.SameSense ? knot.parameter : span - knot.parameter
          knots.push({ point: knot.point, parameter: parameter + local })
        }
        parameter += span
      }
      return knots
    }

    return
  }


  /**
   * @param curve A composite curve's parent curve.
   * @return {number | undefined} Its parameter span, or undefined for a
   * curve whose parameterisation isn't read here.
   */
  private curveParameterSpan(curve: IfcCurve): number | undefined {
    if (curve instanceof IfcPolyline) {
      return Math.max(curve.Points.length - 1, 0)
    }

    if (curve instanceof IfcTrimmedCurve) {
      const trim1 = curve.Trim1.find((value) => value instanceof IfcParameterValue)
      const trim2 = curve.Trim2.find((value) => value instanceof IfcParameterValue)
      if (trim1 instanceof IfcParameterValue && trim2 instanceof IfcParameterValue) {
        const basis = curve.BasisCurve
        if (basis instanceof IfcCircle || basis instanceof IfcEllipse) {
          // A conic is periodic: its span runs from Trim1 to Trim2 in the
          // direction SenseAgreement gives, wrapping through the angular
          // origin (270 to 0 forwards is 90, not 270). The period is a full
          // turn in the model's plane angle unit (degrees when none is
          // declared, as conicParameterToDegrees reads it).
          const period = this.planeAngleRadiansPerUnit === void 0 ?
            // eslint-disable-next-line no-magic-numbers
            360 : (2 * Math.PI) / this.planeAngleRadiansPerUnit
          let span = curve.SenseAgreement ?
            trim2.Value - trim1.Value : trim1.Value - trim2.Value
          while (span < 0) {
            span += period
          }
          return span
        }
        return Math.abs(trim2.Value - trim1.Value)
      }
      return
    }

    if (curve instanceof IfcIndexedPolyCurve) {
      const segments = curve.Segments
      if (segments === null) {
        const coordinates = (curve.Points as unknown as { CoordList: number[][] }).CoordList
        return Math.max(coordinates.length - 1, 0)
      }
      // Matches indexedPolyCurveKnots: a line index spans one unit per
      // point pair, an arc index one unit.
      let span = 0
      for (const segment of segments) {
        span += segment instanceof IfcArcIndex ? 1 : Math.max(segment.Value.length - 1, 0)
      }
      return span
    }

    return
  }


  /**
   * Knots of an indexed polycurve: each line index's points count 1 apart,
   * and an arc index's ends are 1 apart (its middle point is a control
   * point, not a sample).
   *
   * @param curve The indexed polycurve.
   * @param points Its samples.
   * @return {ParameterKnot[] | undefined} The knots.
   */
  private indexedPolyCurveKnots(curve: IfcIndexedPolyCurve, points: readonly TrimPoint[]):
      ParameterKnot[] | undefined {
    // Both point-list subtypes (2D, 3D) carry CoordList; the abstract one doesn't.
    const coordinates = (curve.Points as unknown as { CoordList: number[][] }).CoordList
    const toPoint = (index: number): TrimPoint | undefined => {
      const coordinate = coordinates[index - 1]
      if (coordinate === void 0) {
        return
      }
      return { x: coordinate[0], y: coordinate[1], z: coordinate[2] ?? 0 }
    }

    if (curve.Segments === null) {
      return points.map((point, index) => ({ point, parameter: index }))
    }

    const knots: ParameterKnot[] = []
    let parameter = 0
    for (const segment of curve.Segments) {
      const indices = segment.Value
      if (indices.length < 2) {
        return
      }
      const isArc = segment instanceof IfcArcIndex
      const knotIndices = isArc ? [indices[0], indices[indices.length - 1]] : indices
      for (let i = 0; i < knotIndices.length; ++i) {
        const point = toPoint(knotIndices[i])
        if (point === void 0) {
          return
        }
        knots.push({ point, parameter: parameter + i })
      }
      parameter += knotIndices.length - 1
    }
    return knots
  }

  /**
   *
   * @param from
   * @param temporary
   * @param isRelVoid
   */
  extractHalfspaceSolid(from: IfcHalfSpaceSolid,
      temporary: boolean = false,
      isRelVoid: boolean = false) {

    if (from.BaseSurface instanceof IfcPlane) {
      const paramsAxis2Placement3D: ParamsAxis2Placement3D =
        this.extractAxis2Placement3D(from.BaseSurface.Position, from.localID, true)
      const axis2PlacementTransform = this.conwayModel
          .getAxis2Placement3D(paramsAxis2Placement3D)

      // get geometry
      const parameters: ParamsGetHalfspaceSolid = {
        flipWinding: from.AgreementFlag,
        optionalLinearScalingFactor: this.linearScalingFactor,
      }

      const geometry: GeometryObject = this.conwayModel.getHalfSpaceSolid(parameters)

      // apply transform
      if (axis2PlacementTransform !== void 0) {
        geometry.applyTransform(axis2PlacementTransform)
      }

      // getAxis2Placement3D returns by value and nothing keeps this handle
      // (conway#816).
      axis2PlacementTransform.delete()

      const canonicalMesh: CanonicalMesh = {
        type: CanonicalMeshType.BUFFER_GEOMETRY,
        geometry: geometry,
        localID: from.localID,
        model: this.model,
        temporary: temporary,
      }

      // add mesh to the list of mesh objects
      if (!isRelVoid) {
        this.model.geometry.add(canonicalMesh)
      } else {
        this.model.voidGeometry.add(canonicalMesh)
      }
    }
  }

  /**
   * Extract geometry for an IfcBlock primitive by constructing a rectangular
   * extruded solid.
   *
   * @param from The IfcBlock instance to extract.
   * @param temporary Whether the geometry is temporary.
   * @param isRelVoid Is the geometry part of a relative void subtraction?
   */
  extractBlock(from: IfcBlock,
      temporary: boolean = false,
      isRelVoid: boolean = false) {

    const XLength = from.XLength 
    const YLength = from.YLength
    const ZLength = from.ZLength

    /* ---- 1. Sanity check -------------------------------------- */
    if (XLength == null || YLength == null || ZLength == null) {
      console.warn(`IfcBlock ${from.localID} has invalid dimensions – skipped.`)
      return
    }

    let axis2PlacementTransform: any | undefined

    if (from.Position !== null) {
      const paramsAxis2Placement3D: ParamsAxis2Placement3D =
          this.extractAxis2Placement3D(from.Position, from.localID, true)
      axis2PlacementTransform =
        this.conwayModel.getAxis2Placement3D(paramsAxis2Placement3D)
    }

    const parameters: ParamsGetBlock = {
      xLength: XLength,
      yLength: YLength,
      zLength: ZLength,
      placement: axis2PlacementTransform,
    }

    const geometry: GeometryObject = this.conwayModel.getBlock(parameters)

    // The parameters are a value object: the native side copied the placement.
    axis2PlacementTransform?.delete()

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry,
      localID: from.localID,
      model: this.model,
      temporary,
    }

    if (!isRelVoid) {
      this.model.geometry.add(canonicalMesh)
    } else {
      this.model.voidGeometry.add(canonicalMesh)
    }
  }

  /**
   * Extract an IfcCsgPrimitive3D: IfcBlock through its native builder, the
   * others through the format-neutral meshes in core/csg_primitives.ts.
   *
   * @param from The primitive.
   * @param temporary Whether the geometry is temporary (a boolean operand).
   * @param isRelVoid Is the geometry part of a relative void subtraction?
   */
  extractCsgPrimitive(from: IfcCsgPrimitive3D,
      temporary: boolean = false,
      isRelVoid: boolean = false) {

    if (from instanceof IfcBlock) {
      this.extractBlock(from, temporary, isRelVoid)
      return
    }

    let mesh: PrimitiveMesh | undefined

    if (from instanceof IfcSphere) {
      mesh = sphereMesh(from.Radius, Math.max(this.circleSegments, 2 * 6))
    } else if (from instanceof IfcRightCircularCylinder) {
      mesh = cylinderMesh(from.Radius, from.Height, this.circleSegments)
    } else if (from instanceof IfcRightCircularCone) {
      mesh = coneMesh(from.BottomRadius, from.Height, this.circleSegments)
    } else if (from instanceof IfcRectangularPyramid) {
      mesh = rectangularPyramidMesh(from.XLength, from.YLength, from.Height)
    } else {
      Logger.warning(`Unsupported type: ${EntityTypesIfc[from.type]} ` +
        `expressID: ${from.expressID}`)
      return
    }

    if (mesh === void 0) {
      Logger.warning(`${EntityTypesIfc[from.type]} expressID: ${from.expressID} ` +
        'has non-positive dimensions; skipped.')
      return
    }

    this.addPrimitiveMesh(from, mesh, temporary, isRelVoid)
  }

  /**
   * Hand a primitive's mesh to the native side, place it by the primitive's
   * Position, and register it under the primitive's local ID.
   *
   * @param from The primitive the mesh belongs to.
   * @param mesh Its mesh in the primitive's own frame.
   * @param temporary Whether the geometry is temporary.
   * @param isRelVoid Is the geometry part of a relative void subtraction?
   */
  private addPrimitiveMesh(from: IfcCsgPrimitive3D,
      mesh: PrimitiveMesh,
      temporary: boolean,
      isRelVoid: boolean) {

    const geometry = this.triangleMeshGeometry_(mesh)

    if (from.Position !== null) {
      const placement = this.conwayModel.getAxis2Placement3D(
          this.extractAxis2Placement3D(from.Position, from.localID, true))

      geometry.applyTransform(placement)
      placement.delete()
    }

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry,
      localID: from.localID,
      model: this.model,
      temporary,
    }

    if (!isRelVoid) {
      this.model.geometry.add(canonicalMesh)
    } else {
      this.model.voidGeometry.add(canonicalMesh)
    }
  }

  /**
   * Hand a mesh built in TypeScript (points and 1-based triangles) to the
   * native side as a geometry object.
   *
   * @param mesh The mesh.
   * @return {GeometryObject} The native geometry, the caller's to own.
   */
  private triangleMeshGeometry_(mesh: PrimitiveMesh): GeometryObject {

    const [pointsPtr, indicesPtr] =
      arraysToWasmHeap(this.wasmModule, [mesh.points, mesh.indices])

    return withRelease(
        () => {
          const parameters = new (this.wasmModule.ParamsGetTriangulatedFaceSetGeometry)() as
            ParamsGetTriangulatedFaceSetGeometry

          try {
            parameters.points = pointsPtr
            parameters.pointsArrayLength = mesh.points.length
            parameters.indices = indicesPtr
            parameters.indicesArrayLength = mesh.indices.length

            return this.wasmModule.getTriangulatedFaceSetGeometry(parameters) as GeometryObject
          } finally {
            parameters.delete()
          }
        },
        () => freeAll(this.wasmModule, [pointsPtr, indicesPtr]))
  }

  /**
   * Extract an IfcCsgSolid: its tree root (a boolean result or a primitive)
   * is extracted as an operand, and a copy of the result is registered under
   * the solid's own local ID, which is what the representation names.
   *
   * @param from The CSG solid.
   * @param temporary Whether the geometry is temporary.
   * @param isRelVoid Is the geometry part of a relative void subtraction?
   * @param representationItem The representation item, for styling.
   */
  extractCsgSolid(from: IfcCsgSolid,
      temporary: boolean = false,
      isRelVoid: boolean = false,
      representationItem?: IfcRepresentationItem) {

    const root = from.TreeRootExpression

    if (root instanceof IfcBooleanResult) {
      this.extractBooleanOperand(root, isRelVoid, representationItem)
    } else {
      this.extractCsgPrimitive(root, true, isRelVoid)
    }

    const rootMesh = (isRelVoid ? this.model.voidGeometry : this.model.geometry)
        .getByLocalID(root.localID)

    if (rootMesh === void 0 || rootMesh.type !== CanonicalMeshType.BUFFER_GEOMETRY) {
      Logger.warning(`IfcCsgSolid expressID: ${from.expressID} produced no geometry.`)
      return
    }

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry: rootMesh.geometry.clone(),
      localID: from.localID,
      model: this.model,
      temporary,
    }

    // A style on the tree root (extractBooleanOperand binds it to the
    // root's local ID) carries over to the copy. One on the solid itself
    // still wins: the representation-item loop maps the solid's own style
    // after this extraction returns, overwriting this.
    const rootMaterialID = this.materials.getMaterialIDByGeometryID(root.localID)
    if (rootMaterialID !== void 0 &&
        this.materials.getMaterialIDByGeometryID(from.localID) === void 0) {
      this.materials.addGeometryMapping(from.localID, rootMaterialID)
    }

    if (!isRelVoid) {
      this.model.geometry.add(canonicalMesh)
    } else {
      this.model.voidGeometry.add(canonicalMesh)
    }
  }

  /**
   *
   * @param from
   * @param temporary
   * @param isRelVoid
   */
  extractPolygonalBoundedHalfSpace(from: IfcPolygonalBoundedHalfSpace,
      temporary: boolean = false,
      isRelVoid: boolean = false) {
    // TODO(nickcastel50):unfinished - not needed at the moment -
    // also pass this.linearScalingFactor in parameters
    // extract position
    let axis2PlacementTransform: any | undefined = (void 0)
    const paramsAxis2Placement3D: ParamsAxis2Placement3D =
      this.extractAxis2Placement3D(from.Position, from.localID, true)
    axis2PlacementTransform = this.conwayModel
        .getAxis2Placement3D(paramsAxis2Placement3D)

    const surface = from.BaseSurface
    const curve = from.PolygonalBoundary
    const agreement = from.AgreementFlag

    // add face to geometry
    const nativeSurface = (new (this.wasmModule.IfcSurface)) as SurfaceObject

    const nativeCurve = this.extractCurve(curve)

    this.extractSurface(surface, nativeSurface)

    const parameters:ParamsGetPolygonalBoundedHalfspace = {
      scaleFactor: this.linearScalingFactor,
      agreement: agreement,
      curve: nativeCurve,
      surface: nativeSurface,
      position: axis2PlacementTransform,
    }

    const geometry = this.wasmModule.getPolygonalBoundedHalfspace(parameters)

    // apply transform
    if (axis2PlacementTransform !== void 0) {
      geometry.applyTransform(axis2PlacementTransform)
    }

    // The parameters are a value object, so the native side copied the
    // surface and the position; neither handle is kept (conway#816). The
    // curve is the memo's.
    axis2PlacementTransform.delete()
    nativeSurface.delete()

    // const _outputFilePath = `${from.expressID}_${EntityTypesIfc[from.type]}.obj`
    // this.dumpGeometry(_outputFilePath, geometry)

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry: geometry,
      localID: from.localID,
      model: this.model,
      temporary: temporary,
    }

    // add mesh to the list of mesh objects
    if (!isRelVoid) {
      this.model.geometry.add(canonicalMesh)
    } else {
      this.model.voidGeometry.add(canonicalMesh)
    }
  }

  /**
   * 
   * @param from 
   * @param temporary 
   * @param isRelVoid 
   */
  extractRevolvedAreaSolid(
      from: IfcRevolvedAreaSolid,
      temporary: boolean = false,
      isRelVoid: boolean = false) {

    let axis2PlacementTransform: any | undefined = (void 0)

    const angle = planeAngleToRadians(from.Angle, this.planeAngleRadiansPerUnit)
    const axis = from.Axis

     const axisPosition = {
      x: axis.Location.Coordinates[0],
      y: axis.Location.Coordinates[1],
      z: axis.Location.Coordinates[2],
    }

    const axisNative = unitDirection(axis.Axis?.DirectionRatios ?? [0, 0, 1], { x: 0, y: 0, z: 1 })
    
    

    const position = from.Position
    if (position !== null) {
      const paramsAxis2Placement3D: ParamsAxis2Placement3D =
        this.extractAxis2Placement3D(position, from.localID, true)
      axis2PlacementTransform = this.conwayModel
          .getAxis2Placement3D(paramsAxis2Placement3D) 
    }

    const profile: CanonicalProfile | undefined = this.extractProfile(from.SweptArea)

    if (profile !== void 0 && profile.nativeProfile !== void 0) {
      // get geometry
      const parameters: ParamsGetRevolvedAreaSolid = {
        angle: angle,
        axis: axisNative,
        axisPosition: axisPosition,
        placement: axis2PlacementTransform,
        profile: profile.nativeProfile,
        scalingFactor: this.linearScalingFactor,
        circleSegments: this.circleSegments,
      }

      const geometry: GeometryObject = this.conwayModel.getRevolvedAreaSolid(parameters)

      // apply transform
      if (axis2PlacementTransform !== void 0) {
        geometry.applyTransform(axis2PlacementTransform)
      }

      // const _outputFilePath = `${from.expressID}_${EntityTypesIfc[from.type]}.obj`
      // this.dumpGeometry(_outputFilePath, geometry)

      const canonicalMesh: CanonicalMesh = {
        type: CanonicalMeshType.BUFFER_GEOMETRY,
        geometry: geometry,
        localID: from.localID,
        model: this.model,
        temporary: temporary,
      }

      // add mesh to the list of mesh objects
      if (!isRelVoid) {
        this.model.geometry.add(canonicalMesh)
      } else {
        this.model.voidGeometry.add(canonicalMesh)
      }
    }

    // The parameters are a value object, so the native side copied the
    // placement; nothing keeps this handle (conway#816).
    axis2PlacementTransform?.delete()
  }

  /**
   *
   * @param from
   * @param temporary
   * @param isRelVoid
   */
  extractExtrudedAreaSolid(from: IfcExtrudedAreaSolid,
      temporary: boolean = false,
      isRelVoid: boolean = false) {

    let axis2PlacementTransform: any | undefined = (void 0)

    const position = from.Position

    if (position !== null) {
      const paramsAxis2Placement3D: ParamsAxis2Placement3D =
        this.extractAxis2Placement3D(position, from.localID, true)
      axis2PlacementTransform = this.conwayModel
          .getAxis2Placement3D(paramsAxis2Placement3D)
    }

    const profile: CanonicalProfile | undefined = this.extractProfile(from.SweptArea)

    if (profile !== void 0 && profile.nativeProfile !== void 0) {

      const dir = unitDirection(from.ExtrudedDirection.DirectionRatios, { x: 0, y: 0, z: 1 })

      // get geometry
      const parameters: ParamsGetExtrudedAreaSolid = {
        depth: from.Depth,
        dir: dir,
        profile: profile.nativeProfile,
      }

      const geometry: GeometryObject = this.conwayModel.getExtrudedAreaSolid(parameters)

      // apply transform
      if (axis2PlacementTransform !== void 0) {

        geometry.applyTransform(axis2PlacementTransform)
      }

      // const _outputFilePath = `${from.expressID}_${EntityTypesIfc[from.type]}.obj`
      // this.dumpGeometry(_outputFilePath, geometry)

      const canonicalMesh: CanonicalMesh = {
        type: CanonicalMeshType.BUFFER_GEOMETRY,
        geometry: geometry,
        localID: from.localID,
        model: this.model,
        temporary: temporary,
      }

      // add mesh to the list of mesh objects
      if (!isRelVoid) {
        this.model.geometry.add(canonicalMesh)
      } else {
        this.model.voidGeometry.add(canonicalMesh)
      }

    } else {
      Logger.error(`Couldn't parse profile, 
      expressID: ${from.SweptArea.expressID} type: ${EntityTypesIfc[from.SweptArea.type]}`)
    }

    // getAxis2Placement3D returns by value and nothing keeps this handle
    // (conway#816).
    axis2PlacementTransform?.delete()
  }

  /**
   * Extract a canonical profile from a profile definition.
   *
   * @param from The profile definition to extract from.
   * @return {CanonicalProfile | undefined} The extracted profile,
   * or undefined if one cannot be extracted.
   */
  extractProfile(from: IfcProfileDef): CanonicalProfile | undefined {

    const foundProfile = this.model.profiles.getByLocalID(from.localID)

    if (foundProfile !== void 0) {

      // we already have this profile, return it and exit
      return foundProfile
    }

    let profile: CanonicalProfile | undefined

    if (from instanceof IfcArbitraryProfileDefWithVoids) {
      const outerCurve = from.OuterCurve
      if (outerCurve instanceof IfcCompositeCurve) {
        const compositeCurve = this.extractCompositeCurve(outerCurve, undefined, true)
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()
        if (compositeCurve !== void 0) {
          for (let holeIndex = 0; holeIndex < from.InnerCurves.length; ++holeIndex) {
            const holeCurve = from.InnerCurves[holeIndex]

            if (holeCurve instanceof IfcCompositeCurve) {
              const compositeCurve_ = this.extractCompositeCurve(holeCurve, undefined, true)

              if (compositeCurve_ !== void 0) {
                holesArray.push_back(compositeCurve_)
              }
            } else {

              const curveObject = this.extractCurve(holeCurve)

              if (curveObject !== void 0) {
                holesArray.push_back(curveObject)
              }
            }
          }
          profile = {
            localID: from.localID,
            curve: compositeCurve,
            holes: holesArray,
            profiles: (void 0),
            nativeProfile: (void 0),
          }
        }
      } else {

        const curveObject = this.extractCurve(outerCurve)

        if (curveObject !== void 0) {
          const holesArray: NativeVectorCurve = this.nativeVectorCurve()
          for (let holeIndex = 0; holeIndex < from.InnerCurves.length; ++holeIndex) {
            const holeCurve = from.InnerCurves[holeIndex]

            if (holeCurve instanceof IfcCompositeCurve) {
              const compositeCurve = this.extractCompositeCurve(holeCurve, undefined, true )

              if (compositeCurve !== void 0) {
                holesArray.push_back(compositeCurve)
              }
            } else {

              const curveObject_ = this.extractCurve(holeCurve)
              if (curveObject_ !== void 0) {
                holesArray.push_back(curveObject_)
              }
            }
          }

          profile = {
            localID: from.localID,
            curve: curveObject,
            holes: holesArray,
            profiles: (void 0),
            nativeProfile: (void 0),
          }
        }
      }
    } else if (
      from instanceof IfcArbitraryClosedProfileDef ||
      from instanceof IfcArbitraryOpenProfileDef) {

      const profileCurve =
        from instanceof IfcArbitraryClosedProfileDef ? from.OuterCurve : from.Curve

      if (profileCurve instanceof IfcCompositeCurve) {
        const compositeCurve =
          this.extractCompositeCurve(
              profileCurve,
              void 0,
              from instanceof IfcArbitraryClosedProfileDef)
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()

        if (compositeCurve !== void 0) {
          profile = {
            localID: from.localID,
            curve: compositeCurve,
            holes: holesArray,
          }
        }
      } else {

        const curveObject = this.extractCurve(profileCurve)

        if (curveObject !== void 0) {
          const holesArray: NativeVectorCurve = this.nativeVectorCurve()
          profile = {
            localID: from.localID,
            curve: curveObject,
            holes: holesArray,
          }
        }
      }
    } else if (from instanceof IfcEllipseProfileDef) {
      const curveObject = this.extractEllipseProfileCurve(from)

      if (curveObject !== void 0) {
 
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()
        profile = {
          localID: from.localID,
          curve: curveObject,
          holes: holesArray,
        }
      }
    } else if (from instanceof IfcCircleProfileDef) {

      const curveObject = this.extractCircleCurve(from)

      if (curveObject !== void 0) {
    
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()

        if (from instanceof IfcCircleHollowProfileDef) {
          const holeCurve = this.extractCircleHollowHoleCurve(from)

          if (holeCurve !== void 0) {
            holesArray.push_back(holeCurve)
          }
        }
        profile = {
          localID: from.localID,
          curve: curveObject,
          holes: holesArray,
        }
      }
    } else if (from instanceof IfcCompositeProfileDef) {
      const holesArray: NativeVectorCurve = this.nativeVectorCurve()
      profile = {
        localID: from.localID,
        curve: (void 0),
        holes: holesArray,
      }

      const profiles: CanonicalProfile[] = []

      for (let profileIndex = 0; profileIndex < from.Profiles.length; ++profileIndex) {
        const profile_ = this.extractProfile(from.Profiles[profileIndex])

        if (profile_ !== void 0) {
          profiles.push(profile_)
        }
      }

      profile.profiles = profiles
    } else if (from instanceof IfcRectangleProfileDef) {
      const curveObject = this.extractRectangleCurve(from)

      if (curveObject !== void 0) {
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()

        if (from instanceof IfcRectangleHollowProfileDef) {
          const holeCurve = this.extractRectangleHollowHoleCurve(from)

          if (holeCurve !== void 0) {
            holesArray.push_back(holeCurve)
          }
        }
        profile = {
          localID: from.localID,
          curve: curveObject,
          holes: holesArray,
        }
      }

    } else if (from instanceof IfcCShapeProfileDef) {
      const curveObject = this.extractCShapeCurve(from)

      if (curveObject !== void 0) {
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()

        profile = {
          localID: from.localID,
          curve: curveObject,
          holes: holesArray,
        }
      }
    } else if (from instanceof IfcIShapeProfileDef) {

      const curveObject = this.extractIShapeCurve(from)

      if (curveObject !== void 0) {
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()

        profile = {
          localID: from.localID,
          curve: curveObject,
          holes: holesArray,
        }
      }

    } else if (from instanceof IfcLShapeProfileDef) {
      const curveObject = this.extractLShapeCurve(from)

      if (curveObject !== void 0) {
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()

        profile = {
          localID: from.localID,
          curve: curveObject,
          holes: holesArray,
        }
      }

    } else if (from instanceof IfcTShapeProfileDef) {
      const curveObject = this.extractTShapeCurve(from)

      if (curveObject !== void 0) {
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()

        profile = {
          localID: from.localID,
          curve: curveObject,
          holes: holesArray,
        }
      }

    } else if (from instanceof IfcUShapeProfileDef) {
      const curveObject = this.extractUShapeCurve(from)

      if (curveObject !== void 0) {
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()

        profile = {
          localID: from.localID,
          curve: curveObject,
          holes: holesArray,
        }
      }

    } else if (from instanceof IfcZShapeProfileDef) {
      const curveObject = this.extractZShapeCurve(from)

      if (curveObject !== void 0) {
        const holesArray: NativeVectorCurve = this.nativeVectorCurve()

        profile = {
          localID: from.localID,
          curve: curveObject,
          holes: holesArray,
        }
      }

    } else if (from instanceof IfcDerivedProfileDef) {
      const canonicalProfileParent = this.extractProfile(from.ParentProfile)

      if (canonicalProfileParent?.nativeProfile !== void 0) {
        const transformation = this.extractCartesianTransformOperator2D(from.Operator) // glm::dmat3

        const paramsTransformProfile = this.paramsTransformProfilePool!.acquire()
        paramsTransformProfile.transformation = transformation
        paramsTransformProfile.profile = canonicalProfileParent.nativeProfile

        const newNativeProfile = this.conwayModel.transformProfile(paramsTransformProfile)

        // The pooled parameters' transformation is a value property: it took
        // a copy, so the operator's handle is ours to free (conway#816).
        transformation.delete()

        profile = {
          localID: from.localID,
          curve: newNativeProfile.getCurve(),
          holes: newNativeProfile.getHoles(),
          nativeProfile: newNativeProfile,
          profiles: canonicalProfileParent.profiles,
        }

        // Check if profile is already in the model's profiles
        const existingProfile = this.model.profiles.getByLocalID(profile.localID)

        if (!existingProfile) {
          // If profile is not already in the model's profiles, add it
          this.model.profiles.add(profile)
        }

        this.paramsTransformProfilePool!.release(paramsTransformProfile)

        return profile

      } else {
        Logger.error(`IfcDerivedProfileDef not parsed properly, express ID: ${from.expressID}`)
      }

    } else {
      Logger.warning(`Unsupported Profile! Type: 
      ${EntityTypesIfc[from.type]} expressID: ${from.expressID}`)
    }

    // add profile to the list of profile objects
    let isComposite: boolean = false
    if (profile !== void 0) {

      if (profile.profiles !== void 0 && profile.profiles.length > 0) {
        isComposite = true

        const profilesArray: NativeVectorProfile = this.nativeVectorProfile(profile.profiles.length)

        if (!profile.curve) {
          // create a blank curve for a composite profile
          profile.curve = new (this.wasmModule.IfcCurve as any)
        }

        // we must create a native profile for each profile
        for (let profileIndex = 0; profileIndex < profile.profiles.length; ++profileIndex) {
          const profilesArrayCurrent: NativeVectorProfile = this.nativeVectorProfile()
          const parameters: ParamsCreateNativeIfcProfile = {
            curve: profile.profiles[profileIndex].curve!,
            // TODO(nickcastel50): support profiles with holes (out of scope at the moment)
            holes: profile.profiles[profileIndex].holes,
            isConvex: false,
            isComposite: false,
            profiles: profilesArrayCurrent,
          }

          profile.profiles[profileIndex].nativeProfile =
            this.conwayModel.createNativeIfcProfile(parameters)

          // The parameters are a value object, so the native profile holds a
          // copy of this vector, not the vector (conway#816).
          profilesArrayCurrent.delete()

          profilesArray.set(profileIndex, profile.profiles[profileIndex].nativeProfile)
        }


        // create native IfcProfile vector
        const parameters: ParamsCreateNativeIfcProfile = {
          curve: profile.curve!,
          // TODO(nickcastel50): support profiles with holes (out of scope at the moment)
          holes: profile.holes,
          isConvex: false,
          isComposite: isComposite,
          profiles: profilesArray,
        }

        profile.nativeProfile = this.conwayModel.createNativeIfcProfile(parameters)
        profilesArray.delete()
      } else {

        const profilesArray: NativeVectorProfile = this.nativeVectorProfile()
        const parameters: ParamsCreateNativeIfcProfile = {
          curve: profile.curve!,
          // TODO(nickcastel50): support profiles with holes (out of scope at the moment)
          holes: profile.holes,
          isConvex: false,
          isComposite: isComposite,
          profiles: profilesArray,
        }

        profile.nativeProfile = this.conwayModel.createNativeIfcProfile(parameters)
        profilesArray.delete()
      }

      // Check if profile is already in the model's profiles
      const existingProfile = this.model.profiles.getByLocalID(profile.localID)

      if (!existingProfile) {
        // If profile is not already in the model's profiles, add it
        this.model.profiles.add(profile)
      }
    }

    return profile
  }

  /**
   * Extracts a C-shape curve from an IFC C-shape profile definition.
   *
   * @param from The IFC C-shape profile definition to extract the curve from.
   * @return {CurveObject} A CurveObject representing the C-shape curve,
   * or undefined if not extractable.
   */
  extractCShapeCurve(from: IfcCShapeProfileDef): CurveObject | undefined {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetCShapeCurve: ParamsGetCShapeCurve = {
        hasPlacement: true,
        placement: placement2D,
        hasFillet: false, // TODO(nickcastel50): Add fillet support to C curves
        // hasFillet: (from.InternalFilletRadius !== null),
        depth: from.Depth,
        width: from.Width,
        thickness: from.WallThickness,
        girth: from.Girth,
        filletRadius: (from.InternalFilletRadius !== null) ? from.InternalFilletRadius : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getCShapeCurve(paramsGetCShapeCurve)
      paramsGetCShapeCurve.placement.delete()
      return ifcCurve

    } else {
      const paramsGetCShapeCurve: ParamsGetCShapeCurve = {
        hasPlacement: false,
        placement: this.identity2DNativeMatrix,
        hasFillet: false, // TODO(nickcastel50): Add fillet support to C curves
        // hasFillet: (from.InternalFilletRadius !== null),
        depth: from.Depth,
        width: from.Width,
        thickness: from.WallThickness,
        girth: from.Girth,
        filletRadius: (from.InternalFilletRadius !== null) ? from.InternalFilletRadius : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getCShapeCurve(paramsGetCShapeCurve)
      return ifcCurve
    }
  }

  /**
   * Extracts an I-shape curve from an IFC I-shape profile definition.
   *
   * @param from The IFC I-shape profile definition to extract the curve from.
   * @return {CurveObject} A CurveObject representing the I-shape curve,
   *  or undefined if not extractable.
   */
  extractIShapeCurve(from: IfcIShapeProfileDef): CurveObject | undefined {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetIShapeCurve: ParamsGetIShapeCurve = {
        hasPlacement: true,
        placement: placement2D,
        hasFillet: (from.FilletRadius !== null),
        width: from.OverallWidth,
        depth: from.OverallDepth,
        webThickness: from.WebThickness,
        flangeThickness: from.FlangeThickness,
        filletRadius: (from.FilletRadius !== null) ? from.FilletRadius : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getIShapeCurve(paramsGetIShapeCurve)
      paramsGetIShapeCurve.placement.delete()
      return ifcCurve

    } else {
      const paramsGetIShapeCurve: ParamsGetIShapeCurve = {
        hasPlacement: false,
        placement: this.identity2DNativeMatrix,
        hasFillet: (from.FilletRadius !== null),
        width: from.OverallWidth,
        depth: from.OverallDepth,
        webThickness: from.WebThickness,
        flangeThickness: from.FlangeThickness,
        filletRadius: (from.FilletRadius !== null) ? from.FilletRadius : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getIShapeCurve(paramsGetIShapeCurve)
      return ifcCurve
    }
  }

  /**
   * Extracts an L-shape curve from an IFC L-shape profile definition.
   *
   * @param from The IFC L-shape profile definition to extract the curve from.
   * @return {CurveObject} A CurveObject representing the L-shape curve,
   * or undefined if not extractable.
   */
  extractLShapeCurve(from: IfcLShapeProfileDef): CurveObject | undefined {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetLShapeCurve: ParamsGetLShapeCurve = {
        hasPlacement: true,
        placement: placement2D,
        hasFillet: (from.FilletRadius !== null),
        filletRadius: (from.FilletRadius !== null) ? from.FilletRadius : 0,
        depth: from.Depth,
        width: (from.Width !== null) ? from.Width : 0,
        thickness: from.Thickness,
        edgeRadius: (from.EdgeRadius !== null) ? from.EdgeRadius : 0,
        legSlope: (from.LegSlope !== null) ? from.LegSlope : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getLShapeCurve(paramsGetLShapeCurve)
      paramsGetLShapeCurve.placement.delete()
      return ifcCurve

    } else {
      const paramsGetLShapeCurve: ParamsGetLShapeCurve = {
        hasPlacement: false,
        placement: this.identity2DNativeMatrix,
        hasFillet: (from.FilletRadius !== null),
        filletRadius: (from.FilletRadius !== null) ? from.FilletRadius : 0,
        depth: from.Depth,
        width: (from.Width !== null) ? from.Width : 0,
        thickness: from.Thickness,
        edgeRadius: (from.EdgeRadius !== null) ? from.EdgeRadius : 0,
        legSlope: (from.LegSlope !== null) ? from.LegSlope : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getLShapeCurve(paramsGetLShapeCurve)
      return ifcCurve
    }
  }

  /**
   * Extracts a T-shape curve from an IFC T-shape profile definition.
   *
   * @param from The IFC T-shape profile definition to extract the curve from.
   * @return {CurveObject} A CurveObject representing the T-shape curve,
   * or undefined if not extractable.
   */
  extractTShapeCurve(from: IfcTShapeProfileDef): CurveObject | undefined {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetTShapeCurve: ParamsGetTShapeCurve = {
        hasPlacement: true,
        placement: placement2D,
        hasFillet: (from.FilletRadius !== null),
        depth: from.Depth,
        width: from.FlangeWidth,
        webThickness: from.WebThickness,
        filletRadius: (from.FilletRadius !== null) ? from.FilletRadius : 0,
        flangeEdgeRadius: (from.FlangeEdgeRadius !== null) ? from.FlangeEdgeRadius : 0,
        flangeScope: (from.FlangeSlope !== null) ? from.FlangeSlope : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getTShapeCurve(paramsGetTShapeCurve)
      paramsGetTShapeCurve.placement.delete()
      return ifcCurve


    } else {
      const paramsGetTShapeCurve: ParamsGetTShapeCurve = {
        hasPlacement: false,
        placement: this.identity2DNativeMatrix,
        hasFillet: (from.FilletRadius !== null),
        depth: from.Depth,
        width: from.FlangeWidth,
        webThickness: from.WebThickness,
        filletRadius: (from.FilletRadius !== null) ? from.FilletRadius : 0,
        flangeEdgeRadius: (from.FlangeEdgeRadius !== null) ? from.FlangeEdgeRadius : 0,
        flangeScope: (from.FlangeSlope !== null) ? from.FlangeSlope : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getTShapeCurve(paramsGetTShapeCurve)
      return ifcCurve
    }
  }

  /**
   * Extracts a U-shape curve from an IFC U-shape profile definition.
   *
   * @param from The IFC U-shape profile definition to extract the curve from.
   * @return {CurveObject} A CurveObject representing the U-shape curve,
   *  or undefined if not extractable.
   */
  extractUShapeCurve(from: IfcUShapeProfileDef): CurveObject | undefined {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetUShapeCurve: ParamsGetUShapeCurve = {
        hasPlacement: true,
        placement: placement2D,
        depth: from.Depth,
        flangeWidth: from.FlangeWidth,
        webThickness: from.WebThickness,
        flangeThickness: from.FlangeThickness,
        filletRadius: (from.FilletRadius !== null) ? from.FilletRadius : 0,
        edgeRadius: (from.EdgeRadius !== null) ? from.EdgeRadius : 0,
        flangeScope: (from.FlangeSlope !== null) ? from.FlangeSlope : 0,
      }

      // TODO: Flesh out U Shape Curve, set to 0 for now
      paramsGetUShapeCurve.flangeScope = 0

      const ifcCurve: CurveObject = this.conwayModel.getUShapeCurve(paramsGetUShapeCurve)
      paramsGetUShapeCurve.placement.delete()
      return ifcCurve


    } else {
      const paramsGetUShapeCurve: ParamsGetUShapeCurve = {
        hasPlacement: false,
        placement: this.identity2DNativeMatrix,
        depth: from.Depth,
        flangeWidth: from.FlangeWidth,
        webThickness: from.WebThickness,
        flangeThickness: from.FlangeThickness,
        filletRadius: (from.FilletRadius !== null) ? from.FilletRadius : 0,
        edgeRadius: (from.EdgeRadius !== null) ? from.EdgeRadius : 0,
        flangeScope: (from.FlangeSlope !== null) ? from.FlangeSlope : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getUShapeCurve(paramsGetUShapeCurve)
      return ifcCurve
    }
  }

  /**
   * Extracts a Z-shape curve from an IFC Z-shape profile definition.
   *
   * @param from The IFC Z-shape profile definition to extract the curve from.
   * @return {CurveObject} A CurveObject representing the Z-shape curve,
   *  or undefined if not extractable.
   */
  extractZShapeCurve(from: IfcZShapeProfileDef): CurveObject | undefined {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetZShapeCurve: ParamsGetZShapeCurve = {
        hasPlacement: true,
        placement: placement2D,
        hasFillet: (from.FilletRadius !== null),
        depth: from.Depth,
        flangeWidth: from.FlangeWidth,
        webThickness: from.WebThickness,
        flangeThickness: from.FlangeThickness,
        filletRadius: (from.FilletRadius !== null) ? from.FilletRadius : 0,
        edgeRadius: (from.EdgeRadius !== null) ? from.EdgeRadius : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getZShapeCurve(paramsGetZShapeCurve)
      paramsGetZShapeCurve.placement.delete()
      return ifcCurve

    } else {
      const paramsGetZShapeCurve: ParamsGetZShapeCurve = {
        hasPlacement: false,
        placement: this.identity2DNativeMatrix,
        hasFillet: (from.FilletRadius !== null),
        depth: from.Depth,
        flangeWidth: from.FlangeWidth,
        webThickness: from.WebThickness,
        flangeThickness: from.FlangeThickness,
        filletRadius: (from.FilletRadius !== null) ? from.FilletRadius : 0,
        edgeRadius: (from.EdgeRadius !== null) ? from.EdgeRadius : 0,
      }

      const ifcCurve: CurveObject = this.conwayModel.getZShapeCurve(paramsGetZShapeCurve)
      return ifcCurve
    }
  }

  /**
   *
   * @param from
   * @param parentSense
   * @param close
   * @return {CurveObject | undefined}
   */
  extractCompositeCurve(from: IfcCompositeCurve,
      parentSense:boolean = true,
      close:boolean = false,
  ): CurveObject | undefined {
    let compositeCurve: CurveObject | undefined
    for (let i = 0; i < from.Segments.length; i++) {
      const parentCurve = from.Segments[i].ParentCurve
      let currentCurveObject

      const sameSense = from.Segments[i].SameSense === parentSense

      if (parentCurve instanceof IfcCompositeCurve) {
        currentCurveObject = this.extractCompositeCurve(parentCurve, true)
      } else {
        currentCurveObject = this.extractCurve(from.Segments[i].ParentCurve, true)
      }

      if (currentCurveObject !== undefined) {

        if ( !sameSense ) {

          currentCurveObject = currentCurveObject.clone()
          currentCurveObject.invert()
        }

        if (i === 0) {
          // Clone: the segment's curve is cached under its own localID, and
          // appending the later segments to it would hand every other user
          // of that segment (a swept disk's parameter knots, a second
          // composite sharing it) the whole composite instead.
          compositeCurve = sameSense ? currentCurveObject.clone() : currentCurveObject
        } else if (from.Segments[i].Dim === this.TWO_DIMENSIONS) {
          for (let j = 0; j < currentCurveObject.getPointsSize(); ++j) {
            compositeCurve!.add2d(currentCurveObject.get2d(j))
          }
        } else if (from.Segments[i].Dim === this.THREE_DIMENSIONS) {
          for (let j = 0; j < currentCurveObject.getPointsSize(); ++j) {
            compositeCurve!.add3d(currentCurveObject.get3d(j))
          }
        }
      }
    }

    if ( close ) {
      compositeCurve?.add3d( compositeCurve.get3d( 0 ) )
    }

    return compositeCurve
  }

  /**
   *
   * @param from
   * @param parentSense
   * @param isEdge
   * @param trimmingArguments
   * @return {CurveObject | undefined}
   */
  extractCurve(
      from: IfcCurve,
      parentSense:boolean = true,
      isEdge:boolean = false,
      trimmingArguments: TrimmingArguments | undefined = void 0): CurveObject | undefined {

    let ifcCurve: CurveObject | undefined

    ifcCurve = this.curves.get( from.localID )

    if ( ifcCurve !== void 0 ) {
      return ifcCurve
    }

    if (from instanceof IfcBSplineCurve) {

      ifcCurve = this.extractBSplineCurve(from, parentSense, isEdge)

    } else if (from instanceof IfcTrimmedCurve) {

      ifcCurve = this.extractIfcTrimmedCurve(from, parentSense, isEdge)     

    } else if (from instanceof IfcPolyline) {

      ifcCurve = this.extractIfcPolyline(from, parentSense, isEdge)

    } else if (from instanceof IfcIndexedPolyCurve) {

      ifcCurve = this.extractIndexedPolyCurve(from)

    } else if (from instanceof IfcCircle) {

      let paramsGetIfcTrimmedCurve: ParamsGetIfcTrimmedCurve | undefined
      
      if ( trimmingArguments?.exist ) {
        paramsGetIfcTrimmedCurve = {
          masterRepresentation: trimmingArguments.start?.hasPos ? 0 : 1,
          dimensions: 3,
          senseAgreement: parentSense,
          trim1Cartesian2D: trimmingArguments.start?.pos ?? { x: 0, y: 0 },
          trim1Cartesian3D: trimmingArguments.start?.pos3D ?? { x: 0, y: 0, z: 0 },
          trim1Double: trimmingArguments.start?.param ?? 0,
          trim2Cartesian2D:  trimmingArguments.end?.pos ?? { x: 0, y: 0 },
          trim2Cartesian3D:  trimmingArguments.end?.pos3D ?? { x: 0, y: 0, z: 0 },
          trim2Double:  trimmingArguments.end?.param ?? 0,
          trimExists: true
        }
      }

      ifcCurve = this.extractIfcCircle(from, isEdge, parentSense, paramsGetIfcTrimmedCurve)

    } else if (from instanceof IfcEllipse) {

      let paramsGetIfcTrimmedCurve: ParamsGetIfcTrimmedCurve | undefined
      
      if ( trimmingArguments?.exist ) {
        paramsGetIfcTrimmedCurve = {
          masterRepresentation: trimmingArguments.start?.hasPos ? 0 : 1,
          dimensions: 3,
          senseAgreement: parentSense,
          trim1Cartesian2D: trimmingArguments.start?.pos ?? { x: 0, y: 0 },
          trim1Cartesian3D: trimmingArguments.start?.pos3D ?? { x: 0, y: 0, z: 0 },
          trim1Double: trimmingArguments.start?.param ?? 0,
          trim2Cartesian2D:  trimmingArguments.end?.pos ?? { x: 0, y: 0 },
          trim2Cartesian3D:  trimmingArguments.end?.pos3D ?? { x: 0, y: 0, z: 0 },
          trim2Double:  trimmingArguments.end?.param ?? 0,
          trimExists: true
        }
      }

      ifcCurve = this.extractIfcEllipse(from, isEdge, parentSense, paramsGetIfcTrimmedCurve)
      
    } else if (from instanceof IfcLine) {

        let paramsGetIfcTrimmedCurve: ParamsGetIfcTrimmedCurve | undefined
        
        if ( trimmingArguments?.exist ) {
          paramsGetIfcTrimmedCurve = {
            masterRepresentation: trimmingArguments.start?.hasPos ? 0 : 1,
            dimensions: 3,
            senseAgreement: parentSense,
            trim1Cartesian2D: trimmingArguments.start?.pos ?? { x: 0, y: 0 },
            trim1Cartesian3D: trimmingArguments.start?.pos3D ?? { x: 0, y: 0, z: 0 },
            trim1Double: trimmingArguments.start?.param ?? 0,
            trim2Cartesian2D:  trimmingArguments.end?.pos ?? { x: 0, y: 0 },
            trim2Cartesian3D:  trimmingArguments.end?.pos3D ?? { x: 0, y: 0, z: 0 },
            trim2Double:  trimmingArguments.end?.param ?? 0,
            trimExists: true
          }
        }
  
        ifcCurve = this.extractIfcLine(from, parentSense, isEdge, paramsGetIfcTrimmedCurve)
  
    } else if (from instanceof IfcCompositeCurve) {

      ifcCurve = this.extractCompositeCurve(from, parentSense)
    } else if (from instanceof IfcCompositeCurveSegment) {
      const parentCurve = from.ParentCurve
      const sameSense = from.SameSense === parentSense
      ifcCurve = this.extractCurve(parentCurve, sameSense)
    }

    if ( ifcCurve === void 0 ) {
      Logger.warning(`Unsupported Curve! Type: ${EntityTypesIfc[from.type]}`)
      return
    }

    this.curves.add( from.localID, ifcCurve )

    return ifcCurve
  }

  /**
   * Exctact a BSpline Curve
   *
   * @param from The bspline curve, potentially with knots/rational.
   * @param parentSense
   * @param isEdge
   * @param parametersTrimmedCurve
   * @return {CurveObject} The constructed curve object.
   */
  extractBSplineCurve(
    from: IfcBSplineCurve,
    parentSense:boolean = true,
    isEdge:boolean = false,
    parametersTrimmedCurve?: ParamsGetIfcTrimmedCurve ): CurveObject {

    parametersTrimmedCurve ??= {
      masterRepresentation: 0,
      dimensions: 0,
      senseAgreement: true,
      trim1Cartesian2D: { x: 0, y: 0 },
      trim1Cartesian3D: { x: 0, y: 0, z: 0 },
      trim1Double: 0,
      trim2Cartesian2D: { x: 0, y: 0 },
      trim2Cartesian3D: { x: 0, y: 0, z: 0 },
      trim2Double: 0,
      trimExists: false,
    }

    // This potentially mutates a paremeter, but the trimming parameters should always be
    // specific to this single curve. - CS
    parametersTrimmedCurve.senseAgreement =
      parametersTrimmedCurve.senseAgreement === parentSense

    // Logger.info(`express ID: ${from.expressID} degree === ${from.Degree}`)

    // degree is NOT dimensions (NC)
    let dimensions: number = 3
    if (from.ControlPointsList.length > 0) {
      dimensions = from.ControlPointsList[0].Dim
    }

    const params: ParamsGetBSplineCurve = {
      dimensions: dimensions,
      degree: from.Degree,
      points2: this.nativeVectorGlmdVec2(),
      points3: this.nativeVectorGlmdVec3(),
      knots: this.conwayModel.nativeVectorDouble(),
      weights: this.conwayModel.nativeVectorDouble(),
      paramsGetIfcTrimmedCurve: parametersTrimmedCurve,
      isEdge: isEdge,
    }

    if (dimensions === 2) {

      const outputPoints = params.points2

      for (const point of from.ControlPointsList) {

        if (point.Dim !== 2) {
          continue
        }

        const coords = point.Coordinates

        outputPoints.push_back({ x: coords[0], y: coords[1] })
      }

    } else {

      const outputPoints = params.points3
      // Logger.info(`express ID: ${from.expressID} controlPointsList: ${from.ControlPointsList}`)
      for ( const point of from.ControlPointsList ) {
         
        if (point.Dim !== 3) {
          continue
        }

        const coords = point.Coordinates

        // Logger.info(`express ID: ${from.expressID} -  coords: ${coords}`)

        outputPoints.push_back({ x: coords[0], y: coords[1], z: coords[2] })
      }

    }

    if (from instanceof IfcBSplineCurveWithKnots) {
      const knots = params.knots

      for (let knotIndex = 0; knotIndex < from.Knots.length; ++knotIndex) {
        const knot = from.Knots[knotIndex]

        for (let knotMultiplicityIndex = 0;
          knotMultiplicityIndex < from.KnotMultiplicities[knotIndex]; ++knotMultiplicityIndex) {
          knots.push_back(knot)
        }
      }

      if (from instanceof IfcRationalBSplineCurveWithKnots) {

        const outputWeights = params.weights

        for (const weight of from.WeightsData) {

          outputWeights.push_back(weight)
        }
      } else {
        // create default weights
        const outputWeights = params.weights

        if (dimensions === this.TWO_DIMENSIONS) {
          for (let weightIndex = 0; weightIndex < params.points2.size(); ++weightIndex) {
            outputWeights.push_back(1.0)
          }
        } else if (dimensions === this.THREE_DIMENSIONS) {
          for (let weightIndex = 0; weightIndex < params.points3.size(); ++weightIndex) {
            outputWeights.push_back(1.0)
          }
        }
      }
    } else {
      // This is just a IfcBsplineCurve, build default parameter lists
       
      if (dimensions === this.TWO_DIMENSIONS) {
        // build default knots
        const outputKnots = params.knots
        for (let pointIndex = 0;
          pointIndex < params.points2.size() + params.degree + 1; ++pointIndex) {
          outputKnots.push_back(pointIndex)
        }

        const outputWeights = params.weights

        for (let pointIndex = 0; pointIndex < params.points2.size(); ++pointIndex) {

          outputWeights.push_back(1.0)
        }
      } else if (dimensions === this.THREE_DIMENSIONS) {
        // build default knots
        const outputKnots = params.knots
        for (let pointIndex = 0;
          pointIndex < params.points3.size() + params.degree + 1; ++pointIndex) {
          outputKnots.push_back(pointIndex)
        }

        const outputWeights = params.weights

        for (let pointIndex = 0; pointIndex < params.points3.size(); ++pointIndex) {

          outputWeights.push_back(1.0)
        }
      }
    }

    const curveObject = this.conwayModel.getBSplineCurve(params)

    // A value object: the native side copied every vector (conway#816).
    params.points2.delete()
    params.points3.delete()
    params.knots.delete()
    params.weights.delete()

    return curveObject
  }


  /**
   * Extract a IfcLine curve
   *
   * @param from - IfcLine
   * @param parentSense - sense agreement
   * @param isEdge - is curve an edge curve
   * @param parametersTrimmedCurve - trimmed curve parameters
   * @return {CurveObject} The constructed curve object.
   */
  extractIfcLine(from:IfcLine,
      parentSense:boolean = true,
      isEdge:boolean = false,
      parametersTrimmedCurve?: ParamsGetIfcTrimmedCurve ): CurveObject | undefined {

    parametersTrimmedCurve ??= {
      masterRepresentation: 0,
      dimensions: 0,
      senseAgreement: true,
      trim1Cartesian2D: { x: 0, y: 0 },
      trim1Cartesian3D: { x: 0, y: 0, z: 0 },
      trim1Double: 0,
      trim2Cartesian2D: { x: 0, y: 0 },
      trim2Cartesian3D: { x: 0, y: 0, z: 0 },
      trim2Double: 0,
      trimExists: false,
    }

    // This potentially mutates a paremeter, but the trimming parameters should always be
    // specific to this single curve. - CS
    parametersTrimmedCurve.senseAgreement = parametersTrimmedCurve.senseAgreement === parentSense

    let cartesianPoint2D: Vector2 = { x: 0, y: 0 }
    let cartesianPoint3D: Vector3 = { x: 0, y: 0, z: 0 }
    let vectorOrientation: Vector3 = { x: 0, y: 0, z: 0 }

    const cartesianPointArray =  from.Pnt.Coordinates

    if (from.Dim === this.TWO_DIMENSIONS) {
      cartesianPoint2D = {
        x: cartesianPointArray[0],
        y: cartesianPointArray[1],
      }
    } else if (from.Dim === this.THREE_DIMENSIONS) {
      cartesianPoint3D = {
        x: cartesianPointArray[0],
        y: cartesianPointArray[1],
        z: cartesianPointArray[2],
      }
    }

    // Normalized: the vector's length is its Magnitude alone.
    vectorOrientation = {
      ...unitDirection(from.Dir.Orientation.DirectionRatios, { x: 1, y: 0, z: 0 }),
    }

    const vectorMagnitude = from.Dir.Magnitude

    const parametersIfcLine: ParamsGetIfcLine = {
      dimensions: from.Dim,
      cartesianPoint2D: cartesianPoint2D,
      cartesianPoint3D: cartesianPoint3D,
      vectorOrientation: vectorOrientation,
      vectorMagnitude: vectorMagnitude,
      isEdge: isEdge,
      paramsGetIfcTrimmedCurve: parametersTrimmedCurve,
    }

    parametersTrimmedCurve.trim1Cartesian2D ??= { x: 0, y: 0 }
    parametersTrimmedCurve.trim1Cartesian3D ??= { x: 0, y: 0, z: 0 }
    parametersTrimmedCurve.trim2Cartesian2D ??= { x: 0, y: 0 }
    parametersTrimmedCurve.trim2Cartesian3D ??= { x: 0, y: 0, z: 0 }

    const curve: CurveObject = this.conwayModel.getIfcLine(parametersIfcLine)

    return curve
  }


    /**
     *
     * @param from
     * @param isEdge
     * @param parentSense
     * @param parametersTrimmedCurve
     * @return {CurveObject | undefined}
     */
  extractIfcCircle(from: IfcCircle,
      isEdge:boolean = false,
      parentSense:boolean = true,
      parametersTrimmedCurve?: ParamsGetIfcTrimmedCurve ): CurveObject | undefined {

    parametersTrimmedCurve ??= {
      masterRepresentation: 0,
      dimensions: 0,
      senseAgreement: true,
      trim1Cartesian2D: undefined,
      trim1Cartesian3D: undefined,
      trim1Double: 0,
      trim2Cartesian2D: undefined,
      trim2Cartesian3D: undefined,
      trim2Double: 0,
      trimExists: false,
    }

    // This potentially mutates a paremeter, but the trimming parameters should always be
    // specific to this single curve. - CS
    parametersTrimmedCurve.senseAgreement = parametersTrimmedCurve.senseAgreement === parentSense

    let axis2Placement2D: NativeTransform3x3 | undefined = void 0 // glmdmat3
    let axis2Placement3D: NativeTransform4x4 | undefined = void 0 // glmdmat4

    if (from.Position instanceof IfcAxis2Placement2D) {
      axis2Placement2D = this.extractAxis2Placement2D(from.Position)
      axis2Placement3D = (new (this.wasmModule.Glmdmat4)) as NativeTransform4x4
    } else {
      axis2Placement3D = this.conwayModel.getAxis2Placement3D(
          this.extractAxis2Placement3D(from.Position, from.localID, true) )
      axis2Placement2D = (new (this.wasmModule.Glmdmat3)) as NativeTransform3x3
    }

    const radius = from.Radius
    const parametersIfcCircle: ParamsGetIfcCircle = {
      dimensions: from.Dim,
      axis2Placement2D: axis2Placement2D,
      axis2Placement3D: axis2Placement3D,
      radius: radius,
      radius2: radius,
      paramsGetIfcTrimmedCurve: parametersTrimmedCurve,
      isEdge: isEdge,
    }

    parametersTrimmedCurve.trim1Cartesian2D ??= { x: 0, y: 0 }
    parametersTrimmedCurve.trim1Cartesian3D ??= { x: 0, y: 0, z: 0 }
    parametersTrimmedCurve.trim2Cartesian2D ??= { x: 0, y: 0 }
    parametersTrimmedCurve.trim2Cartesian3D ??= { x: 0, y: 0, z: 0 }

    const curve: CurveObject = this.conwayModel.getIfcCircle(parametersIfcCircle)

    // Both placements were made for this call and copied into its value
    // object; neither is kept (conway#816).
    axis2Placement2D.delete()
    axis2Placement3D.delete()

    return curve
  }

  /**
   *
   * @param from
   * @param isEdge
   * @param parentSense
   * @param parametersTrimmedCurve
   * @return {CurveObject | undefined}
   */
  extractIfcEllipse(
      from: IfcEllipse,
      isEdge:boolean = false,
      parentSense:boolean = true,
      parametersTrimmedCurve?: ParamsGetIfcTrimmedCurve ): CurveObject | undefined {

    parametersTrimmedCurve ??= {
      masterRepresentation: 0,
      dimensions: 0,
      senseAgreement: true,
      trim1Cartesian2D: undefined,
      trim1Cartesian3D: undefined,
      trim1Double: 0,
      trim2Cartesian2D: undefined,
      trim2Cartesian3D: undefined,
      trim2Double: 0,
      trimExists: false,
    }

    // This potentially mutates a paremeter, but the trimming parameters should always be
    // specific to this single curve. - CS
    parametersTrimmedCurve.senseAgreement = parametersTrimmedCurve.senseAgreement === parentSense

    let axis2Placement2D: NativeTransform3x3 = this.identity2DNativeMatrix // glmdmat3
    let axis2Placement3D: NativeTransform4x4 = this.identity3DNativeMatrix // glmdmat4

    if (from.Position instanceof IfcAxis2Placement2D) {
      axis2Placement2D = this.extractAxis2Placement2D(from.Position)
    } else {
      axis2Placement3D = this.conwayModel.getAxis2Placement3D(
          this.extractAxis2Placement3D(from.Position, from.localID, true) )
    }

    const parametersIfcCircle: ParamsGetIfcCircle = {
      dimensions: from.Dim,
      axis2Placement2D: axis2Placement2D,
      axis2Placement3D: axis2Placement3D,
      radius: from.SemiAxis1,
      radius2: from.SemiAxis2,
      paramsGetIfcTrimmedCurve: parametersTrimmedCurve,
      isEdge: isEdge,
    }

    parametersTrimmedCurve.trim1Cartesian2D ??= { x: 0, y: 0 }
    parametersTrimmedCurve.trim1Cartesian3D ??= { x: 0, y: 0, z: 0 }
    parametersTrimmedCurve.trim2Cartesian2D ??= { x: 0, y: 0 }
    parametersTrimmedCurve.trim2Cartesian3D ??= { x: 0, y: 0, z: 0 }

    const curve: CurveObject = this.conwayModel.getIfcCircle(parametersIfcCircle)

    // Free whichever placement was made for this call; the other is a shared
    // identity matrix (conway#816).
    if (axis2Placement2D !== this.identity2DNativeMatrix) {
      axis2Placement2D.delete()
    }

    if (axis2Placement3D !== this.identity3DNativeMatrix) {
      axis2Placement3D.delete()
    }

    return curve
  }

   

  /**
   *
   * @param from
   * @param parentSense
   * @param isEdge
   * @return {CurveObject | undefined}
   */
  extractIfcTrimmedCurve(
    from: IfcTrimmedCurve,
    parentSense:boolean = true,
    isEdge:boolean = false,
  ): CurveObject | undefined {

    let trim1Cartesian2D: Vector2 = { x: 0, y: 0 }
    let trim1Cartesian3D: Vector3 = { x: 0, y: 0, z: 0 }
    let trim1Double: number = 0
    let trim2Cartesian2D: Vector2 = { x: 0, y: 0 }
    let trim2Cartesian3D: Vector3 = { x: 0, y: 0, z: 0 }
    let trim2Double: number = 0

    // UNSPECIFIED reads BOTH representations, because IFC defines it as
    // "either may be used" rather than as a third one: the reader chooses.
    // The choice is made downstream, in conway-geom's getIfcLine, which takes
    // the Cartesian pair when its two endpoints are distinct and falls back to
    // the parameters otherwise (conway-geom#170/#179).
    //
    // Reading only the Cartesian side here left that fallback with nothing to
    // fall back TO. Both parameters stayed at their zero initialisers, so an
    // UNSPECIFIED trim carrying only IFCPARAMETERVALUEs collapsed to
    // placement + vector * 0 twice, and IfcCurve::Add3d's duplicate test
    // reduced the curve to a single point (conway#578). The two scans below
    // are independent, not exclusive, for that reason — do not fold them back
    // into an if/else.
    //
    // CARTESIAN and PARAMETER each still run exactly one scan, so neither
    // moves. A trim that supplies both is Cartesian-wins, which is
    // conway-geom#170's own wording: "use the Cartesian trim points when both
    // are present, else the parameter values".
    if (
      from.MasterRepresentation === IfcTrimmingPreference.CARTESIAN ||
      from.MasterRepresentation === IfcTrimmingPreference.UNSPECIFIED) {

      for (let trimIndex = 0; trimIndex < from.Trim1.length; trimIndex++) {

        const trim1 = from.Trim1[trimIndex]
        
        if (trim1 instanceof IfcCartesianPoint) {

          if (from.Dim === this.TWO_DIMENSIONS) {
            trim1Cartesian2D = {
              x: trim1.Coordinates[0],
              y: trim1.Coordinates[1],
            }
          } else if (from.Dim === this.THREE_DIMENSIONS) {
            trim1Cartesian3D = {
              x: trim1.Coordinates[0],
              y: trim1.Coordinates[1],
              z: trim1.Coordinates[2],
            }
          }

          break
        }
      }

      for (let trimIndex = 0; trimIndex < from.Trim2.length; trimIndex++) {
        const trim2 = from.Trim2[trimIndex]
        if (trim2 instanceof IfcCartesianPoint) {

          if (from.Dim === this.TWO_DIMENSIONS) {
            trim2Cartesian2D = {
              x: trim2.Coordinates[0],
              y: trim2.Coordinates[1],
            }
          } else if (from.Dim === this.THREE_DIMENSIONS) {
            trim2Cartesian3D = {
              x: trim2.Coordinates[0],
              y: trim2.Coordinates[1],
              z: trim2.Coordinates[2],
            }
          }

          break
        }
      }
    }

    if (
      from.MasterRepresentation === IfcTrimmingPreference.PARAMETER ||
      from.MasterRepresentation === IfcTrimmingPreference.UNSPECIFIED) {
      // use parameter value
      for (let trimIndex = 0; trimIndex < from.Trim1.length; trimIndex++) {
        const trim1 = from.Trim1[trimIndex]
        if (trim1 instanceof IfcParameterValue) {
          trim1Double = trim1.Value
          break
        }
      }

      for (let trimIndex = 0; trimIndex < from.Trim2.length; trimIndex++) {
        const trim2 = from.Trim2[trimIndex]
        if (trim2 instanceof IfcParameterValue) {
          trim2Double = trim2.Value
          break
        }
      }
    }


    const paramsGetIfcTrimmedCurve: ParamsGetIfcTrimmedCurve = {
      masterRepresentation: from.MasterRepresentation.valueOf(),
      dimensions: from.Dim,
      senseAgreement: from.SenseAgreement,
      trim1Cartesian2D: trim1Cartesian2D,
      trim1Cartesian3D: trim1Cartesian3D,
      trim1Double: trim1Double,
      trim2Cartesian2D: trim2Cartesian2D,
      trim2Cartesian3D: trim2Cartesian3D,
      trim2Double: trim2Double,
      trimExists: true,
    }

    const basisCurve = from.BasisCurve

    // A conic's parameter is an angle in the project's plane angle unit;
    // conway-geom's samplers take degrees.
    if (basisCurve instanceof IfcCircle || basisCurve instanceof IfcEllipse) {
      paramsGetIfcTrimmedCurve.trim1Double = conicParameterToDegrees(trim1Double, this.planeAngleRadiansPerUnit)
      paramsGetIfcTrimmedCurve.trim2Double = conicParameterToDegrees(trim2Double, this.planeAngleRadiansPerUnit)
    }

    if (basisCurve instanceof IfcCircle) {
      const curveObject =
      this.extractIfcCircle(basisCurve, isEdge, parentSense, paramsGetIfcTrimmedCurve)

      if (curveObject !== void 0) {
        return curveObject
      }
    } else if (basisCurve instanceof IfcLine) {
      const curveObject =
      this.extractIfcLine(basisCurve, parentSense, isEdge, paramsGetIfcTrimmedCurve)

      if (curveObject !== void 0) {
        return curveObject
      }
    } else if (basisCurve instanceof IfcEllipse) {
      const curveObject =
      this.extractIfcEllipse(basisCurve, isEdge, parentSense, paramsGetIfcTrimmedCurve)

      if (curveObject !== void 0) {
        return curveObject
      }
    } else {
      Logger.warning(`Unsupported basis curve type: ${  EntityTypesIfc[basisCurve.type]}`)
    }

    return undefined
  }

  /**
   * Efficiently flatten the points into a Float32Array
   *
   * @param points - Array of IfcCartesianPoint
   * @param dimensions - dimensions of points
   * @return {Float32Array}
   */
  flattenPointsToFloat64Array(points: IfcCartesianPoint[], dimensions:number): Float64Array {
    const totalCoordinates = points.length * dimensions
    const flatCoordinates = new Float64Array(totalCoordinates)

    let offset = 0
    points.forEach((point) => {
      flatCoordinates.set(point.Coordinates, offset)
      offset += point.Coordinates.length // move the offset by the number of coordinates
    })

    return flatCoordinates
  }

  /**
   * Efficiently flatten the points into a Float64Array while skipping
   * consecutive points with the same localID.
   *
   * @param points - Array of IfcCartesianPoint
   * @param dimensions - Number of coordinates per point (e.g. 3 for x,y,z)
   * @return {Float64Array}
   */
  flattenCartesianPointsToFloat64ArrayFiltered(points: IfcCartesianPoint[],
      dimensions: number): Float64Array {
  // 1) First pass: figure out how many points *actually* get included
  //    (skipping consecutive duplicates by localID)
    let uniqueCount = 0
    for (let i = 0; i < points.length; i++) {
      if (i === 0 || points[i].localID !== points[i - 1].localID) {
        uniqueCount++
      }
    }

    // 2) Knowing how many we'll include, allocate the final TypedArray
    const totalCoordinates = uniqueCount * dimensions
    const flatCoordinates = new Float64Array(totalCoordinates)

    // 3) Second pass: populate flatCoordinates
    let offset = 0
    let prevLocalID = -1

    for (let i = 0; i < points.length; i++) {
      const point = points[i]
      if (i === 0 || point.localID !== prevLocalID) {
      // Copy only if localID changed
        flatCoordinates.set(point.Coordinates, offset)
        offset += point.Coordinates.length // or offset += dimensions if all are guaranteed
        prevLocalID = point.localID
      }
    }

    return flatCoordinates
  }

  /**
   * Flatten the points into WASM memory (skipping consecutive duplicates).
   * Reuses an existing WASM buffer if provided and large enough.
   *
   * @param points - Array of IfcCartesianPoint
   * @param dimensions - Number of coordinates per point (e.g. 3 for x,y,z)
   * @param existingPtr - (Optional) Pointer to an existing WASM buffer
   * @param existingCapacity - (Optional) Capacity of that buffer in Float64 elements
   * @return {FlattenedPointsResult} pointer, length used, total capacity
   */
  flattenCartesianPointsToWasmFiltered(
      points: IfcCartesianPoint[],
      dimensions: number,
      existingPtr?: number,
      existingCapacity?: number,
  ): FlattenedPointsResult {

    // The maximum we might need if we do NOT skip duplicates
    const maxPossibleFloats = points.length * dimensions
    const bytesPerElement = 8 // Float64

    // 1) Allocate or reuse memory in WASM
    let pointer: number = existingPtr ?? 0
    let capacity: number = existingCapacity ?? 0

    // If we have no existing buffer OR it's too small, allocate a new one
    if (!pointer || capacity < maxPossibleFloats) {
    // Free the old buffer if it exists and is too small
      if (pointer) {
        this.wasmModule._free(pointer)
      }

      const numBytes = maxPossibleFloats * bytesPerElement

      pointer = this.wasmModule._malloc(numBytes)
      capacity = maxPossibleFloats
    }

    // 2) Create a Float64Array view into WASM memory, over the heap as it is
    // after the _malloc above rather than over whatever view the module had
    // cached before it - see wasm_heap.ts for why those can differ. Built
    // rather than subarray'd off HEAPF64 for the same reason: subarray clamps
    // an out-of-range window into a short one, and the set() loop below would
    // then quietly write somewhere other than the allocation (#485).
    const wasmFloat64View =
      wasmHeapView(this.wasmModule, Float64Array, pointer, capacity)

    // 3) Single pass to skip consecutive duplicates, fill up the wasm array
    let offset = 0
    let prevLocalID = -1

    for (let i = 0; i < points.length; i++) {
      const point = points[i]
      if (i === 0 || point.localID !== prevLocalID) {
      // Copy 'dimensions' values for the current point
        wasmFloat64View.set(point.Coordinates, offset)
        offset += dimensions
        prevLocalID = point.localID
      }
    }

    // 4) Return the pointer, the actual usage, and the capacity
    return {
      pointer,
      length: offset,  // how many Float64 values were used
      capacity,
    }
  }


  /**
   *
   * @param from
   * @param parentSense
   * @param isEdge
   * @return {CurveObject | undefined }
   */
  extractIfcPolyline(from: IfcPolyline,
      parentSense:boolean = true,
      isEdge:boolean = false,
  ): CurveObject | undefined {
    const points = from.Points
    const pointsLength = from.Points.length
    const dim = from.Dim

    if (pointsLength > 0) {
      const pointsFlattened = this.flattenPointsToFloat64Array(points, dim)

      const pointsPtr = this.arrayToWasmHeap(pointsFlattened)

      const parameters = this.paramsGetPolyCurvePool!.acquire()

      parameters.points = pointsPtr
      parameters.pointsLength = pointsLength
      parameters.dimensions = dim
      parameters.senseAgreement = parentSense
      parameters.isEdge = isEdge

      const curve = this.conwayModel.getPolyCurve(parameters)

      this.paramsGetPolyCurvePool!.release(parameters)

      this.wasmModule._free(pointsPtr)

      return curve
    }
  }

  /**
   *
   * @param from
   * @return {CurveObject | undefined}
   */
  extractRectangleCurve(from: IfcRectangleProfileDef |
    IfcRectangleHollowProfileDef): CurveObject | undefined {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetCircleCurve: ParamsGetRectangleProfileCurve = {
        xDim: from.XDim,
        yDim: from.YDim,
        hasPlacement: true,
        hasRoundingRadius: (from instanceof IfcRoundedRectangleProfileDef) ? true : false,
        roundingRadius: (from instanceof IfcRoundedRectangleProfileDef) ? from.RoundingRadius : -1,
        matrix: placement2D,
        thickness: (from instanceof IfcRectangleHollowProfileDef) ? from.WallThickness : -1,
        circleSegments: this.circleSegments,
      }

      const ifcCurve: CurveObject = this.conwayModel.getRectangleProfileCurve(paramsGetCircleCurve)
      placement2D.delete()
      return ifcCurve

    } else {
      const paramsGetCircleCurve: ParamsGetRectangleProfileCurve = {
        xDim: from.XDim,
        yDim: from.YDim,
        hasPlacement: false,
        hasRoundingRadius: (from instanceof IfcRoundedRectangleProfileDef) ? true : false,
        roundingRadius: (from instanceof IfcRoundedRectangleProfileDef) ? from.RoundingRadius : -1,
        matrix: (new (this.wasmModule.Glmdmat3)),
        thickness: (from instanceof IfcRectangleHollowProfileDef) ? from.WallThickness : -1,
        circleSegments: this.circleSegments,
      }

      const ifcCurve: CurveObject = this.conwayModel.getRectangleProfileCurve(paramsGetCircleCurve)

      paramsGetCircleCurve.matrix.delete()
      return ifcCurve
    }
  }

  /**
   *
   * @param from
   * @return {CurveObject | undefined}
   */
  extractRectangleHollowHoleCurve(from: IfcRectangleHollowProfileDef): CurveObject | undefined {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetCircleCurve: ParamsGetRectangleProfileCurve = {
        xDim: from.XDim,
        yDim: from.YDim,
        hasPlacement: true,
        hasRoundingRadius: (from instanceof IfcRoundedRectangleProfileDef) ? true : false,
        roundingRadius: (from instanceof IfcRoundedRectangleProfileDef) ? from.RoundingRadius : -1,
        matrix: placement2D,
        thickness: from.WallThickness,
        circleSegments: this.circleSegments,
      }

      const ifcCurve: CurveObject =
        this.conwayModel.getRectangleHollowProfileHole(paramsGetCircleCurve)
      placement2D.delete()
      return ifcCurve

    } else {
      const paramsGetCircleCurve: ParamsGetRectangleProfileCurve = {
        xDim: from.XDim,
        yDim: from.YDim,
        hasPlacement: false,
        hasRoundingRadius: (from instanceof IfcRoundedRectangleProfileDef) ? true : false,
        roundingRadius: (from instanceof IfcRoundedRectangleProfileDef) ? from.RoundingRadius : -1,
        matrix: (new (this.wasmModule.Glmdmat3)),
        thickness: from.WallThickness,
        circleSegments: this.circleSegments,
      }

      const ifcCurve: CurveObject =
        this.conwayModel.getRectangleHollowProfileHole(paramsGetCircleCurve)

      paramsGetCircleCurve.matrix.delete()
      return ifcCurve
    }
  }


  /**
   * Extract a curve object from a circle profile.
   *
   * @param from The circle definition to extract from.
   * @return {CurveObject | undefined} The extracted circle curve,
   * or undefined if one cannot be extracted.
   */
  extractCircleCurve(from: IfcCircleProfileDef): CurveObject | undefined {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetCircleCurve: ParamsGetCircleCurve = {
        radius: from.Radius,
        hasPlacement: true,
        placement: placement2D,
        thickness: -1,
      }

      const ifcCurve: CurveObject = this.conwayModel.getCircleCurve(paramsGetCircleCurve)
      placement2D.delete()
      return ifcCurve

    } else {
      const paramsGetCircleCurve: ParamsGetCircleCurve = {
        radius: from.Radius,
        hasPlacement: false,
        placement: this.identity2DNativeMatrix,
        thickness: -1,
      }

      const ifcCurve: CurveObject = this.conwayModel.getCircleCurve(paramsGetCircleCurve)
      return ifcCurve
    }
  }

  /**
   * Extracts the curve for a circle with a hollow hole from an
   * IFC circle hollow profile definition.
   *
   * @param from The IFC circle hollow profile definition to extract the curve from.
   * @return {CurveObject} A CurveObject representing the hollow circle curve.
   */
  extractCircleHollowHoleCurve(from: IfcCircleHollowProfileDef) {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetCircleCurve: ParamsGetCircleCurve = {
        radius: from.Radius,
        hasPlacement: true,
        placement: placement2D,
        thickness: from.WallThickness,
      }

      const ifcCurve: CurveObject = this.conwayModel.getCircleHoleCurve(paramsGetCircleCurve)
      placement2D.delete()
      return ifcCurve
    } else {
      const paramsGetCircleCurve: ParamsGetCircleCurve = {
        radius: from.Radius,
        hasPlacement: false,
        placement: this.identity2DNativeMatrix,
        thickness: from.WallThickness,
      }

      const ifcCurve: CurveObject = this.conwayModel.getCircleHoleCurve(paramsGetCircleCurve)
      return ifcCurve
    }
  }

  /**
   * Extracts the curve for an ellipse from an IFC ellipse profile definition.
   *
   * @param from The IFC ellipse profile definition to extract the curve from.
   * @return {CurveObject} A CurveObject representing the ellipse curve,
   *  or undefined if not extractable.
   */
  extractEllipseProfileCurve(from: IfcEllipseProfileDef): CurveObject | undefined {
    if (from.Position !== null) {
      const placement2D = this.extractAxis2Placement2D(from.Position)

      const paramsGetEllipseCurve: ParamsGetEllipseCurve = {
        radiusX: from.SemiAxis1,
        radiusY: from.SemiAxis2,
        hasPlacement: true,
        placement: placement2D,
        circleSegments: this.circleSegments,
      }

      const ifcCurve: CurveObject = this.conwayModel.getEllipseCurve(paramsGetEllipseCurve)
      placement2D.delete()
      return ifcCurve
    } else {
      const paramsGetEllipseCurve: ParamsGetEllipseCurve = {
        radiusX: from.SemiAxis1,
        radiusY: from.SemiAxis2,
        hasPlacement: false,
        placement: this.identity2DNativeMatrix,
        circleSegments: this.circleSegments,
      }

      const ifcCurve: CurveObject = this.conwayModel.getEllipseCurve(paramsGetEllipseCurve)
      return ifcCurve
    }
  }

  /**
   * Extract an indexed poly curve and turn it into a curve object.
   *
   * @param from - IfcIndexedPolyCurve to process
   * @return {CurveObject | undefined} The extracted curve or undefined if it
   * can't be extracted.
   */
  extractIndexedPolyCurve(from: IfcIndexedPolyCurve): CurveObject | undefined {

    // initialize new segment vector
    const segmentVector = this.nativeSegmentVector()

    if (from.Segments !== null) {

      for (let i = 0; i < from.Segments.length; i++) {

        const localSegment = from.Segments[ i ]

        const parseBuffer = this.conwayModel.nativeParseBuffer()

        let indexArray: StdVector< number >

        try {

          if ( !localSegment.extractParseBuffer( 0, 0, 0, parseBuffer, this.wasmModule, true ) ) {

            parseBuffer.resize( 0 )
          }

          indexArray = this.wasmModule.parseUint32Vector( parseBuffer )
        } finally {

          this.conwayModel.freeParseBuffer( parseBuffer )

        }

        const segment: Segment = {
          isArcType: (localSegment.type === EntityTypesIfc.IFCARCINDEX),
          indices: indexArray,
        }

        // A Segment is a value object, so push_back copies the indices out of
        // the vector parseUint32Vector returned by value (conway#816).
        segmentVector.push_back(segment)
        indexArray.delete()
      }
    }

    const fromPoints = from.Points

    if ( fromPoints === null ) {
      segmentVector.delete()
      return
    }

    // initialize new native glm::vec3 array object (free memory with delete())
    let pointsArray2D : StdVector< Vector2 >
    let pointsArray3D : StdVector< Vector3 >
    // = this.nativeVectorGlmdVec2((fromPoints as any).CoordList.length)
    const parseBuffer = this.conwayModel.nativeParseBuffer()
    let dimensions = 2

    try {

      if ( !fromPoints.extractParseBuffer( 0, 0, 0, parseBuffer, this.wasmModule, true ) ) {

        parseBuffer.resize( 0 )
      }

      if ( fromPoints instanceof IfcCartesianPointList2D ) {// ||
      //  fromPoints instanceof IfcCartesianPointList3D ) {

        pointsArray2D = this.wasmModule.parsePoint2DVector( parseBuffer )

      } else if (fromPoints instanceof IfcCartesianPointList3D) {
        pointsArray3D = this.wasmModule.parsePoint3DVector(parseBuffer)
        dimensions = this.THREE_DIMENSIONS
      } else {

        pointsArray2D = this.wasmModule.parsePoint3Dto2DVector( parseBuffer )

      }

    } finally {

      this.conwayModel.freeParseBuffer( parseBuffer )
    }

    if (dimensions === this.TWO_DIMENSIONS) {
      const paramsGetIndexedPolyCurve: ParamsGetIfcIndexedPolyCurve = {
        dimensions: dimensions,
        segments: segmentVector,
        points: pointsArray2D!,
      }

      const ifcCurve: CurveObject = this.conwayModel.getIndexedPolyCurve(paramsGetIndexedPolyCurve)

      // Copied into the value object; the parsed points are ours (conway#816).
      segmentVector.delete()
      pointsArray2D!.delete()

      return ifcCurve
    } else {
      const paramsGetIndexedPolyCurve: ParamsGetIfcIndexedPolyCurve3D = {
        dimensions: dimensions,
        segments: segmentVector,
        points: pointsArray3D!,
      }

      const ifcCurve: CurveObject = this.conwayModel.getIndexedPolyCurve3D(
          paramsGetIndexedPolyCurve)

      segmentVector.delete()
      pointsArray3D!.delete()

      return ifcCurve
    }

  }

  /**
   * Extract a mapped item to add its transform to instance an item.
   *
   * @param from The mapped item to extract.
   * @param owningElement
   * @param isRelVoid
   * @param isSpace
   * @param parents
   */
  extractMappedItem(
      from: IfcMappedItem,
      owningElement: IfcProduct,
      isRelVoid: boolean = false,
      isSpace: boolean = false,
      parents: IfcMappedItem[] | undefined = void 0 ) {

    const representationMap = from.MappingSource
    const mappingTarget = from.MappingTarget

    let popTransform = false

    if (mappingTarget instanceof IfcCartesianTransformationOperator3D) {

      const nativeCartesianTransform =
        this.extractCartesianTransformOperator3D(mappingTarget)

      this.scene.addTransform(
          from.localID,
          nativeCartesianTransform,
          true)

      popTransform = true
    }

    let relVoidsMeshVector: NativeVectorGeometry | undefined
    let relVoidLocalIDs: number[] | undefined

    if (isRelVoid) {

      const extractRelVoidsResult = this.extractRelVoids(owningElement)

      if (extractRelVoidsResult !== void 0) {

        [relVoidsMeshVector, relVoidLocalIDs] = extractRelVoidsResult
      }
    }

    // A mapped representation can hold FOREIGN items (ifc-111) as a
    // product's can, and IFC4 cannot read an Items list holding one, so it
    // is split the same way (codex on conway#872). A foreign item gets only
    // its own direct style here: binding a mapped ancestor's or the
    // product's style onto the shared body would leak it to every product
    // that maps the same representation.
    const [mappedItems, foreignItems] =
      this.representationItems_(representationMap.MappedRepresentation)

    for (const item of foreignItems) {
      this.extractForeignItem_(item, owningElement.localID, isSpace, void 0,
          relVoidsMeshVector !== void 0 && relVoidLocalIDs !== void 0 ?
            [relVoidsMeshVector, relVoidLocalIDs] : void 0)
    }

    for (const representationItem of mappedItems) {

      if ( representationItem instanceof IfcMappedItem ) {

        this.extractMappedItem(
            representationItem,
            owningElement,
            isRelVoid,
            isSpace,
            parents !== void 0 ? [from, ...parents] : [from] )

      } else {

        try {
          this.extractRepresentationItem(representationItem,
              owningElement.localID,
              isRelVoid,
              isSpace,
              true)

          // Three style sources, tried in IFC precedence order: an explicit
          // IfcStyledItem on geometry outranks anything derived from a
          // material association, so the material path is the last resort.
          // They also bind differently, which is why this is a chain of
          // branches rather than one `??`.
          //
          // 1. A direct styledItemMap hit is an IfcStyledItem pointing at THIS
          //    representation item, so extractStyledItem's `from.Item` branch
          //    binds it to the mapped body — correct, since the style travels
          //    with the shared geometry and every product mapping it wants it.
          //
          // 2. Otherwise a styled item on the IfcMappedItem itself or on one of
          //    its mapped ancestors, bound (and overridden) on that mapped
          //    item's localID. Still an explicit item style, so it must be
          //    tried before the material association — checking the material
          //    first silently inverted this precedence
          //    (codex finding on bldrs-ai/conway#684): for a product that has
          //    both, the product material won and the mapped item's own style
          //    was never applied.
          //
          // 3. Last, extractMaterialStyle: IfcRelAssociatesMaterial ->
          //    IfcMaterialDefinitionRepresentation, whose IfcStyledItem carries
          //    `Item = $`. With neither an Item nor a representationItem
          //    argument, extractStyledItem reaches no binding branch at all and
          //    the geometry ended up with no material at all
          //    (bldrs-ai/test-models-private#61 — mapped doors/windows/MEP). It
          //    must not be bound to representationItem.localID to fix that: a
          //    representation map is shared across products, so that would leak
          //    one product's material onto every other instance of the same
          //    body. It goes through the per-node override instead, keyed on
          //    the owning product — localIDs are unique across entities, so a
          //    product's ID cannot collide with a geometry key, the same way
          //    case 2 keys its override on a mapped item's localID.
          //
          // IfcSceneBuilder.resolveGeometryNode_ consults the override ahead of
          // the geometry's own assignment, so each product resolves its own
          // style off the one shared body.
          const directStyledItemLocalID =
            this.materials.styledItemMap.get(representationItem.localID)

          let materialOverrideID: number | undefined = void 0

          if (directStyledItemLocalID !== void 0) {

            const styledItem =
              this.model.getElementByLocalID(directStyledItemLocalID) as IfcStyledItem

            this.extractStyledItem(styledItem)

          } else {
            // get material from parent
            let styledItemParentLocalID = this.materials.styledItemMap.get(from.localID)
            let styleParent = from

            if ( parents !== void 0 ) {
              for ( const parent of parents ) {
                if ( styledItemParentLocalID !== void 0 ) {
                  break
                }

                styledItemParentLocalID = this.materials.styledItemMap.get(parent.localID)
                styleParent = parent
              }
            }

            if (styledItemParentLocalID !== void 0 ) {

              const styledItemParent =
                this.model.getElementByLocalID(styledItemParentLocalID) as IfcStyledItem

              this.extractStyledItem(styledItemParent, styleParent)

              materialOverrideID = styleParent.localID

            } else {

              const materialStyledItemLocalID = this.extractMaterialStyle(owningElement)

              if (materialStyledItemLocalID !== void 0) {

                const styledItem =
                  this.model.getElementByLocalID(materialStyledItemLocalID) as IfcStyledItem

                const surfaceStyleID = this.extractStyledItem(styledItem)

                if (surfaceStyleID !== void 0) {

                  this.materials.addGeometryMapping(owningElement.localID, surfaceStyleID)

                  materialOverrideID = owningElement.localID
                }
              }
            }
          }

          if ( isRelVoid ) {
            this.applyRelVoidToRepresentation(
                representationItem,
                relVoidsMeshVector!,
                owningElement.localID,
                relVoidLocalIDs!,
                materialOverrideID,
                isSpace)
          } else {
            this.scene.addGeometry(
                representationItem.localID,
                owningElement.localID,
                isSpace,
                materialOverrideID)
          }
        } catch ( error ) {

          if ( error instanceof Error ) {

            Logger.error( `Couldn't extract mapped representation item\n\t${error.message}\n\t Express ID #${representationItem.expressID}`)

          } else {

            Logger.error( `Couldn't extract mapped representation item\n\t Express ID #${representationItem.expressID}`)
          }

        }
      }
    }

    relVoidsMeshVector?.delete()

    if (popTransform) {

      this.scene.popTransform()
    }
  }

  /**
   * Increment the geometry-type breakdown counter for a type name.
   *
   * @param name The entity type name.
   */
  private countGeometryType(name: string): void {
    this.geometryTypeCounts.set(name, (this.geometryTypeCounts.get(name) ?? 0) + 1)
  }

  /**
   * Extract a representation item, including its geometry if necessary,
   * adding it to the current scene walk.
   *
   * Note - memoized result for instancing.
   *
   * @param from The representation to extract from.
   * @param owningElementLocalID
   * @param isRelVoid
   * @param isSpace
   * @param isMappedItem
   */
  extractRepresentationItem(from: IfcRepresentationItem,
      owningElementLocalID?: number,
      isRelVoid: boolean = false,
      isSpace: boolean = false,
      isMappedItem: boolean = false) {

    const addGeometry = !isRelVoid && !isMappedItem

    let foundGeometry

    if (!isRelVoid) {
      foundGeometry = this.model.geometry.getByLocalID(from.localID)
    } else {
      foundGeometry = this.model.voidGeometry.getByLocalID(from.localID)
    }

    if (foundGeometry !== void 0) {

      if ( foundGeometry.temporary ) {

        foundGeometry.temporary = false
      }

      if (addGeometry) {

        this.scene.addGeometry(from.localID, owningElementLocalID, isSpace)
      }

      return
    }

    if (from instanceof IfcMappedItem) {

      // mapped items are handled separately.
      return
    }

    // Geometry-type breakdown for the load report (issue #301 follow-up):
    // counted here, after the memoization early-return, so each unique
    // geometry definition counts once regardless of instancing.
    this.countGeometryType(EntityTypesIfc[from.type])

    if (from instanceof IfcPolygonalFaceSet) {

      const faceSetResult: ExtractResult =
        this.extractPolygonalFaceSet(from, false, isRelVoid)

      if (faceSetResult !== ExtractResult.COMPLETE) {
        Logger.warning(`Face set express ID: ${from.expressID} extraction incomplete.`)
      }

    } else if (from instanceof IfcTriangulatedFaceSet) {

      this.extractTriangulatedFaceSet(from, false, isRelVoid)

    } else if (from instanceof IfcBooleanResult) {

      // also handles IfcBooleanClippingResult
      this.extractBooleanResult(from, isRelVoid)

    } else if (from instanceof IfcExtrudedAreaSolid) {

      this.extractExtrudedAreaSolid(from, false, isRelVoid)

    } else if (from instanceof IfcRevolvedAreaSolid) {
      
      this.extractRevolvedAreaSolid(from, false, isRelVoid)

    } else if (from instanceof IfcPolygonalBoundedHalfSpace) {

      this.extractPolygonalBoundedHalfSpace(from, false, isRelVoid)

    } else if (from instanceof IfcHalfSpaceSolid) {

      this.extractHalfspaceSolid(from, false, isRelVoid)

    } else if (from instanceof IfcSweptDiskSolid) {
    
      this.extractSweptDiskSolid(from, false, isRelVoid)

    } else if (from instanceof IfcFixedReferenceSweptAreaSolid ||
      from instanceof IfcSurfaceCurveSweptAreaSolid) {

      this.extractSweptAreaWithReference(from, false, isRelVoid)
    
    } else if (from instanceof IfcCsgPrimitive3D) {

      this.extractCsgPrimitive(from, false, isRelVoid)

    } else if (from instanceof IfcCsgSolid) {

      this.extractCsgSolid(from, false, isRelVoid, from)

    } else if (from instanceof IfcFacetedBrep) {

      this.extractIfcFacetedBrep(from, false, isRelVoid)

    } else if (from instanceof IfcShellBasedSurfaceModel) {

      this.extractIfcShellBasedSurfaceModel(from, owningElementLocalID, isRelVoid)

    } else if (from instanceof IfcBoundingBox || from instanceof IfcPolyline) {
      
      // These types aren't meshes.
      return

    } else if (from instanceof IfcFaceBasedSurfaceModel) {

      this.extractIfcFaceBasedSurfaceModel(from, isRelVoid)

    } else if (from instanceof IfcAdvancedBrep) {

      this.extractIfcAdvancedBrep(from, isRelVoid)

    } else {
      Logger.warning(`Unsupported type: ${EntityTypesIfc[from.type]} ` +
      `expressID: ${from.expressID}`)
    }

    if (addGeometry) {
      this.scene.addGeometry(from.localID, owningElementLocalID, isSpace)
    }
  }

  /**
   * Extract an advanced b-rep (NURBS)
   *
   * @param from The brep to extract
   * @param isRelVoid Is this b-rep a relative void?
   */
  public extractIfcAdvancedBrep(from: IfcAdvancedBrep, isRelVoid: boolean) {
    const faces = from.Outer.CfsFaces

    this.extractFaces(faces, from.localID, void 0, false, isRelVoid)
  }

  /**
   *
   * @param from array of IfcConnectedFaceSet
   * @param parentLocalID parent element local ID
   * @param isRelVoid is from a relative void (default false)
   */
  extractConnectedFaceSets(from: IfcConnectedFaceSet[],
      parentLocalID: number,
      isRelVoid: boolean = false) {

    let geometry = (new (this.wasmModule.IfcGeometry)) as GeometryObject

    for (let faceSetIndex = 0; faceSetIndex < from.length; ++faceSetIndex) {
      const faceSet: IfcConnectedFaceSet = from[faceSetIndex]

      geometry = this.extractFaces(faceSet.CfsFaces, faceSet.localID, geometry, isRelVoid)
    }

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry: geometry,
      localID: parentLocalID,
      model: this.model,
      temporary: false,
    }

    this.model.geometry.add(canonicalMesh)
  }


  /**
   *
   * @param from
   * @param isRelVoid
   */
  extractIfcFaceBasedSurfaceModel(from: IfcFaceBasedSurfaceModel, isRelVoid: boolean = false) {
    const fbsmFaces = from.FbsmFaces

    this.extractConnectedFaceSets(fbsmFaces, from.localID, isRelVoid)
  }

  /**
   *
   * @param from
   * @param temporary
   * @param isRelVoid
   */
  extractIfcFacetedBrep(from: IfcFacetedBrep,
      temporary: boolean = false, isRelVoid: boolean = false) {
    const faces = from.Outer.CfsFaces

    const geometry = this.extractFaces(faces, from.localID, void 0, temporary, isRelVoid)

    // The inner shells bound the voids. They are appended to the outer
    // shell's mesh as written: no conway-geom call reverses a mesh's
    // winding, and IFC does not say which way a void shell's faces face
    // (ISO 10303-42's brep_with_voids does, through oriented shells). A
    // viewer shows the same thing either way; volume and section cuts are
    // what the void shells change (roadmap ifc-122). web-ifc does the same.
    if (from instanceof IfcFacetedBrepWithVoids) {
      for (const shell of from.Voids) {
        this.extractFaces(shell.CfsFaces, from.localID, geometry, temporary, isRelVoid)
      }
    }
  }


  /**
   *
   * @param from
   * @param owningElementLocalID
   * @param isRelVoid
   * @param isSpace
   */
  extractIfcShellBasedSurfaceModel(
      from: IfcShellBasedSurfaceModel,
      owningElementLocalID?: number,
      isRelVoid: boolean = false,
      isSpace: boolean = false ) {

    const geometry = (new (this.wasmModule.IfcGeometry)) as GeometryObject

    const sbsmBoundary = from.SbsmBoundary

    for ( const currentBoundary of sbsmBoundary ) {
      const faces = currentBoundary.CfsFaces

      this.extractFaces(faces, currentBoundary.localID, geometry, false, isRelVoid)

    }

    const canonicalMesh: CanonicalMesh = {
      type: CanonicalMeshType.BUFFER_GEOMETRY,
      geometry: geometry,
      localID: from.localID,
      model: this.model,
      temporary: false,
    }

    this.model.geometry.add(canonicalMesh)
  }

  /**
   *
   * @param from
   * @param parentLocalID
   * @param geometry_
   * @param temporary
   * @param isRelVoid
   * @return {GeometryObject}
   */
  extractFaces(
      from: IfcFace[],
      parentLocalID: number,
      geometry_?: GeometryObject | undefined,
      temporary: boolean = false,
      isRelVoid: boolean = false): GeometryObject {

    let passedGeometry: boolean = true
    if (geometry_ === void 0) {
      passedGeometry = false
      geometry_ = (new (this.wasmModule.IfcGeometry)) as GeometryObject
    }

    for (const face of from) {

      if ( face instanceof IfcFaceSurface ) {

        this.extractAdvancedFace(face, geometry_)

      } else {

        this.extractFace(face, geometry_)
      }
    }

    if (!passedGeometry) {
      const canonicalMesh: CanonicalMesh = {
        type: CanonicalMeshType.BUFFER_GEOMETRY,
        geometry: geometry_,
        localID: parentLocalID,
        model: this.model,
        temporary: temporary,
      }

      // add mesh to the list of mesh objects
      if (!isRelVoid) {
        this.model.geometry.add(canonicalMesh)
      } else {

        this.model.voidGeometry.add(canonicalMesh)
      }
    }

    return geometry_
  }

  /**
   * Extract an IFC plane.
   *
   * @param from The plane to extract from
   * @return {NativeTransform4x4} The transform matching the plane.
   */
  extractPlane(from: IfcPlane): NativeTransform4x4 {

    const location = from.Position

    const transform =
      this.extractAxis2Placement3D(location, from.localID, true)

    return this.conwayModel.getAxis2Placement3D(transform)
  }

  /**
   * Extract a pointlist to a native vector.
   *
   * @param from
   * @return {StdVector< Vector3 >} The native vector of 3D vectors.
   */
  extractPointList3D(from: Array<IfcCartesianPoint>): StdVector<Vector3> {

    const result = this.nativeVectorGlmdVec3()

    for (const point of from) {

      const coords = point.Coordinates


      if (coords.length !== this.THREE_DIMENSIONS) {
        continue
      }

      result.push_back({ x: coords[0], y: coords[1], z: coords[2] })
    }

    return result
  }

  /**
   * Extract a list of a list of points to a native object.
   *
   * @param from the list of lists of cartesian points
   * @param to {out} the native vector of vector of points.
   * @return {void}
   */
  extractPointListList3D(
      from: Array<Array<IfcCartesianPoint>>,
      to: StdVector<StdVector<Vector3>>): void {

    for (const list of from) {

      // push_back copies the row in, so the row's own vector is ours to free
      // (conway#816).
      const row = this.extractPointList3D(list)

      to.push_back(row)
      row.delete()
    }
  }

  /**
   * Extract a bspline surface
   *
   * @param from The bspline surface to extract
   * @return {BSplineSurface}
   */
  extractBSplineSurface(from: IfcBSplineSurface): BSplineSurface {

    const bsplineSurface: BSplineSurface = {
      active: true,
      uDegree: from.UDegree,
      vDegree: from.VDegree,
      closedU: from.UClosed ?? false,
      closedV: from.VClosed ?? false,
      controlPoints: this.nativeVectorVectorGlmdVec3(),
      uMultiplicity: this.conwayModel.nativeVectorDouble(),
      vMultiplicity: this.conwayModel.nativeVectorDouble(),
      uKnots: this.conwayModel.nativeVectorDouble(),
      vKnots: this.conwayModel.nativeVectorDouble(),
      weightPoints: this.conwayModel.nativeVectorVectorDouble(),
    }

    this.extractPointListList3D(from.ControlPointsList, bsplineSurface.controlPoints)

    return bsplineSurface
  }

  /**
   * Extract a bspline surface
   *
   * @param from The bspline surface to extract
   * @param to The surface to extract to
   * @param start
   * @param end
   */
  extractToDoubleVector(
      from: Array<number>,
      to: StdVector<number>,
      start = 0,
      end = from.length): void {

    to.resize(end - start, 0)

    for (let where = start; where < end; ++where) {
      to.set(where - start, from[where])
    }
  }

  /**
   * Extract a bspline surface
   *
   * @param from The bspline surface to extract
   * @param to The surface to extract to
   */
  extractToDoubleVectorVector(
      from: Array<Array<number>>,
      to: StdVector<StdVector<number>>): void {

    // Build each row and push_back (which copies) — embind's vector get()
    // returns a COPY of the inner vector, so the previous resize + write
    // into get(where) mutated temporaries and left the outer vector's rows
    // empty, silently dropping NURBS weights (see the AP214 twin of this
    // helper and conway#350).
    for (const row of from) {

      const nativeRow = this.conwayModel.nativeVectorDouble()

      this.extractToDoubleVector(row, nativeRow)

      to.push_back(nativeRow)
      nativeRow.delete()
    }
  }


  /**
   * Extract a bspline surface
   *
   * @param from The bspline surface to extract
   * @return {BSplineSurface}
   */
  extractBSplineSurfaceWithKnots(from: IfcBSplineSurfaceWithKnots): BSplineSurface {

    const result = this.extractBSplineSurface(from)

    // Logger.info(`selfIntersect: ${from.SelfIntersect}` ? 'True' : 'False')
    /* from.UDegree // UDegree (0)
    from.VDegree // VDegree (1)
    from.ControlPoints //ControlPoints (2)
    from.SurfaceForm //curve type, unused (3)
    from.UClosed //closedU (4)
    from.VClosed //closedV (5)
    from.SelfIntersect //selfIntersect (6)
    from.UMultiplicities //knotSetU (7)
    from.VMultiplicities //knotSetV (8)
    from.UKnots //indexesSetU (9)
    from.VKnots //indexesSetV (10)*/


    this.extractToDoubleVector(from.UMultiplicities, result.uMultiplicity)
    this.extractToDoubleVector(from.VMultiplicities, result.vMultiplicity)
    this.extractToDoubleVector(from.UKnots, result.uKnots)
    this.extractToDoubleVector(from.VKnots, result.vKnots)

    return result
  }

  /**
   * Extract a bspline surface
   *
   * @param from The bspline surface to extract
   * @return {BSplineSurface} The extracted surface
   */
  extractRationalBSplineSurfaceWithKnots(
      from: IfcRationalBSplineSurfaceWithKnots): BSplineSurface {

    const result = this.extractBSplineSurfaceWithKnots(from)

    this.extractToDoubleVectorVector(from.WeightsData, result.weightPoints)

    return result
  }

  /**
   * Checks if a given point is not present in a collection of points.
   *
   * @param pt The point to check for presence.
   * @param points A collection of points to compare against.
   * @return {boolean} A boolean indicating whether the point
   * is not present in the collection.
   */
  notPresent(pt: Vector3, points: NativeVectorGlmVec3): boolean {
    for (let pointIndex = 0; pointIndex < points.size(); ++pointIndex) {
      const pt2 = points.get(pointIndex)
      if (pt.x === pt2.x && pt.y === pt2.y && pt.z === pt2.z) {
        return false
      }
    }
    return true
  }


  /**
   * Extract an advanced (NURBS) b-rep face.
   *
   * @param from
   * @param geometry
   */
  extractAdvancedFace(from: IfcFaceSurface | IfcAdvancedFace, geometry: GeometryObject) {

    const bounds = from.Bounds

    if ( bounds.length === 0 ) {
      return
    }

    const bound3DVector = this.nativeBound3DVector()

    const conwayModel = this.conwayModel

    for ( const bound of bounds ) {
      let vec3Array: StdVector< Vector3 >

      const innerBound = bound.Bound
      const nativeEdgeCurves = this.nativeVectorCurve()

      if (innerBound instanceof IfcPolyLoop) {

        // Polygon is a list of references to IfcCartesianPoint, so its raw
        // field text is "(#18,#19,...)": parsing that as coordinates (what
        // this did through extractParseBuffer + parseVertexVector) failed
        // with "Error encountered parsing glm::dvec3 vector data" and the
        // face contributed nothing. Every IfcFaceSurface bounded by a poly
        // loop was dropped (roadmap ifc-131, web-ifc fixture face-surface).
        vec3Array = this.nativeVectorGlmdVec3()

        for (const point of innerBound.Polygon) {
          const coordinates = point.Coordinates
          vec3Array.push_back({
            x: coordinates[0],
            y: coordinates[1],
            z: coordinates[2] ?? 0,
          })
        }

      } else if (innerBound instanceof IfcEdgeLoop) {

        vec3Array = this.nativeVectorGlmdVec3()
        // Logger.info("innerBound Ne: " + innerBound.Ne)
        for (const edge of innerBound.EdgeList) {

          const edgeElement = edge.EdgeElement

          // //  Logger.info("IfcOrientedEdge expressID: " + edge.expressID)
          if ( edgeElement instanceof IfcEdgeCurve) {

            const edgeCurve = edgeElement.EdgeGeometry

            //  Logger.info("curve type: " +
            // EntityTypesIfc[edgeCurve.type] + " express ID: " + edgeCurve.expressID)

            const edgeStart = edgeElement.EdgeStart
            const edgeEnd = edgeElement.EdgeEnd

            let trimmingStart: TrimmingSelect | undefined
            let trimmingEnd: TrimmingSelect | undefined

            if (edgeStart instanceof IfcVertexPoint) {

              const startPoint = edgeStart.VertexGeometry

              if (startPoint instanceof IfcCartesianPoint && startPoint.Dim === 3) {

                const startCoords = startPoint.Coordinates

                trimmingStart = {
                  hasParam: false,
                  hasPos: true,
                  hasLength: false,
                  param: 0.0,
                  pos: void 0,
                  pos3D: {
                    x: startCoords[0],
                    y: startCoords[1],
                    z: startCoords[2],
                  },
                }
              }
            }

            if (edgeEnd instanceof IfcVertexPoint) {

              const endPoint = edgeEnd.VertexGeometry
                
              if (endPoint instanceof IfcCartesianPoint && endPoint.Dim === 3) {

                const endCoords = endPoint.Coordinates

                trimmingEnd = {
                  hasParam: false,
                  hasPos: true,
                  hasLength: false,
                  param: 0.0,
                  pos: void 0,
                  pos3D: {
                    x: endCoords[0],
                    y: endCoords[1],
                    z: endCoords[2],
                  },
                }
              }
            }

            const trimmingArguments: TrimmingArguments = {
              exist: !!((trimmingStart !== void 0 && trimmingEnd !== void 0)),
              start: trimmingStart,
              end: trimmingEnd,
            }

            const curve = this.extractCurve(edgeCurve, true, true, trimmingArguments)

            if (curve !== void 0) {

              if ( !edge.Orientation ) {
                // reverse curve
                // Logger.info("edge orientation == true, inverting curve")
                const invertedCurve = curve.clone()

                invertedCurve.invert()

                // push_back copies into the native vector, so the clone is
                // ours to free. The memoised original in this.curves is not.
                nativeEdgeCurves.push_back(invertedCurve)
                invertedCurve.delete()
              } else {

                nativeEdgeCurves.push_back(curve)
              }

            } else {
              Logger.error(`curve === undefined, type: ${EntityTypesIfc[edgeCurve.type]}`)
            }

          } else {

            const start = edge.EdgeStart

            if (start instanceof IfcVertexPoint) {

              const startPoint = start.VertexGeometry
                
              if (startPoint instanceof IfcCartesianPoint && startPoint.Dim === 3) {

                const startCoords = startPoint.Coordinates

                vec3Array.push_back({
                  x: startCoords[0],
                  y: startCoords[1],
                  z: startCoords[2],
                })
              }
            }
          }
        }

      } else {
        Logger.warning(`Unsupported bound ${bound.Bound}`)
        return
      }

      // get curve
      const parameters: ParamsGetLoop = {
        points: vec3Array,
        edges: nativeEdgeCurves,
      }

      // Logger.info("isEdgeLoop: " + (isEdgeLoop) ? "TRUE" : "FALSE")
      const curve: CurveObject = this.conwayModel.getLoop(parameters)

      // create bound vector
      const parametersCreateBounds3D: ParamsCreateBound3D = {
        curve: curve,
        orientation: bound.Orientation,
        type: (bound.type === EntityTypesIfc.IFCFACEOUTERBOUND) ? 0 : 1,
        // The IFC front end does not yet decide seam-ness; false is exactly
        // today's behaviour. IFC's degenerate-loop spelling is the VERTEX_LOOP,
        // which TriangulateSphericalSurface already handles by point count.
        seam: false,
        // Likewise for the seam PAIR: undecided on this front end, and false
        // leaves TriangulateBspline on its existing earcut path.
        seamPair: false,
      }

      const bound3D: Bound3DObject = this.conwayModel.createBound3D(parametersCreateBounds3D)

      bound3DVector.push_back(bound3D)

      // createBound3D and push_back both copy, so the loop curve and the
      // bound handle are temporaries (the AP214 twin does the same).
      bound3D.delete()
      curve.delete()
      vec3Array.delete()
      nativeEdgeCurves.delete()
    }

    const surface = from.FaceSurface

    // add face to geometry
    const nativeSurface = (new (this.wasmModule.IfcSurface)) as SurfaceObject

    this.extractSurface(surface, nativeSurface)

      // No representation extent is pinned on the IFC front end, so the
    // per-face deflection target keeps its pre-#564 form here. IFC has no
    // topological-vertex population to take a trustworthy extent from — its
    // solids are mostly swept profiles, and its `IfcCartesianPoint`
    // population mixes placement origins and profile points — and a
    // building is navigated from inside rather than framed whole, which
    // is the premise the floor's display argument rests on. See
    // bldrs-ai/conway#564.
    const parameters: ParamsAddFaceToGeometry = {
      boundsArray: bound3DVector,
      advancedBrep: true,
      surface: nativeSurface,
      scaling: this.getLinearScalingFactor(),
      representationExtent: 0,
    }

    this.conwayModel.addFaceToGeometry(parameters, geometry)

    bound3DVector.delete()
    // The parameters are a value object: the native side took a copy.
    nativeSurface.delete()
  }

  /**
   * Extract a surface
   *
   * @param surface
   * @param nativeSurface
   */
  extractSurface(surface: IfcSurface, nativeSurface:SurfaceObject) {
    if (surface instanceof IfcPlane) {

      // A value property: the surface keeps a copy (conway#816).
      const transformation = this.extractPlane(surface)
      nativeSurface.transformation = transformation
      transformation.delete()

    } else if (surface instanceof IfcRationalBSplineSurfaceWithKnots) {

      this.setSurfaceBSpline_(
          nativeSurface,
          this.extractRationalBSplineSurfaceWithKnots(surface),
          'bspline surface not active, returning')

    } else if (surface instanceof IfcBSplineSurfaceWithKnots) {

      this.setSurfaceBSpline_(
          nativeSurface,
          this.extractBSplineSurfaceWithKnots(surface),
          'bspline surface with knots not active, returning')

    } else if (surface instanceof IfcBSplineSurface) {

      this.setSurfaceBSpline_(
          nativeSurface,
          this.extractBSplineSurface(surface),
          'bspline surface not active, returning')

    } else if (surface instanceof IfcCylindricalSurface) {

      this.extractCylindricalSurface(surface, nativeSurface)

      if (!nativeSurface.cylinder.active) {
        Logger.warning('cylindrical surface not active, returning')

      }

    } else if (surface instanceof IfcSurfaceOfRevolution) {

      // Not read back through nativeSurface.revolution: each read of a value
      // property builds fresh native copies of its handle fields (conway#816).
      if (!this.extractSurfaceOfRevolution(surface, nativeSurface)) {
        Logger.warning('revolution surface not active, returning')

      }

    } else if (surface instanceof IfcSurfaceOfLinearExtrusion) {

      if (!this.extractSurfaceOfLinearExtrusion(surface, nativeSurface)) {
        Logger.warning('linear extrusion surface not active, returning')

      }
    } else {
      Logger.warning(`Unknown surface type: ${surface}`)
    }
  }

  /**
   * Assign a B-spline surface value to a native surface and free the value's
   * vectors, which the assignment copied (conway#816).
   *
   * The flag is read from the value, not back through the property: each
   * read of a value property builds a fresh JS copy, native vectors and all.
   *
   * @param nativeSurface The native surface.
   * @param bspline A surface value this call takes ownership of.
   * @param inactiveWarning What to log when the surface is not active.
   */
  private setSurfaceBSpline_(
      nativeSurface: SurfaceObject,
      bspline: BSplineSurface,
      inactiveWarning: string ): void {

    nativeSurface.bspline = bspline
    freeBSplineSurfaceVectors( bspline )

    if (!bspline.active) {
      Logger.warning(inactiveWarning)
    }
  }

  /**
   * Extract a linear extrusion/sweep surface
   *
   * @param from
   * @param nativeSurface
   * @return {boolean} Whether the surface was set; read this rather than
   * the property, whose every read builds fresh native copies (conway#816).
   */
  extractSurfaceOfLinearExtrusion(
      from: IfcSurfaceOfLinearExtrusion,
      nativeSurface: SurfaceObject ): boolean {

    const profile = this.extractProfile(from.SweptCurve)

    if (profile?.nativeProfile === void 0) {

      Logger.error('Could not get curve profile for linear extrusion surface')
      return false
    }

    nativeSurface.extrusion = {
      active: true,
      length: from.Depth,
      direction: unitDirection(from.ExtrudedDirection.DirectionRatios, { x: 0, y: 0, z: 1 }),
      profile: profile?.nativeProfile,
    }

    return true
  }

  /**
   * Extract a surface of revolution/rotational sweep surface
   *
   * @param from
   * @param nativeSurface
   * @return {boolean} Whether the surface was set; read this rather than
   * the property, whose every read builds fresh native copies (conway#816).
   */
  extractSurfaceOfRevolution(
      from: IfcSurfaceOfRevolution,
      nativeSurface: SurfaceObject ): boolean {

    const sweptCurve = from.SweptCurve

    if (!(sweptCurve instanceof IfcArbitraryOpenProfileDef)) {
      Logger.warning('Unexpected 3D profile type for surface of revolution')
      return false
    }

    const profile = this.extractProfile(sweptCurve)

    if (profile === void 0 || profile.curve === void 0) {

      Logger.warning('Missing profile type for surface of revolution')
      return false
    }

    const axisDirection = this.extractAxis1Placement3D(from.AxisPosition, from.localID, true)

    const direction = this.conwayModel.getAxis1Placement3D(axisDirection)

    nativeSurface.revolution = {
      active: true,
      direction: direction,
      profile: profile.nativeProfile!,
    }

    // The revolution is a value property: the surface holds a copy of the
    // direction (conway#816). The profile is the memo's, not ours.
    direction.delete()

    return true
  }

  /**
   * Extract a cylindrical surface.
   *
   * @param from The IFC object to extract from.
   * @param nativeSurface The native surface representation.
   */
  extractCylindricalSurface(from: IfcCylindricalSurface, nativeSurface: SurfaceObject) {

    const location = from.Position

    const transform =
      this.extractAxis2Placement3D(location, from.localID, true)

    const transformation = this.conwayModel.getAxis2Placement3D(transform)
    nativeSurface.transformation = transformation
    transformation.delete()
    nativeSurface.cylinder = { active: true, radius: from.Radius }
  }

  /**
   *
   * @param from
   * @param geometry
   */
  extractFace(from: IfcFace, geometry: GeometryObject) {

    const bounds = from.Bounds

    if ( bounds.length > 0 ) {

      const bound3DVector = this.nativeBound3DVector()

      // let pointsPtrs:any[]

      for (let boundIndex = 0; boundIndex < bounds.length; ++boundIndex) {
        
        const bound = bounds[ boundIndex ]
        const innerBound = bound.Bound

        if (innerBound instanceof IfcPolyLoop) {

          // Attempt to reuse the pointer/capacity from `pointBuffer`
          const result = this.flattenCartesianPointsToWasmFiltered(
              innerBound.Polygon,
              this.THREE_DIMENSIONS,
              this.pointBuffer?.pointer,
              this.pointBuffer?.capacity,
          )

          // Now `result.pointer` is your up-to-date pointer (maybe a new allocation).
          // `result.length` is how many Float64 coords are valid.
          // `result.capacity` is how many Float64 coords that pointer can hold.
           
          const { pointer, length } = result

          // Use them in your WASM call
          // Through conwayModel, not wasmModule: the wrapper types
          // closedByConstruction as required, and that is the ONLY place a
          // missing argument is caught - embind does no arity check and would
          // convert the absent bool to false, silently dropping closure.
          // See bldrs-ai/conway-geom#195.
          const bound3D: Bound3DObject = this.conwayModel.createSimpleBound3D(
            pointer,
            length,
            bound.Orientation,
            bound.type === EntityTypesIfc.IFCFACEOUTERBOUND ? 0 : 1,
            // A poly loop IS a closed polygon and does not repeat its head.
            // Passed explicitly rather than re-derived on the wasm side, so the
            // closure fact crosses the boundary with the entity that knows it.
            true,
          )

          // createSimpleBound3D returns by value, so this handle owns a heap
          // copy, and push_back copies it again into the vector. Free the
          // handle's own object, or it and its curve's points outlive the
          // load (conway#816: 849k of them on one large model).
          bound3DVector.push_back(bound3D)
          bound3D.delete()

          // Save the buffer for reuse in the next iteration
          this.pointBuffer = result
        }
      }

      // add face to geometry
      const parameters: ParamsAddFaceToGeometrySimple = {
        boundsArray: bound3DVector,
        scaling: this.getLinearScalingFactor(),
        // See the note on the advanced-face path above.
        representationExtent: 0,
      }

      this.conwayModel.addFaceToGeometrySimple(parameters, geometry)

      bound3DVector.delete()
    }
  }

  /**
   * Extract an axis placement 2D native object.
   *
   * @param from The axis 2 placement to extract.
   * @return {any} The native placement transform.
   */
  extractAxis2Placement2D(from: IfcAxis2Placement2D): NativeTransform3x3 {

    let normalizeX: boolean = false

    const refDirection = from.RefDirection

    if (refDirection !== null) {
      normalizeX = true
    }

    const position2D = {
      x: from.Location.Coordinates[0],
      y: from.Location.Coordinates[1],
    }

    const xAxisRef = refDirection !== null ? {
      x: refDirection.DirectionRatios[0],
      y: refDirection.DirectionRatios[1],
    } : { x: 1, y: 0 }

    const axis2Placement2DParameters: ParamsGetAxis2Placement2D = {
      isAxis2Placement2D: true,
      isCartesianTransformationOperator2D: false,
      isCartesianTransformationOperator2DNonUniform: false,
      position2D: position2D,
      customAxis1Ref: normalizeX,
      axis1Ref: xAxisRef,
      customAxis2Ref: false,
      axis2Ref: xAxisRef,
      customScale: false,
      scale1: 0,
      customScale2: false,
      scale2: 0,
    }

    const axis2Placement2DTransform = this.conwayModel
        .getAxis2Placement2D(axis2Placement2DParameters)

    return axis2Placement2DTransform
  }


  /**
   * The 2D axes of a cartesian transformation operator, as the schema's
   * IfcBaseAxis function derives them. An absent axis is not a fixed (1, 0)
   * or (0, 1): it is the orthogonal complement of the one given, so an
   * operator with only Axis1 = (0, -1) is a quarter turn. Defaulting Axis2 to
   * (0, 1) there made the axes parallel and collapsed the profile (#879's
   * fixed-reference sample).
   *
   * @param axis1 The operator's Axis1, if given.
   * @param axis2 The operator's Axis2, if given.
   * @return {[Vector3, Vector3]} The two normalised axes, z = 0.
   */
  static baseAxis2D(axis1?: Vector3, axis2?: Vector3): [Vector3, Vector3] {
    const normalise = (v: Vector3): Vector3 | undefined => {
      const length = Math.hypot(v.x, v.y)
      return length > 0 ? { x: v.x / length, y: v.y / length, z: 0 } : void 0
    }
    const d1Given = axis1 !== void 0 ? normalise(axis1) : void 0
    const d2Given = axis2 !== void 0 ? normalise(axis2) : void 0

    if (d1Given !== void 0) {
      // IfcOrthogonalComplement(D1), flipped to Axis2's side when it is given.
      let d2: Vector3 = { x: -d1Given.y, y: d1Given.x, z: 0 }
      if (d2Given !== void 0 && (d2Given.x * d2.x + d2Given.y * d2.y) < 0) {
        d2 = { x: -d2.x, y: -d2.y, z: 0 }
      }
      return [d1Given, d2]
    }
    if (d2Given !== void 0) {
      // D1 := -IfcOrthogonalComplement(D2), keeping the pair right-handed.
      return [{ x: d2Given.y, y: -d2Given.x, z: 0 }, d2Given]
    }
    return [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }]
  }

  /**
   * Extracts a 2D Cartesian transformation operator from an IFC Cartesian
   *  transformation operator definition. The transformation can be uniform or non-uniform.
   *
   * @param from The IFC Cartesian transformation operator definition,
   *  which can be either uniform or non-uniform.
   * @return {any} The resulting transformation operator parameters.
   */
  extractCartesianTransformOperator2D(from: IfcCartesianTransformationOperator2D
    | IfcCartesianTransformationOperator2DnonUniform): any {
    let is2DNonUniform: boolean = false
    let scale1: number = 1.0
    let scale2: number = 1.0

    if (from.Scale !== null) {
      scale1 = from.Scale
    }

    if (from instanceof IfcCartesianTransformationOperator2DnonUniform) {
      is2DNonUniform = true
      if (from.Scale2 !== null) {
        scale2 = from.Scale2
      }
    } else {
      scale2 = scale1
    }

    const position: Vector2 = {
      x: from.LocalOrigin.Coordinates[0],
      y: from.LocalOrigin.Coordinates[1],
    }

    const [axis1Ref, axis2Ref] = IfcGeometryExtraction.baseAxis2D(
        IfcGeometryExtraction.extractDirection(from.Axis1),
        IfcGeometryExtraction.extractDirection(from.Axis2))

    const axis2Placement2DParameters: ParamsGetAxis2Placement2D = {
      isAxis2Placement2D: false,
      isCartesianTransformationOperator2D: !is2DNonUniform,
      isCartesianTransformationOperator2DNonUniform: is2DNonUniform,
      position2D: position,
      customAxis1Ref: true,
      axis1Ref: axis1Ref,
      customAxis2Ref: true,
      axis2Ref: axis2Ref,
      customScale: true,
      scale1: scale1,
      customScale2: true,
      scale2: scale2,
    }

    return this.conwayModel.getAxis2Placement2D(axis2Placement2DParameters)
  }

  /**
   * Extract a placement, adding it to the scene.
   *
   * @param from The transform to extract.
   * @param parentLocalId The parent's local ID.
   * @return {void}
   */
  extractAxis1Placement3D(from: IfcAxis1Placement, parentLocalId: number): void
  /**
   * Extract a placement (no memoization/scene creation)
   *
   * @param from The transform to extract.
   * @param parentLocalId The parent's local ID.
   * @param extractOnly {true} Only extract, don't memoize and add to the scene
   * @return {ParamsAxis1Placement3D} The extracted placement.
   */
  extractAxis1Placement3D(
    from: IfcAxis1Placement,
    parentLocalId: number,
    extractOnly: true): ParamsAxis1Placement3D
   
  extractAxis1Placement3D(
      from: IfcAxis1Placement,
      parentLocalId: number,
      extractOnly: boolean = false): void | ParamsAxis1Placement3D {

    if (from === null) {
      return
    }

    const result = this.scene.getTransform(parentLocalId)

    if (result !== void 0) {

      this.scene.pushTransform(result)

      return
    }

    let normalizeZ: boolean = false

    if (from.Axis !== null) {
      normalizeZ = true
    }

    const position = {
      x: from.Location.Coordinates[0],
      y: from.Location.Coordinates[1],
      z: from.Location.Coordinates[2],
    }

    const zAxisRef = {
      x: from.Axis?.DirectionRatios[0] ?? 0,
      y: from.Axis?.DirectionRatios[1] ?? 0,
      z: from.Axis?.DirectionRatios[2] ?? 1,
    }

    const axis1Placement3DParameters: ParamsAxis1Placement3D = {
      position: position,
      zAxisRef: zAxisRef,
      normalizeZ: normalizeZ,
    }

    if (extractOnly) {
      return axis1Placement3DParameters
    }

    const axis1PlacementTransform = this.conwayModel
        .getAxis1Placement3D(axis1Placement3DParameters)

    this.scene.addTransform(
        parentLocalId,
        axis1PlacementTransform)
  }
  /**
   * Extract a placement, adding it to the scene.
   *
   * @param from The transform to extract.
   * @param parentLocalId The parent's local ID.
   * @return {void}
   */
  extractAxis2Placement3D(from: IfcAxis2Placement3D, parentLocalId: number): void
  /**
   * Extract a placement (no memoization/scene creation)
   *
   * @param from The transform to extract.
   * @param parentLocalId The parent's local ID.
   * @param extractOnly {true} Only extract, don't memoize and add to the scene
   * @return {ParamsAxis2Placement3D} The extracted placement.
   */
   
  extractAxis2Placement3D(
    from: IfcAxis2Placement3D,
    parentLocalId: number,
    extractOnly: true): ParamsAxis2Placement3D
   
  extractAxis2Placement3D(
      from: IfcAxis2Placement3D,
      parentLocalId: number,
      extractOnly: boolean = false): void | ParamsAxis2Placement3D {

    if (from === null) {
      return
    }

    if ( !extractOnly ) {
      const result = this.scene.getTransform(parentLocalId)

      if (result !== void 0) {

        this.scene.pushTransform(result)

        return
      }
    }

    let normalizeZ: boolean = false
    let normalizeX: boolean = false

    if (from.Axis !== null) {
      normalizeZ = true
    }

    if (from.RefDirection !== null) {
      normalizeX = true
    }

    const position = {
      x: from.Location.Coordinates[0],
      y: from.Location.Coordinates[1],
      z: from.Location.Coordinates[2],
    }

    const zAxisRef = {
      x: from.Axis?.DirectionRatios[0] ?? 0,
      y: from.Axis?.DirectionRatios[1] ?? 0,
      z: from.Axis?.DirectionRatios[2] ?? 1,
    }

    const xAxisRef = {
      x: from.RefDirection?.DirectionRatios[0] ?? 1,
      y: from.RefDirection?.DirectionRatios[1] ?? 0,
      z: from.RefDirection?.DirectionRatios[2] ?? 0,
    }

    const axis2Placement3DParameters: ParamsAxis2Placement3D = {
      position: position,
      zAxisRef: zAxisRef,
      xAxisRef: xAxisRef,
      normalizeZ: normalizeZ,
      normalizeX: normalizeX,
    }

    if (extractOnly) {
      return axis2Placement3DParameters
    }

    const axis2PlacementTransform = this.conwayModel
        .getAxis2Placement3D(axis2Placement3DParameters)

    this.scene.addTransform(
        parentLocalId,
        axis2PlacementTransform)
  }

  /**
   * Extract a placement, adding it to the scene.
   *
   * @param from The transform to extract.
   * @param parentLocalId The parent's local ID.
   * @return {void}
   */
  extractAxis2Placement3DRelVoid(from: IfcAxis2Placement3D, parentLocalId: number): void
  /**
   * Extract a placement (no memoization/scene creation)
   *
   * @param from The transform to extract.
   * @param parentLocalId The parent's local ID.
   * @param extractOnly {true} Only extract, don't memoize and add to the scene
   * @return {ParamsAxis2Placement3D} The extracted placement.
   */
   
  extractAxis2Placement3DRelVoid(
    from: IfcAxis2Placement3D,
    parentLocalId: number,
    extractOnly: true): ParamsAxis2Placement3D
   
  extractAxis2Placement3DRelVoid(
    from: IfcAxis2Placement3D,
    parentLocalId: number,
    extractOnly: boolean = false): void | ParamsAxis2Placement3D {

    if (from === null) {
      return
    }

    const result = this.voidScene.getTransform(parentLocalId)

    if (result !== void 0) {

      this.voidScene.pushTransform(result)

      return
    }

    let normalizeZ: boolean = false
    let normalizeX: boolean = false

    if (from.Axis !== null) {
      normalizeZ = true
    }

    if (from.RefDirection !== null) {
      normalizeX = true
    }

    const position = {
      x: from.Location.Coordinates[0],
      y: from.Location.Coordinates[1],
      z: from.Location.Coordinates[2],
    }

    const zAxisRef = {
      x: from.Axis?.DirectionRatios[0] ?? 0,
      y: from.Axis?.DirectionRatios[1] ?? 0,
      z: from.Axis?.DirectionRatios[2] ?? 1,
    }

    const xAxisRef = {
      x: from.RefDirection?.DirectionRatios[0] ?? 1,
      y: from.RefDirection?.DirectionRatios[1] ?? 0,
      z: from.RefDirection?.DirectionRatios[2] ?? 0,
    }

    const axis2Placement3DParameters: ParamsAxis2Placement3D = {
      position: position,
      zAxisRef: zAxisRef,
      xAxisRef: xAxisRef,
      normalizeZ: normalizeZ,
      normalizeX: normalizeX,
    }

    if (extractOnly) {
      return axis2Placement3DParameters
    }

    const axis2PlacementTransform = this.conwayModel
        .getAxis2Placement3D(axis2Placement3DParameters)

    this.voidScene.addTransform(
        parentLocalId,
        axis2PlacementTransform)
  }

  /**
   * Resolve and extract a product's placement with dangling references
   * treated as errors (deferDanglingPlacements mode).
   *
   * The model's `nullOnErrors` (default true) turns a reference to an
   * unindexed record into a silent null, which is indistinguishable from
   * a genuinely absent (`$`) optional attribute. On a mid-parse prefix
   * that conflation is exactly wrong: "placement record not indexed
   * yet" must defer the product, while "product has no placement" may
   * extract unplaced, matching the classic path. Flipping
   * `nullOnErrors` off for the duration makes the step layer throw on
   * the dangling read (`extractElement`), anywhere in the chain —
   * IFCLOCALPLACEMENT ancestors and their axis/point records included,
   * since `extractPlacement` resolves them through the same layer.
   *
   * Only an unresolved reference (`DanglingReferenceError`) is tagged as
   * a deferral. A placement that is malformed rather than unscanned still
   * throws, and still stops the product being extracted, but propagates
   * untagged so the preview does not queue it for a retry that can never
   * come good — see the catch below.
   *
   * The throw intentionally propagates: the demand seam
   * (`extractProductGeometryByLocalID` callers, the preview adapter's
   * per-unit catch) already treats a throwing product as
   * not-yet-extractable and leaves it to the durable pump — the IFC
   * channel's forward-only unit cursor does not re-run passed
   * ordinals. Nothing is memoized on the throwing path — the generated
   * getters only cache on successful extraction — so an adapter mode
   * that does retry (AP214's retryEmptyUnits, or a future IFC
   * equivalent) re-reads cleanly against its longer prefix.
   *
   * @param product The product whose placement to resolve.
   */
  private extractPlacementStrict_(product: IfcProduct): void {

    const model = this.model
    const priorNullOnErrors = model.nullOnErrors

    model.nullOnErrors = false

    try {

      const objectPlacement = product.ObjectPlacement

      if (objectPlacement !== null) {

        this.extractPlacement(objectPlacement)
      }
    } catch ( error ) {

      // Tagged, not swallowed. The throw still propagates and callers still
      // treat it as not-yet-extractable — but a preview tick that catches it
      // can now say WHY a product deferred. Without that, a model whose
      // preview stays blank is indistinguishable from one deferring for some
      // other reason, and the fix for those is not the same (conway#542).
      //
      // Only an UNRESOLVED reference earns the tag. Everything else this
      // chain can throw — a placement record of the wrong entity type, a
      // select that does not hold an IfcAxis2Placement, a malformed axis
      // literal — is a property of the file, not of how much of it has been
      // scanned, so a longer prefix cannot change the answer. Tagging those
      // put them in the preview's retry queue permanently, and a non-empty
      // retry queue is also what triggers early generation PREEMPTION, so a
      // single broken placement could keep buying rebuilds that could never
      // satisfy it (codex round 1 on #543).
      if ( error instanceof DanglingReferenceError ) {

        throw new DanglingPlacementError( product.localID, error )
      }

      throw error

    } finally {

      model.nullOnErrors = priorNullOnErrors
    }
  }

  /**
   * Reduce a grid axis to an unbounded line in the plane of the grid's
   * placement: a point on it, and its tangent there.
   *
   * Only the straight axis curves are handled — an IfcLine, or the single
   * segment of a two-point IfcPolyline — which is what grid axes are in
   * practice. Anything else returns undefined after warning, so the
   * placement lands in errors.csv rather than being dropped in silence.
   *
   * `SameSense` is folded into the tangent because everything downstream is
   * measured from it: the offset in IfcVirtualGridIntersection is normal to
   * the tangent, and the tangent is also an IfcGridPlacement's default
   * x-axis, so a reversed axis offsets to the other side and points the
   * other way.
   *
   * @param axis The grid axis to reduce.
   * @return {{x, y, dx, dy} | undefined} A point and (unnormalised) tangent
   * in the grid's coordinate system, or undefined for an axis curve this
   * does not handle.
   */
  private static gridAxisLine(axis: IfcGridAxis):
    { x: number, y: number, dx: number, dy: number } | undefined {

    const curve = axis.AxisCurve

    let x: number
    let y: number
    let dx: number
    let dy: number

    if (curve instanceof IfcPolyline) {

      const points = curve.Points

      if (points.length !== 2) {

        // A multi-segment axis needs the segment nearest the intersection
        // picked per axis pair, which this does not do.
        Logger.warning(
            'IfcGridPlacement: grid axis IfcPolyline is not a single segment.',
            axis.expressID)

        return void 0
      }

      const start = points[0].Coordinates
      const end = points[1].Coordinates

      x = start[0]
      y = start[1]
      dx = end[0] - start[0]
      dy = end[1] - start[1]

    } else if (curve instanceof IfcLine) {

      const origin = curve.Pnt.Coordinates
      const direction = curve.Dir.Orientation.DirectionRatios

      // IfcVector.Magnitude scales the direction; the axis is unbounded
      // here, so it changes neither the line nor the normalised tangent.
      x = origin[0]
      y = origin[1]
      dx = direction[0]
      dy = direction[1]

    } else {

      Logger.warning(
          `IfcGridPlacement: unsupported grid axis curve, type: ${
            EntityTypesIfc[curve.type]}`,
          axis.expressID)

      return void 0
    }

    if (!axis.SameSense) {

      dx = -dx
      dy = -dy
    }

    return { x: x, y: y, dx: dx, dy: dy }
  }

  /**
   * Resolve an IfcVirtualGridIntersection to a point in the coordinate system
   * of the IfcGrid that owns its axes, along with the tangent of its first
   * axis — which is the default x-axis of an IfcGridPlacement located here.
   *
   * Per IFC4 each axis is replaced by its offset curve before intersecting:
   * OffsetDistances[n] is measured from axis n normal to its tangent,
   * positive towards the tangent turned a quarter turn anti-clockwise. Both
   * axes here are straight, so their offset curves are parallel to them and
   * the tangents are unchanged. A third offset, when the file gives one,
   * displaces the result along the grid placement's z axis.
   *
   * @param from The intersection to resolve.
   * @return {{position, tangent} | undefined} The intersection point and the
   * first axis' unit tangent, or undefined when the axes cannot be reduced to
   * two lines that meet (warned at the point of failure).
   */
  private resolveVirtualGridIntersection(from: IfcVirtualGridIntersection):
    { position: Vector3, tangent: Vector2 } | undefined {

    const axes = from.IntersectingAxes

    if (axes.length < GRID_INTERSECTION_AXIS_COUNT) {

      // LIST [2:2] in the schema, so this is a malformed or absent list.
      Logger.warning(
          'IfcGridPlacement: virtual grid intersection has fewer than two axes.',
          from.expressID)

      return void 0
    }

    const line0 = IfcGeometryExtraction.gridAxisLine(axes[0])
    const line1 = IfcGeometryExtraction.gridAxisLine(axes[1])

    if (line0 === void 0 || line1 === void 0) {

      return void 0
    }

    const length0 = Math.sqrt(line0.dx * line0.dx + line0.dy * line0.dy)
    const length1 = Math.sqrt(line1.dx * line1.dx + line1.dy * line1.dy)
    const cross = line0.dx * line1.dy - line0.dy * line1.dx

    // |cross| / (length0 * length1) is the sine of the angle between the
    // axes, so the test is independent of the model's units. A zero-length
    // tangent (a polyline whose two points coincide) also lands here,
    // before it can divide its way into a NaN below.
    if (Math.abs(cross) <= GRID_AXIS_PARALLEL_EPSILON * length0 * length1) {

      Logger.warning(
          'IfcGridPlacement: intersecting grid axes are parallel or degenerate.',
          from.expressID)

      return void 0
    }

    const offsets = from.OffsetDistances

    const offset0 = offsets[0] ?? 0
    const offset1 = offsets[1] ?? 0

    // Offset curve origins: the axis point pushed along the tangent's
    // anti-clockwise normal, (-dy, dx) normalised.
    const x0 = line0.x - (offset0 * line0.dy) / length0
    const y0 = line0.y + (offset0 * line0.dx) / length0
    const x1 = line1.x - (offset1 * line1.dy) / length1
    const y1 = line1.y + (offset1 * line1.dx) / length1

    // Parameter along the first offset curve where the two meet, from
    // crossing (p1 - p0) + t * d0 = s * d1 with d1.
    const t = ((x1 - x0) * line1.dy - (y1 - y0) * line1.dx) / cross

    return {
      position: {
        x: x0 + t * line0.dx,
        y: y0 + t * line0.dy,
        z: offsets[GRID_INTERSECTION_Z_OFFSET] ?? 0,
      },
      tangent: { x: line0.dx / length0, y: line0.dy / length0 },
    }
  }

  /**
   * The IfcGrid that lists a given axis, or undefined if no grid does.
   *
   * IfcGridAxis's route back to its grid is the PartOfU/PartOfV/PartOfW
   * inverse attributes, and the generated schema layer carries no inverses,
   * so this is a scan of every IfcGrid's axis lists, memoised. It is built on
   * the first grid placement extracted and never at all for a model without
   * one.
   *
   * @param axis The axis to look up.
   * @return {IfcGrid | undefined} The grid listing the axis.
   */
  private gridByAxis(axis: IfcGridAxis): IfcGrid | undefined {

    let gridByAxis = this.gridByAxis_

    if (gridByAxis === void 0) {

      gridByAxis = new Map<number, number>()

      for (const grid of this.model.types(IfcGrid)) {

        for (const gridAxis of grid.UAxes) {
          gridByAxis.set(gridAxis.localID, grid.localID)
        }

        for (const gridAxis of grid.VAxes) {
          gridByAxis.set(gridAxis.localID, grid.localID)
        }

        for (const gridAxis of grid.WAxes ?? []) {
          gridByAxis.set(gridAxis.localID, grid.localID)
        }
      }

      this.gridByAxis_ = gridByAxis
    }

    const gridLocalID = gridByAxis.get(axis.localID)

    return gridLocalID === void 0 ?
      void 0 : this.model.getElementByLocalID(gridLocalID) as IfcGrid
  }

  /**
   * Extract an IfcGridPlacement, registering a transform against its local ID
   * the same way the IfcLocalPlacement arm does — same scene, same
   * memoisation, same composition onto the current parent.
   *
   * The origin is the virtual intersection of two grid axes and the x-axis
   * comes from PlacementRefDirection (defaulting to the first axis' tangent),
   * both expressed in the coordinate system of the IfcGrid that owns the
   * axes. IfcGridPlacement has no PlacementRelTo of its own in IFC4, so that
   * grid's object placement IS the parent: extracting it first leaves it as
   * the scene's current transform, which `addTransform` then composes onto.
   *
   * @param from The grid placement to extract.
   * @param isRelVoid Whether this placement is being resolved into the void
   * scene rather than the main one.
   */
  private extractGridPlacement(from: IfcGridPlacement, isRelVoid: boolean): void {

    const placementLocation = from.PlacementLocation
    const location = this.resolveVirtualGridIntersection(placementLocation)

    if (location === void 0) {

      // Warned where it failed, with the axis or curve responsible.
      return
    }

    let xAxisRef: Vector3 = { x: location.tangent.x, y: location.tangent.y, z: 0 }

    const refDirection = from.PlacementRefDirection

    if (refDirection instanceof IfcDirection) {

      const ratios = refDirection.DirectionRatios

      xAxisRef = { x: ratios[0], y: ratios[1], z: ratios[2] ?? 0 }

    } else if (refDirection instanceof IfcVirtualGridIntersection) {

      // The x-axis runs from this placement's intersection to the reference
      // one. If the reference cannot be resolved the resolver has already
      // said why, and the schema's own default — the first axis' tangent —
      // stands in.
      const reference = this.resolveVirtualGridIntersection(refDirection)

      if (reference !== void 0) {

        xAxisRef = {
          x: reference.position.x - location.position.x,
          y: reference.position.y - location.position.y,
          z: reference.position.z - location.position.z,
        }
      }
    }

    // getAxis2Placement3D below is called with a forced z of (0,0,1) and
    // normalizeX, and the native side (ConwayGeometryProcessor's
    // getAxis2Placement3D) has no degeneracy guard of its own: an xAxisRef
    // with nothing off that z has no component left after the projection,
    // normalises to NaN, and addTransform then bakes the NaN into this
    // placement and every descendant of it. Measured on data/grid_placement.ifc
    // product E, whose x axis came out (NaN,NaN,NaN) before this guard.
    //
    // Two schema-reachable states produce it, and because z is exactly +Z both
    // reduce to one test - the xy magnitude vanishing relative to the vector's
    // own, in the same units-independent form as the axis-parallel check in
    // resolveVirtualGridIntersection (a zero vector fails it too, 0 <= 0):
    //
    // - PlacementRefDirection is an IfcVirtualGridIntersection resolving to
    //   the same point as PlacementLocation, so the difference above is the
    //   zero vector;
    // - PlacementRefDirection is IFCDIRECTION((0.,0.,1.)), parallel to the
    //   forced z.
    //
    // The fallback is the schema's own default for an absent
    // PlacementRefDirection, and it is already in hand and already known
    // non-degenerate: resolveVirtualGridIntersection returns the first axis'
    // tangent normalised, and only after rejecting a zero-length one.
    const xAxisRefPlanar =
      Math.sqrt(xAxisRef.x * xAxisRef.x + xAxisRef.y * xAxisRef.y)
    const xAxisRefLength =
      Math.sqrt(xAxisRefPlanar * xAxisRefPlanar + xAxisRef.z * xAxisRef.z)

    if (xAxisRefPlanar <= GRID_AXIS_PARALLEL_EPSILON * xAxisRefLength) {

      Logger.warning(
          'IfcGridPlacement: the placement reference direction is parallel ' +
          'to the grid placement\'s z axis, or has no length - falling back ' +
          'to the schema default, the first axis\' tangent.',
          from.expressID)

      xAxisRef = { x: location.tangent.x, y: location.tangent.y, z: 0 }
    }

    // Two guarded regions rather than one, because the two reads degrade to
    // DIFFERENT states and a single catch could only describe one of them
    // truthfully. Neither may fail the product: dropping it entirely is
    // strictly worse than the pre-implementation rendered-at-origin.
    //
    // Region 1 - the gridByAxis scan. It reads IfcGrid records, which are
    // outside the forward-reference closure a windowed source pages for a
    // product (the grid references the axes, not vice versa - see
    // ensureResidentForProductExtract), so this is the read most likely to
    // miss. Nothing has been applied when it throws, so the intersection
    // lands in the current frame - the same degraded state the no-grid arm
    // gives. gridByAxis memoises only a COMPLETE scan, so a later product on
    // a fully resident model rebuilds rather than trusting a partial index.
    let grid: IfcGrid | undefined
    let gridScanned = false

    try {

      grid = this.gridByAxis(placementLocation.IntersectingAxes[0])
      gridScanned = true

    } catch (error) {

      // A failed store read is not a missing grid: fail the product, which
      // the pump logs, rather than place it as if the grid were absent
      // (StepSourceReadError, conway#786).
      if (!(error instanceof StepBufferNotResidentError) ||
          error instanceof StepSourceReadError) {
        throw error
      }

      Logger.warning(
          'IfcGridPlacement: grid records are not resident on this ' +
          'windowed source - placing at the grid intersection in the ' +
          'current frame, without the grid\'s own placement.',
          from.expressID)
    }

    if (gridScanned && grid === void 0) {

      // Axes belonging to no grid: the intersection is still a point, but
      // there is no grid placement to measure it from, so it lands in
      // whatever frame is current.
      Logger.warning(
          'IfcGridPlacement: no IfcGrid lists the axes of this placement.',
          from.expressID)

    } else if (grid !== void 0) {

      // Region 2 - the grid's own placement chain. extractPlacement walks
      // PlacementRelTo upwards and pushes a transform per level as it
      // returns, so a residency miss PART WAY UP leaves some ancestors
      // already applied. Region 1's message would be a lie about this state
      // (it says the grid's placement was not applied at all), and the frame
      // this placement then composes onto is partial rather than current.
      try {

        const gridPlacement = grid.ObjectPlacement

        if (gridPlacement !== null) {

          this.extractPlacement(gridPlacement, isRelVoid)
        }
      } catch (error) {

        if (!(error instanceof StepBufferNotResidentError) ||
            error instanceof StepSourceReadError) {
          throw error
        }

        Logger.warning(
            'IfcGridPlacement: the grid\'s own placement chain is not fully ' +
            'resident on this windowed source - it was applied as far as it ' +
            'reads, so this placement composes onto a partial frame.',
            from.expressID)
      }
    }

    const placementTransform = this.conwayModel.getAxis2Placement3D({
      position: location.position,
      // A grid is planar in its own placement, so this placement's z axis is
      // the grid's z axis; only the x axis is steered here.
      zAxisRef: { x: 0, y: 0, z: 1 },
      xAxisRef: xAxisRef,
      normalizeZ: false,
      normalizeX: true,
    })

    const scene = isRelVoid ? this.voidScene : this.scene

    scene.addTransform(
        from.localID,
        placementTransform)
  }

  /**
   * Push the transforms for a placement chain onto the scene (or the void
   * scene), outermost ancestor first, reusing any level already built.
   *
   * Two malformed chains are recovered rather than thrown, matching
   * web-ifc and other viewers, which draw the element instead of dropping
   * it (web-ifc fixtures `malformed-input/cyclic-placement.ifc` and
   * `missing-placement.ifc`):
   * - A PlacementRelTo cycle stops at the first repeated placement, as if
   *   that link were absent. Without the guard the recursion overflows
   *   the stack and the product is lost.
   * - A RelativePlacement that refers to a record not in the index adds
   *   no transform at that level, so the element sits at its parent's
   *   placement. Only in lenient mode (`model.nullOnErrors`): the strict
   *   prefix path (`extractPlacementStrict_`) turns nullOnErrors off and
   *   must still see the throw, so it can defer the product until the
   *   record is parsed.
   *
   * @param from The placement to extract.
   * @param isRelVoid True to build into the void scene.
   * @param visiting Placements already on this chain (cycle guard).
   */
  extractPlacement(
      from: IfcObjectPlacement,
      isRelVoid: boolean = false,
      visiting?: Set<number>) {

    let result: IfcSceneTransform | undefined
    if (!isRelVoid) {
      result = this.scene.getTransform(from.localID)
    } else {
      result = this.voidScene.getTransform(from.localID)
    }

    if (result !== void 0) {

      if (!isRelVoid) {
        this.scene.pushTransform(result)
      } else {
        this.voidScene.pushTransform(result)
      }

      return
    }

    if (from instanceof IfcLocalPlacement) {

      const chain = visiting ?? new Set<number>()

      chain.add(from.localID)

      const relativeTo = from.PlacementRelTo

      if (relativeTo !== null && !chain.has(relativeTo.localID)) {

        this.extractPlacement(relativeTo, isRelVoid, chain)
      } else if (relativeTo === null) {

        // IFC4 reads a PlacementRelTo that is a FOREIGN IfcLinearPlacement
        // (ifc-111) as absent, which would put this whole chain at the
        // world origin; the overlay sees the real reference.
        this.extractLinearParentOf_(from, isRelVoid, chain)
      }

      let relativePlacement: IfcLocalPlacement['RelativePlacement'] | null

      try {

        relativePlacement = from.RelativePlacement
      } catch (error) {

        // Only a reference to a record that isn't in the index is malformed
        // input. A residency or store-read failure on a windowed source
        // (StepBufferNotResidentError, StepSourceReadError) says nothing
        // about the placement: falling back there would draw a valid
        // product at its parent's frame, so those reach the per-product
        // handler as before.
        if (!this.model.nullOnErrors || !(error instanceof DanglingReferenceError)) {
          throw error
        }

        Logger.warning(
            `Placement #${from.expressID}: RelativePlacement ` +
            `could not be read (${(error as Error)?.message}); using its parent's placement`)

        relativePlacement = null
      }

      if (relativePlacement instanceof IfcAxis2Placement3D) {

        if (!isRelVoid) {
          this.extractAxis2Placement3D(relativePlacement, from.localID)
        } else {
          this.extractAxis2Placement3DRelVoid(relativePlacement, from.localID)
        }
      }

    } else if (from instanceof IfcGridPlacement) {

      this.extractGridPlacement(from, isRelVoid)
    }
  }


  /**
   *
   * @param from
   * @param relVoidMeshVector
   * @param owningElementLocalID
   * @param relVoidLocalIDs
   * @param materialOverrideId
   * @param isSpace
   * @return {void}
   */
  applyRelVoidToRepresentation(
      // Only the item's local ID is read, so a foreign (IFC4X3 overlay)
      // item can be cut too; the two models share local IDs (ifc-111).
      from: { readonly localID: number },
      relVoidMeshVector: NativeVectorGeometry,
      owningElementLocalID: number,
      relVoidLocalIDs:number[],
      materialOverrideId?: number,
      isSpace: boolean = false ) {

    // get geometry from product and flatten it
    let flattenedGeometry: GeometryObject | undefined

    const mesh = this.model.voidGeometry.getByLocalID(from.localID)

    // Owned by the scene and valid until it next adds a placement or makes
    // another native (IfcSceneBuilder.absoluteNativeTransform, conway#817);
    // nothing below does either before its last use.
    const itemTransform = this.scene.currentAbsoluteNativeTransform()

    if (mesh !== undefined && mesh.type === CanonicalMeshType.BUFFER_GEOMETRY) {

      // The result is this product's, at this placement of the item, so it
      // is stored under a key of its own rather than the item's (conway#825;
      // see IfcModelGeometry.derivedLocalID). The node's material still
      // resolves through the item, as it did when the result was stored
      // under the item's key.
      const geometryLocalID = this.model.geometry.derivedLocalID(
          from.localID, owningElementLocalID, this.scene.currentTransformLocalID )
      const materialLocalID = materialOverrideId ?? from.localID

      flattenedGeometry = mesh.geometry.clone()

      if (itemTransform !== void 0) {
        flattenedGeometry.applyTransform(itemTransform)
      }

      if (relVoidMeshVector.size() === 0 ) {
        flattenedGeometry.delete()

        const canonicalMesh: CanonicalMesh = {
          type: CanonicalMeshType.BUFFER_GEOMETRY,
          geometry: mesh.geometry,
          localID: geometryLocalID,
          model: this.model,
          temporary: false,
        }

        // add mesh to the list of mesh objects
        this.model.geometry.add(canonicalMesh)
        this.scene.addGeometry(geometryLocalID, owningElementLocalID, isSpace, materialLocalID)

        return
      }

      // flatten the relvoid mesh vector
      /* const relVoidFlattenedMesh = relVoidMeshVector.get(0)

      const _element = this.model.getElementByLocalID(relVoidLocalIDs[0])!
      const _outputFilePath = `${_element.expressID}_${EntityTypesIfc[_element.type]}.obj`
      this.dumpGeometry(_outputFilePath, relVoidFlattenedMesh)

      for (let vectorIndex = 1; vectorIndex < relVoidMeshVector.size(); ++vectorIndex) {
        const _geom = relVoidMeshVector.get(vectorIndex)
        const __element = this.model.getElementByLocalID(relVoidLocalIDs[vectorIndex])!
        const __outputFilePath = `${__element.expressID}_${EntityTypesIfc[__element.type]}.obj`
        this.dumpGeometry(__outputFilePath, _geom)
        relVoidFlattenedMesh.appendGeometry(relVoidMeshVector.get(vectorIndex))
      }


      // set mesh back to vector
      const relVoidMeshVector_ = this.nativeVectorGeometry()
      relVoidMeshVector_.push_back(relVoidFlattenedMesh)*/

      const relatedBuildingElementMeshVector = this.nativeVectorGeometry(1)

      relatedBuildingElementMeshVector.set(0, flattenedGeometry)

      // set() copies, like push_back: the clone is ours to free (conway#816).
      flattenedGeometry.delete()

      // const element_ = this.model.getElementByLocalID(mesh.localID)!

      // let outputFilePath = `${from.expressID}_${EntityTypesIfc[from.type]}.obj`

      // this.dumpGeometry(outputFilePath, flattenedGeometry)

      // console.log(
      //  "from: ",
      // from.expressID,
      // "to: ",
      // relVoidLocalIDs.map( value => this.model.getElementByLocalID( value )!.expressID ) )

      const parameters: ParamsRelVoidSubtract = {
        flatFirstMesh: relatedBuildingElementMeshVector,
        flatSecondMesh: relVoidMeshVector,
        operatorType: 2,
        parentMatrix: itemTransform ?? this.identity3DNativeMatrix,
      }

      const booleanGeometryObject: GeometryObject = this.conwayModel.relVoidSubtract(parameters)

      const canonicalMesh: CanonicalMesh = {
        type: CanonicalMeshType.BUFFER_GEOMETRY,
        geometry: booleanGeometryObject,
        localID: geometryLocalID,
        model: this.model,
        temporary: false,
      }

      // The key is this product's own (conway#825), so what it replaces is
      // the same product's result from an earlier extraction of it — a
      // second walk, or a demand extraction after the walk — never another
      // product's.
      // (Before #825 the key was the item's, and on one large model 4,214
      // results were replaced by other products sharing 1,234 items.)
      // Nothing in the store or the residency accounting keeps a replaced
      // result after this add — it was stored under this one key only — but
      // something may still hold its handle or a heap view over its buffers
      // from when it was added: a pump batch whose meshes have not been
      // copied out yet, or a scene listener that cached it
      // (SceneObject.getMeshItem). So it is queued for
      // releaseReplacedGeometry, which says when each of those is safe.
      //
      // The one exception is the whole-model walk with no geometry listener
      // on either scene (conway#827): the walk hands meshes to nobody while
      // it runs (the proxy stops its preview channel before the walk and
      // reads the store only after it returns), so nothing can hold the
      // replaced result and it is freed here. (Queued, D3D224's 4,214
      // results replaced by other products before #825 stayed live to the
      // walk's end and kept its wasm high-water at 429 MB instead of 357.5.)
      //
      // Coupling (conway#818): this read only takes the replaced handle's
      // IDENTITY. A change that instead reuses or clones an earlier
      // stored result here re-reads canonical topology the walk may
      // already have released, and has to add a skip to
      // IfcGeometryExtraction.releaseAddedTopology_. (Freeing it, as the
      // exception above does, is safe: releaseAddedTopology_ skips any
      // recorded mesh that is no longer the one stored under its key.)
      const replaced = this.model.geometry.getByLocalID(geometryLocalID)

      if (replaced !== void 0 && this.relVoidResults_.has(replaced.geometry)) {
        if ( this.wholeModelWalkDepth_ > 0 && !this.hasGeometryListeners_() ) {
          replaced.geometry.delete()
        } else {
          this.replacedRelVoidResults_.push(replaced.geometry)
        }
      }

      this.model.geometry.add(canonicalMesh)
      this.relVoidResults_.add(booleanGeometryObject)
      this.scene.addGeometry(geometryLocalID, owningElementLocalID, isSpace, materialLocalID)

      relatedBuildingElementMeshVector.delete()
      // relVoidMeshVector_.delete()
    }
  }

  /**
   *
   * @param from
   * @return {[NativeVectorGeometry, number[]] | undefined}
   */
  extractRelVoids(from: IfcProduct): [NativeVectorGeometry, number[]] | undefined {
    const relVoidLocalIDs: number[] = []
    if (this.productToVoidGeometryMap.has(from.localID)) {
      // product has voids
      const voidsLocalIDMap = this.productToVoidGeometryMap.get(from.localID)
      const relVoidMeshVector = this.nativeVectorGeometry()

      if (voidsLocalIDMap !== void 0) {

        for (const relVoidLocalID of voidsLocalIDMap) {

          this.voidScene.clearParentStack()

          const relVoid =
            this.model.getElementByLocalID(relVoidLocalID) as IfcFeatureElementSubtraction

          const relVoidObjectPlacement = relVoid.ObjectPlacement
          let relVoidPlacementTransform: IfcSceneTransform | undefined

          // IFC4 reads an opening's IfcLinearPlacement (a foreign record,
          // ifc-111) as absent, so the overlay is asked first.
          const linearPlacementID = this.extractLinearPlacementOf_(relVoid, true)

          if (linearPlacementID !== void 0) {
            relVoidPlacementTransform = this.voidScene.getTransform(linearPlacementID)
          } else if (relVoidObjectPlacement !== null) {
            this.extractPlacement(relVoidObjectPlacement, true)
            relVoidPlacementTransform = this.voidScene.getTransform(relVoidObjectPlacement.localID)
          }

          if (relVoid.Representation !== null) {
            for (const representation of relVoid.Representation.Representations) {
              if (representation instanceof IfcShapeRepresentation) {

                // this check is essential -
                // if RepresentationIdentifier !== Body or Facetation we must skip it
                if (representation.RepresentationIdentifier !== 'Body' &&
                  representation.RepresentationIdentifier !== 'Facetation') {
                  continue
                }
              }

              for (const item of representation.Items) {

                try {
                  // extract geometry here and flatten
                  this.extractRepresentationItem(item, undefined, true)
                  const mesh = this.model.voidGeometry.getByLocalID(item.localID)
                  if (mesh !== undefined && mesh.type === CanonicalMeshType.BUFFER_GEOMETRY) {
                    const localGeometry = mesh.geometry.clone()

                    if (relVoidPlacementTransform !== void 0) {
                      // Asked for here, at its use, not once above the
                      // loop: extracting an item can add placements, and
                      // the native is valid only until then (conway#817).
                      localGeometry.applyTransform(
                          this.voidScene.absoluteNativeTransform(
                              relVoidPlacementTransform.index))
                    }

                    // clone() returns by value and push_back copies again,
                    // so this handle's geometry is ours to free (conway#816).
                    relVoidMeshVector.push_back(localGeometry)
                    localGeometry.delete()
                    relVoidLocalIDs.push(item.localID)

                  }
                } catch ( error ) {

                  if ( error instanceof Error ) {

                    Logger.error( `Error extracting rel void representation item\n\t${error.message}\n\t Express ID: #${item.expressID}`)
                  } else {

                    Logger.error( `Unknown Error extracting rel void representation item\n\t${error}\n\t Express ID: #${item.expressID}`)
                  }

                }
              }
            }
          }
        }

        return [relVoidMeshVector, relVoidLocalIDs]
      }
    }
  }

  /**
   *
   * @param from
   * @return {number | undefined}
   */
  extractMaterial(
      from: IfcMaterial |
      IfcMaterialList |
      IfcMaterialProfile |
      IfcMaterialProfileSet |
      IfcMaterialConstituent |
      IfcMaterialLayerSetUsage |
      IfcMaterialLayerSet |
      IfcMaterialConstituentSet | 
      IfcMaterialProfileSetUsage): number | undefined {
    if (from instanceof IfcMaterial) {
      return this.materials.materialDefinitionsMap.get(from.localID)
    } else if (from instanceof IfcMaterialProfileSetUsage) { 
      for (const profile of from.ForProfileSet.MaterialProfiles) {
        if (profile.Material) {
          const styledItemID = this.extractMaterial(profile.Material)
          if (styledItemID !== void 0 ) {
            return styledItemID
          }
        }
      }
    } else if (from instanceof IfcMaterialLayerSetUsage) {
      for (const layer of from.ForLayerSet.MaterialLayers) {
        if (layer.Material) {
          const styledItemID = this.extractMaterial(layer.Material)
          if (styledItemID !== void 0 ) {
            return styledItemID
          }
        }
      }
    } else if (from instanceof IfcMaterialLayerSet) {
      for (const layer of from.MaterialLayers) {
        if (layer.Material) {
          const styledItemID = this.extractMaterial(layer.Material)
          if (styledItemID !== void 0 ) {
            return styledItemID
          }
        }
      }
    } else if (from instanceof IfcMaterialList) {
      for (const _material of from.Materials) {
        if (_material instanceof IfcMaterial) {
          const styledItemID = this.extractMaterial(_material)
          if (styledItemID !== void 0 ) {
            return styledItemID
          }
        }
      }
    } else if (from instanceof IfcMaterialProfile) {
      if (from.Material !== null) {
        const styledItemID = this.extractMaterial(from.Material)
        if (styledItemID !== void 0 ) {
          return styledItemID
        }
      } else {
        Logger.warning(`from.Material === null`)
      }
    } else if (from instanceof IfcMaterialProfileSet) {
      for (const material of from.MaterialProfiles) {
        const styledItemID = this.extractMaterial(material)

        if (styledItemID !== undefined) {
          return styledItemID
        }
      }
    } else if (from instanceof IfcMaterialConstituent) {
      const styledItemID = this.extractMaterial(from.Material)
      if (styledItemID !== undefined) {
        return styledItemID
      }
    } else if (from instanceof IfcMaterialConstituentSet) {
      if (from.MaterialConstituents !== null) {
        for (const materialConstituents of from.MaterialConstituents) {
          const styledItemID = this.extractMaterial(materialConstituents)
          if (styledItemID !== undefined) {
            return styledItemID
          }
        }
      }
    }
  }

  /**
   *
   * @param from
   * @return {number | undefined}
   */
  extractMaterialStyle(from: IfcProduct): number | undefined {
    let styledItemID: number | undefined
    const materialID = this.materials.relMaterialsMap.get(from.localID)
    if ( materialID !== void 0 ) {
      if (this.materials.materialDefinitionsMap.has(materialID)) {
        // found material for mesh
        styledItemID = this.materials.materialDefinitionsMap.get(materialID)
      } else {
        const material = this.model.getElementByLocalID(materialID)
        if (material) {
          if (material instanceof IfcMaterial) {
            styledItemID = this.extractMaterial(material)
          } else if (material instanceof IfcMaterialLayerSetUsage) {
            styledItemID = this.extractMaterial(material)
          } else if (material instanceof IfcMaterialLayerSet) {
            styledItemID = this.extractMaterial(material)
          } else if (material instanceof IfcMaterialList) {
            styledItemID = this.extractMaterial(material)
          } else if (material instanceof IfcMaterialProfile) {
            styledItemID = this.extractMaterial(material)
          } else if (material instanceof IfcMaterialProfileSet) {
            styledItemID = this.extractMaterial(material)
          } else if (material instanceof IfcMaterialConstituent) {
            styledItemID = this.extractMaterial(material)
          } else if (material instanceof IfcMaterialConstituentSet) {
            styledItemID = this.extractMaterial(material)
          } else {
            Logger.warning(`Material type not supported - type: ${EntityTypesIfc[material.type]}`)
          }
        }
      }
    }

    return styledItemID
  }

  /**
   * Handle an error raised while building the cross-product extraction
   * maps. Each map sweep reads references off relationship entities
   * (materials, styled items, rel-voids); a single malformed reference in
   * a large real-world model (STEP where an entity reference is expected)
   * must not abort the whole model's extraction. Both the whole-model walk
   * and the demand path depend on map prep being tolerant here — the
   * browser demand pump swallows per-batch extraction throws, so a model
   * that renders in prod would otherwise hard-fail the headless regression
   * batch. Honours the strict-mode escape hatch so a strict run still
   * surfaces the error.
   *
   * @param context Short label for the relationship being processed.
   * @param expressID The offending record's express ID (may be undefined).
   * @param ex The caught value.
   */
  private handleMapPrepError_(
      context: string, expressID: number | undefined, ex: unknown ): void {
    if (ex instanceof Error) {
      if (MATERIAL_RELATED_OBJECTS_PERMISSIVE) {
        Logger.error(`Error processing ${context} expressID: ${expressID}, error: ${ex.message}`)
      } else {
        throw ex
      }
    } else {
      Logger.error(`Unknown exception processing ${context}.`)
    }
  }

  /**
   *
   */
  populateStyledItemsMap() {

    const model = this.model
    const styledItemMap = this.materials.styledItemMap

    // IfcStyledItem.Item is field 0. A plain `#n` reference is read from
    // the record bytes (no descriptor or entity per styled item, which on
    // sp-231MB was ~1.6–2.4 s and ~120 MB retained in one synchronous
    // stretch); every other record — complex, inline, `$`, dangling,
    // non-resident — takes the entity path below, at the same point in the
    // walk, so the map and its insertion order are what they always were.
    // No target type check: the entity path never had one either
    // (extractReferenceLocalID only resolves).
    model.forEachReferenceInFieldOfTypes(
        [ IfcStyledItem ],
        0,
        ( styledItemLocalID, itemLocalID ) => {
          styledItemMap.set( itemLocalID, styledItemLocalID )
        },
        ( styledItemLocalID ) => {

          const styledItem = model.getElementByLocalID( styledItemLocalID )

          // model.types() skips a record with no entity the same way.
          if ( styledItem === void 0 ) {
            return
          }

          try {
            // IfcStyledItem.Item — same vtable slot as the generated
            // getter's extractElement(0, 0, 1, true, ...). Hydrating Item
            // would acquire the faceset record (often the packed geometry
            // itself) for every styled item at once.
            const itemLocalID = styledItem.extractReferenceLocalID(0, 0, 1, true)

            if (itemLocalID !== null) {
              styledItemMap.set(itemLocalID, styledItem.localID)
            }
          } catch (ex) {
            this.handleMapPrepError_('IfcStyledItem', styledItem.expressID, ex)
          }
        } )
  }

  /**
   *
   */
  populateMaterialDefinitionsMap() {
    // populate MaterialDefinitionsMap
    const materialDefinitionRepresentations = this.model.types(IfcMaterialDefinitionRepresentation)

    for (const materialDefinitionRep of materialDefinitionRepresentations) {
      try {
        for (const representation of materialDefinitionRep.Representations) {
          for (let itemIndex = 0; itemIndex < representation.Items.length; ++itemIndex) {
            // save mapping of IfcMaterial --> IfcStyledItem
            this.materials.materialDefinitionsMap.set(
                materialDefinitionRep.RepresentedMaterial.localID,
                representation.Items[itemIndex].localID)
          }
        }
      } catch (ex) {
        this.handleMapPrepError_(
            'IfcMaterialDefinitionRepresentation', materialDefinitionRep.expressID, ex)
      }
    }
  }

  /**
   *
   */
  populateRelVoidsMap() {
    // populate relvoids map
    const relVoids = this.model.types(IfcRelVoidsElement)
    for (const relVoid of relVoids) {
      try {
        // map product --> relvoids opening elements
        const geometryLocalIDArray =
          this.productToVoidGeometryMap.get(relVoid.RelatingBuildingElement.localID)

        if (geometryLocalIDArray === void 0) {
          const localIDArray: number[] = []
          localIDArray.push(relVoid.RelatedOpeningElement.localID)
          this.productToVoidGeometryMap.set(relVoid.RelatingBuildingElement.localID, localIDArray)
        } else {
          // append to it
          geometryLocalIDArray.push(relVoid.RelatedOpeningElement.localID)
          this.productToVoidGeometryMap.set(
              relVoid.RelatingBuildingElement.localID, geometryLocalIDArray)
        }
      } catch (ex) {
        this.handleMapPrepError_('IfcRelVoidsElement', relVoid.expressID, ex)
      }
    }
  }

  /**
   * Extracts linear scaling factor
   */
  extractLinearScalingFactor() {
    const projects = this.model.types(IfcProject)

    const projectsArray = Array.from(projects)

    if (projectsArray.length <= 0) {
      Logger.error('No IfcProjects found?')
      return
    }

    const project = projectsArray[0]
    this.ifcProjectName = project.Name

    const unitsInContext = project.UnitsInContext

    if (unitsInContext === null) {
      Logger.warning('No units defined.')
      return
    }

    // Logger.info(`UnitsInContext expressID: ${unitsInContext.expressID}`)
    for (const unit of this.readProjectUnits_(unitsInContext)) {
      // Logger.info(`Unit type: ${EntityTypesIfc[unit.type]}, expressID: ${unit.expressID}`)

      if (unit instanceof IfcSIUnit) {
        let unitType: IfcUnitEnum
        let unitName: IfcSIUnitName
        let unitPrefix: IfcSIPrefix | null

        // Every SI unit in the assignment is decoded here, not just the
        // length unit this loop is looking for — so before conway#741 one
        // unit whose UnitType or Name enum did not decode (extractLambda's
        // "Value in STEP was incorrectly typed") threw out of the model
        // constructor, and every open entry point returned -1 for a file
        // whose geometry was fine. That is the production signature in
        // conway#741 (store, streamed and classic opens all failing on
        // "incorrectly typed" from extractLambda). Skip the unit instead:
        // an unreadable AREAUNIT says nothing about length, and an
        // unreadable LENGTHUNIT leaves the factor at its default (metres),
        // which is what a file with no length unit already gets.
        try {
          unitType = unit.UnitType
          unitName = unit.Name
          unitPrefix = unit.Prefix
        } catch (ex) {
          if (!MATERIAL_RELATED_OBJECTS_PERMISSIVE) {
            throw ex
          }
          Logger.error(
              'Skipping an IfcSIUnit whose unit type or name could not be read',
              unit.expressID,
              DATA_DEFECT)
          continue
        }

        if (unitType === IfcUnitEnum.PLANEANGLEUNIT &&
          unitName === IfcSIUnitName.RADIAN) {
          this.planeAngleRadiansPerUnit = siBaseUnitsPerUnit(this.namedUnitView_(unit)!)
          continue
        }

        if (unitType === IfcUnitEnum.LENGTHUNIT && unitName === IfcSIUnitName.METRE) {
          const metres = siBaseUnitsPerUnit({
            kind: 'si',
            prefix: unitPrefix === null ? null : IfcSIPrefix[unitPrefix],
          })
          if (metres !== void 0) {
            this.linearScalingFactor *= metres
          }
          continue
        }
      } else if (unit instanceof IfcConversionBasedUnit) {
        // A DEGREE is a conversion-based plane angle whose factor is in
        // radians: IFCMEASUREWITHUNIT(IFCPLANEANGLEMEASURE(0.0174532925...),
        // <SI radian>). A FOOT is a conversion-based length whose factor is
        // in its base unit: IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.3048),
        // <SI metre>), or 304.8 against a millimetre. Both are read by
        // core/named_units.ts, the same arithmetic the STEP path uses.
        try {
          const size = siBaseUnitsPerUnit(this.namedUnitView_(unit)!)
          if (size !== void 0) {
            if (unit.UnitType === IfcUnitEnum.PLANEANGLEUNIT) {
              this.planeAngleRadiansPerUnit = size
            } else if (unit.UnitType === IfcUnitEnum.LENGTHUNIT) {
              this.linearScalingFactor *= size
            }
          }
        } catch (ex) {
          if (!MATERIAL_RELATED_OBJECTS_PERMISSIVE) {
            throw ex
          }
          Logger.error(
              'Skipping an IfcConversionBasedUnit whose factor could not be read',
              unit.expressID,
              DATA_DEFECT)
        }
      }
    }
  }
 

  /**
   * A named unit as core/named_units.ts reads it (the STEP path adapts its
   * own unit classes to the same view).
   *
   * @param unit The unit.
   * @return {NamedUnitView | undefined} The view, or undefined for a unit
   * kind that has no size here (a context-dependent unit).
   */
  private namedUnitView_(unit: IfcNamedUnit): NamedUnitView | undefined {

    if (unit instanceof IfcSIUnit) {
      const prefix = unit.Prefix
      return { kind: 'si', prefix: prefix === null ? null : IfcSIPrefix[prefix] }
    }

    if (unit instanceof IfcConversionBasedUnit) {
      const conversion = unit.ConversionFactor
      const factor = (conversion.ValueComponent as unknown as { Value: unknown }).Value
      const base = conversion.UnitComponent
      return {
        kind: 'conversion',
        factor: typeof factor === 'number' ? factor : NaN,
        base: base instanceof IfcNamedUnit ? this.namedUnitView_(base) : void 0,
      }
    }

    return
  }

  /**
   * Read a project's IfcUnitAssignment.Units, keeping every element that
   * resolves to a unit even when another element does not.
   *
   * The generated `Units` getter is all-or-nothing: one element that is not
   * an IfcDerivedUnit / IfcMonetaryUnit / IfcNamedUnit — a `$`, a literal,
   * or a reference to some other entity — throws "Value in select must be
   * populated" for the whole list. extractLinearScalingFactor runs inside
   * every open (classic, streamed, deferred and store-backed alike), so
   * that one bad element made OpenModel* return -1 (conway#741). When the
   * getter throws, walk the same field reference by reference instead and
   * drop only the elements that do not resolve to a unit.
   *
   * @param assignment The project's UnitsInContext.
   * @return {Array} The readable units, in file order.
   */
  private readProjectUnits_(
      assignment: IfcUnitAssignment ): Array<IfcDerivedUnit | IfcMonetaryUnit | IfcNamedUnit> {

    try {
      return assignment.Units
    } catch (ex) {
      if (!MATERIAL_RELATED_OBJECTS_PERMISSIVE) {
        throw ex
      }
    }

    const units: Array<IfcDerivedUnit | IfcMonetaryUnit | IfcNamedUnit> = []

    // IfcUnitAssignment.Units is the entity's only attribute, so it sits at
    // vtable (0, 0, 0) — the same slot the generated getter reads.
    assignment.forEachReferenceInField(0, 0, 0, (expressID) => {

      const localID =
        expressID !== void 0 ? this.model.resolveExpressID(expressID) : void 0
      const element =
        localID !== void 0 ? this.model.getElementByLocalID(localID) : void 0

      if (element instanceof IfcDerivedUnit ||
          element instanceof IfcMonetaryUnit ||
          element instanceof IfcNamedUnit) {
        units.push(element)
      } else {
        // One entry per skipped element, so `count` is how many were lost.
        Logger.error(
            'Skipping an IfcUnitAssignment element that is not a unit',
            assignment.expressID,
            DATA_DEFECT)
      }

      return true
    })

    return units
  }

  /* eslint-disable no-magic-numbers */ // No magic numbers disabled
  /**
   *
   * @param prefix
   * @return {number | null}
   */
  convertPrefix(prefix: IfcSIPrefix): number | null {
     
    switch (prefix) {
      case IfcSIPrefix.EXA:
        return 1e18
      case IfcSIPrefix.PETA:
        return 1e15
      case IfcSIPrefix.TERA:
        return 1e12
      case IfcSIPrefix.GIGA:
        return 1e9
      case IfcSIPrefix.MEGA:
        return 1e6
      case IfcSIPrefix.KILO:
        return 1e3
      case IfcSIPrefix.HECTO:
        return 1e2
      case IfcSIPrefix.DECA:
        return 1e1
      case IfcSIPrefix.DECI:
        return 1e-1
      case IfcSIPrefix.CENTI:
        return 1e-2
      case IfcSIPrefix.MILLI:
        return 1e-3
      case IfcSIPrefix.MICRO:
        return 1e-6
      case IfcSIPrefix.NANO:
        return 1e-9
      case IfcSIPrefix.PICO:
        return 1e-12
      case IfcSIPrefix.FEMTO:
        return 1e-15
      case IfcSIPrefix.ATTO:
        return 1e-18
      default:
        return null
    }

  }
  /* eslint-enable no-magic-numbers */ // No magic numbers disabled

  /**
   *
   * @param outputFilePath
   * @param geometry
   */
  dumpGeometry(outputFilePath:string, geometry:GeometryObject) {
    // Construct the full OBJ content
    /* if (Environment.environmentType === EnvironmentType.NODE) {
       const objContent = this.conwayModel.toObj(geometry)

      // Write to the output file
       fs.writeFileSync(outputFilePath, objContent, 'utf8')
    } */
  }


  // Guards prepareExtractionMaps_ so the demand path and the whole-model
  // walk can both trigger it without duplicating work. Set when the LAST
  // sweep has run, not the first — see extractionPrepCursor_.
  private extractionMapsPrepared_ = false

  // The prep's sweeps and how many have run. Shared by the synchronous
  // prep and prepareDemandExtractionAsync (conway#748), so whichever entry
  // point arrives runs only the sweeps still outstanding. Advanced only
  // after a sweep returns; a sweep that throws latches
  // extractionPrepFailure_ instead (see runExtractionPrepStep_).
  private prepSteps_?: ( () => void )[]
  private extractionPrepCursor_ = 0
  private extractionPrepFailure_?: { error: unknown }

  // extractLinearScalingFactor has run (prepareUnits). Separate from the
  // maps flag because a deferred open reads the units at open and the
  // sweeps later.
  private unitsPrepared_ = false

  // ensureResidentForDemandPrep has paged and pinned the prep records, so a
  // synchronous prep on a windowed source can read them. See the guard in
  // prepareExtractionMaps_.
  private demandPrepResidencyEnsured_ = false

  /* Relationship records paged and scanned at once by
   * ensureAggregateTargetLocalIDs. Each is a single small row, and the scan
   * runs inside the wave, so this bounds what has to be resident
   * simultaneously rather than what is read in total. */
  // eslint-disable-next-line no-magic-numbers
  private static readonly AGGREGATE_TARGET_WAVE_SIZE_ = 512

  /* Related PRODUCTS paged and held at once by AggregateExtractPager.
   * Sized to the demand pump's batch, so the aggregates pass pins about
   * what the per-product pass pins for one batch rather than what a whole
   * relationship needs — the pump passes its own budget and this is only
   * the default. */
  private static readonly AGGREGATE_PREFETCH_WAVE_SIZE_ = 8

  // Lazy cache for aggregateTargetLocalIDs().
  private aggregateTargetLocalIDs_?: Set<number>

  /* Per-relationship product counts, filled ONLY by the paged walk and
   * handed to the demand pump once — see takeAggregateRelatedProductCounts.
   * Keyed by relationship localID rather than being an array, because the
   * pump's worklist is filtered by shard and so is not this walk's
   * ordering. */
  private pagedAggregateProductCounts_?: Map<number, number>

  /* Whether the cached set came from the PAGED walk. A windowed source can
   * cache an incomplete set from the sync walk (that is the defect
   * ensureAggregateTargetLocalIDs fixes), and the cache is for the model's
   * life — so the paged walk recomputes over a sync-built set rather than
   * trusting whichever caller happened to arrive first. Ordering that
   * decides correctness and is invisible when it breaks is not worth
   * relying on. */
  private aggregateTargetsPaged_ = false

  /**
   * Local IDs of every IfcProduct that is a RelatedObject of any
   * IfcRelAggregates — the exact set the rel-aggregates pass
   * ({@link extractRelAggregateGeometry}) re-extracts with the relating
   * object's master rel-voids.
   *
   * Both product walks SKIP these in their first pass and extract them
   * only in the aggregates pass, for two invariants consumers rely on:
   *   1. one scene instance per placement (the first-pass node plus the
   *      re-extraction node used to coincide exactly — a duplicate draw
   *      that z-fights), and
   *   2. a part's canonical mesh content is never REPLACED after its
   *      instances were already emitted — incremental consumers copy
   *      content at delivery time, so a first-pass emission served the
   *      uncut (or empty) content and the later replacement never
   *      reached the screen (the ILNA missing-facades class).
   *
   * @return {Set<number>} product localIDs deferred to the aggregates
   * pass; empty for models without IfcRelAggregates.
   */
  public aggregateTargetLocalIDs(): Set<number> {

    if ( this.aggregateTargetLocalIDs_ !== void 0 ) {
      return this.aggregateTargetLocalIDs_
    }

    const targets = new Set<number>()

    // No counts collected here, deliberately (conway#569 review). This walk
    // also serves the WHOLE-MODEL extraction, which never consumes them, and
    // a cache kept for the model's life is retention that path would pay for
    // nothing. A resident demand pump derives its counts at worklist-adopt
    // time instead — see IfcApiProxyIfc.adoptAggregateStepPrefix_ — where
    // reading a record costs no paging. Both pumps get them from
    // aggregateRelatedProductCount, never from this scan's typeID test,
    // which classifies differently from the pass in both directions.
    for ( const relAggregate of this.model.types( IfcRelAggregates ) ) {
      this.addAggregateTargets_( relAggregate, targets )
    }

    this.aggregateTargetLocalIDs_ = targets

    return targets
  }


  /**
   * The per-relationship product counts the PAGED walk collected, handed
   * over and dropped in one call.
   *
   * Counts are how many products the aggregates pass will extract for a
   * relationship — the size of the unit of work
   * {@link extractRelAggregateGeometryIncremental} steps through — which the
   * demand pump needs to report progress in products rather than in
   * relationships (conway#565: SKYLARK250 puts ~1,960 products under one
   * relationship, so a relationship-counted bar sat at 1/2 for the whole
   * load).
   *
   * **Collected only on the windowed walk, and only because that is the one
   * place it is free.** {@link ensureAggregateTargetLocalIDs} already pages
   * and scans every `IfcRelAggregates` record, so the count is the number it
   * was discarding. A resident model has no such moment worth capturing —
   * it can read the same records at adopt time for nothing — so the sync
   * walk collects nothing at all and the whole-model extraction, which
   * shares that walk, retains nothing.
   *
   * **Handed over rather than cached** (conway#569 review). The prefix the
   * pump builds from these is itself the durable structure; keeping a second
   * copy for the model's life is retention with no reader. Measured on an
   * adverse model — 50,000 relationships over 100,000 products, the shape
   * where relationship count approaches product count — the map holds
   * 1.75 MB at 36.7 bytes per relationship. Not fatal beside the 16.4 MB
   * the target Set from the same walk retains, but it is avoidable, and
   * `setGeometryShard` refuses to run once a worklist exists so the prefix
   * is built exactly once and there is nothing to hand it to twice.
   *
   * **The same number the resident pump derives for itself**, from the same
   * call: {@link aggregateRelatedProductCount}. Approximate in one
   * direction only — a `RelatedObjects` list that needs the generated
   * getter counts 0 — and the pump's own drain condition, not this number,
   * decides when the pass is finished.
   *
   * @return {Map<number, number> | undefined} Counts keyed by relationship
   * localID, or undefined where no paged walk ran. The caller owns it.
   */
  public takeAggregateRelatedProductCounts(): Map<number, number> | undefined {

    const counts = this.pagedAggregateProductCounts_

    this.pagedAggregateProductCounts_ = undefined

    return counts
  }


  /**
   * Windowed twin of {@link aggregateTargetLocalIDs}: page each
   * relationship record before scanning it, so the set is COMPLETE rather
   * than whatever this instance's LRU happened to still hold.
   *
   * **This is a correctness fix, not a prefetch.** The sync walk reads each
   * `IfcRelAggregates` record's bytes, and on a windowed source those pages
   * are routinely gone by the first pump — the parse walked past them
   * hundreds of megabytes ago. The per-record catch then swallows the
   * non-resident read, the incomplete set is **cached for the model's
   * life**, and every child it failed to record stays in the per-product
   * worklist *as well as* in the aggregates pass. That product is then
   * emitted twice: once with the uncut/placeholder content the deferral
   * exists to suppress, and again from the aggregates pass. Measured on
   * `aggregate_master_voids.ifc` behind 512-byte windows: 0 targets against
   * a resident open's 1, and 3 demand products against 2.
   *
   * Paged in bounded waves, and the scan happens INSIDE each wave rather
   * than after all of them: a model with many assemblies would otherwise
   * need every relationship record resident at once, which is the residency
   * ceiling this is supposed to respect.
   *
   * A non-resident read still throws from here — after this has paged the
   * record, that is a defect in the paging, not a property of the file.
   *
   * @param waveSize Relationship records paged and scanned at once.
   * @return {Promise<Set<number>>} The same set the sync twin caches.
   */
  public async ensureAggregateTargetLocalIDs(
      waveSize: number = IfcGeometryExtraction.AGGREGATE_TARGET_WAVE_SIZE_ ): Promise< Set<number> > {

    if ( !this.model.isSourceExternal ) {
      return this.aggregateTargetLocalIDs()
    }

    if ( this.aggregateTargetsPaged_ ) {
      return this.aggregateTargetLocalIDs_!
    }

    const targets = new Set<number>()
    const counts = new Map< number, number >()
    const wave = Math.max( 1, Math.floor( waveSize ) )

    let pending: IfcRelAggregates[] = []

    const drain = async () => {

      const pinned = new Set<number>()

      try {

        for ( const relAggregate of pending ) {
          pinned.add( relAggregate.localID )
          this.model.pinByLocalID( relAggregate.localID )
        }

        await Promise.all( [ ...pinned ].map(
            ( localID ) => this.model.ensureResidentByLocalID( localID ) ) )

        for ( const relAggregate of pending ) {

          this.addAggregateTargets_( relAggregate, targets, true )

          // Counted separately from the scan above even though #568 has
          // since put both on relatedProductByExpressID_: `targets` is a
          // Set over the whole model, so a product under two relationships
          // collapses there while costing the pass a step in each. Free
          // here — this record is resident and pinned for the wave, and
          // classifying its entries reads columns rather than source bytes
          // (conway#569 review).
          counts.set(
              relAggregate.localID,
              this.aggregateRelatedProductCount( relAggregate ) )
        }

      } finally {
        this.model.releaseSourceViews( pinned )
        this.model.unpinLocalIDs( pinned )
        pending = []
      }
    }

    for ( const relAggregate of this.model.types( IfcRelAggregates ) ) {

      pending.push( relAggregate )

      if ( pending.length >= wave ) {
        await drain()
      }
    }

    if ( pending.length > 0 ) {
      await drain()
    }

    this.aggregateTargetLocalIDs_ = targets
    this.pagedAggregateProductCounts_ = counts
    this.aggregateTargetsPaged_ = true

    return targets
  }


  /**
   * Record one relationship's product children.
   *
   * Shared by the sync and paged walks so there is a single definition of
   * what an aggregate target is. Reads only this relationship's own record:
   * the entries are scanned as `#N` references off the record's own bytes,
   * never through `relAggregate.RelatedObjects` — that generated getter
   * memoizes the materialised array onto the relationship, which is the
   * 2.7 GB retention of conway#549 §4.1 and, on a windowed source, pages
   * most of the file during demand prep.
   *
   * Classification goes through {@link relatedProductByExpressID_}, the
   * same call the aggregates pass makes, so deferral and extraction cannot
   * disagree about which entries are products. The typeID column cannot
   * answer this: a STEP complex instance is recorded under type 0
   * (`EXTERNALMAPPINGCONTAINER`) while `getTypedElementByExpressID` finds
   * the `IfcProduct` among its `multiMapping` variants, so a column test
   * left a complex product out of the target set and both passes then
   * extracted it — one product, two scene instances (conway#566 left this
   * one in place deliberately; it is milder than the paging divergence
   * that PR fixed, because it costs a duplicate extraction rather than a
   * non-resident read).
   *
   * Materialising to classify costs no source bytes and no residency:
   * `getTypedElementByExpressID` builds its descriptor from the columns
   * (`makeDescriptor`) and the entity constructor has an empty body, so
   * nothing here can throw `StepBufferNotResidentError` on a windowed
   * source. What it does add is one cached descriptor per related object
   * — ~117 B (conway#549 §4.3) against a set the aggregates pass
   * materialises in full anyway, so ~233 KB on SKYLARK250's 1,992
   * children. It does NOT touch a child's closure: the B-rep subtree is
   * only reachable through the generated getters, which this never calls.
   *
   * A throw from the classification abandons the rest of the
   * relationship, which is what the pass does with the same entry — its
   * permissive catch drops the remaining products too. Recording targets
   * past that point would defer products the pass will never reach, i.e.
   * extract them in neither pass.
   *
   * Deliberately NOT the place the progress denominator is counted, even
   * though the entries pass through here for free and, since conway#568,
   * through the same classification: `targets` is a Set over the WHOLE
   * model, so a product reached through two relationships collapses into
   * one entry here while costing the pass a step in each. See
   * {@link aggregateRelatedProductCount}.
   *
   * @param relAggregate The relationship to scan.
   * @param targets Accumulator.
   * @param strictResidency When set, a non-resident read propagates instead
   * of being tolerated — for the paged walk, which has already made the
   * record resident and so can only reach that error through a defect.
   */
  private addAggregateTargets_(
      relAggregate: IfcRelAggregates,
      targets: Set<number>,
      strictResidency: boolean = false ): void {

    try {

      relAggregate.forEachReferenceInField(
          REL_AGGREGATES_RELATED_OFFSET,
          REL_AGGREGATES_RELATED_BASE,
          REL_AGGREGATES_RELATED_DEPTH,
          ( expressID ) => {

            if ( expressID === void 0 ) {
              return true
            }

            const relatedProduct = this.relatedProductByExpressID_( expressID )

            if ( relatedProduct !== void 0 ) {
              targets.add( relatedProduct.localID )
            }

            return true
          } )
    } catch ( error ) {

      if ( strictResidency && error instanceof StepBufferNotResidentError ) {
        throw error
      }

      // A failed store read is never a malformed row (StepSourceReadError,
      // conway#786), strict or not.
      if ( error instanceof StepSourceReadError ) {
        throw error
      }

      // Malformed relationship rows are tolerated exactly like the
      // aggregates pass itself tolerates them (permissive catch) —
      // their targets simply stay in the first-pass walk.
    }
  }

  /**
   * One-time extraction setup shared by the whole-model walk and the
   * per-product demand path (Phase B2): linear scaling factor and the
   * cross-product maps (materials, material definitions, rel-voids, styled
   * items). Idempotent.
   *
   * Synchronous. A deferred compat open no longer runs this at open
   * (conway#748): the pumps run it before their first batch, and the async
   * pump runs it through {@link prepareDemandExtractionAsync}, which
   * yields between the sweeps. Both drive the same step list, so a sync
   * caller that arrives while the async prep is suspended between two
   * sweeps finishes the remaining sweeps itself rather than extracting
   * against half-built maps.
   */
  private prepareExtractionMaps_(): void {

    if ( this.extractionMapsPrepared_ ) {
      return
    }

    this.throwIfExtractionPrepFailed_()

    // A windowed source must have its prep records paged and pinned first,
    // or every sweep's field reads throw StepBufferNotResidentError and
    // handleMapPrepError_ swallows them in permissive mode: a model that
    // extracts with no materials, voids or colours and says nothing. Before
    // conway#748 every windowed deferred open ran the prep at open, after
    // ensureResidentForDemandPrep, so no later caller could reach this
    // unpaged. Now the prep waits for the first batch, and only the async
    // pump pages for it — so a synchronous route into extraction on such a
    // model has to fail here, loudly, rather than silently mis-extract.
    if ( this.model.isSourceExternal && !this.demandPrepResidencyEnsured_ ) {
      throw new Error(
          'extraction maps on a windowed source need their records paged ' +
          'first — call prepareDemandExtractionAsync (or ' +
          'ensureResidentForDemandPrep then prepareDemandExtraction)' )
    }

    const steps = this.extractionPrepSteps_()

    while ( this.extractionPrepCursor_ < steps.length ) {
      this.runExtractionPrepStep_( steps )
    }

    this.finishExtractionPrep_()
  }

  /**
   * Async twin of {@link prepareDemandExtraction} for the pump (conway#748):
   * pages and pins the prep records on a windowed source, then runs the
   * same sweeps as the synchronous prep with an event-loop yield between
   * each, so the ~0.3–0.4 s a large model's prep costs (sp-231MB) is several
   * tasks instead of one. Idempotent, and a no-op once prepared.
   *
   * The pins are held across the yields: the sweeps read the records they
   * pin, and a yield that released them would let the LRU evict a record
   * the next sweep reads. Nothing else can extract while this runs on the
   * proxy's pump — the pump lock serialises it — and a synchronous caller
   * that does arrive between sweeps finishes them itself (see
   * {@link prepareExtractionMaps_}).
   *
   * @return {Promise<void>} Resolves once the maps are complete.
   */
  public async prepareDemandExtractionAsync(): Promise<void> {

    if ( this.extractionMapsPrepared_ ) {
      return
    }

    this.throwIfExtractionPrepFailed_()

    const pins = await this.ensureResidentForDemandPrep()

    try {

      const steps = this.extractionPrepSteps_()

      while ( this.extractionPrepCursor_ < steps.length ) {

        this.runExtractionPrepStep_( steps )

        // After every sweep, the last included: the caller's next work —
        // the pump's first batch of extraction — would otherwise run in the
        // same task as the final sweep (measured on sp-231MB: the styled-item
        // sweep plus a 64-product batch made a 0.6 s block).
        await yieldToEventLoop()
      }

      this.finishExtractionPrep_()

    } finally {
      this.model.releaseSourceViews( pins )
      this.model.unpinLocalIDs( pins )
      // The pins are gone, so a later synchronous prep — reachable only if
      // a sweep threw — must not read as paged.
      this.demandPrepResidencyEnsured_ = false
    }
  }

  /**
   * True once the cross-product extraction maps are complete, through
   * either prep entry point. A lightweight (preview) prep also reports
   * true, as it always has: it is the whole prep that instance will get.
   *
   * @return {boolean} Whether extraction may run without preparing.
   */
  public get isDemandExtractionPrepared(): boolean {
    return this.extractionMapsPrepared_
  }

  /**
   * The prep, as an ordered list of sweeps both entry points walk with the
   * shared {@link extractionPrepCursor_}. Built once; the order is the
   * pre-conway#748 order, which matters: the type-material inheritance
   * must follow the direct association sweep, and nothing else here reads
   * another sweep's output.
   *
   * @return {(() => void)[]} The sweeps.
   */
  private extractionPrepSteps_(): ( () => void )[] {

    this.prepSteps_ ??= [
      () => this.prepareUnits(),
      () => this.populateRelMaterialsMap_(),
      () => this.populateMaterialDefinitionsMap(),
      () => this.populateRelVoidsMap(),
      () => this.populateStyledItemsMap(),
    ]

    return this.prepSteps_
  }

  /**
   * Run the sweep at the cursor, advancing past it only once it has
   * returned. A sweep that throws — strict mode rethrows a malformed
   * relationship from handleMapPrepError_ — latches the failure instead,
   * and every later prep call rethrows it ({@link throwIfExtractionPrepFailed_}).
   * Neither skipping the sweep nor re-running it is safe: skipping leaves
   * its map incomplete under a prepared flag, and a re-run appends to maps
   * the partial run already wrote (populateRelVoidsMap pushes) (codex on
   * conway#751).
   *
   * @param steps The step list.
   */
  private runExtractionPrepStep_( steps: ( () => void )[] ): void {

    try {
      steps[ this.extractionPrepCursor_ ]()
    } catch ( ex ) {
      this.extractionPrepFailure_ = { error: ex }
      throw ex
    }

    ++this.extractionPrepCursor_
  }

  /** Rethrow a latched prep failure — see {@link runExtractionPrepStep_}. */
  private throwIfExtractionPrepFailed_(): void {

    if ( this.extractionPrepFailure_ !== void 0 ) {
      throw this.extractionPrepFailure_.error
    }
  }

  /** Mark the maps complete and drop the step list. */
  private finishExtractionPrep_(): void {
    this.extractionMapsPrepared_ = true
    this.prepSteps_ = void 0
  }

  /**
   * The units half of the prep, alone: the project's linear scaling factor
   * (and its name). Exactly once per extraction — extractLinearScalingFactor
   * multiplies into the factor, so a second call would square the unit
   * prefix — which is what lets a deferred open read the real factor at
   * open (the proxy's linearScalingFactor, the spatial imposters' frame)
   * while the expensive sweeps wait for the first geometry batch
   * (conway#748). On a windowed source the caller pages the project's
   * closure first ({@link ensureResidentForUnits}).
   */
  public prepareUnits(): void {

    if ( this.unitsPrepared_ ) {
      return
    }

    this.unitsPrepared_ = true
    this.extractLinearScalingFactor()
  }

  /**
   * IfcRelAssociatesMaterial → relMaterialsMap, then the type-level
   * materials pushed down onto occurrences ({@link inheritTypeMaterials_}).
   * One step, because the inheritance must run strictly after the whole
   * direct sweep.
   */
  private populateRelMaterialsMap_(): void {

    // populate relMaterialsMap
    const relAssociatesMaterials = this.model.types(IfcRelAssociatesMaterial)
    const productTypes = new Set< number >( IfcProduct.query )
    const typeObjectTypes = new Set< number >( IfcTypeObject.query )

    // Material associations whose related object is a TYPE object
    // (IfcDoorType, IfcWindowType, ...) instead of an occurrence. The
    // product filter below drops those — correctly, since a type object is
    // an IfcTypeObject and not an IfcProduct, so it has no geometry of its
    // own to colour — but the occurrences it defines still inherit its
    // material. They are collected here keyed by the TYPE's local ID and
    // pushed down onto occurrences by inheritTypeMaterials_ once the whole
    // sweep has run; see that method for the precedence rule.
    const typeMaterialsMap = new Map< number, number >()

    for (const relAssociateMaterial of relAssociatesMaterials) {
      try {
        // Read RelatingMaterial INSIDE the guard: a malformed material
        // reference (e.g. a value where an entity ref is expected) throws
        // "Value in STEP was incorrectly typed", and pulling this read above
        // the try let one bad relationship abort the whole model's extraction
        // instead of being tolerated like every other malformed relationship
        // here. The rel-aggregates loop below already reads its RelatingObject
        // inside its own try for exactly this reason.
        const relatingMaterial = relAssociateMaterial.RelatingMaterial
        const materialLocalID = relatingMaterial.localID
        relAssociateMaterial.forEachReferenceInField(
            REL_ASSOCIATES_RELATED_OFFSET,
            REL_ASSOCIATES_RELATED_BASE,
            REL_ASSOCIATES_RELATED_DEPTH,
            ( expressID ) => {

              if ( expressID === void 0 ) {
                return true
              }

              const relatedLocalID = this.model.resolveExpressID( expressID )

              if ( relatedLocalID === void 0 ) {
                return true
              }

              const typeID = this.model.typeIDOf( relatedLocalID )

              if ( typeID !== void 0 && typeObjectTypes.has( typeID ) ) {
                typeMaterialsMap.set( relatedLocalID, materialLocalID )
                return true
              }

              if ( this.isMaterialTargetProductType_( typeID, productTypes ) ) {
                this.materials.relMaterialsMap.set( relatedLocalID, materialLocalID )
              }

              return true
            } )
      } catch (ex) {
        // Reference the relationship record, not RelatingMaterial: the
        // latter may be exactly what threw and would be undefined here.
        this.handleMapPrepError_(
            'IfcRelAssociatesMaterial', relAssociateMaterial.expressID, ex)
      }
    }

    // Fill occurrences that got no direct association from their type's,
    // strictly after the sweep above so direct entries always win.
    this.inheritTypeMaterials_( typeMaterialsMap, productTypes )

  }

  /**
   * Is a related object of an IfcRelAssociatesMaterial one whose geometry
   * that material may colour?
   *
   * Openings and spaces are excluded: they do carry material associations
   * in real files, but they are subtractive/void volumes rather than
   * things the scene shows. Shared by the direct-association sweep and the
   * type-inheritance pass so the two cannot drift apart on which products
   * count — an occurrence excluded here must stay excluded when the same
   * material arrives via its type.
   *
   * Takes the type ID rather than the local ID because both callers have
   * already resolved it for their own dispatch.
   *
   * @param typeID The related object's entity type ID, or undefined when
   * the model has no type for it.
   * @param productTypes The IfcProduct type-ID set, hoisted by the caller.
   * @return {boolean} True when a material association on this object
   * should reach relMaterialsMap.
   */
  private isMaterialTargetProductType_(
      typeID: number | undefined,
      productTypes: ReadonlySet< number > ): boolean {

    if ( typeID === void 0 ||
        typeID === EntityTypesIfc.IFCOPENINGELEMENT ||
        typeID === EntityTypesIfc.IFCSPACE ||
        typeID === EntityTypesIfc.IFCOPENINGSTANDARDCASE ) {
      return false
    }

    return productTypes.has( typeID )
  }

  /**
   * Push type-level material associations down onto the occurrences that
   * IfcRelDefinesByType binds to those types.
   *
   * A material may be associated with an occurrence (IfcDoor) or with its
   * type (IfcDoorType); an occurrence without one of its own takes the
   * type's. Precedence is the load-bearing rule: an occurrence-level
   * IfcRelAssociatesMaterial ALWAYS overrides the type-level one (IFC4
   * "Object Typing" — a type's assignments are defaults the occurrence may
   * override), so this pass only ever fills a hole and never overwrites an
   * entry the direct sweep wrote. Running it strictly after the WHOLE
   * IfcRelAssociatesMaterial sweep is what makes that order-independent: a
   * direct association written later in the file than its type's still
   * wins, which a fill interleaved with the sweep could not guarantee.
   *
   * Without this, an occurrence whose material lives only on its type
   * resolves no material at all and renders untinted — 272 of 5,351 scene
   * placements on the Renga convenience-store model
   * (bldrs-ai/test-models-private#61), all of them windows, doors, light
   * fixtures and railings whose IfcRelAssociatesMaterial names the
   * Type entity rather than the occurrence.
   *
   * @param typeMaterialsMap Material local ID per TYPE object local ID,
   * collected by the direct sweep.
   * @param productTypes The IfcProduct type-ID set, hoisted by the caller.
   */
  private inheritTypeMaterials_(
      typeMaterialsMap: ReadonlyMap< number, number >,
      productTypes: ReadonlySet< number > ): void {

    if ( typeMaterialsMap.size === 0 ) {
      // No type carries a material, so no IfcRelDefinesByType in this model
      // can contribute one. Skip the sweep rather than walk (and, on a
      // windowed source, page in) every type relationship for nothing.
      return
    }

    const relMaterialsMap = this.materials.relMaterialsMap

    for ( const relDefinesByType of this.model.types( IfcRelDefinesByType ) ) {

      try {
        // RelatingType as a bare local ID: hydrating the type object would
        // pin its record on a windowed source for no gain, since
        // typeMaterialsMap is keyed by local ID. Same reason the related
        // objects go through forEachReferenceInField below.
        const typeLocalID = relDefinesByType.extractReferenceLocalID(
            REL_DEFINES_BY_TYPE_RELATING_OFFSET,
            REL_DEFINES_BY_TYPE_RELATING_BASE,
            REL_DEFINES_BY_TYPE_RELATING_DEPTH,
            false )

        if ( typeLocalID === null ) {
          continue
        }

        const materialLocalID = typeMaterialsMap.get( typeLocalID )

        if ( materialLocalID === void 0 ) {
          continue
        }

        relDefinesByType.forEachReferenceInField(
            REL_DEFINES_BY_TYPE_RELATED_OFFSET,
            REL_DEFINES_BY_TYPE_RELATED_BASE,
            REL_DEFINES_BY_TYPE_RELATED_DEPTH,
            ( expressID ) => {

              if ( expressID === void 0 ) {
                return true
              }

              const productLocalID = this.model.resolveExpressID( expressID )

              if ( productLocalID === void 0 ||
                  relMaterialsMap.has( productLocalID ) ) {
                // Occupied entry: the occurrence declared its own material
                // and that wins over the type's.
                return true
              }

              if ( this.isMaterialTargetProductType_(
                  this.model.typeIDOf( productLocalID ), productTypes ) ) {
                relMaterialsMap.set( productLocalID, materialLocalID )
              }

              return true
            } )
      } catch ( ex ) {
        this.handleMapPrepError_(
            'IfcRelDefinesByType', relDefinesByType.expressID, ex )
      }
    }
  }

  /**
   * Prepare for per-product demand extraction (Phase B2) without running the
   * whole-model walk: populates the shared extraction maps so
   * {@link extractProductGeometryByLocalID} can extract any single product.
   * Idempotent; the whole-model walk shares the same preparation.
   *
   * @param lightweightPreview Preview-only preparation (parse-time
   * preview generations): skips the relationship sweeps
   * (rel-materials, rel-voids) whose entity materialization dominates
   * preparation cost on large models — extracted products then miss
   * openings and rel-bound materials, which preview consumers accept
   * by contract. Styled-item and material-definition maps are kept
   * (colors), as is the linear scaling factor.
   */
  public prepareDemandExtraction( lightweightPreview: boolean = false ): void {

    if ( lightweightPreview && !this.extractionMapsPrepared_ ) {
      this.extractionMapsPrepared_ = true
      this.prepareUnits()
      this.populateMaterialDefinitionsMap()
      this.populateStyledItemsMap()
      return
    }

    this.prepareExtractionMaps_()
  }

  /**
   * Free the rel-void results that later products' results replaced in the
   * store (see {@link applyRelVoidToRepresentation}). Nothing in the store
   * references them any more, so this is the only place a queued one is
   * freed. (The whole-model walk with no scene listener attached frees
   * them at the replacement instead and never queues one, conway#827.)
   *
   * Pump consumers: called where residency eviction runs, after the
   * embedder has copied out the meshes it was handed — at the head of each
   * web-ifc proxy pump batch, after a whole-model ask, and at the end of
   * the whole-model walk.
   *
   * Scene listeners are not re-notified when a mesh is replaced, and one
   * may have cached a heap view of the replaced result (see
   * IfcSceneBuilder.addSceneListener). So while any geometry listener is
   * attached nothing is freed and the queue is kept — the leak this PR
   * otherwise removes — unless `force` says the caller is freeing the
   * model's geometry anyway (ReleaseModelGeometry, which frees the stored
   * meshes a listener may be viewing too).
   *
   * @param force Free even while scene listeners are attached.
   */
  public releaseReplacedGeometry( force: boolean = false ): void {

    const replaced = this.replacedRelVoidResults_

    if ( replaced.length === 0 ) {
      return
    }

    if ( !force && this.hasGeometryListeners_() ) {
      return
    }

    this.replacedRelVoidResults_ = []

    for ( const geometry of replaced ) {
      geometry.delete()
    }
  }

  /**
   * @return {boolean} Whether a geometry listener is attached to the scene
   * or the void scene — one may hold a replaced rel-void result.
   */
  private hasGeometryListeners_(): boolean {
    return this.scene.hasGeometryListeners || this.voidScene.hasGeometryListeners
  }

  /**
   * Run geometry work under bounded entity memoization (conway#821/#824):
   * a StepModelBase.beginBoundedMemoization scope for the length of `unit`,
   * so the geometry budget is set unless one already is, and when the last
   * open scope closes — a throw included — what was memoized is released
   * and the budget restored. Product boundaries inside it release as they do
   * in the whole-model walk ({@link extractProductGeometry}).
   *
   * The whole-model walk sets the budget itself, for the whole walk. This
   * is for the per-product demand path, which had none: the web-ifc
   * proxy's batch pumps (what Share's IFC loads run) wrap each call in it,
   * and {@link extractProductGeometryByLocalID} wraps itself for any other
   * caller. Scoped to one call so nothing holds the budget between calls:
   * a pump abandoned between batches leaves nothing set.
   *
   * The scope has to cover reading the product entity itself, not just its
   * extraction: an entity memoized outside it keeps its decoded fields, and
   * through them the product's whole representation graph, for the
   * model's life, whatever the memos inside it released.
   *
   * Releasing never changes what is extracted: entity identity is not
   * guaranteed across reads (StepModelBase.elementMemoization), and the
   * extraction keys its caches by local ID.
   *
   * @param unit The work.
   * @return {T} What `unit` returned.
   */
  public withBoundedMemoization< T >( unit: () => T ): T {

    return this.model.withBoundedMemoization( unit )
  }

  /**
   * Async twin of {@link withBoundedMemoization}, for a pump call that
   * awaits paging between its synchronous extraction blocks. The budget is
   * held across those awaits; memos anything else takes meanwhile are
   * released with the rest, which is always correct.
   *
   * @param unit The work.
   * @return {Promise<T>} What `unit` resolved to.
   */
  public async withBoundedMemoizationAsync< T >( unit: () => Promise< T > ): Promise< T > {

    return this.model.withBoundedMemoizationAsync( unit )
  }

  /**
   * Extract one product's geometry into the scene by local ID — the demand
   * path's entry (Phase B2). Requires {@link prepareDemandExtraction} (or a
   * prior whole-model walk) so the shared maps exist.
   *
   * Note: this extracts a single product with its OWN voids. Products that
   * are targets of IfcRelAggregates whose relating object carries rel-voids
   * additionally need the whole-model walk's second pass
   * ({@link extractRelAggregatesGeometry}) — the demand pump runs it once
   * after the last product batch so pumped extractions converge to the
   * classic walk exactly.
   *
   * @param localID The product's local ID.
   * @return {boolean} True if the local ID was an IfcProduct and was
   * extracted; false if it wasn't a product.
   */
  public extractProductGeometryByLocalID( localID: number ): boolean {

    this.prepareExtractionMaps_()

    // The product read included — see withBoundedMemoization.
    return this.withBoundedMemoization( () => {

      const element = this.model.getElementByLocalID( localID )

      if ( !( element instanceof IfcProduct ) ) {
        return false
      }

      this.extractProductGeometry( element )

      return true
    } )
  }

  /**
   * Page in and pin the project's closure — what {@link prepareUnits} reads
   * (IfcProject → IfcUnitAssignment → its units) — on a windowed source.
   * A small tree, which is why a deferred store-backed open can afford it
   * at open while the full prep residency waits for the first batch
   * (conway#748). A no-op returning an empty set on a resident source.
   *
   * @return {Promise<Set<number>>} The pinned local IDs — caller must
   * {@link StepModelBase.unpinLocalIDs} once the units are read. On a
   * rejection nothing stays pinned (see {@link pinForPrep_}).
   */
  public async ensureResidentForUnits(): Promise< Set< number > > {
    return await this.pinForPrep_( ( pinned ) => this.pageForUnits_( pinned ) )
  }

  /**
   * Run a paging walk into a fresh pin set, releasing everything it pinned
   * if the walk rejects (a store read failing partway). Without this the
   * partial set never reaches the caller — the walk's own `await` is what
   * threw, before any caller's `finally` exists — so its holds stay pinned
   * for the model's life, immune to LRU eviction, and a retry pins a
   * second set on top (codex on conway#751). Each local ID in the set
   * carries exactly one hold: the closure walk claims-then-pins, and the
   * relationship loops pin only after a successful page.
   *
   * @param walk Pages and pins into the set it is given.
   * @return {Promise<Set<number>>} The pinned set, on success.
   */
  private async pinForPrep_(
      walk: ( pinned: Set< number > ) => Promise< void > ): Promise< Set< number > > {

    const pinned = new Set< number >()

    try {
      await walk( pinned )
    } catch ( ex ) {
      this.model.releaseSourceViews( pinned )
      this.model.unpinLocalIDs( pinned )
      throw ex
    }

    return pinned
  }

  /**
   * The walk behind {@link ensureResidentForUnits}.
   *
   * @param pinned Set to add the pinned local IDs to.
   */
  private async pageForUnits_( pinned: Set< number > ): Promise< void > {

    if ( !this.model.isSourceExternal ) {
      return
    }

    for ( const expressID of this.model.expressIDsOfTypes( IfcProject ) ) {
      await this.model.ensureResidentClosureByExpressID( expressID, void 0, pinned )
    }
  }

  /**
   * Page in every record {@link prepareDemandExtraction} will read, so
   * the relationship sweeps succeed on a windowed source. Call before
   * the first prepare on a model whose source is external.
   *
   * Pins the prep-type records themselves (and a 1-hop of product /
   * material records the relationship getters hydrate). Does **not**
   * BFS-pin styled-item Item closures — those are facesets, and
   * walking them here pulled most of the file into the windowed LRU
   * before the first product extract.
   *
   * @return {Promise<Set<number>>} Pinned local IDs — caller must
   * {@link StepModelBase.unpinLocalIDs} after prepare/extract. On a
   * rejection nothing stays pinned (see {@link pinForPrep_}).
   */
  public async ensureResidentForDemandPrep(): Promise< Set< number > > {
    return await this.pinForPrep_( ( pinned ) => this.pageForDemandPrep_( pinned ) )
  }

  /**
   * The walk behind {@link ensureResidentForDemandPrep}.
   *
   * @param pinned Set to add the pinned local IDs to.
   */
  private async pageForDemandPrep_( pinned: Set< number > ): Promise< void > {

    await this.pageForUnits_( pinned )

    if ( !this.model.isSourceExternal ) {
      return
    }

    // Small trees: material-definition style stacks (the project's units
    // were paged above).
    for ( const expressID of
      this.model.expressIDsOfTypes( IfcMaterialDefinitionRepresentation ) ) {
      await this.model.ensureResidentClosureByExpressID( expressID, void 0, pinned )
    }

    // Every relationship prepareExtractionMaps_ sweeps has to be listed
    // here, or its field reads throw StepBufferNotResidentError on a
    // windowed source and handleMapPrepError_ swallows the throw in
    // permissive mode — a sweep that silently does nothing rather than a
    // loud failure. IfcRelDefinesByType is here for inheritTypeMaterials_;
    // it needs no entry in the 1-hop pass below because that pass exists
    // for relationship GETTERS, which hydrate their targets, and the
    // type-inheritance sweep reads only the relationship's own bytes
    // (extractReferenceLocalID / forEachReferenceInField) plus index
    // columns (codex finding on bldrs-ai/conway#704).
    const recordOnlyTypes = [
      IfcRelAssociatesMaterial,
      IfcRelDefinesByType,
      IfcRelVoidsElement,
      IfcStyledItem,
      IfcRelAggregates,
    ]

    for ( const type of recordOnlyTypes ) {

      for ( const expressID of this.model.expressIDsOfTypes( type ) ) {

        const localID = this.model.resolveExpressID( expressID )

        if ( localID === void 0 || pinned.has( localID ) ) {
          continue
        }

        await this.model.ensureResidentByLocalID( localID )
        this.model.pinByLocalID( localID )
        pinned.add( localID )
      }
    }

    // Relationship getters hydrate the related product / material
    // records (not their geometry). Pin that 1-hop so populate can
    // read `.localID` without a full closure walk.
    const oneHopTypes = [
      IfcRelAssociatesMaterial,
      IfcRelVoidsElement,
    ]

    for ( const type of oneHopTypes ) {

      for ( const expressID of this.model.expressIDsOfTypes( type ) ) {

        const localID = this.model.resolveExpressID( expressID )

        if ( localID === void 0 ) {
          continue
        }

        for ( const refExpressID of this.model.referencedExpressIDs( localID ) ) {

          const refLocalID = this.model.resolveExpressID( refExpressID )

          if ( refLocalID === void 0 || pinned.has( refLocalID ) ) {
            continue
          }

          await this.model.ensureResidentByLocalID( refLocalID )
          this.model.pinByLocalID( refLocalID )
          pinned.add( refLocalID )
        }
      }
    }

    // Only now, with every record the sweeps read paged and pinned. Set any
    // earlier and a synchronous prep landing in one of the awaits above
    // would pass prepareExtractionMaps_'s guard and sweep rows that are not
    // resident yet — the silent empty maps the guard exists to refuse
    // (codex on conway#751).
    this.demandPrepResidencyEnsured_ = true
  }

  /**
   * Page in the `#ref` closure a per-product extract will acquire,
   * including this product's voids, bound materials and styled items
   * (those are inverse — not written in the product record).
   *
   * @param localID The product's local ID.
   * @param seen Optional set to extend.
   * @param leafSpans Coalesced Faces[] pin ranges — caller unpins.
   * @return {Promise<Set<number>>} Pinned local IDs — caller must unpin
   * after extract.
   */
  public async ensureResidentForProductExtract(
      localID: number,
      seen?: Set< number >,
      leafSpans?: { address: number, length: number }[] ):
      Promise< Set< number > > {

    if ( !this.model.isSourceExternal ) {
      return seen ?? new Set< number >()
    }

    // Paging failures are contained to their product (conway#526).
    // `extractGeometryBatchAsync` prefetches a batch through one
    // Promise.all, so a rejection here used to escape the pump and
    // abort the entire load — a whole model lost to one unreadable
    // product. The extract that follows already tolerates a product it
    // cannot read (its own per-product catch logs and moves on), so
    // degrading to "this product is missing" is both the smaller
    // failure and the one the pipeline is already built for.
    //
    // Deliberately no retry: a second attempt sharing `seen` would
    // re-claim nothing and re-ensure nothing, and giving it a fresh set
    // would double-pin every record it re-walked — pins are refcounted
    // but the caller unpins once per unique ID, so the surplus would
    // hold those chunks resident for the model's life and grow the
    // window without bound.
    try {
      return await this.ensureResidentForProductExtractUnguarded_(
          localID, seen, leafSpans )
    } catch ( error ) {

      Logger.error(
          `Error paging product localID ${localID} for extract: ` +
          `${error instanceof Error ? error.message : String( error )}` )

      return seen ?? new Set< number >()
    }
  }

  /**
   * {@link ensureResidentForProductExtract} without the per-product
   * fault containment — split out so the guard cannot accidentally
   * swallow a failure raised by its own bookkeeping.
   *
   * @param localID The product's local ID.
   * @param seen Optional set to extend.
   * @param leafSpans Coalesced Faces[] pin ranges — caller unpins.
   * @return {Promise<Set<number>>} Pinned local IDs.
   */
  private async ensureResidentForProductExtractUnguarded_(
      localID: number,
      seen?: Set< number >,
      leafSpans?: { address: number, length: number }[] ):
      Promise< Set< number > > {

    const extra: number[] = []
    const voids = this.productToVoidGeometryMap.get( localID )

    if ( voids !== void 0 ) {
      extra.push( ...voids )
    }

    const material = this.materials.relMaterialsMap.get( localID )

    if ( material !== void 0 ) {
      extra.push( material )
    }

    // Facesets are visited but not scanned (Faces[] is a later span).
    // Face records are spanned, not visited — 78k pins / 15s otherwise.
    const isFace = ( id: number ): boolean => {

      const typeID = this.model.typeIDOf( id )

      return typeID === EntityTypesIfc.IFCINDEXEDPOLYGONALFACE ||
        typeID === EntityTypesIfc.IFCINDEXEDPOLYGONALFACEWITHVOIDS
    }

    const descend = ( id: number ): boolean => {

      const typeID = this.model.typeIDOf( id )

      return !isFace( id ) &&
        typeID !== EntityTypesIfc.IFCPOLYGONALFACESET &&
        typeID !== EntityTypesIfc.IFCTRIANGULATEDFACESET
    }

    // IDs THIS call claimed and awaited, as opposed to `visited`, which
    // is the caller's shared set when a batch prefetches concurrently.
    // Only the former may be read synchronously afterwards (conway#526).
    const claimed = new Set< number >()

    let visited: Set< number >

    try {

      visited =
        await this.model.ensureResidentClosureByLocalID(
            localID, extra, seen, descend, leafSpans, isFace, claimed )

    } catch ( error ) {

      // The walk claims and pins each record into the SHARED `seen` BEFORE
      // awaiting its residency — that is what makes overlapping walks pin
      // once — and it has no internal catch, so a store rejection leaves
      // those claims in `seen` and unwinds. The guard above then contains
      // the failure to this product and does not retry (conway#526), so no
      // sibling product will ever claim those records again: they fail
      // `seen.has(...)` in every later walk. pageStyleSeeds_ is the only
      // thing that pages their styled items and material definitions, so
      // skipping it here would silently strip colours from every OTHER
      // product sharing geometry with this one — no error, wrong render.
      //
      // Only when the set is shared. With no `seen` the claims are visible
      // to nobody, a later walk over this product re-claims and re-scans
      // them, and a recovery walk here would pin records through a set the
      // caller has no handle on to unpin.
      if ( seen !== void 0 ) {

        try {
          await this.pageStyleSeeds_(
              localID, claimed, seen, descend, isFace, leafSpans )
        } catch {
          // Best effort: the store is already failing for this product, and
          // the original rejection is the one worth surfacing.
        }
      }

      throw error
    }

    await this.pageStyleSeeds_(
        localID, claimed, visited, descend, isFace, leafSpans )

    await this.ensureResidentVisitedFacesetPayloads_( claimed, visited, leafSpans )

    return visited
  }

  /**
   * Page the styled-item and material-definition records seeded by
   * `claimed` — the records ONE closure walk actually paged — so the
   * synchronous extract that follows can read them.
   *
   * `claimed`, not the walk's returned set: the walk returns the CALLER'S
   * set, which the aggregate prefetch shares across every related product
   * of one IfcRelAggregates (see ensureResidentForAggregateExtract).
   * Scanning that per product is O(products x model), not O(product) — on
   * SKYLARK250 (1,992 products under two relationships, ~3,000 records of
   * closure each) it reaches ~6 M lookups on the last product and costs
   * minutes before the first mesh, inside one un-yielding await chain
   * (conway#561). Every record lands in exactly one walk's `claimed`, so
   * the union of seeds collected across the walks sharing a set is
   * unchanged; only the repetition goes. Same distinction conway#526 drew
   * for {@link ensureResidentVisitedFacesetPayloads_}.
   *
   * That "exactly one walk" holds only for walks that COMPLETE, which is
   * why the aborted path calls this too — see the catch in
   * {@link ensureResidentForProductExtractUnguarded_}.
   *
   * @param localID The product whose walk claimed these records.
   * @param claimed Records this walk paged.
   * @param seen The set the walk pinned through, extended by this one.
   * @param descend Closure-walk descent predicate.
   * @param isFace Closure-walk packed-leaf predicate.
   * @param leafSpans Optional out-array of coalesced pin ranges.
   * @return {Promise<void>} Resolves when the seeds are resident.
   */
  private async pageStyleSeeds_(
      localID: number,
      claimed: Set< number >,
      seen: Set< number >,
      descend: ( localID: number ) => boolean,
      isFace: ( localID: number ) => boolean,
      leafSpans?: { address: number, length: number }[] ): Promise< void > {

    const styleExtra: number[] = []

    for ( const claimedID of claimed ) {

      const styled = this.materials.styledItemMap.get( claimedID )

      if ( styled !== void 0 ) {
        styleExtra.push( styled )
      }

      const definition = this.materials.materialDefinitionsMap.get( claimedID )

      if ( definition !== void 0 ) {
        styleExtra.push( definition )
      }
    }

    if ( styleExtra.length === 0 ) {
      return
    }

    await this.model.ensureResidentClosureByLocalID(
        localID, styleExtra, seen, descend, leafSpans, isFace, claimed )
  }


  /**
   * Page a faceset's Coordinates record and its Faces[] run as one
   * or more tight address spans. The generic closure visits the
   * faceset but does not scan Faces[].
   *
   * **Iterates `claimed`, not `visited`, and re-ensures before the
   * scan** — both halves of conway#526. `referencedExpressIDs` is a
   * SYNCHRONOUS acquire of the faceset's own bytes, and when a batch
   * prefetches products concurrently through one shared `visited` set
   * (`extractGeometryBatchAsync`'s Promise.all over 8 products), the
   * closure walk skips any ID a sibling product already claimed. That
   * sibling has pinned the range but its read may still be in flight,
   * so scanning the shared set threw
   * `StepBufferNotResidentError: STEP source range [...] is not
   * resident` out of the prefetch and killed the whole load — a pin
   * reserves a chunk against eviction, it does not make it resident.
   * Iterating this call's own claims fixes that (and drops the
   * quadratic re-scan of every sibling's facesets); the `await` below
   * makes the guarantee local rather than inherited, since a resident
   * chunk costs only a microtask there.
   *
   * @param claimed Faceset local IDs this call claimed and awaited.
   * @param visited The (possibly shared) visited set — read for
   * Coordinates de-duplication and extended with the ones pinned here,
   * so the caller's unpin covers them.
   * @param leafSpans Coalesced Faces[] pin ranges — caller unpins.
   */
  private async ensureResidentVisitedFacesetPayloads_(
      claimed: Set< number >,
      visited: Set< number >,
      leafSpans?: { address: number, length: number }[] ): Promise< void > {

    for ( const localID of claimed ) {

      const typeID = this.model.typeIDOf( localID )

      if ( typeID !== EntityTypesIfc.IFCPOLYGONALFACESET &&
          typeID !== EntityTypesIfc.IFCTRIANGULATEDFACESET ) {
        continue
      }

      // Cheap when already resident (a Map hit and a microtask), and
      // the difference between a guarantee and an assumption when the
      // window has churned since this record was claimed.
      await this.model.ensureResidentByLocalID( localID )

      const refs = this.model.referencedExpressIDs( localID )

      if ( refs.length === 0 ) {
        continue
      }

      // First #ref is Coordinates (IfcTessellatedFaceSet). Pin it as a
      // normal record — one IfcCartesianPointList3D, no child #refs.
      const coordsLocalID = this.model.resolveExpressID( refs[ 0 ] )

      if ( coordsLocalID !== void 0 && !visited.has( coordsLocalID ) ) {

        visited.add( coordsLocalID )
        this.model.pinByLocalID( coordsLocalID )
        await this.model.ensureResidentByLocalID( coordsLocalID )
      }

      if ( refs.length < 2 ) {
        continue
      }

      const spans = this.model.spansOfExpressIDs( refs, 1 )

      for ( const span of spans ) {
        this.model.pinAddressRange( span.address, span.length )
        leafSpans?.push( span )
        await this.model.ensureResidentRange( span.address, span.length )
      }
    }
  }

  /**
   * Page in the records {@link extractRelAggregateGeometry} will
   * acquire: the relationship, the relating product (and its voids)
   * and every related product.
   *
   * The whole relationship at once, which is what a caller that extracts
   * it in one synchronous call needs. A caller that steps the
   * relationship (the demand pump, through
   * {@link extractRelAggregateGeometryIncremental}) wants
   * {@link beginAggregateExtract} instead: this one pins every related
   * product's closure simultaneously, which on an aggregate-structured
   * model is the whole file (conway#561 §5).
   *
   * @param relAggregate The relationship to prefetch.
   * @param leafSpans Coalesced Faces[] pin ranges — caller unpins.
   * @return {Promise<Set<number>>} Pinned local IDs — caller must unpin
   * after extract.
   */
  public async ensureResidentForAggregateExtract(
      relAggregate: IfcRelAggregates,
      leafSpans?: { address: number, length: number }[] ): Promise< Set< number > > {

    if ( !this.model.isSourceExternal ) {
      return new Set< number >()
    }

    const pinned = new Set< number >()

    await this.ensureResidentForAggregateBase( relAggregate, pinned, leafSpans )

    const products = this.relatedAggregateProductLocalIDs( relAggregate )

    if ( products === void 0 ) {

      await this.ensureResidentForRelatedObjectsByGetter(
          relAggregate, pinned, leafSpans )

      return pinned
    }

    await this.ensureResidentForAggregateProducts(
        products, 0, products.length, pinned, leafSpans )

    return pinned
  }

  /**
   * The part of an aggregate prefetch that has to be resident for the
   * WHOLE relationship: the relationship record itself and the relating
   * product's closure (its rel-voids become the master override every
   * related product is cut with).
   *
   * Only the RELATING object's record is paged ahead of the getter that
   * hydrates it, deliberately — not the relationship's whole 1-hop, which
   * is what this used to do. On a model whose products are all aggregate
   * targets the 1-hop is every related product's record, scattered the
   * length of the file, so pinning it pins essentially every chunk before
   * a single mesh exists: 384 MiB held against a 64 MiB window on
   * SKYLARK250 (conway#561 §5). The related records are paged by the
   * caller instead, per product or per wave.
   *
   * Seam for {@link AggregateExtractPager}, which lives in this module.
   *
   * @param relAggregate The relationship to prefetch.
   * @param pinned Set to extend — caller unpins.
   * @param leafSpans Coalesced Faces[] pin ranges — caller unpins.
   * @return {Promise<void>} Resolves when the base is resident.
   */
  public async ensureResidentForAggregateBase(
      relAggregate: IfcRelAggregates,
      pinned: Set< number >,
      leafSpans?: { address: number, length: number }[] ): Promise< void > {

    if ( !this.model.isSourceExternal ) {
      return
    }

    this.model.pinByLocalID( relAggregate.localID )
    pinned.add( relAggregate.localID )

    await this.model.ensureResidentByLocalID( relAggregate.localID )

    // Read straight off the relationship's record so the relating product
    // can be paged BEFORE the generated getter materialises it. Optional
    // reads null rather than throwing for a field that is neither a `#N`
    // reference nor an inline entity — the getter is then the thing that
    // decides such a field is malformed, exactly as it did before.
    const relatingLocalID = relAggregate.extractReferenceLocalID(
        REL_AGGREGATES_RELATING_OFFSET,
        REL_AGGREGATES_RELATING_BASE,
        REL_AGGREGATES_RELATING_DEPTH,
        true )

    // NOT into `pinned`: the closure walk skips what is already in the set
    // it is given, so seeding the relating object there would stop it
    // descending into that product's own geometry.
    if ( relatingLocalID !== null ) {
      this.model.pinByLocalID( relatingLocalID )
      await this.model.ensureResidentByLocalID( relatingLocalID )
    }

    try {

      const relating = relAggregate.RelatingObject

      if ( relating !== null && relating !== void 0 ) {
        await this.ensureResidentForProductExtract(
            relating.localID, pinned, leafSpans )
      }

    } catch ( error ) {

      // The `RelatingObject` getter throws when the field names a record
      // the schema cannot type there — a SketchUp Pro 2015 IFC4X3_RC2
      // export is the case in production (Sentry SHARE-1PA), and it threw
      // from here, out through beginAggregateExtract, out through
      // ExtractGeometryBatchAsync, and took the whole load with it. That is
      // what bldrs-ai/ops#28 forbids: a bad reference skips an entity, it
      // does not end a load (conway#708).
      //
      // Nothing is reported here, deliberately. This is a PREFETCH — there
      // is no relating record to page, and the relationship itself has not
      // been skipped yet. The pass that skips it,
      // extractRelAggregateGeometryIncremental, reads the same getter,
      // throws the same error into its own permissive catch and reports it
      // there, keyed on this relationship (see that catch). Reporting the
      // same skip twice would make the per-entry counts Share sizes a
      // defect by read double.
      //
      // Only the unresolved-reference family is absorbed. A
      // StepBufferNotResidentError or any other paging failure still
      // propagates: swallowing one would turn a residency bug into
      // geometry that silently goes missing.
      if ( !isUnresolvedReferenceError( error ) ) {
        throw error
      }

    } finally {

      if ( relatingLocalID !== null ) {
        this.model.unpinByLocalID( relatingLocalID )
      }
    }
  }

  /**
   * The local IDs one relationship's aggregates pass will actually extract:
   * its RelatedObjects that are `IfcProduct`s, in record order.
   *
   * The n-th entry is the product
   * {@link extractRelAggregateGeometryIncremental} extracts for its n-th
   * yield — that pass materialises every related object, extracts and
   * yields for the ones that are products, and walks past the rest. So a
   * prefetch keyed on this list is in exact lockstep with the stepper, and
   * a run of non-products between two products costs it nothing.
   *
   * **Non-products are dropped, not skipped-but-paged.** Deciding an entry
   * is not a product costs no source bytes: `getTypedElementByExpressID`
   * builds its descriptor from the columns, and only
   * {@link extractProductGeometry} — products only — reads a record. Swept
   * that exact path (materialise as `IfcObjectDefinition`, test
   * `instanceof IfcProduct`) over every record of SKYLARK250 (7,818,778),
   * SEESTRASSE (294,704) and the whole in-repo corpus behind a deliberately
   * exhausted 4 KiB x 4 window: 0 throws, 0 store bytes read. Paging a
   * non-product's closure is therefore work that serves nothing — and it is
   * unbounded work, because a wave that had to span a run of them would
   * page the whole run at once, `waveSize` notwithstanding (conway#566
   * review). An `IfcTypeObject` carrying `RepresentationMaps` measures
   * 1,607 records of closure on its own.
   *
   * Classification goes through {@link relatedProductByExpressID_}, the same
   * call the pass itself makes — one test rather than two that have to
   * agree. A typeID-column test does NOT agree: a STEP complex instance is
   * recorded as type 0 (`EXTERNALMAPPINGCONTAINER`) while the pass finds the
   * `IfcProduct` among its `multiMapping` variants, and the product would
   * then be extracted without ever being paged (conway#566 review).
   *
   * {@link aggregateTargetLocalIDs} classifies through the same call for
   * the same reason — a column test there left a complex product out of
   * the deferral set, so both passes extracted it. See
   * {@link addAggregateTargets_}.
   *
   * Seam for {@link AggregateExtractPager}, which lives in this module.
   *
   * @param relAggregate The relationship to read.
   * @return {number[] | undefined} The related products' local IDs, or
   * undefined when the list holds something only the generated getter can
   * resolve (see {@link relatedObjectExpressIDs_}).
   */
  public relatedAggregateProductLocalIDs( relAggregate: IfcRelAggregates ):
      number[] | undefined {

    const relatedExpressIDs = this.relatedObjectExpressIDs_( relAggregate )

    if ( relatedExpressIDs === void 0 ) {
      return void 0
    }

    const productLocalIDs: number[] = []

    for ( const relatedExpressID of relatedExpressIDs ) {

      let relatedProduct: IfcProduct | undefined

      try {
        relatedProduct = this.relatedProductByExpressID_( relatedExpressID )
      } catch {

        // The pass throws on this entry and abandons the relationship there
        // (permissively, or out through the pump), so nothing past it is
        // ever extracted and nothing past it needs paging. Stopping here
        // rather than skipping keeps the list exactly the prefix the pass
        // will reach.
        break
      }

      if ( relatedProduct !== void 0 ) {
        productLocalIDs.push( relatedProduct.localID )
      }
    }

    return productLocalIDs
  }


  /**
   * How many products the aggregates pass will actually extract from one
   * relationship — the size of the unit of work
   * {@link extractRelAggregateGeometryIncremental} steps through, and the
   * per-relationship term of the demand pumps' progress denominator
   * (conway#565).
   *
   * **Derived through the pass's own path** —
   * {@link relatedAggregateProductLocalIDs} and so
   * {@link relatedProductByExpressID_} — rather than counted off the
   * target scan, which has the same entries in hand for free.
   *
   * The boundary is why. An entry the classification throws on — a
   * reference that resolves to nothing, or to something that is not an
   * `IfcObjectDefinition` — ENDS the relationship: the pass's permissive
   * catch abandons every product after it. A count that skipped the bad
   * entry and kept going put work in the denominator that would never run,
   * and the bar then jumped the whole abandoned tail when the relationship
   * terminated (conway#569 review). On SKYLARK's shape — one relationship
   * over ~1,960 products — that jump is the entire bar.
   * {@link relatedAggregateProductLocalIDs} stops where the pass stops;
   * {@link addAggregateTargets_}, whose Set collapses a product shared by
   * two relationships, could not carry the number anyway.
   *
   * It is still only a PREDICTION of where the pass stops — see the
   * `TODO(conway#574)` in `IfcApiProxyIfc.demandProgress_`.
   *
   * Costs no source bytes beyond the relationship's own record:
   * `getTypedElementByExpressID` builds its descriptor from the columns
   * (conway#566 swept exactly this call over SKYLARK250's 7,818,778
   * records behind an exhausted window — 0 throws, 0 store bytes). That is
   * what lets the paged walk call it inside a wave, where only the
   * relationship record is resident, as well as the resident pump calling
   * it at worklist-adopt time.
   *
   * **0 for a `RelatedObjects` list only the generated getter can
   * resolve** — an inline entity, `$` or junk. Counting those exactly means
   * materialising the array both callers exist to avoid, and an under-count
   * only pauses the bar short of full: `remaining` is derived from the
   * cursors, never from this.
   *
   * @param relAggregate The relationship to cost.
   * @return {number} Related products the aggregates pass will extract.
   */
  public aggregateRelatedProductCount( relAggregate: IfcRelAggregates ): number {

    return this.relatedAggregateProductLocalIDs( relAggregate )?.length ?? 0
  }


  /**
   * Page the closures of a contiguous run of
   * {@link relatedAggregateProductLocalIDs} entries.
   *
   * Seam for {@link AggregateExtractPager}, which lives in this module.
   *
   * @param productLocalIDs The related products, in record order.
   * @param from First index to page.
   * @param to One past the last index to page.
   * @param pinned Set to extend — caller unpins.
   * @param leafSpans Coalesced Faces[] pin ranges — caller unpins.
   * @return {Promise<void>} Resolves when the run is resident.
   */
  public async ensureResidentForAggregateProducts(
      productLocalIDs: number[],
      from: number,
      to: number,
      pinned: Set< number >,
      leafSpans?: { address: number, length: number }[] ): Promise< void > {

    for ( let where = from; where < to; ++where ) {

      await this.ensureResidentForProductExtract(
          productLocalIDs[ where ], pinned, leafSpans )
    }
  }

  /**
   * Whole-relationship prefetch for a RelatedObjects list that
   * {@link relatedAggregateProductLocalIDs} could not read as references — an
   * inline entity, `$` or junk.
   *
   * Only the generated getter can resolve (or reject) such a list, and it
   * materialises the whole array at once, so there is no per-entry cursor
   * to page against: this path keeps the pre-#561 shape, whole 1-hop and
   * all, because it is the one case that genuinely cannot be paged
   * incrementally. It is also the path that needs the 1-hop pinned — the
   * getter reads every related record while it materialises them.
   *
   * Seam for {@link AggregateExtractPager}, which lives in this module.
   *
   * @param relAggregate The relationship to prefetch.
   * @param pinned Set to extend — caller unpins.
   * @param leafSpans Coalesced Faces[] pin ranges — caller unpins.
   * @return {Promise<void>} Resolves when the relationship is resident.
   */
  public async ensureResidentForRelatedObjectsByGetter(
      relAggregate: IfcRelAggregates,
      pinned: Set< number >,
      leafSpans?: { address: number, length: number }[] ): Promise< void > {

    const hop: number[] = []

    try {

      for ( const expressID of this.model.referencedExpressIDs(
          relAggregate.localID ) ) {

        const localID = this.model.resolveExpressID( expressID )

        if ( localID === void 0 || pinned.has( localID ) ) {
          continue
        }

        this.model.pinByLocalID( localID )
        hop.push( localID )
        await this.model.ensureResidentByLocalID( localID )
      }

      let related: typeof relAggregate.RelatedObjects

      try {
        related = relAggregate.RelatedObjects
      } catch ( error ) {

        if ( error instanceof StepBufferNotResidentError ) {
          throw error
        }

        // The getter fallback's half of the same split the raw scan makes
        // (see relatedObjectExpressIDs_), and reachable only through it:
        // this path exists BECAUSE the scan returned undefined, and a
        // malformed field is now one of the ways it does. There is nothing
        // to pin — the pass reads the same field, gets the same throw, and
        // abandons the relationship inside its permissive catch, extracting
        // nothing that would need to be resident.
        //
        // Letting it escape failed the whole load: this runs on the
        // deferred pump's paging path, so the first ExtractGeometryBatch-
        // Async rejected (conway#569 review).
        return
      }

      if ( related !== null && related !== void 0 ) {

        for ( const product of related ) {
          await this.ensureResidentForProductExtract(
              product.localID, pinned, leafSpans )
        }
      }
    } finally {

      for ( const localID of hop ) {
        this.model.unpinByLocalID( localID )
      }
    }
  }

  /**
   * Begin a WAVE-PAGED residency for one relationship, for a caller that
   * steps it through {@link extractRelAggregateGeometryIncremental}.
   *
   * The windowed twin of {@link ensureResidentForAggregateExtract}: same
   * records, paged a wave at a time as the stepper reaches them and
   * released a wave at a time behind it, instead of all of them before the
   * first step. See {@link AggregateExtractPager}.
   *
   * @param relAggregate The relationship to prefetch.
   * @param waveSize Related products paged and held at once.
   * @return {Promise<AggregateExtractPager>} The paging handle — caller
   * must {@link AggregateExtractPager.release} it.
   */
  public async beginAggregateExtract(
      relAggregate: IfcRelAggregates,
      waveSize: number =
      IfcGeometryExtraction.AGGREGATE_PREFETCH_WAVE_SIZE_ ):
      Promise< AggregateExtractPager > {

    const pager = new AggregateExtractPager( this, relAggregate, waveSize )

    await pager.begin()

    return pager
  }

  /**
   * The whole-model walk's SECOND product pass, shared with the demand
   * pump: for every IfcRelAggregates, re-extract the related products
   * with the relating object's rel-voids as a master override. This
   * re-extraction REPLACES the canonical mesh cached under each
   * representation item's localID (the scene resolves geometry by
   * localID at walk time), so aggregate parts whose parent carries
   * openings end up CUT — a demand pump that only ran the per-product
   * pass would leave them uncut and serve different GetGeometry content
   * than the classic walk (the vyzn romana/DOWA scatter). Call exactly
   * once, after every product has been extracted.
   */
  public extractRelAggregatesGeometry(): void {

    const relAggregates = this.model.types(IfcRelAggregates)

    for ( const relAggregate of relAggregates ) {

      this.extractRelAggregateGeometry( relAggregate )
    }
  }

  /**
   * Express IDs of one IfcRelAggregates' RelatedObjects, read straight off
   * the relationship's own record.
   *
   * Deliberately NOT `relAggregate.RelatedObjects`: that generated getter
   * memoizes the materialised entity array onto the relationship as
   * `RelatedObjects_` (IfcRelAggregates.gen.ts), so every related product
   * stays reachable for as long as the relationship does — and each product
   * in turn memoizes the tessellation subtree its own getters walk
   * (IfcPolyLoop.Polygon_, IfcCartesianPoint.Coordinates_, ...). The
   * per-product graphs therefore SUM instead of overlapping. On SKYLARK250,
   * whose 1,992 products are all aggregate targets, that is 2.7 GB of a
   * 5.4 GB peak (conway#549 §4). Resolving one product at a time from IDs
   * lets each graph die with its iteration, exactly as the ordinary product
   * loop's iterator already does.
   *
   * The scan mirrors the getter's own parse — `forEachReferenceInField`
   * runs the same optional/array-token walk over the same field
   * coordinates — so it sees the same entries in the same order.
   *
   * @param relAggregate The relationship to read.
   * @return {number[] | undefined} The related objects' express IDs in
   * record order, or undefined when the list holds an entry that is not a
   * `#N` reference — an inline entity, `$`, junk, or a field that is not a
   * list at all. Only the generated getter can resolve (or reject) those,
   * so the caller falls back to it rather than guessing. A non-residency
   * failure propagates instead: see the catch.
   */
  private relatedObjectExpressIDs_(
      relAggregate: IfcRelAggregates ): number[] | undefined {

    const expressIDs: number[] = []

    let allReferences = true

    try {

      relAggregate.forEachReferenceInField(
          REL_AGGREGATES_RELATED_OFFSET,
          REL_AGGREGATES_RELATED_BASE,
          REL_AGGREGATES_RELATED_DEPTH,
          ( expressID ) => {

            if ( expressID === void 0 ) {
              allReferences = false
              return false
            }

            expressIDs.push( expressID )

            return true
          } )

    } catch ( error ) {

      // A non-residency failure is a DEFECT, never data: every caller has
      // either pinned this record or is reading a resident model, so
      // swallowing it would turn a paging bug into silently missing
      // geometry. Same split addAggregateTargets_ makes.
      if ( error instanceof StepBufferNotResidentError ) {
        throw error
      }

      // Everything else is a malformed field — a scalar where the aggregate
      // list belongs, a truncated record — and undefined is already exactly
      // what this returns for it (conway#569 review): the entry is one only
      // the generated getter can adjudicate. Every caller already has that
      // branch, and each does the right thing with it: the pass falls back
      // to RelatedObjects and rejects it inside its own permissive catch,
      // AggregateExtractPager.begin pages the relationship whole, and the
      // progress count reads 0 — which is what the pass will extract.
      //
      // Letting it escape instead FAILED THE WHOLE LOAD, because two of
      // those three callers are on the deferred-worklist build path.
      return void 0
    }

    return allReferences ? expressIDs : void 0
  }

  /**
   * How the rel-aggregates pass classifies ONE `RelatedObjects` entry: the
   * product it will extract, or undefined for an entry it walks past.
   *
   * **The single definition of "is this related object a product".** Both
   * the pass itself ({@link extractRelAggregateGeometryIncremental}) and the
   * prefetch that has to page ahead of it
   * ({@link relatedAggregateProductLocalIDs}) go through here, so they
   * cannot disagree — which they did, twice, when the prefetch derived its
   * own answer from the typeID column. A STEP complex/external-mapping
   * instance is the case that breaks a column test: the parser records the
   * container as type 0 (`EXTERNALMAPPINGCONTAINER`, see step_parser.ts)
   * while `getTypedElementByExpressID` searches the entry's `multiMapping`
   * variants and hands back the `IfcProduct` among them. On a windowed
   * source a prefetch that missed one would leave the pass reading a
   * non-resident record, and its permissive catch abandons the REST of the
   * relationship — geometry lost with a log line, not an error
   * (conway#566 review).
   *
   * Materialising the entry is what makes the two agree, and it is cheap:
   * `getTypedElementByExpressID` builds from the columns and reads no
   * source bytes. Measured by sweeping this exact call over every record of
   * SKYLARK250 (7,818,778), SEESTRASSE (294,704) and the in-repo corpus
   * behind a deliberately exhausted 4 KiB x 4 window — 0 throws, 0 store
   * bytes. The pass materialises every entry anyway; the prefetch just
   * reaches them first.
   *
   * @param relatedExpressID The RelatedObjects entry to classify.
   * @throws {Error} When the reference resolves to nothing, or to something
   * that is not an `IfcObjectDefinition` — what the generated getter throws
   * for the same entry, and what the pass has always thrown here.
   * @return {IfcProduct | undefined} The product to extract, or undefined
   * for a related object that is not one.
   */
  private relatedProductByExpressID_(
      relatedExpressID: number ): IfcProduct | undefined {

    // A foreign member (an IfcAlignment aggregated under the project or a
    // facility, ifc-111) is skipped like a non-product, not thrown over:
    // throwing would drop the whole relationship, its IFC4 members too.
    if ( this.model.ifc4x3Overlay?.foreignType( relatedExpressID ) !== void 0 ) {
      return void 0
    }

    const relatedObject =
      this.model.getTypedElementByExpressID( relatedExpressID, IfcObjectDefinition )

    if ( relatedObject === void 0 ) {

      // What the getter does with the same entry, and it has to STAY what
      // the getter does: `extractBufferElement` now classifies an entry it
      // cannot resolve rather than returning undefined for the caller to
      // throw over (conway#546), so mirroring the old bare Error here would
      // have quietly broken the correspondence this method exists to keep.
      //
      // Behaviour-neutral on today's paths: all three callers catch
      // permissively (`instanceof Error`, or a bare catch that breaks the
      // loop) and none discriminates on DanglingReferenceError, so this
      // changes the message a prefix read logs and nothing else. Recorded
      // rather than mutation-verified, for the same reason the #536 review
      // left this fallback un-verified.
      throw unresolvedReferenceError( this.model, relatedExpressID )
    }

    return relatedObject instanceof IfcProduct ? relatedObject : void 0
  }

  /**
   * Extract one IfcRelAggregates' related products with the relating
   * object's ("master") rel-voids — the shared per-item body of the
   * whole-model walk's rel-aggregates loop and
   * {@link extractRelAggregatesGeometry}. Public so the deferred pump
   * can run the pass incrementally (batch-budgeted) instead of as one
   * end-of-load stall.
   *
   * @param relAggregate The rel-aggregates relationship to process.
   */
  public extractRelAggregateGeometry( relAggregate: IfcRelAggregates ): void {

    const stepper = this.extractRelAggregateGeometryIncremental( relAggregate )

    let step = stepper.next()

    while ( step.done !== true ) {
      step = stepper.next()
    }
  }

  /**
   * Incremental twin of {@link extractRelAggregateGeometry}: identical
   * extraction, suspending after each related product so a driver can
   * report progress and yield to the event loop *inside* the relationship.
   *
   * Without this the whole rel-aggregates pass is a single unyielding call.
   * On SKYLARK250 all 2,002 of the cooperative walk's suspension points
   * fire in 16 ms — every product is an aggregate target, so the product
   * loop skips them all — and the remaining ~60 s of real work runs inside
   * two `extractRelAggregateGeometry` calls with no suspension point at
   * all. That is the browser-tab hang in conway#549 §7, and it is
   * independent of the memory fix: a small model with one big aggregate
   * freezes the same way.
   *
   * Suspending here cannot show a caller a half-built product: the split is
   * BETWEEN products, and each product's scene content is complete before
   * the yield. Nor does it reorder emission — the products are visited in
   * record order either way. Aggregate targets are skipped by the product
   * pass (see aggregateTargetLocalIDs) and by the pump's product worklist,
   * so a consumer that streams meshes mid-relationship sees the
   * not-yet-reached products as absent rather than as uncut placeholders.
   *
   * @param relAggregate The rel-aggregates relationship to process.
   * @yields {number} The number of related products extracted so far from
   * THIS relationship, after each one.
   */
  public* extractRelAggregateGeometryIncremental(
      relAggregate: IfcRelAggregates ): Generator< number, void, undefined > {

    // Held outside the try so the finally can free it on the abandonment
    // path too: a driver that stops consuming (stepper.return()) unwinds
    // through here, and the vector is native memory the GC cannot reclaim.
    let masterRelVoids: [ NativeVectorGeometry, number[] ] | undefined

    try {

      // Note, this is required because the relating object
      // can be where the rel-void is applied, so we
      // used this as a top level over-ride for a rel-void.
      // for all objects in the aggregate - CS
      const relatingObject = relAggregate.RelatingObject

      masterRelVoids =
        relatingObject instanceof IfcProduct ?
          this.extractRelVoids( relatingObject ) :
          void 0

      // Read before the first suspension point, deliberately: the scan
      // reads the relationship's own record bytes, and a windowed source
      // can page that record out while a later product is extracted.
      const relatedExpressIDs = this.relatedObjectExpressIDs_( relAggregate )

      let extractedCount = 0

      if ( relatedExpressIDs === void 0 ) {

        // Non-reference entry in the list — fall back to the generated
        // getter, the only thing that can resolve an inline entity (and the
        // only thing that decides an entry is unresolvable). Rare enough
        // that keeping its retention is the right trade against duplicating
        // inline resolution here.
        for ( const productRepresentation of relAggregate.RelatedObjects ) {

          if ( productRepresentation instanceof IfcProduct ) {

            this.extractRelatedProductGeometry_( productRepresentation, masterRelVoids )

            yield ++extractedCount
          }
        }
      } else {

        for ( const relatedExpressID of relatedExpressIDs ) {

          // Shared with the prefetch, so the two cannot disagree about which
          // entries this loop extracts — see relatedProductByExpressID_. It
          // throws for an entry the getter would reject, and the catch below
          // then skips the whole relationship, permissively, as it always has.
          const relatedProduct = this.relatedProductByExpressID_( relatedExpressID )

          if ( relatedProduct !== void 0 ) {

            this.extractRelatedProductGeometry_( relatedProduct, masterRelVoids )

            yield ++extractedCount
          }
        }
      }
    } catch (ex) {
      if (ex instanceof Error) {
        if (MATERIAL_RELATED_OBJECTS_PERMISSIVE) {

          // The one report for a relationship this pass abandons, and so the
          // one place it is counted — the prefetch that reads the same
          // getter stays quiet for that reason (see
          // ensureResidentForAggregateBase's catch).
          //
          // A bad reference is a defect in the FILE, not in conway, and
          // carries the marker that says so (conway#708). Its message drops
          // `ex.message` because that is the dedup key: a
          // DanglingReferenceError spells the missing express ID into its
          // own message, so interpolating it split one relationship-wide
          // defect into one entry of count 1 per relationship and left
          // `count` meaning nothing (see Logger's class doc). The express ID
          // is already on the entry, where repeats union it.
          if ( isUnresolvedReferenceError( ex ) ) {
            Logger.error(
              'Skipping IfcRelAggregates with an unresolved or mistyped STEP reference',
              relAggregate.expressID,
              DATA_DEFECT )
          } else {
            Logger.error(
              `Error processing relAggregate\n\terror: ${ex.message}`,
              relAggregate.expressID )
          }
        } else {
          throw ex
        }
      } else {
        Logger.error('Unknown exception processing IfcRelAssociateMaterials.')
      }
    } finally {

      if ( masterRelVoids !== void 0 ) {
        masterRelVoids[ 0 ].delete()
      }
    }
  }

  /**
   * One related product of {@link extractRelAggregateGeometryIncremental}:
   * {@link extractProductGeometry}, with a failed store read stopping that
   * product rather than the relationship.
   *
   * A `StepSourceReadError` (a store's `readSync` threw, conway#786) means
   * this product's bytes were unavailable, not that the relationship is
   * malformed. Left to the stepper's catch, it abandoned every related
   * product after this one, and those are aggregate targets the product
   * pass leaves to this pass (aggregateTargetLocalIDs), so they went missing
   * as well. Here the product's extraction stops at the failed read and is
   * logged once, with the message the pumps' per-product catch writes
   * (conway#526), and the stepper goes on to the next product. Nothing is
   * rolled back: representation items this product had already added to
   * the scene before the failing one stay there, exactly as they do when
   * the product pass's own catch takes a failed read (conway#786). Anything
   * other than a failed read still reaches the stepper's catch, as before.
   *
   * @param product The related product.
   * @param masterRelVoids The relating object's rel-voids, caller-owned.
   */
  private extractRelatedProductGeometry_(
      product: IfcProduct,
      masterRelVoids: [ NativeVectorGeometry, number[] ] | undefined ): void {

    try {
      this.extractProductGeometry( product, masterRelVoids )
    } catch ( error ) {

      if ( !( error instanceof StepSourceReadError ) ) {
        throw error
      }

      Logger.error(
          `Error extracting product localID ${product.localID}: ${error.message}` )
    }
  }

  /**
   * The alignment curve builder, for a model with an IFC4X3 overlay.
   *
   * @return {AlignmentCurves} The builder.
   */
  private get alignmentCurves(): AlignmentCurves {
    // A directrix no alignment curve reads (a 3D IfcIndexedPolyCurve, …)
    // is sampled by the IFC4 curve pipeline (`AlignmentCurves.directrix`).
    return this.alignmentCurves_ ??= new AlignmentCurves((curve) => {
      const shared = this.model.getElementByExpressID(curve.expressID!)
      if (!(shared instanceof IfcCurve)) {
        return `#${curve.expressID} is not an IFC4 curve`
      }
      const sampled = this.extractCurve(shared)
      if (sampled === void 0) {
        return `#${curve.expressID} could not be sampled`
      }
      const points: [number, number, number][] = []
      for (let index = 0; index < sampled.getPointsSize(); ++index) {
        const {x, y, z} = sampled.get3d(index)
        points.push([x, y, z])
      }
      return points
    })
  }

  /**
   * Place a product whose ObjectPlacement is an IfcLinearPlacement, a
   * foreign record IFC4 reads as absent (ifc-111). The product's IFC4X3
   * twin is read through the overlay to find it; any other placement is
   * left to the IFC4 path, which has not touched the product's memoized
   * ObjectPlacement yet.
   *
   * Openings use this too, into the void scene (`extractRelVoids`), so an
   * opening placed on an alignment cuts its host where it sits (codex on
   * conway#872).
   *
   * @param product The product.
   * @param isRelVoid True to build into the void scene.
   * @return {number | undefined} The linear placement's local ID if the
   * placement was linear and is now pushed; its transform is in the scene
   * under that ID.
   */
  private extractLinearPlacementOf_(
      product: IfcProduct, isRelVoid: boolean = false): number | undefined {

    const overlay = this.model.ifc4x3Overlay

    if (overlay === void 0) {
      return void 0
    }

    const twin = overlay.model.getElementByExpressID(product.expressID!)

    if (!(twin instanceof Ifc4x3.IfcProduct)) {
      return void 0
    }

    const placement = twin.ObjectPlacement

    if (!(placement instanceof Ifc4x3.IfcLinearPlacement)) {
      return void 0
    }

    this.extractLinearPlacement_(placement, isRelVoid)

    return placement.localID
  }

  /**
   * When a local placement's PlacementRelTo is an IfcLinearPlacement (a
   * foreign record IFC4 reads as absent), push that linear placement's
   * chain, so the local placement composes onto the alignment's frame at
   * every level of a placement chain, not only when the product itself is
   * placed linearly (codex on conway#872).
   *
   * @param from The local placement, read through the IFC4 model.
   * @param isRelVoid True to build into the void scene.
   * @param visiting Placements already on this chain (cycle guard).
   */
  private extractLinearParentOf_(
      from: IfcLocalPlacement,
      isRelVoid: boolean,
      visiting: Set<number>) {

    const overlay = this.model.ifc4x3Overlay

    if (overlay === void 0) {
      return
    }

    const twin = overlay.model.getElementByExpressID(from.expressID!)

    if (!(twin instanceof Ifc4x3.IfcLocalPlacement)) {
      return
    }

    const relativeTo = twin.PlacementRelTo

    if (relativeTo instanceof Ifc4x3.IfcLinearPlacement &&
        !visiting.has(relativeTo.localID)) {
      this.extractLinearPlacement_(relativeTo, isRelVoid, visiting)
    }
  }

  /**
   * Push the transform of an IfcLinearPlacement: PlacementRelTo's chain,
   * then the IfcAxis2PlacementLinear evaluated on its basis curve. When the
   * curve can't be evaluated, the record's CartesianPosition (the writer's
   * own Cartesian equivalent) is used instead, with a warning; with neither,
   * the product sits at PlacementRelTo's frame.
   *
   * @param from The placement, read through the overlay.
   * @param visiting Placements already on this chain (cycle guard).
   */
  private extractLinearPlacement_(
      from: Ifc4x3.IfcLinearPlacement,
      isRelVoid: boolean = false,
      visiting: Set<number> = new Set<number>()) {

    const scene = isRelVoid ? this.voidScene : this.scene
    const memo = scene.getTransform(from.localID)

    if (memo !== void 0) {
      scene.pushTransform(memo)
      return
    }

    visiting.add(from.localID)

    const relativeTo = from.PlacementRelTo

    if (relativeTo !== null && !visiting.has(relativeTo.localID)) {

      if (relativeTo instanceof Ifc4x3.IfcLinearPlacement) {
        this.extractLinearPlacement_(relativeTo, isRelVoid, visiting)
      } else {

        const shared = this.model.getElementByExpressID(relativeTo.expressID!)

        if (shared instanceof IfcObjectPlacement) {
          this.extractPlacement(shared, isRelVoid, visiting)
        }
      }
    }

    const matrix = this.alignmentCurves.placementMatrix(from.RelativePlacement)

    if (typeof matrix !== 'string') {

      const transform = this.conwayModel.getAxis2Placement3D({
        position: { x: matrix[12], y: matrix[13], z: matrix[14] },
        zAxisRef: { x: matrix[8], y: matrix[9], z: matrix[10] },
        xAxisRef: { x: matrix[0], y: matrix[1], z: matrix[2] },
        normalizeZ: true,
        normalizeX: true,
      })

      scene.addTransform(from.localID, transform)
      return
    }

    const cartesian = from.CartesianPosition
    const shared = cartesian !== null ?
      this.model.getElementByExpressID(cartesian.expressID!) : void 0

    Logger.warning(
        `IfcLinearPlacement #${from.expressID}: ${matrix}; ` +
        (shared instanceof IfcAxis2Placement3D ?
          'using its CartesianPosition' : 'placed at PlacementRelTo'))

    if (shared instanceof IfcAxis2Placement3D) {
      if (!isRelVoid) {
        this.extractAxis2Placement3D(shared, from.localID)
      } else {
        this.extractAxis2Placement3DRelVoid(shared, from.localID)
      }
    }
  }

  /**
   * A shape representation's items, split into IFC4 items and FOREIGN
   * ones (ifc-111). IFC4 cannot read an Items list holding a foreign
   * record at all, so for a model with an IFC4X3 overlay a failed read is
   * retried through the overlay: each item that is foreign is returned as
   * its IFC4X3 entity, and every other one as the IFC4 entity of the same
   * record. Without an overlay this is `representation.Items`, unchanged.
   *
   * @param representation The representation.
   * @return {[IfcRepresentationItem[], Ifc4x3.IfcRepresentationItem[]]}
   * IFC4 items, and foreign items.
   */
  private representationItems_(representation: IfcRepresentation):
      [IfcRepresentationItem[], Ifc4x3.IfcRepresentationItem[]] {

    const overlay = this.model.ifc4x3Overlay

    if (overlay === void 0) {
      return [representation.Items, []]
    }

    try {
      return [representation.Items, []]
    } catch (error) {

      const twin = overlay.model.getElementByExpressID(representation.expressID!)

      if (!(twin instanceof Ifc4x3.IfcRepresentation)) {
        throw error
      }

      const items: IfcRepresentationItem[] = []
      const foreign: Ifc4x3.IfcRepresentationItem[] = []

      for (const item of twin.Items) {

        if (overlay.foreignType(item.expressID!) !== void 0) {
          foreign.push(item)
          continue
        }

        const shared = this.model.getElementByExpressID(item.expressID!)

        if (shared instanceof IfcRepresentationItem) {
          items.push(shared)
        }
      }

      return [items, foreign]
    }
  }

  /**
   * Extract a foreign representation item (ifc-111) into the scene: today
   * IfcSectionedSolidHorizontal, lofted in TypeScript
   * (core/alignment/sectioned_solid.ts). Its geometry is keyed by its local
   * ID, which the overlay shares with the IFC4 model, so instancing and
   * styling work as for any other item.
   *
   * @param item The item, read through the overlay.
   * @param owningElementLocalID The product.
   * @param isSpace Whether the product is hidden by default.
   * When the product has openings (`voids`), the solid goes through the
   * same subtraction as an ordinary item's: built into the void geometry
   * store, then cut by `applyRelVoidToRepresentation`, which stores the
   * result and adds it to the scene (codex on conway#872: added straight
   * to the scene, a sectioned-solid host kept its openings filled).
   *
   * @param item The item, read through the overlay.
   * @param owningElementLocalID The product.
   * @param isSpace Whether the product is hidden by default.
   * @param productStyleID The product's own styled item, if any.
   * @param voids The product's opening meshes and their local IDs, from
   * `extractRelVoids`, when it has any.
   */
  private extractForeignItem_(
      item: Ifc4x3.IfcRepresentationItem,
      owningElementLocalID: number,
      isSpace: boolean,
      productStyleID: number | undefined,
      voids?: [NativeVectorGeometry, number[]]) {

    const localID = item.localID
    const store = voids !== void 0 ? this.model.voidGeometry : this.model.geometry

    if (store.getByLocalID(localID) === void 0) {

      this.countGeometryType(EntityTypesIfc4x3[item.type])

      const geometry = this.foreignItemGeometry_(item)

      if (geometry === void 0) {
        return
      }

      store.add({
        type: CanonicalMeshType.BUFFER_GEOMETRY,
        geometry,
        localID,
        model: this.model,
        temporary: false,
      })
    }

    const styledItemLocalID = this.materials.styledItemMap.get(localID)
    const styledItem = this.model.getElementByLocalID(styledItemLocalID ?? productStyleID ?? -1)

    if (styledItem instanceof IfcStyledItem) {

      // extractStyledItem maps by the styled item's Item, which IFC4 reads
      // as absent for a foreign item, so the mapping is made here.
      const styleID = this.extractStyledItem(styledItem)

      if (styleID !== void 0) {
        this.materials.addGeometryMapping(localID, styleID)
      }
    }

    if (voids !== void 0) {
      this.applyRelVoidToRepresentation(
          item, voids[0], owningElementLocalID, voids[1], void 0, isSpace)
      return
    }

    this.scene.addGeometry(localID, owningElementLocalID, isSpace)
  }

  /**
   * The geometry of a foreign representation item: an
   * IfcSectionedSolidHorizontal or IfcSectionedSurface lofted from its
   * sections, or an IfcDirectrixDerivedReferenceSweptAreaSolid lofted along
   * its reference frame (core/alignment/sectioned_solid.ts). Anything else,
   * or one that can't be read, is warned and skipped.
   *
   * @param item The item, read through the overlay.
   * @return {GeometryObject | undefined} A new geometry, or undefined.
   */
  private foreignItemGeometry_(item: Ifc4x3.IfcRepresentationItem): GeometryObject | undefined {

    const name = `${EntityTypesIfc4x3[item.type]} #${item.expressID}`

    if (item instanceof Ifc4x3.IfcSectionedSolidHorizontal ||
        item instanceof Ifc4x3.IfcSectionedSurface) {

      const read = sectionedSections(
          item, this.alignmentCurves, (profile) => this.profileLoops_(profile),
          this.planeAngleRadiansPerUnit ?? 1)
      const mesh = typeof read === 'string' ? read :
        loftSections(read.curve, read.sections, void 0, { open: read.open })

      if (typeof mesh === 'string') {
        Logger.warning(`${name}: ${mesh}`)
        return
      }

      return this.triangleMeshGeometry_(mesh)
    }

    if (item instanceof Ifc4x3.IfcDirectrixDerivedReferenceSweptAreaSolid) {

      const mesh = this.directrixDerivedSweep_(item)

      if (typeof mesh === 'string') {
        Logger.warning(`${name}: ${mesh}`)
        return
      }

      const geometry = this.triangleMeshGeometry_(mesh)
      const position = item.Position
      const shared = position !== null ?
        this.model.getElementByExpressID(position.expressID!) : void 0

      if (shared instanceof IfcAxis2Placement3D) {
        const placement = this.conwayModel.getAxis2Placement3D(
            this.extractAxis2Placement3D(shared, item.localID, true))
        geometry.applyTransform(placement)
        // applyTransform reads the matrix; nothing keeps the handle (conway#816).
        placement.delete()
      }

      return geometry
    }

    Logger.warning(`Unsupported type: ${EntityTypesIfc4x3[item.type]} ` +
      `expressID: ${item.expressID}`)
  }

  /**
   * An IfcDirectrixDerivedReferenceSweptAreaSolid, as a loft of its profile
   * from StartParam to EndParam along `ReferenceSweepCurve`: the fixed
   * reference, turned by the directrix's change in roll since its start.
   * The range is a distance along, as for the other reference sweeps on an
   * alignment (`alongCurveDirectrix_`); an absent bound is the directrix's
   * end, and an IfcParameterValue is refused.
   *
   * @param item The solid.
   * @return {LoftMesh | string} The mesh, in the solid's Position frame, or
   * why not.
   */
  private directrixDerivedSweep_(
      item: Ifc4x3.IfcDirectrixDerivedReferenceSweptAreaSolid): LoftMesh | string {

    const curve = this.alignmentCurves.directrix(item.Directrix)

    if (typeof curve === 'string') {
      return curve
    }

    const bounds = curve.breakpoints()
    const range: number[] = []

    for (const [param, fallback] of [
      [item.StartParam, bounds[0]],
      [item.EndParam, bounds[bounds.length - 1]],
    ] as const) {
      if (param === null) {
        range.push(fallback)
      } else if (param instanceof Ifc4x3.IfcLengthMeasure) {
        range.push(param.Value)
      } else {
        return 'an IfcParameterValue range is not read; only a distance along (IfcLengthMeasure) is'
      }
    }

    const loops = this.profileLoops_(item.SweptArea)

    if (typeof loops === 'string') {
      return loops
    }

    const reference = item.FixedReference.DirectionRatios
    const frames = new ReferenceSweepCurve(
        curve, [reference[0] ?? 0, reference[1] ?? 0, reference[2] ?? 0], bounds[0])

    return loftSections(frames, [
      { distance: range[0], loops },
      { distance: range[1], loops },
    ])
  }

  /**
   * A profile's loops as 2D points, through the IFC4 profile pipeline.
   *
   * @param profile A profile read through the overlay (a shared record).
   * @return {Point2[][] | string} Outline then holes, or why not.
   */
  private profileLoops_(profile: Ifc4x3.IfcProfileDef): Point2[][] | string {

    const shared = this.model.getElementByExpressID(profile.expressID!)

    if (!(shared instanceof IfcProfileDef)) {
      return `profile #${profile.expressID} is not an IFC4 profile`
    }

    const canonical = this.extractProfile(shared)
    const outline = canonical?.curve

    if (outline === void 0) {
      return `profile #${profile.expressID} has no single outline to loft`
    }

    const loop = (curve: CurveObject): Point2[] => {
      const points: Point2[] = []
      for (let index = 0; index < curve.getPointsSize(); ++index) {
        const point = curve.get2d(index)
        points.push([point.x, point.y])
      }
      return points
    }

    const loops = [loop(outline)]
    const holes = canonical!.holes

    for (let index = 0; holes !== void 0 && index < holes.size(); ++index) {
      loops.push(loop(holes.get(index)))
    }

    return loops
  }

  /**
   * Extract one product's geometry into the scene: placement, material /
   * style extraction, representation items (including mapped items) and
   * rel-void application. The deduplicated body of the whole-model walk's
   * two product loops (plain products + rel-aggregates), shared with the
   * per-product demand path.
   *
   * @param product The product to extract.
   * @param precomputedRelVoids Optional caller-owned rel-voids (the
   * rel-aggregates "master" case): when supplied the caller retains
   * ownership and this method does not delete the mesh vector; when
   * omitted, voids are extracted per product and freed here.
   */
  extractProductGeometry(
      product: IfcProduct,
      precomputedRelVoids?: [NativeVectorGeometry, number[]] ): void {

    // A product boundary: release the entity memos the walk has taken so
    // far once they pass the budget (conway#821). No-op without a budget.
    this.model.releaseMemoizedEntitiesOverBudget()

    // Same boundary, for the previous product's canonical topology
    // (conway#818). No-op unless the walk is recording additions. Its own
    // catch: a throw here belongs to the previous product, not this one.
    this.releaseAddedTopologyGuarded_()

    // And for the previous product's CSG temporaries (conway#870). No-op
    // unless the walk is tracking them. After the topology release, which
    // skips any recorded mesh no longer stored under its key.
    this.releaseProductTemporaries_()

    this.scene.clearParentStack()

    // Hidden-by-default products: spaces, and every subtraction feature —
    // IfcOpeningElement (+ StandardCase), IfcVoidingFeature, and IFC4x3's
    // IfcEarthworksCut all derive from IfcFeatureElementSubtraction. Their
    // Body is a cutting volume that extractRelVoids subtracts from the
    // host, not material the scene shows. Matching only the opening types
    // drew IfcVoidingFeature cutters as solids (conway#810: Tekla exports
    // edge/chamfer cuts as wedges authored ~7.8e12 mm long, which rendered
    // as a line to apparent infinity). The flag hides the scene node only;
    // the geometry is still extracted, so regression digests are unchanged.
    const isSpace =
          product instanceof IfcFeatureElementSubtraction ||
          product instanceof IfcSpace

    if (this.deferDanglingPlacements) {

      // Strict placement resolution for prefix extractions: dangling
      // references throw here (see extractPlacementStrict_) and the
      // demand seam reports the product as not-yet-extractable —
      // instead of extracting the product unplaced. The IFC preview
      // channel's forward-only cursor does not re-run a passed unit, so
      // a deferred product simply never previews and the durable pump
      // renders it; that is the existing contract for every product
      // whose extraction throws on an unparsed forward reference, and
      // an empty slot beats geometry at the wrong placement. This read
      // must be the entity's FIRST ObjectPlacement access: the
      // generated getters memoize, and a lenient read would cache null
      // for a dangling reference.
      if ( this.extractLinearPlacementOf_( product ) === void 0 ) {
        this.extractPlacementStrict_(product)
      }
    } else if ( this.extractLinearPlacementOf_( product ) === void 0 ) {

      const objectPlacement = product.ObjectPlacement

      if (objectPlacement !== null) {

        this.extractPlacement(objectPlacement)
      }
    }

    const representations = product.Representation

    if (representations === null) {
      return
    }


    // extract styledItem material
    const styledItemID: number | undefined =
      this.extractMaterialStyle(product)

    let hasRelVoid: boolean = false
    const extractRelVoidsResult = precomputedRelVoids ?? this.extractRelVoids(product)
    let relVoidsMeshVector: NativeVectorGeometry | undefined
    let relVoidLocalIDs: number[] | undefined

    if (extractRelVoidsResult !== void 0) {

      [relVoidsMeshVector, relVoidLocalIDs] = extractRelVoidsResult
    }

    if (relVoidsMeshVector !== void 0) {
      hasRelVoid = true
    }

    if (styledItemID !== void 0) {
      // optimization: extract the first representation item and cache
      // the styleID to apply to the rest of the product geometry
      const styledItem = this.model.getElementByLocalID(styledItemID)
      let reusableStyleID: number | undefined

      for (const representation of representations.Representations) {

        if (representation instanceof IfcShapeRepresentation) {

          // this check is essential -
          // if RepresentationIdentifier !== Body or Facetation we must skip it
          if (representation.RepresentationIdentifier !== 'Body' &&
            representation.RepresentationIdentifier !== 'Facetation') {
            continue
          }
        }

        const [items, foreignItems] = this.representationItems_(representation)

        for (const item of foreignItems) {
          this.extractForeignItem_(item, product.localID, isSpace, styledItemID,
              hasRelVoid ? [relVoidsMeshVector!, relVoidLocalIDs!] : void 0)
        }

        for (const item of items) {

          if ( item instanceof IfcMappedItem ) {

            this.extractMappedItem(item, product, hasRelVoid, isSpace)

          } else {

            try {

              this.extractRepresentationItem(item, product.localID, hasRelVoid, isSpace)

              if (hasRelVoid) {
                this.applyRelVoidToRepresentation(
                    item,
                    relVoidsMeshVector!,
                    product.localID,
                    relVoidLocalIDs!,
                    void 0,
                    isSpace)
              }
            } catch ( error ) {

              // A failed store read fails the whole product (the pump logs
              // it, conway#526) rather than delivering it with this item
              // missing: the bytes were unreadable, not malformed
              // (StepSourceReadError, conway#786).
              if ( error instanceof StepSourceReadError && !this.quietRecoverableLogging ) {
                throw error
              }

              if ( this.quietRecoverableLogging ) {
                // Preview prefix: expected on a truncated tail — skip.
              } else if ( error instanceof Error ) {

                Logger.error( `Error extracting representation item\n\t${error.message}\n\tExpress ID: #${item.expressID}`)
              } else {

                Logger.error( `Error extracting representation item\n\tExpress ID: #${item.expressID}`)
              }

            }
          }

          const styledItemLocalID_ = this.materials.styledItemMap.get(item.localID)

          if (styledItemLocalID_ !== undefined) {
            const styledItem_ =
              this.model.getElementByLocalID(styledItemLocalID_) as IfcStyledItem
            this.extractStyledItem(styledItem_)
          } else if (reusableStyleID !== void 0) {
            this.materials.addGeometryMapping(item.localID, reusableStyleID)
          } else if (styledItem instanceof IfcStyledItem) {
            // here we have the styled item, apply it to all geometry in this IfcProduct
            reusableStyleID = this.extractStyledItem(styledItem, item)
          }
        }
      }

    } else {
      for (const representation of representations.Representations) {

        if (representation instanceof IfcShapeRepresentation) {

          // this check is essential -
          // if RepresentationIdentifier !== Body or Facetation we must skip it
          if (representation.RepresentationIdentifier !== 'Body' &&
            representation.RepresentationIdentifier !== 'Facetation') {
            continue
          }
        }

        const [items, foreignItems] = this.representationItems_(representation)

        for (const item of foreignItems) {
          this.extractForeignItem_(item, product.localID, isSpace, styledItemID,
              hasRelVoid ? [relVoidsMeshVector!, relVoidLocalIDs!] : void 0)
        }

        for (const item of items) {

          if ( item instanceof IfcMappedItem ) {

            this.extractMappedItem(item, product, hasRelVoid, isSpace)

          } else {

            try {
              this.extractRepresentationItem(item, product.localID, hasRelVoid, isSpace)

              if (hasRelVoid) {

                this.applyRelVoidToRepresentation(
                    item,
                    relVoidsMeshVector!,
                    product.localID,
                    relVoidLocalIDs!,
                    void 0,
                    isSpace)
              }

              const styledItemLocalID_ = this.materials.styledItemMap.get(item.localID)
              if (styledItemLocalID_ !== void 0) {
                const styledItem_ =
                  this.model.getElementByLocalID(styledItemLocalID_) as IfcStyledItem
                this.extractStyledItem(styledItem_)
              }
            } catch ( error ) {

              // As in the loop above: a failed read fails the product.
              if ( error instanceof StepSourceReadError && !this.quietRecoverableLogging ) {
                throw error
              }

              if ( this.quietRecoverableLogging ) {
                // Preview prefix: expected on a truncated tail — skip.
              } else if ( error instanceof Error ) {

                Logger.error( `Error extracting representation item\n\t${error.message}\n\t${error.stack}\n\tExpress ID: #${item.localID}`)
              } else {

                Logger.error( `Unknown error extracting representation item Express ID: #${item.localID}`)

              }
            }
          }
        }
      }
    }

    if ( precomputedRelVoids === void 0 ) {
      relVoidsMeshVector?.delete()
    }
  }

  /**
   * Extract the geometry data from the IFC
   *
   * Synchronous driver over extractIFCGeometryDataIncremental — see
   * extractIFCGeometryDataAsync for the cooperative (repaint-friendly)
   * variant.
   *
   * @param onProgress Optional per-product progress callback
   * (completed, total). The heavy per-product work (tessellation, CSG,
   * weld) happens inside single wasm calls, so ticks land between
   * products — a hang localizes to one product. Issue #301. It must not
   * keep a mesh handle, or a HEAPF32 view over one, across products: with
   * no scene listener attached the walk frees a rel-void result a later
   * product replaces as soon as it is replaced (conway#827).
   * @return {[ExtractResult, IfcSceneBuilder]} - Enum indicating extraction result
   * + Geometry array
   */
  extractIFCGeometryData( onProgress?: CountProgressCallback ):
    [ExtractResult, IfcSceneBuilder] {

    const stepper = this.extractIFCGeometryDataIncremental()

    try {
      while ( true ) {

        const next = stepper.next()

        if ( next.done === true ) {
          return next.value
        }

        onProgress?.( next.value[ 0 ], next.value[ 1 ] )
      }
    } finally {
      // If onProgress threw while the generator was suspended, this runs its
      // finally (memoization-state restore); no-op on a finished generator.
      stepper.return( void 0 as never )
    }
  }

  /**
   * Cooperative variant of extractIFCGeometryData: identical extraction
   * (same generator body), but periodically awaits a macrotask between
   * products so the event loop can run — browsers repaint progress UI and
   * watchdog timers fire during a large extraction. Issue #301 §2.
   *
   * @param onProgress Optional per-product progress callback (completed,
   * total). Like {@link extractIFCGeometryData}'s, it must not keep a mesh
   * handle or a HEAPF32 view across products (conway#827).
   * @param yieldIntervalMs Minimum ms between event-loop yields.
   * @return {Promise<[ExtractResult, IfcSceneBuilder]>} - Enum indicating
   * extraction result + Geometry array
   */
  async extractIFCGeometryDataAsync(
      onProgress?: CountProgressCallback,
      yieldIntervalMs: number = DEFAULT_GEOMETRY_YIELD_INTERVAL_MS ):
    Promise<[ExtractResult, IfcSceneBuilder]> {

    const stepper = this.extractIFCGeometryDataIncremental()

    let lastYield = Date.now()

    try {
      while ( true ) {

        const next = stepper.next()

        if ( next.done === true ) {
          return next.value
        }

        onProgress?.( next.value[ 0 ], next.value[ 1 ] )

        if ( Date.now() - lastYield >= yieldIntervalMs ) {
          await yieldToEventLoop()
          lastYield = Date.now()
        }
      }
    } finally {
      // If onProgress threw while the generator was suspended, this runs its
      // finally (memoization-state restore); no-op on a finished generator.
      stepper.return( void 0 as never )
    }
  }

  /**
   * Extract the geometry data from the IFC, suspending with
   * [completed, total] between products so drivers can report progress (and
   * optionally yield to the event loop) without the extraction body
   * diverging between sync and async paths.
   *
   * The total counts IfcProducts plus IfcRelAggregates (the second
   * extraction pass) straight off the type index's prefix sums; completed is
   * monotonic across both loops.
   *
   * @yields {[number, number]} [completed, total] extraction progress.
   * @return {[ExtractResult, IfcSceneBuilder]} - Enum indicating extraction result
   * + Geometry array
   */
  private* extractIFCGeometryDataIncremental():
    Generator<[number, number], [ExtractResult, IfcSceneBuilder], undefined> {

    let result: ExtractResult = ExtractResult.INCOMPLETE

    const previousMemoizationState = this.model.elementMemoization

    // Closed in the finally below, a throw or an abandoned generator
    // included.
    ++this.wholeModelWalkDepth_

    try {

      // 256 meg limit for memoization - smaller models get a big
      // win from memoization, but much larger models it uses far too much heap.
      // eslint-disable-next-line no-magic-numbers
      const MEMOIZATION_THRESHOLD = 256 * 1024 * 1024

      if ( this.lowMemoryMode || this.model.bufferBytesize > MEMOIZATION_THRESHOLD ) {
        this.model.elementMemoization = false
      }

      // Under the threshold, memoize within a product and release at the
      // next product boundary (extractProductGeometry), rather than keep
      // every entity the walk touches until invalidate — see
      // GEOMETRY_MEMOIZATION_BUDGET for why the budget is zero. One scope
      // for the whole walk, through the same counted mechanism every other
      // reader uses (StepModelBase.beginBoundedMemoization).
      this.model.beginBoundedMemoization( GEOMETRY_MEMOIZATION_BUDGET )

      this.prepareExtractionMaps_()

      if ( this.releaseCanonicalTopology ) {
        this.prepareTopologyRelease_()
      }

      // Deliberately not tied to the topology release: a temporary is freed
      // whole, so nothing reads its canonical form afterwards either way.
      if ( this.releaseTemporariesPerProduct &&
          RegressionCaptureState.memoization !== MemoizationCapture.FULL ) {
        this.prepareTemporaryRelease_()
        this.model.geometry.trackTemporaries( true )
        this.model.voidGeometry.trackTemporaries( true )
      }

      const products = this.model.types(IfcProduct)

      // Products the aggregates pass re-extracts are SKIPPED here and
      // extracted exactly once, below, with the master rel-voids — one
      // scene instance per placement and no content replacement after
      // emission (see aggregateTargetLocalIDs).
      const aggregateTargets = this.aggregateTargetLocalIDs()

      // Prefix-sum counts (no iteration/materialization) — see typeCount.
      // Slight over-count from multi-mapped elements just leaves the bar
      // shy of 100% until endPhase; fine for progress.
      //
      // Aggregate targets are counted TWICE on purpose — once for the tick
      // the product loop spends skipping each of them, once for the tick
      // the rel-aggregates pass spends extracting it. On a model whose
      // products are all aggregate targets that is the difference between
      // a bar that reaches 100% in the first 16 ms and then sits there for
      // the entire extraction, and one that tracks the work.
      let totalItems =
        this.model.typeCount(IfcProduct) + this.model.typeCount(IfcRelAggregates) +
        aggregateTargets.size
      let completedItems = 0

      for (const product of products) {

        yield [++completedItems, totalItems]

        if ( aggregateTargets.has( product.localID ) ) {
          continue
        }

        try {
          this.extractProductGeometry(product)
        } catch (ex) {
          // A single malformed product must not abort the whole model. A
          // reference field carrying a value where an entity is expected
          // throws "Value in STEP was incorrectly typed" deep in material/
          // representation extraction; the rel-aggregates pass below already
          // tolerates this per-relationship, and the browser demand pump
          // swallows per-product throws, so a model that renders in prod
          // would otherwise hard-fail the headless regression batch. Skip
          // the offending product and continue; strict mode re-throws.
          if (ex instanceof Error) {
            if (MATERIAL_RELATED_OBJECTS_PERMISSIVE) {
              Logger.error(`Error extracting product expressID: ${product.expressID}, ` +
                `error: ${ex.message}`)
            } else {
              throw ex
            }
          } else {
            Logger.error('Unknown exception extracting product.')
          }
        }
      }

      const relAggregates = this.model.types(IfcRelAggregates)

      for ( const relAggregate of relAggregates ) {

        yield [++completedItems, totalItems]

        // Step the relationship rather than running it in one call: on an
        // aggregate-structured model this pass IS the extraction, and
        // without a suspension point inside it the cooperative driver
        // awaits nothing for the whole of it (conway#549 §7). for-of, not a
        // manual next() loop, so abandoning this generator closes the inner
        // one and frees its master rel-voids vector.
        const aggregateBase = completedItems

        for ( const extractedInAggregate of
          this.extractRelAggregateGeometryIncremental( relAggregate ) ) {

          completedItems = aggregateBase + extractedInAggregate

          // The total counts one item per product and one per relationship,
          // so a product reached through more than one relationship can
          // push completed past it. Widen rather than let the bar exceed
          // 100% or go backwards.
          totalItems = Math.max( totalItems, completedItems )

          yield [completedItems, totalItems]
        }
      }

      // The last product's additions: no further boundary will take them.
      this.releaseAddedTopologyGuarded_()
      this.releaseProductTemporaries_()

      // Cuts the depth budget left out, said once per walk so the load log
      // shows a model whose booleans were truncated instead of only drawing
      // them uncut (conway#800). Flattened chains never reach the budget, so
      // this is the rare nesting that is not a chain of differences.
      if ( this.csgDepthLimitSkipCount > 0 ) {
        Logger.warning(
            `${this.csgDepthLimitSkipCount} boolean operation(s) past the CSG depth ` +
            `budget of ${this.csgDepthLimit} were not applied (conway#800)` )
      }

      if ( RegressionCaptureState.memoization !== MemoizationCapture.FULL ) {
        this.model.geometry.deleteTemporaries()
        this.model.voidGeometry.deleteTemporaries()
      }

      // free buffer at the end if you don't need it anymore
      if (this.pointBuffer?.pointer) {
        this.wasmModule._free(this.pointBuffer.pointer)
        this.pointBuffer = null
      }

      result = ExtractResult.COMPLETE

      return [result, this.scene]
    } finally {
      --this.wholeModelWalkDepth_
      this.model.elementMemoization = previousMemoizationState
      this.model.endBoundedMemoization()

      // The walk is over (or abandoned), so no product's mesh is in flight.
      this.releaseReplacedGeometry()

      // The few absolute transforms the scenes keep as natives to compose
      // placements (conway#817). The walk's consumers read the stored values
      // instead; anything that composes later (a demand call re-extracting
      // a product) refills the cache from the columns, bounded at 16 per
      // scene, and ReleaseModelGeometry frees it again.
      this.scene.releaseNatives()
      this.voidScene.releaseNatives()

      // Stop recording, so a later demand-path extraction on this object
      // neither pays for nor acts on the walk's bookkeeping.
      this.model.geometry.recordAdditions( false )
      this.booleanOperandLocalIDs_ = void 0
      this.model.geometry.trackTemporaries( false )
      this.model.voidGeometry.trackTemporaries( false )
      this.sharedDepthDependentLocalIDs_ = void 0
    }
  }

  /**
   * Set up {@link releaseCanonicalTopology} for one walk: collect every
   * boolean operand's local ID, then start recording what `model.geometry`
   * stores.
   *
   * The operand set is read off the record bytes where it can be, as
   * populateStyledItemsMap reads styled items: no entity is built for the
   * boolean or its operand. A record that needs the entity path and still
   * cannot be resolved is a boolean whose operand nobody can name, so the
   * release is turned off for the whole walk rather than guessed at — a
   * missed operand would be a boolean reading a released geometry.
   */
  private prepareTopologyRelease_(): void {

    // The gate a consumer checks after the walk reads conway-geom's refusal
    // counter. An engine with releaseTopology but not the counter would let
    // the release run and the gate read 0, so require both, or release
    // nothing (conway#818 review). Engines that have the counter have the
    // method too: they arrived in the same change.
    if ( typeof this.conwayModel.wasmModule?.getReleasedTopologyViolations !== 'function' ) {

      Logger.warning(
          'Canonical topology release disabled: this engine has no released-topology ' +
          'counter to gate on (conway#818)' )

      return
    }

    // The counter is process-wide; start this walk's count at 0. That makes
    // the count per walk only while walks do not overlap: two release-on
    // walks interleaved in one process (async drivers) would share it, and
    // the second reset would erase the first's count. Neither main does
    // that; a library consumer that does should snapshot and diff instead.
    this.conwayModel.resetReleasedTopologyViolations()

    const operands = new Set< number >()
    const model = this.model
    let unresolved = false

    // IfcBooleanResult.FirstOperand and .SecondOperand are fields 1 and 2,
    // the vtable slots the generated getters read with
    // extractReference( 1 | 2, 0, 2, false ). The query covers
    // IfcBooleanClippingResult, which adds no fields of its own.
    for ( const field of [ 1, 2 ] ) {

      model.forEachReferenceInFieldOfTypes(
          [ IfcBooleanResult ],
          field,
          ( _booleanLocalID, operandLocalID ) => {
            operands.add( operandLocalID )
          },
          ( booleanLocalID ) => {

            const boolean = model.getElementByLocalID( booleanLocalID )

            if ( boolean === void 0 ) {
              // model.types() skips a record with no entity, so the walk
              // never extracts this boolean either.
              return
            }

            try {

              const operandLocalID = boolean.extractReferenceLocalID( field, 0, 2, false )

              if ( operandLocalID !== null ) {
                operands.add( operandLocalID )
              }
            } catch {
              unresolved = true
            }
          } )
    }

    if ( unresolved ) {

      Logger.warning(
          'Canonical topology release disabled for this model: a boolean ' +
          'operand could not be resolved (conway#818)' )

      return
    }

    this.booleanOperandLocalIDs_ = operands
    this.model.geometry.recordAdditions( true )
  }

  /**
   * {@link releaseAddedTopology_}, with any throw logged rather than
   * propagated. The only thing that can throw there is `releaseTopology`'s
   * own reification running out of memory; letting it escape would fail the
   * NEXT product through its catch (or, after the last product, the whole
   * walk) for something the previous product's geometry did. A geometry
   * whose release failed is left as it was, canonical form intact, so the
   * failure costs memory, not correctness.
   */
  private releaseAddedTopologyGuarded_(): void {

    try {
      this.releaseAddedTopology_()
    } catch ( error ) {
      Logger.error(
          `Canonical topology release failed (conway#818): ${
            error instanceof Error ? error.message : 'native exception'}` )
    }
  }

  /**
   * Does this record's geometry depend on the CSG depth it is built at? An
   * IfcBooleanResult (or a subtype) does, since past the budget it is
   * passed through as its first operand ({@link isBeyondCsgDepthLimit}),
   * and so does an IfcCsgSolid, which builds its tree root at the caller's
   * depth and clones the result. Read off the type column, without
   * building the entity.
   *
   * @param localID The record's local ID.
   * @return {boolean} True if a rebuild at another depth could differ.
   */
  private isDepthDependentLocalID_( localID: number ): boolean {

    const typeID = this.model.typeIDOf( localID )

    return typeID !== void 0 && (
      this.model.typeIDIsA( typeID, IfcBooleanResult ) ||
      this.model.typeIDIsA( typeID, IfcCsgSolid ) )
  }

  /**
   * Find the depth-dependent records {@link releaseTemporariesPerProduct}
   * must keep: every boolean result and CSG solid that more than one path
   * reaches.
   *
   * **Why.** With the memo, a record reached along two paths keeps what its
   * first build made. Freed and rebuilt along another path, at another CSG
   * depth, a depth-dependent record ({@link isDepthDependentLocalID_})
   * could come out different, e.g. a subtraction evaluated shallow for one
   * product and passed through deep for another (conway#871 review).
   *
   * **The rule, structurally.** The CSG graph's edges run from a boolean
   * to its operands (IfcBooleanResult fields 1 and 2) and from a CSG solid
   * to its tree root (IfcCsgSolid field 0). Its roots are representation
   * items (IfcRepresentation.Items), where every path starts at depth 0: a
   * mapped item and a rel-void opening extract their items at depth 0 too,
   * so sharing a representation, or a representation map, does not change
   * the depth. A record is *shared* if it has more than one referencer
   * among those edges and item lists together, or if any record above it on
   * a path is shared; that is propagated down from every multiply
   * referenced record. A record that is not shared has one path from one
   * item, so it is only ever rebuilt through that path, at the same depth
   * as before. Leaves (extrusions, breps, half-spaces, primitives) do not
   * read the depth, so they are released even when shared.
   *
   * References are read off the record bytes where they can be, as
   * {@link prepareTopologyRelease_} reads operands. If one cannot be
   * resolved, or a depth-dependent record is reached whose own edges were
   * not read, the set is left undefined and every depth-dependent record is
   * kept.
   */
  private prepareTemporaryRelease_(): void {

    this.sharedDepthDependentLocalIDs_ = void 0

    const model = this.model
    const counts = new Uint8Array( model.size )
    const children = new Map< number, number[] >()
    let unresolved = false

    const reference = ( fromLocalID: number | undefined, toLocalID: number | null | undefined ) => {

      if ( toLocalID === null || toLocalID === void 0 || toLocalID >= counts.length ) {
        return
      }

      if ( counts[ toLocalID ] < 2 ) {
        ++counts[ toLocalID ]
      }

      if ( fromLocalID !== void 0 ) {

        const edges = children.get( fromLocalID )

        if ( edges === void 0 ) {
          children.set( fromLocalID, [ toLocalID ] )
        } else {
          edges.push( toLocalID )
        }
      }
    }

    const edgeFields: [ typeof IfcBooleanResult | typeof IfcCsgSolid, number ][] =
      [ [ IfcBooleanResult, 1 ], [ IfcBooleanResult, 2 ], [ IfcCsgSolid, 0 ] ]

    model.withBoundedMemoization( () => {

      for ( const [ type, field ] of edgeFields ) {

        model.forEachReferenceInFieldOfTypes(
            [ type ],
            field,
            ( fromLocalID, toLocalID ) => {
              reference( fromLocalID, toLocalID )
            },
            ( fromLocalID ) => {

              const from = model.getElementByLocalID( fromLocalID )

              if ( from === void 0 ) {
                return
              }

              try {
                reference( fromLocalID,
                    from.extractReferenceLocalID( field, 0, type === IfcCsgSolid ? 3 : 2, false ) )
              } catch {
                unresolved = true
              }
            } )
      }

      for ( const representation of model.types( IfcRepresentation ) ) {

        try {

          // Items is field 3 of IfcRepresentation (the generated getter's
          // getOffsetCursor( 3, 0, 0 )). An inline item cannot be
          // referenced from anywhere else, so it is not counted.
          representation.forEachReferenceInField( 3, 0, 0, ( expressID ) => {

            if ( expressID !== void 0 ) {
              reference( void 0, model.resolveExpressID( expressID ) )
            }

            return true
          } )
        } catch {
          unresolved = true
        }
      }
    } )

    if ( unresolved ) {
      return
    }

    // Propagate down from every multiply referenced record. Each record is
    // visited once, so this is linear in the CSG graph.
    const shared = new Set< number >()
    const visited = new Uint8Array( counts.length )
    const stack: number[] = []

    for ( let localID = 0; localID < counts.length; ++localID ) {

      if ( counts[ localID ] < 2 || visited[ localID ] !== 0 ) {
        continue
      }

      stack.push( localID )
      visited[ localID ] = 1

      while ( stack.length > 0 ) {

        const current = stack.pop()!
        const edges = children.get( current )

        if ( this.isDepthDependentLocalID_( current ) ) {

          shared.add( current )

          // A boolean or CSG solid whose operands were not read: what is
          // under it is unknown, so keep everything depth-dependent.
          if ( edges === void 0 ) {
            return
          }
        }

        // Down every edge, whatever the record's type: sharing is a property
        // of the path, not of the record that carries it.
        for ( const child of edges ?? [] ) {

          if ( visited[ child ] === 0 ) {
            visited[ child ] = 1
            stack.push( child )
          }
        }
      }
    }

    this.sharedDepthDependentLocalIDs_ = shared
  }

  /**
   * Free the temporaries both stores took since the last call (see
   * {@link releaseTemporariesPerProduct}). A no-op unless the walk is
   * tracking them.
   *
   * Each store keeps a temporary whose native the other store holds under
   * the same local ID (the one sharing there is between them, see
   * {@link releaseCanonicalTopology}), or whose local ID a scene places.
   * Neither is expected of a temporary; the checks make the release depend
   * on nothing but the flag being accurate.
   */
  private releaseProductTemporaries_(): void {

    const store     = this.model.geometry
    const voidStore = this.model.voidGeometry

    const sharedWith = ( other: IfcModelGeometry ) =>
      ( mesh: CanonicalMesh ): boolean => {

        const held = other.peekByLocalID( mesh.localID )

        return held !== void 0 &&
          held.type === CanonicalMeshType.BUFFER_GEOMETRY &&
          mesh.type === CanonicalMeshType.BUFFER_GEOMETRY &&
          held.geometry === mesh.geometry
      }

    const sharedWithVoid = sharedWith( voidStore )
    const sharedWithBody = sharedWith( store )

    const sharedRecords = this.sharedDepthDependentLocalIDs_

    // Unknown (the scan could not resolve every reference): keep every
    // depth-dependent record, release only the leaves.
    const isSharedBoolean = ( mesh: CanonicalMesh ): boolean =>
      sharedRecords === void 0 ?
        this.isDepthDependentLocalID_( mesh.localID ) :
        sharedRecords.has( mesh.localID )

    this.temporariesReleasedCount +=
      store.releaseTrackedTemporaries( ( mesh ) =>
        this.scene.hasGeometry( mesh.localID ) || sharedWithVoid( mesh ) ||
        isSharedBoolean( mesh ) ) +
      voidStore.releaseTrackedTemporaries( ( mesh ) =>
        this.voidScene.hasGeometry( mesh.localID ) || sharedWithBody( mesh ) ||
        isSharedBoolean( mesh ) )
  }

  /**
   * Release the canonical topology of what `model.geometry` stored since the
   * last call, where {@link releaseCanonicalTopology}'s rule allows it. See
   * that field for the rule and why it is sufficient; each skip below is one
   * clause of it.
   */
  private releaseAddedTopology_(): void {

    const operands = this.booleanOperandLocalIDs_

    if ( operands === void 0 ) {
      return
    }

    const store = this.model.geometry
    const voidStore = this.model.voidGeometry

    for ( const mesh of store.takeAdditions() ) {

      if ( mesh.type !== CanonicalMeshType.BUFFER_GEOMETRY ) {
        continue
      }

      // Replaced or deleted since it was added: whatever holds the key now
      // was recorded on its own add, and is judged there.
      if ( store.peekByLocalID( mesh.localID ) !== mesh ) {
        continue
      }

      // A later boolean may read it.
      if ( operands.has( mesh.localID ) ) {
        continue
      }

      // The void store's own native, shared in by
      // applyRelVoidToRepresentation when a product's openings subtract
      // nothing; later products' rel-void passes clone it. It is stored
      // under a key derived from the item's (conway#825), so the void
      // store is read under the item's own. By identity, not by key: a
      // rel-void RESULT derives from the same item, but it is a fresh
      // native nothing clones.
      const voidMesh = voidStore.peekByLocalID( store.sourceLocalID( mesh.localID ) )

      if ( voidMesh?.type === CanonicalMeshType.BUFFER_GEOMETRY &&
          voidMesh.geometry === mesh.geometry ) {
        continue
      }

      // An engine built before the method existed.
      if ( mesh.geometry.releaseTopology === void 0 ) {
        continue
      }

      mesh.geometry.releaseTopology()
      ++this.topologyReleasedCount
    }
  }
}


/**
 * Windowed source residency for ONE `IfcRelAggregates`, paged in bounded
 * waves that FOLLOW the stepper instead of running the whole relationship
 * ahead of it.
 *
 * {@link IfcGeometryExtraction.ensureResidentForAggregateExtract} pages
 * every related product's `#ref` closure before the first product is
 * extracted, and holds all of it pinned until the last one is. That is the
 * residency ceiling inverted for exactly the models it exists for: on
 * SKYLARK250 (1,992 products, all of them under two relationships) it pins
 * 384 MiB — the entire file — against a 64 MiB window, in one `await` chain
 * with no suspension point and no progress event, before a single mesh
 * exists. conway#561 §5; #549 §7 named the same call.
 *
 * The pass those pins serve is already incremental
 * ({@link IfcGeometryExtraction.extractRelAggregateGeometryIncremental}
 * suspends between related products, and the demand pump has stepped it
 * per product since conway#550) — only the prefetch was still per
 * relationship. This paging follows that stepper:
 *
 *   - `begin` pages the part that must outlive every step: the
 *     relationship record and the relating product's closure, whose
 *     rel-voids are the master override each related product is cut with.
 *   - `ensureForStep( n )` guarantees the product the stepper extracts for
 *     its n-th yield is resident, paging forward `waveSize` products at a
 *     time and dropping the previous wave's pins as it rolls. It awaits, so
 *     the driver gets a suspension point per wave and the store's own reads
 *     reach the event loop.
 *   - `release` drops everything, and is safe to call twice.
 *
 * A wave is `waveSize` RELATED PRODUCTS, never a range of related-object
 * entries. Deciding that an entry is not a product costs no source bytes —
 * `getTypedElementByExpressID` reads the columns, and only
 * `extractProductGeometry` reads a record — so non-products are dropped
 * from the list outright by
 * {@link IfcGeometryExtraction.relatedAggregateProductLocalIDs}. That is
 * also what makes `waveSize` a real bound: a wave that had to span a run of
 * non-products to reach the next product would page the whole run at once,
 * and an `IfcTypeObject` with `RepresentationMaps` is 1,607 records of
 * closure by itself (conway#566 review).
 *
 * Only over a store that reads asynchronously. Over one with `readSync`
 * the pumps step the relationship without a pager and let each read fault
 * its window in (IfcApiProxyIfc, conway#786).
 */
export class AggregateExtractPager {

  /** Held for the relationship: its record and the relating closure. */
  private readonly basePins_ = new Set< number >()

  private readonly baseSpans_: { address: number, length: number }[] = []

  /** Held for the current wave only. */
  private wavePins_ = new Set< number >()

  private waveSpans_: { address: number, length: number }[] = []

  /** Product index the current wave starts at. */
  private waveStart_ = 0

  /** One past the last product the current wave paged. */
  private pagedThrough_ = 0

  /** Related products in record order; index n is the stepper's n-th yield. */
  private products_?: number[]

  private readonly waveSize_: number

  private released_ = false

  /**
   * Construct paging for one relationship.
   *
   * @param extraction_ The extraction whose model is being paged.
   * @param relAggregate_ The relationship this pages for.
   * @param waveSize Related products paged and held at once.
   */
  constructor(
    private readonly extraction_: IfcGeometryExtraction,
    private readonly relAggregate_: IfcRelAggregates,
    waveSize: number ) {

    this.waveSize_ = Math.max( 1, Math.floor( waveSize ) )
  }

  /**
   * Page what has to be resident for every step of this relationship.
   *
   * @return {Promise<void>} Resolves when the base is resident.
   */
  public async begin(): Promise< void > {

    if ( !this.extraction_.model.isSourceExternal ) {
      return
    }

    await this.extraction_.ensureResidentForAggregateBase(
        this.relAggregate_, this.basePins_, this.baseSpans_ )

    this.products_ =
      this.extraction_.relatedAggregateProductLocalIDs( this.relAggregate_ )

    if ( this.products_ !== void 0 ) {
      return
    }

    // A RelatedObjects list only the generated getter can resolve. It
    // materialises the whole array, so there is no per-entry cursor to
    // page against and this relationship goes back to being paged whole —
    // into the BASE pins, which live as long as the relationship does.
    await this.extraction_.ensureResidentForRelatedObjectsByGetter(
        this.relAggregate_, this.basePins_, this.baseSpans_ )
  }

  /**
   * Make the product the stepper extracts for yield `step` resident,
   * rolling the wave forward if it does not already cover it.
   *
   * At most `waveSize` product closures are pinned at any moment, whatever
   * the related-object list holds between them.
   *
   * @param step Zero-based index of the stepper's next yield.
   * @return {Promise<void>} Resolves when that product is resident.
   */
  public async ensureForStep( step: number ): Promise< void > {

    const products = this.products_

    // Undefined only for the getter fallback, which `begin` already paged
    // whole into the base pins. Past the last product the stepper has only
    // non-products left to walk over, and those need nothing.
    if ( products === void 0 || step >= products.length ) {
      return
    }

    if ( step < this.pagedThrough_ ) {
      return
    }

    this.releaseWave_()

    // From the step asked for rather than from where the last wave ended,
    // so the bound holds even for a caller that skips steps.
    this.waveStart_ = step
    this.pagedThrough_ = Math.min( products.length, step + this.waveSize_ )

    await this.extraction_.ensureResidentForAggregateProducts(
        products,
        this.waveStart_,
        this.pagedThrough_,
        this.wavePins_,
        this.waveSpans_ )
  }

  /**
   * Drop every pin this holds. Idempotent.
   */
  public release(): void {

    if ( this.released_ ) {
      return
    }

    this.released_ = true

    this.releaseWave_()

    const model = this.extraction_.model

    model.releaseSourceViews( this.basePins_ )
    model.unpinLocalIDs( this.basePins_ )
    this.basePins_.clear()

    for ( const span of this.baseSpans_ ) {
      model.unpinAddressRange( span.address, span.length )
    }

    this.baseSpans_.length = 0
  }

  /**
   * Drop the current wave's pins and views.
   */
  private releaseWave_(): void {

    const model = this.extraction_.model

    model.releaseSourceViews( this.wavePins_ )
    model.unpinLocalIDs( this.wavePins_ )

    for ( const span of this.waveSpans_ ) {
      model.unpinAddressRange( span.address, span.length )
    }

    // Fresh containers rather than cleared ones: `ensureResidentForProductExtract`
    // treats the set it is given as "already claimed and pinned", so a wave
    // must start from a set that claims nothing the previous one did.
    this.wavePins_ = new Set< number >()
    this.waveSpans_ = []
  }
}
