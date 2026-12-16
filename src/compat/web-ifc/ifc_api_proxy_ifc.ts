import {
  ConwayGeometry,
  GeometryObject,
} from '../../index'
import { Vector3 } from '../../../dependencies/conway-geom'
import { CanonicalMaterial } from '../../index'
import {
  computeDispatchKeys,
  computeRelatingLocalIDs,
  geometryDispatchKey,
  relatingLocalIDOf,
  shardOfDispatchKey,
} from '../../ifc/geometry_dispatch'
import { IfcSceneBuilder } from '../../ifc/ifc_scene_builder'
import IfcStepModel from '../../ifc/ifc_step_model'
import {
  FlatMesh,
  IfcGeometry,
  LoaderError,
  Loadersettings,
  PlacedGeometry,
  RawLineData,
  Vector,
} from './ifc_api'
import { StepExternalByteStore, WindowedStepBufferProvider } from '../../step/step_buffer_provider'
import { IfcApiModelPassthrough } from './ifc_api_model_passthrough'
import { NodeValueHandle } from './properties_passthrough'
import * as glmatrix from 'gl-matrix'
import { IDENTITY_MAT4, LARGE_COORDINATE_BUDGET_M, TRANSLATION_X, TRANSLATION_Y,
  TRANSLATION_Z, composeTransformF64, deriveCoordinationF64 } from './coordination_f64'
import {
  exceedsLargeCoordinateBudget,
  normalizeWithCentreF64,
  placementMagnitudeM,
} from './geometry_recentre'
import { IfcProperties } from './ifc_properties'
import Logger from '../../logging/logger'
import { ProgressTracker, yieldToEventLoop } from '../../core/progress'
import { DemandPrepYieldLike, formatModelLine } from '../../core/progress_log'
import {
  WasmHeapArrayConstructor, wasmHeapView,
} from '../../core/wasm_heap'
import { extractModelInfo } from '../../loaders/loading_utilities'
import {
  assertNativeSchemaSupported,
  Ifc4x3CompatRouteRequired,
  selectIfcSchemaKindForHeader,
} from '../../ifc/ifc_schema_selection'
import {
  applyIfc4x3CompatDecoding,
  buildIfc4x3CompatIndexAsync,
  Ifc4x3CompatIndex,
  Ifc4x3IneligibleError,
  maskRawArguments,
} from '../../ifc/ifc4x3_ifc4_compat'
import IfcStepParser from '../../ifc/ifc_step_parser'
import { openIfcModelFromIndex } from '../../ifc/ifc_stream_open'
import {
  exportIfcIndexSidecar,
  IfcIndexSidecarExport,
} from '../../ifc/ifc_index_sidecar_export'
import {
  hashSampledBuffer,
  hashSource,
  IndexSidecarUnsupportedError,
  SIDECAR_HASH_FNV1A_32,
} from '../../step/parsing/index_sidecar'
import ParsingBuffer from '../../parsing/parsing_buffer'
import { BufferByteSource, StoreByteSource } from '../../step/parsing/byte_source'
import {
  HashingByteSource,
  hashSourceAsync,
  sidecarHashAlgorithmId,
  sourceHashOptionsFor,
} from '../../step/parsing/source_hash'
import {
  buildIndexStreamingAsync,
  buildColumnarIndexStreamingAsync,
} from '../../step/parsing/streaming_index_builder'
import { ColumnarIndexSink } from '../../step/parsing/columnar_index'
import {
  windowedIfcPreviewChannel,
} from './ifc_windowed_preview_adapter'
import {
  ifcPreviewAdapter,
  StreamedPreviewChannel,
} from './streamed_preview_channel'
import { emitSpatialStructureImposters } from './spatial_imposter'
import EntityTypesIfc from '../../ifc/ifc4_gen/entity_types_ifc.gen'
import { StepHeader } from '../../step/parsing/step_parser'
import { ExtractResult } from '../../index'
import { AggregateExtractPager, IfcGeometryExtraction } from '../../ifc/ifc_geometry_extraction'
import { ParseResult } from '../../index'
import { releaseScratchParsingBuffer } from '../../step/parsing/step_deserialization_functions'
import Memory from '../../memory/memory'
import { FromRawLineData } from './ifc2x4_helper'
import { shimIfcEntityMap, shimIfcEntityReverseMap } from './shim_schema_mapping'
import { foreignLine, foreignLineLayout, foreignTypeOfCode } from './ifc4x3_foreign_lines'
import { EntityTypesIfcCount } from '../../ifc/ifc4_gen/entity_types_ifc.gen'
import {
  IfcProduct, IfcProductRepresentation, IfcRelAggregates, IfcRepresentationMap, IfcRoot,
} from '../../ifc/ifc4_gen'
import { CanonicalMeshType } from '../../index'
import { isNativeDeleted } from './native_geometry_liveness'
import { extractGridAxes, GridAxes } from './grid_axes'

// Batch size used when a whole-model consumer (streamAllMeshes) drains
// a deferred model's remaining products synchronously.
const DEFERRED_DRAIN_BATCH = 256

/* How many later captures re-check a scene node whose geometry did not
 * resolve when its index passed the cursor, before giving up on it. See
 * demandPendingNodes_ for why the bound exists and why the value is
 * generous rather than tuned: nothing in the corpus, PSB or D3D parks a
 * node at all, and a node that is waiting on anything real is waiting on
 * the very next extraction, not the eighth. */
// eslint-disable-next-line no-magic-numbers
const DEMAND_PARKED_NODE_RETRIES = 8

/* Moving-window size for the streamed columnar parse (matches the
 * ifc_stream_open default; the window bounds parse-time scratch, not
 * the source buffer, which the model keeps resident here). */
// eslint-disable-next-line no-magic-numbers
const STREAMED_PARSE_POOL_BYTES = 1024 * 1024

/* Store-backed open pays an await per window slide (`File.slice`).
 * 1 MiB on an 860 MB IFC is ~1700 trips; 16 MiB is ~100. The window
 * is scratch — it does not stay resident after parse. */
// eslint-disable-next-line no-magic-numbers
const STORE_PARSE_POOL_BYTES = 16 * 1024 * 1024
// eslint-disable-next-line no-magic-numbers
const BYTES_PER_MIB = 1024 * 1024

/* Set to an integer seed to reorder the demand worklists after they are
 * built. Off by default and free when unset — see permuteDemandWorklists
 * for what it is for (conway#640). */
const WORKLIST_PERMUTATION_ENV = 'CONWAY_PERMUTE_WORKLIST'

/* xorshift32's shift triple. Named rather than inlined because they ARE
 * the generator: change one and every seed names a different permutation,
 * which would silently invalidate any run record that cites a seed. */
// eslint-disable-next-line no-magic-numbers
const XORSHIFT_SHIFT_A = 13
// eslint-disable-next-line no-magic-numbers
const XORSHIFT_SHIFT_B = 17
const XORSHIFT_SHIFT_C = 5

/* 2^32 — the divisor that turns the generator's uint32 into the [0, 1)
 * fraction Fisher-Yates indexes with. */
// eslint-disable-next-line no-magic-numbers
const UINT32_RANGE = 4294967296

/**
 * The permutation seed this process asks for, if any.
 *
 * Reads the environment defensively: this module runs in the browser as
 * well, where `process` is not defined, and an unset lever must cost
 * nothing rather than throw.
 *
 * @return {number | undefined} The seed, or undefined when the lever is
 * off or its value is not a finite number.
 */
function worklistPermutationSeed(): number | undefined {

  const raw = typeof process === 'undefined' ?
    void 0 : process.env[WORKLIST_PERMUTATION_ENV]

  if (raw === void 0 || raw === '') {
    return void 0
  }

  const seed = Number(raw)

  return Number.isFinite(seed) ? seed : void 0
}

/**
 * Fisher-Yates over `items`, in place, driven by a seeded xorshift32.
 *
 * Seeded rather than `Math.random` because the experiment this serves
 * compares two whole model loads: an order nobody can name again is not a
 * result, it is an anecdote.
 *
 * @param items The list to reorder.
 * @param seed The permutation seed.
 */
function permuteInPlace<Element>(items: Element[], seed: number): void {

  // xorshift32 has a fixed point at zero — seeded there it emits zero
  // forever and the "shuffle" is the identity, which would read as a clean
  // null result rather than as a misconfigured run.
  let state = (seed | 0) === 0 ? 1 : seed | 0

  for (let where = items.length - 1; where > 0; --where) {

    state ^= state << XORSHIFT_SHIFT_A
    state ^= state >>> XORSHIFT_SHIFT_B
    state ^= state << XORSHIFT_SHIFT_C

    const pick = Math.floor(((state >>> 0) / UINT32_RANGE) * (where + 1))
    const held = items[where]

    items[where] = items[pick]
    items[pick] = held
  }
}

/**
 * Reorder worklists that are about to be adopted, under
 * `CONWAY_PERMUTE_WORKLIST`. A no-op — not even a copy — when unset.
 *
 * **Why this exists (conway#640).** A sharded load builds a small
 * population of one model's geometries differently from an unsharded one.
 * The diagnosis localises that to extraction ORDER rather than to
 * sharding: the geometry cache is keyed by representation-item local ID
 * and is last-writer-wins (`ifc_model_geometry.ts` `add`), while the
 * rel-void path writes into it a solid cut in the absolute frame of
 * whichever product is being walked — so which product touches a shared
 * key last decides that key's content. Sharding changes that order, but so
 * would anything else, and the claim can only be settled by an experiment
 * that changes ONLY the order.
 *
 * That is what this is, and why it runs here: after the worklists are
 * built and after any shard has narrowed them, before anything reads them.
 * Membership is untouched — the same products and the same relationships,
 * walked in a different sequence — so a divergence between two seeds on
 * one unsharded load is order-dependence with no sharding in the picture.
 *
 * Kept as a permanent lever rather than a throwaway patch: order
 * dependence is not the kind of defect that stays fixed by itself, and
 * this is the cheapest check that it has not come back.
 *
 * @param products The product worklist, reordered in place.
 * @param aggregates The rel-aggregates worklist, reordered in place.
 */
function permuteDemandWorklists(
    products: number[],
    aggregates: number[]): void {

  const seed = worklistPermutationSeed()

  if (seed === void 0) {
    return
  }

  // Two streams rather than one: the passes run one after the other, so a
  // single generator would give the aggregates whatever state the products
  // happened to leave it in — correlated with the product count, which is
  // exactly what a second seeded run is supposed to hold fixed.
  permuteInPlace(products, seed)
  permuteInPlace(aggregates, seed + 1)

  Logger.warning(
      `[worklist] ${WORKLIST_PERMUTATION_ENV}=${seed}: demand worklists ` +
      `permuted (${products.length} products, ${aggregates.length} ` +
      'rel-aggregates). Output is not comparable to an unpermuted load.')
}

/**
 * The coordination frame spatial-structure imposters compose under.
 *
 * With COORDINATE_TO_ORIGIN on, that is whatever frame the preview
 * channel latched (undefined when it never captured an instance — the
 * imposter walk then derives an equivalent one itself). With it OFF the
 * durable capture composes against a bare identity, so the plates must
 * too, or they would be the only thing in the scene in metres and Y-up.
 *
 * @param settings The open's loader settings.
 * @param previewCoordination The preview channel's latched frame.
 * @return {ArrayLike<number> | undefined} The frame, or undefined to let
 * the imposter walk derive one.
 */
function imposterCoordination(
    settings: Loadersettings | undefined,
    previewCoordination: number[] | undefined ): ArrayLike< number > | undefined {

  return settings?.COORDINATE_TO_ORIGIN === true ?
    previewCoordination : IDENTITY_MAT4
}

/**
 * Everything parse/extraction produces that the proxy constructor's tail
 * (mesh vectors, statistics) consumes — precomputed by createAsync so the
 * cooperative path can await mid-parse, or computed synchronously inside
 * the constructor for the classic OpenModel path.
 */
interface IfcProxyLoadState {
  conwaywasm: ConwayGeometry
  /** True when opened without extraction (createDeferred). */
  deferred?: boolean
  /** Coordination matrix the parse-time preview channel derived (slice
   * A2) — adopted by the durable capture so both share one frame. */
  previewCoordinationMatrix?: number[]
  /** True when a parse-time preview channel ran and emitted. Recorded
   * separately from the matrix above, which only exists when recentring
   * was on — sharding has to know about the preview either way. */
  previewEmitted?: boolean
  allTimeStart: number
  stepHeader: StepHeader
  model: IfcStepModel
  scene: IfcSceneBuilder
  conwayGeometry: IfcGeometryExtraction
  geometryTimeInMs: number
  /** Parse tracker, kept so the deferred batch pump can emit Geometry. */
  tracker?: ProgressTracker
}

/**
 * The proxy for IFC from the shim.
 */
/**
 * The placements of a FlatMesh whose native geometry is still alive.
 *
 * Liveness is `isNativeDeleted` first — embind's own predicate, which costs
 * a property read — with the cheapest call that touches the native kept as
 * the backstop for a handle that is unusable for some other reason. Only
 * used on the degraded StreamAllMeshes path, where the alternative is
 * handing a consumer a handle that aborts on read.
 *
 * @param mesh The accumulated per-entity mesh.
 * @param geometryMap Express ID to [geometry, material, transform].
 * @return {PlacedGeometry[]} The placements still backed by live geometry.
 */
function livePlacements(
    mesh: FlatMesh,
    geometryMap: Map<number, [GeometryObject, CanonicalMaterial, number[]]> ):
    PlacedGeometry[] {

  const live: PlacedGeometry[] = []

  for (let where = 0; where < mesh.geometries.size(); ++where) {

    const placed = mesh.geometries.get(where)
    const entry = geometryMap.get(placed.geometryExpressID)

    if (entry === void 0 || isNativeDeleted(entry[0])) {
      continue
    }

    try {
      entry[0].GetVertexDataSize()
      live.push(placed)
    } catch {
      /* Native freed by eviction — drop the placement. */
    }
  }

  return live
}


export class IfcApiProxyIfc implements IfcApiModelPassthrough {

  fs?: any = undefined

  model:
    [IfcStepModel,
      IfcSceneBuilder,
      Map<number, [Vector<PlacedGeometry>, FlatMesh]>,
      Map<number, [GeometryObject, CanonicalMaterial, number[]]>,

      Vector<FlatMesh>, glmatrix.mat4]
  conwaywasm: ConwayGeometry

  /** The extraction behind this model (drives the deferred batch pump). */
  private conwayGeometry_: IfcGeometryExtraction

  /** Was this model opened without extraction (DEFER_GEOMETRY)? */
  private deferredMode_: boolean = false

  /**
   * Did the open declare the caller the owner of the pumped mesh stream
   * (STREAMING_CONSUMER)? When true the delta capture hands each FlatMesh to
   * the callback and keeps nothing: meshMap and vectorFlatMesh stay empty
   * for the model's whole pumped life, and a late whole-model ask is served
   * by re-walking the scene (see recaptureWholeModel_).
   *
   * Deliberately ANDed with deferredMode_ at the one place it is set: on a
   * classic open there is no pump, so there is no accumulation the flag
   * could suppress, and letting it be true there would only give
   * streamAllMeshes a branch it can never need.
   */
  private streamingConsumer_: boolean = false

  /**
   * The array behind model[4]'s hand-rolled Vector<FlatMesh>. Held so
   * recaptureWholeModel_ can truncate the spine — Vector has push but no
   * clear, and a re-walk that appends to whatever a previous one left would
   * make LoadAllGeometry return each entity once per call.
   */
  private readonly flatMeshArray_: FlatMesh[]

  /** Parse/load tracker — deferred opens resume it for the Geometry phase. */
  private progressTracker_?: ProgressTracker

  /** True once beginPhase('geometry') has fired for this deferred pump. */
  private geometryPhaseStarted_: boolean = false

  /** Deferred-mode product worklist (file order), lazily enumerated. */
  private demandProducts_?: number[]

  /**
   * What the worklist build cost, recorded by whichever builder installed
   * the worklists. Undefined until then — a model that never pumps has no
   * prep to report, and reporting zeros would be indistinguishable from a
   * build that was instantaneous.
   */
  private demandPrepYield_?: DemandPrepYieldLike

  /**
   * Deferred capture watermarks: entity localID -> how many of its
   * placed instances (in scene-walk order) have been captured. Shared
   * (mapped) geometry attributes instances to an entity from OTHER
   * products' extractions, so an entity's instance set grows across
   * batches - the watermark makes each instance captured exactly once,
   * in the same order the classic single walk would process it.
   */
  /**
   * How much of the scene array the delta capture has consumed. The scene
   * is append-only, so this is a stable cursor: everything a batch adds
   * sits above it. Replaces the per-entity walk watermark this used to
   * keep, which existed only because the capture restarted its walk from
   * zero every batch — an O(batches x scene) cost that dominated on
   * instance-dense models (D3D: 562k instances, 1182 batches at size 64).
   */
  private demandSceneCursor_ = 0

  /**
   * Node indices walkFrom yielded without resolvable geometry, against the
   * number of times a later capture has re-checked them. Parked because a
   * cursor passes each index once, where the whole-scene walk this replaced
   * re-checked every node on every call. See IfcSceneBuilder.walkFrom.
   *
   * Bounded by DEMAND_PARKED_NODE_RETRIES because not every unresolved node
   * is waiting on something: extraction can append a scene node and then
   * fail to cache geometry for it (extractSweptDiskSolid returns early on a
   * failed directrix; extractRepresentationItem still calls addGeometry),
   * and no amount of re-checking makes a deterministic failure resolve.
   * Retrying those forever would be O(batches x unresolvable) — still under
   * the O(batches x scene) this replaced, but unbounded in batch count for
   * no benefit. Expiring after a fixed number of attempts makes the total
   * retry work O(retries x unresolvable) regardless of batch size.
   *
   * Measured at zero on every model available here — the 12-model smoke
   * corpus, PSB, and D3D (which logs exactly the malformed-geometry errors
   * that produce this case) all park nothing — so this path is a
   * correctness guard rather than a hot path, and its constant is chosen to
   * be generous rather than tuned.
   */
  private readonly demandPendingNodes_ = new Map<number, number>()

  /** Cursor into demandProducts_ — products before it are extracted. */
  /* Which shard of the model this instance extracts, or undefined for all
   * of it. See setGeometryShard. */
  private shard_?: { index: number, count: number }

  private demandCursor_ = 0

  /**
   * Tail of the async pump's serialisation chain — resolved when no pump
   * call holds the lock, otherwise pending until the current one releases.
   *
   * The pump body reads `demandCursor_`, awaits a prefetch, and only then
   * writes the cursor back, so two overlapping calls would select the same
   * batch and could write the cursor backward. Every entry into that body
   * queues behind this. See extractGeometryBatchAsync for the full account
   * and for why conway#660 is what made it reachable.
   */
  private pumpChain_: Promise<void> = Promise.resolve()

  /**
   * Tail of the whole-model ask's serialisation chain — the same shape as
   * pumpChain_, one level up.
   *
   * An ask suspends the geometry budget for its whole duration and captures
   * a `degraded` snapshot alongside it, so exactly one ask may own that
   * suspension at a time. Two overlapping asks would each snapshot the
   * other's suspended (infinite) budget as the value to restore, and the
   * first to finish would re-enable eviction underneath the second — whose
   * snapshot then says "nothing was ever evicted" while its geometry is
   * being freed. See streamAllMeshesAsync.
   */
  private askChain_: Promise<void> = Promise.resolve()

  /**
   * True while a whole-model ask holds the geometry budget suspended, which
   * is what makes {@link setGeometryBudget} defer instead of applying.
   */
  private budgetSuspendedForAsk_ = false

  /**
   * The budget a caller asked for while an ask held the suspension, already
   * normalised the way GeometryResidency.setBudgetBytes normalises it.
   * Undefined when nothing was requested; applied by the ask on its way out
   * in place of the value it suspended.
   */
  private pendingBudgetBytes_?: number

  /**
   * Whether the store-backed pump has dropped the source views earlier
   * readers left behind (StepModelBase.releaseAllSourceViews), which it does
   * once, on its first batch over a store that faults windows in. See the
   * note in pumpGeometryBatchAsync_.
   */
  private sourceViewsSwept_ = false

  /** Wall-clock split of the store-backed batch pump (profile script). */
  private readonly extractProfile_ = {
    prefetchMs: 0,
    extractMs: 0,
    releaseMs: 0,
    batches: 0,
    lastPins: 0,
    pinMax: 0,
  }

  /**
   * Deferred-mode rel-aggregates worklist, pumped batch-by-batch AFTER
   * the product cursor completes. Classic's whole-model walk follows
   * its product loop with a second pass extracting every
   * IfcRelAggregates related product using the relating object's
   * rel-voids. Aggregate-target products are EXCLUDED from
   * demandProducts_ (see aggregateTargetLocalIDs) so this pass is their
   * first and only extraction — content is final when their instances
   * are captured, and no placement is ever appended over an
   * already-delivered one (the ILNA missing-facades / 388_4
   * duplicate-placement class).
   *
   * Local IDs, like demandProducts_, and resolved to an entity only when
   * the pass reaches one (relAggregateAt_). Holding the entities instead
   * pinned the whole source after a spill (bldrs-ai/Share#2139): an
   * entity memoises every entity it has read through, each keeps its own
   * descriptor, and a descriptor's `buffer` is a view of the source.
   * `spillSourceToExternalStore` -> `invalidate(true)` drops the model's
   * descriptor cache but cannot reach descriptors held from outside it,
   * so on a buffered open the IfcRelAggregates in this list -> their
   * RelatingObject -> units, placements, ... kept the whole buffer alive
   * for the life of the model. A local ID resolved after the spill gets a
   * fresh descriptor that pages through the store.
   */
  private demandAggregates_?: number[]

  /** Cursor into demandAggregates_ — items before it are extracted. */
  private demandAggregatesCursor_ = 0

  /**
   * Running total of stepper steps the aggregates pass will cost, indexed
   * like demandAggregates_: entry i is the steps for relationships
   * `[0, i)`, so the array is one longer than the worklist and its last
   * entry is the pass's whole cost.
   *
   * **The unit is one pump budget unit, not one product** (conway#565).
   * A relationship costs `products + 1`: the stepper yields once per
   * related product it extracts, and the final `next()` that returns
   * `done` also spends a unit of the pump's budget. Counting products
   * alone would leave `extracted` and `remaining` disagreeing by one per
   * relationship at every boundary, which is the wrinkle #565 flagged to
   * decide rather than trip over. In this unit they are commensurate:
   * `remaining` falls by exactly what `extracted` reports.
   *
   * Undefined until a worklist is adopted.
   */
  private demandAggregateStepPrefix_?: number[]

  /**
   * The relationship at demandAggregatesCursor_, part-way through its
   * related products. A batch budget subdivides ONE relationship rather
   * than being spent whole on it: an aggregate-structured model puts all
   * of its geometry in this pass, so budgeting per relationship makes the
   * budget meaningless and gives the caller a single unyielding call for
   * the whole model (conway#549 §7 — SKYLARK250 gets two budget units for
   * 1,992 products). Undefined between relationships.
   */
  private demandAggregateStepper_?: Generator< number, void, undefined >

  /**
   * Source residency for the relationship demandAggregateStepper_ is
   * walking, released when it finishes. It outlives the batch that started
   * it — the relationship's products have to stay readable across as many
   * pump calls as the stepper takes — but it no longer pages the whole
   * relationship up front: the pager pages a bounded wave of related
   * products as the stepper reaches them and drops the wave behind it
   * (conway#561 §5). Undefined between relationships, and on a resident
   * source, which has nothing to page.
   */
  private demandAggregatePager_?: AggregateExtractPager

  /**
   * Yields taken from demandAggregateStepper_ so far, which is what
   * demandAggregatePager_ pages against — the stepper yields once per
   * related product it extracts.
   */
  private demandAggregateSteps_ = 0

  /**
   * Coordination matrix the deferred capture derived (or adopted from
   * the parse-time preview channel). Kept OFF the model tuple's slot 5
   * deliberately: classic streamAllMeshes derives its coordination into
   * a local and getCoordinationMatrix therefore returns identity —
   * consumers (Share) stamp that result onto the assembled model, so a
   * deferred open must present the same identity or coordination would
   * apply twice. This field is only the pump's internal multi-call
   * memory.
   */
  private demandCoordination_?: number[]

  /** Whether a parse-time preview channel already emitted for this model.
   * The preview runs during open, before a shard can be claimed, so its
   * output is never partitioned (see setGeometryShard). */
  private previewEmitted_ = false

  /**
   * True while an adopted preview-channel coordination frame is still
   * unvalidated against the durable walk's first geometry. A model can
   * carry geometry in more than one frame (ISSUE_129: a local-scale
   * annotation previews first while the body is georeferenced at
   * ~8.3e6 m), so a frame anchored on the wrong unit leaves the body
   * raw — the Share#1634 browser-vs-node divergence, which was really
   * preview-vs-no-preview. streamNewMeshes_ clears this on its first
   * geometry, re-deriving from it when the adopted frame fails the
   * large-coordinate budget.
   */
  private demandCoordinationFromPreview_: boolean = false

  /**
   * Latch for the "recentre did not recentre" report, so a georeferenced
   * model logs one line and not one per placement.
   *
   * COORDINATE_TO_ORIGIN exists to bring a model inside
   * LARGE_COORDINATE_BUDGET_M; a composed placement still beyond it means
   * the frame failed, and there is no other symptom until a user notices
   * the render jittering. Ecobau.ifc emitted 3,691 placements at 2.9e6 m
   * for months with nothing in the log (Share#1634).
   */
  private largeCoordinateReported_ = false

  /**
   * True when the coordination frame was HANDED to this instance rather than
   * derived from its own first geometry (see setCoordinationFrame).
   *
   * The distinction is what makes a recentred model shardable. A derived
   * frame is anchored on whichever product this instance happened to extract
   * first, so N workers derive N frames and their outputs merge shifted by
   * whole recentre cells; a supplied one is the same for every worker by
   * construction, which is the only property the refusals in
   * checkShardPreconditions_ were ever protecting.
   */
  private coordinationSupplied_: boolean = false

  /**
   * Did this model open from an IFC4X3 header? Retained from the load state
   * (the proxy keeps no header) so the sidecar export can refuse it even
   * when the compat route had nothing to mask — see `exportIndexSidecar`.
   */
  private readonly openedFromIfc4x3Header_: boolean

  _isCoordinated: boolean = false
  linearScalingFactor: number = 1
  identity: number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

  // Initialize the matrix using an array
  NormalizeMat: glmatrix.mat4 = glmatrix.mat4.fromValues(
      1, 0, 0, 0,  // First column
      0, 0, -1, 0, // Second column
      0, 1, 0, 0,  // Third column
      0, 0, 0, 1,   // Fourth column
  )

  /**
   * Contains all the logic and methods regarding properties, psets, qsets, etc.
   */
  properties = new IfcProperties(this)

  /**
   * Construct wwih a wasm module.
   *
   * @param wasmModule The wasm module.
   */
  // eslint-disable-next-line require-jsdoc
  constructor(
      public readonly modelID: number,
      data: Uint8Array,
      private readonly wasmModule: any,
      private readonly settings?: Loadersettings,
      precomputed?: IfcProxyLoadState ) {

    // The cooperative path (createAsync) parses/extracts before construction
    // so it can await mid-load; the classic OpenModel path does it here,
    // synchronously. Both share the tail below (mesh vectors, statistics).
    const loadState = precomputed ??
      IfcApiProxyIfc.parseAndExtract(modelID, data, new ConwayGeometry(wasmModule), settings)

    this.conwaywasm = loadState.conwaywasm
    this.conwayGeometry_ = loadState.conwayGeometry
    this.openedFromIfc4x3Header_ =
      IfcApiProxyIfc.isIfc4x3Header( loadState.stepHeader )
    this.deferredMode_ = loadState.deferred === true

    // Only a deferred open has a pump, and only a pump accumulates — see
    // streamingConsumer_ for why the AND lives here rather than at each use.
    this.streamingConsumer_ =
      this.deferredMode_ && settings?.STREAMING_CONSUMER === true

    this.progressTracker_ = loadState.tracker

    const statistics = Logger.getStatistics(modelID)

    const {
      allTimeStart,
      stepHeader,
      model,
      scene,
      conwayGeometry,
      geometryTimeInMs: executionTimeInMs,
    } = loadState

    // M3's budgeted arena. Applied here rather than at parse time because
    // the model only exists now, and eviction cannot matter before the first
    // pump batch anyway. Absent or non-positive leaves it unlimited, which
    // is every pre-existing consumer's behaviour.
    if ( settings?.GEOMETRY_BUDGET_MB !== void 0 ) {

      model.geometryResidency.setBudgetBytes(
          settings.GEOMETRY_BUDGET_MB * BYTES_PER_MIB )
    }

    // get linear scaling factor
    this.linearScalingFactor = conwayGeometry.getLinearScalingFactor()

    const ifcProjectName = conwayGeometry.getIfcProjectName()

    if (ifcProjectName !== null) {
      statistics?.setProjectName(ifcProjectName)
    }

    // build packed mesh model
    // const packedMeshModel = scene.buildPackedMeshModel()

    const vectorGeometryMap = new Map<number, [Vector<PlacedGeometry>, FlatMesh]>()

    const geometryMap = new Map<number, [GeometryObject, CanonicalMaterial, number[]]>()

    // dummy vars
    const dummyColor = {
      x: 0,
      y: 0,
      z: 0,
      w: 0,
    }

    // Single PlacedGeometry variable
    const singlePlacedGeometry: PlacedGeometry = {
      color: dummyColor,
      geometryExpressID: 0, // replace with actual ID
      flatTransformation: this.identity,
    }

    // eslint-disable-next-line no-array-constructor
    const placedGeometryArray = new Array<PlacedGeometry>()

    // Vector of PlacedGeometry
    const vectorOfPlacedGeometry: Vector<PlacedGeometry> = {
      get(index: number): PlacedGeometry {
        if (index >= placedGeometryArray.length) {
          return singlePlacedGeometry
        }

        return placedGeometryArray[index]
      },
      size(): number {
        return placedGeometryArray.length
      },
      push(parameter: PlacedGeometry): void {
        placedGeometryArray.push(parameter)
      },
    }

    // eslint-disable-next-line no-array-constructor
    const flatMeshArray = new Array<FlatMesh>()
    const flatMeshDummy: FlatMesh = {
      geometries: vectorOfPlacedGeometry,
      expressID: 0, // replace with actual expressID
    }

    // Vector of FlatMesh
    const vectorFlatMesh: Vector<FlatMesh> = {
      get(index: number): FlatMesh {
        if (index >= placedGeometryArray.length) {
          return flatMeshDummy
        }

        return flatMeshArray[index]
      },
      size(): number {
        // Your implementation here
        return flatMeshArray.length
      },
      push(parameter: FlatMesh): void {
        flatMeshArray.push(parameter)
      },
    }

    const coordinationMatrix: glmatrix.mat4 = glmatrix.mat4.create()

    this.flatMeshArray_ = flatMeshArray

    this.model = [
      model,
      scene,
      vectorGeometryMap,
      geometryMap,
      vectorFlatMesh,
      coordinationMatrix,
    ]

    // save settings
    this.settings = settings

    // Deferred opens whose preview channel already established the
    // coordination frame: adopt it, so the durable capture skips its own
    // derivation and places exactly where the preview did. (Internal
    // only — getCoordinationMatrix stays identity, see
    // demandCoordination_.)
    this.previewEmitted_ = loadState.previewEmitted === true

    if (this.deferredMode_ && loadState.previewCoordinationMatrix !== void 0) {
      this.demandCoordination_ = loadState.previewCoordinationMatrix
      this._isCoordinated = true
      // Adopted, not derived: validate against the durable walk's first
      // geometry before trusting it (see demandCoordinationFromPreview_).
      this.demandCoordinationFromPreview_ = true
    }

    let FILE_NAME = stepHeader.headers.get('FILE_NAME')

    if (FILE_NAME !== void 0) {
      // strip start / end parenthesis
      FILE_NAME = FILE_NAME.substring(1, FILE_NAME.length - 1)
    }

    const ifcVersion = stepHeader.headers.get('FILE_SCHEMA')

    const allTimeEnd = Date.now()

    const allTime = allTimeEnd - allTimeStart

    statistics?.setLoadStatus('OK')
    statistics?.setWriter('ifc-web-ifc-proxy')
    statistics?.setTotalTime(allTime)

    if (ifcVersion !== void 0) {
      statistics?.setVersion(ifcVersion)
    }

    if (FILE_NAME !== void 0) {
      const fileNameSplit: string[] = this.parseFileHeader(FILE_NAME)

      // eslint-disable-next-line no-magic-numbers
      if (fileNameSplit.length > 5) {
        const preprocessorVersion = fileNameSplit[5]
        const originatingSystem = fileNameSplit[6]

        statistics?.setPreprocessorVersion(preprocessorVersion)
        statistics?.setOriginatingSystem(originatingSystem)
      }
    }

    statistics?.setMemoryStatistics(Memory.checkMemoryUsage())

    statistics?.setGeometryTime(executionTimeInMs)
    // eslint-disable-next-line no-magic-numbers
    statistics?.setGeometryMemory(scene.model.geometry.calculateGeometrySize() / (1024 * 1024))

    // conway#740: numerator of the partial-load fraction against the
    // IfcProduct count the parse already recorded. On a deferred open it is
    // 0 until the pump runs, and IfcAPI refreshes it as it does.
    statistics?.setProductsWithGeometryCount(scene.geometryOwnerCount)
  }

  /**
   * Distinct products with at least one built, placed geometry so far
   * (conway#740) — see IfcSceneBuilder.geometryOwnerCount.
   *
   * @return {number} The count.
   */
  getProductsWithGeometryCount(): number {
    return this.model[1].geometryOwnerCount
  }

  /**
   * Cooperative construction (conway extension, used by OpenModelAsync):
   * identical parse/extraction to the constructor path, but periodically
   * yields to the event loop so progress UI can repaint — issue #301 §2.
   *
   * @param modelID The model ID being opened.
   * @param data The IFC data buffer.
   * @param wasmModule The wasm module.
   * @param settings Loader settings (ON_PROGRESS is honored).
   * @return {Promise<IfcApiProxyIfc>} The constructed proxy.
   */
  public static async createAsync(
      modelID: number,
      data: Uint8Array,
      wasmModule: any,
      settings?: Loadersettings ): Promise<IfcApiProxyIfc> {

    const loadState = await IfcApiProxyIfc.parseAndExtractAsync(
        modelID, data, new ConwayGeometry(wasmModule), settings)

    return new IfcApiProxyIfc(modelID, data, wasmModule, settings, loadState)
  }

  /**
   * Streamed-open construction (conway extension, used by
   * OpenModelStreamed): the parse runs through the streaming columnar
   * indexer, so the model's index is columnar from birth and the
   * per-record object phase — the dominant JS-heap cost of the classic
   * parse on large models — never exists. Geometry extraction is the
   * same cooperative path OpenModelAsync uses, and everything
   * downstream (meshes, properties, SpillModelSource) behaves
   * identically to a classic open.
   *
   * @param modelID The model ID being opened.
   * @param data The IFC data buffer.
   * @param wasmModule The wasm module.
   * @param settings Loader settings (ON_PROGRESS is honored).
   * @return {Promise<IfcApiProxyIfc>} The constructed proxy.
   */
  public static async createStreamed(
      modelID: number,
      data: Uint8Array,
      wasmModule: any,
      settings?: Loadersettings ): Promise<IfcApiProxyIfc> {

    const loadState = await IfcApiProxyIfc.parseColumnarAndExtractAsync(
        modelID, data, new ConwayGeometry(wasmModule), settings)

    return new IfcApiProxyIfc(modelID, data, wasmModule, settings, loadState)
  }

  /**
   * Deferred-geometry streamed open (conway extension; slice A of
   * Share's demand/tiled rendering — design doc
   * demand-tiled-rendering.md): identical streamed columnar parse, but
   * NO geometry extraction happens at open. The proxy registers with an
   * empty scene wired to the demand-extraction seam; callers then pump
   * {@link extractGeometryBatch} to extract products in file-order
   * batches, receiving each batch's meshes incrementally — the scene,
   * properties, and spatial structure work from the first batch.
   *
   * @param modelID The model ID being opened.
   * @param data The IFC data buffer.
   * @param wasmModule The wasm module.
   * @param settings Loader settings (ON_PROGRESS is honored for parse).
   * @return {Promise<IfcApiProxyIfc>} The constructed proxy.
   */
  public static async createDeferred(
      modelID: number,
      data: Uint8Array,
      wasmModule: any,
      settings?: Loadersettings ): Promise<IfcApiProxyIfc> {

    const loadState = await IfcApiProxyIfc.parseColumnarAndExtractAsync(
        modelID, data, new ConwayGeometry(wasmModule), settings, true)

    return new IfcApiProxyIfc(modelID, data, wasmModule, settings, loadState)
  }

  /**
   * M1b store-backed open: parse through a moving window over `store`
   * and keep the model windowed from birth — the source is never held
   * as one `ArrayBuffer`. Geometry extract pages product closures
   * through {@link extractGeometryBatchAsync}.
   *
   * @param modelID The model ID being opened.
   * @param store External store holding the source bytes.
   * @param wasmModule The wasm module.
   * @param settings Loader settings (ON_PROGRESS is honored).
   * @return {Promise<IfcApiProxyIfc>} The constructed proxy.
   */
  public static async createFromStore(
      modelID: number,
      store: StepExternalByteStore,
      wasmModule: any,
      settings?: Loadersettings ): Promise<IfcApiProxyIfc> {

    const loadState = await IfcApiProxyIfc.parseColumnarFromStore(
        modelID, store, new ConwayGeometry(wasmModule), settings,
        settings?.DEFER_GEOMETRY === true )

    return new IfcApiProxyIfc(modelID, new Uint8Array( 0 ), wasmModule, settings, loadState)
  }

  /**
   * Index-first open (conway#541): take the entity index the caller
   * already has — a sidecar built by a coordinator's parse, or persisted
   * from a previous visit — and skip the parse entirely. Everything after
   * the index is the store-backed open, unchanged.
   *
   * @param modelID The model ID being opened.
   * @param store External store holding the source bytes.
   * @param sidecar The serialised index.
   * @param wasmModule The wasm module.
   * @param settings Loader settings (ON_PROGRESS is honored).
   * @return {Promise<IfcApiProxyIfc>} The constructed proxy.
   */
  public static async createFromIndex(
      modelID: number,
      store: StepExternalByteStore,
      sidecar: Uint8Array,
      wasmModule: any,
      settings?: Loadersettings ): Promise<IfcApiProxyIfc> {

    const loadState = await IfcApiProxyIfc.parseColumnarFromIndex(
        modelID, store, sidecar, new ConwayGeometry(wasmModule), settings,
        settings?.DEFER_GEOMETRY === true )

    return new IfcApiProxyIfc(modelID, new Uint8Array( 0 ), wasmModule, settings, loadState)
  }


  /**
   * Log + record the header parse result on the model statistics.
   *
   * @param result0 The header parse result.
   * @param bufferInput The parsing buffer (for line numbers).
   * @param modelID The model ID (for statistics lookup).
   */
  private static reportHeaderParseResult(
      result0: ParseResult,
      bufferInput: ParsingBuffer,
      modelID: number ): void {

    const statistics = Logger.getStatistics(modelID)

    switch (result0) {
      case ParseResult.COMPLETE:

        break

      case ParseResult.INCOMPLETE:

        Logger.warning('Parse incomplete but no errors')
        statistics?.setLoadStatus('HEADER PARSE: INCOMPLETE')
        break

      case ParseResult.INVALID_STEP:

        Logger.error('Error: Invalid STEP detected in parse, but no syntax error detected')
        statistics?.setLoadStatus('HEADER PARSE: INVALID_STEP')
        break

      case ParseResult.MISSING_TYPE:

        Logger.warning('Error: missing STEP type, but no syntax error detected')
        statistics?.setLoadStatus('HEADER PARSE: MISSING_TYPE')
        break

      case ParseResult.SYNTAX_ERROR:

        Logger.error(`Error: Syntax error detected on line ${bufferInput.lineCount}`)
        statistics?.setLoadStatus('HEADER PARSE: SYNTAX_ERROR')
        break

      default:
    }
  }

  /**
   * Refuse an IFC4X3 file on the sidecar (index-first) open. That path
   * restores its index from a sidecar instead of parsing, so it has neither
   * the keyword set eligibility needs nor the translated-record masks the
   * IFC4-compatible route applies (ifc4x3_ifc4_compat.ts). A 4X3 file must
   * be opened through a parsing entry point. In practice
   * `openIfcModelFromIndex` already refuses first, via
   * `assertNativeSchemaSupported`; this keeps the compat surface's
   * statistics bookkeeping for it.
   *
   * @param modelID The model ID being opened (for statistics).
   * @param stepHeader The parsed STEP header.
   * @throws {Error} If the file is IFC4X3-family: recognised, or
   * unrecognised (`UnrecognizedIfc4x3SchemaError`, thrown by
   * `selectIfcSchemaKindForHeader` itself).
   */
  private static assertSchemaSupported(
      modelID: number,
      stepHeader: StepHeader ): void {

    if ( selectIfcSchemaKindForHeader( stepHeader ) === 'ifc4x3' ) {

      const statistics = Logger.getStatistics(modelID)

      statistics?.setLoadStatus('UNSUPPORTED_SCHEMA')

      throw new Error(
          'IFC4X3 schema detected: the index-first open has no parse to ' +
          'decide IFC4-compatible eligibility from — open the file through ' +
          'a parsing entry point.' )
    }
  }

  /**
   * Run an IFC4-compatible IFC4X3 build (ifc4x3_ifc4_compat.ts), recording
   * a refusal on the model statistics the way the pre-route schema gate did
   * (bldrs-ai/conway#713), so `OpenModel*` reports `UNSUPPORTED_SCHEMA` and
   * returns -1 through the factory's normal failure path.
   *
   * @param modelID The model ID being opened (for statistics).
   * @param build The build to run.
   * @return {Promise<T>} The build's result.
   * @throws {Ifc4x3IneligibleError} For an ineligible file.
   */
  private static async ifc4x3CompatOrRefuse< T >(
      modelID: number,
      build: () => T | Promise< T > ): Promise< T > {

    try {
      return await build()
    } catch ( error ) {

      if ( error instanceof Ifc4x3IneligibleError ) {
        Logger.getStatistics(modelID)?.setLoadStatus('UNSUPPORTED_SCHEMA')
      }

      throw error
    }
  }

  /**
   * Synchronous twin of {@link ifc4x3CompatOrRefuse}.
   *
   * @param modelID The model ID being opened (for statistics).
   * @param build The build to run.
   * @return {T} The build's result.
   * @throws {Ifc4x3IneligibleError} For an ineligible file.
   */
  private static ifc4x3CompatOrRefuseSync< T >( modelID: number, build: () => T ): T {

    try {
      return build()
    } catch ( error ) {

      if ( error instanceof Ifc4x3IneligibleError ) {
        Logger.getStatistics(modelID)?.setLoadStatus('UNSUPPORTED_SCHEMA')
      }

      throw error
    }
  }

  /**
   * Build the progress tracker for a load, when the settings carry an
   * ON_PROGRESS callback.
   *
   * @param settings Loader settings.
   * @return {ProgressTracker | undefined} The tracker, if progress is wanted.
   */
  private static makeTracker(
      settings: Loadersettings | undefined ): ProgressTracker | undefined {

    if (settings?.ON_PROGRESS === void 0) {
      return void 0
    }

    return new ProgressTracker(settings.ON_PROGRESS)
  }

  /**
   * Synchronous parse + geometry extraction (the classic OpenModel path).
   *
   * @param modelID The model ID being opened.
   * @param data The IFC data buffer.
   * @param conwaywasm The conway geometry wasm wrapper.
   * @param settings Loader settings (ON_PROGRESS is honored).
   * @return {IfcProxyLoadState} Everything the constructor tail needs.
   */
  private static parseAndExtract(
      modelID: number,
      data: Uint8Array,
      conwaywasm: ConwayGeometry,
      settings?: Loadersettings ): IfcProxyLoadState {

    const tracker = IfcApiProxyIfc.makeTracker(settings)

    const allTimeStart = Date.now()
    const parser = IfcStepParser.Instance
    const bufferInput = new ParsingBuffer(data)

    tracker?.beginPhase('headerParse', 'bytes', data.length)

    const [stepHeader, result0] = parser.parseHeader(bufferInput)

    Logger.createStatistics(modelID)

    const statistics = Logger.getStatistics(modelID)

    IfcApiProxyIfc.reportHeaderParseResult(result0, bufferInput, modelID)

    // Model line as early as possible — header-only, before the full file
    // parse (issue #301 follow-up, log line 3).
    const modelInfo = extractModelInfo(stepHeader, data.length)

    Logger.info(formatModelLine(modelInfo))
    settings?.ON_MODEL_INFO?.(modelInfo)

    // No builder here: the data parse reads the whole resident `data`
    // buffer, and `stepHeader` came from that same buffer, so routing on it
    // has no sniff-vs-parse-window gap (codex review of #713, P1). An
    // IFC4X3 header takes the IFC4-compatible route inside
    // parseDataToModelForHeader (ifc4x3_ifc4_compat.ts); an ineligible file
    // throws there, before anything is extracted.
    tracker?.beginPhase('dataParse', 'bytes', data.length)

    const parseTick = tracker !== void 0 ?
      (cursorBytes: number) => tracker.update(cursorBytes) : void 0

    const parseStartTime = Date.now()
    const model = IfcApiProxyIfc.ifc4x3CompatOrRefuseSync( modelID, () =>
      parser.parseDataToModelForHeader(stepHeader, bufferInput, parseTick)[1] )

    const parseEndTime = Date.now()

    // RECORD_SOURCE_HASH: the digest of the bytes this index was built
    // from, for the index sidecar export (conway#756). The object parse
    // reads one resident buffer with no windowed source to fold into, so it
    // is a pass of its own — taken now, while `data` is still the bytes that
    // were parsed, and after `parseEndTime` so the reported parse time is
    // the parse's. Skipped for an IFC4X3 header, which never exports (the
    // header, not `hasFieldMasks`: an eligible 4X3 file can have nothing to
    // mask).
    if ( model !== void 0 && settings?.RECORD_SOURCE_HASH === true &&
      !IfcApiProxyIfc.isIfc4x3Header( stepHeader ) ) {
      model.indexedSourceHash = hashSource( data )
      // The synchronous open cannot await a native digest: FNV-1a, whatever
      // SOURCE_HASH_ALGORITHM asks for, and labelled as such.
      model.indexedSourceHashAlgorithm = SIDECAR_HASH_FNV1A_32
      model.indexedSampledHash = hashSampledBuffer( data )
    }

    tracker?.endPhase(data.length)

    if (model === void 0) {
      Logger.error('[OpenModel]: model === undefined')
      statistics?.setLoadStatus('PARSE_FAIL')
      throw new Error( 'Failed to load model' )
    }

    statistics?.setParseTime(parseEndTime - parseStartTime)

    const conwayGeometry = new IfcGeometryExtraction(conwaywasm, model)

    tracker?.beginPhase('geometry', 'products')

    const geometryTick = tracker !== void 0 ?
      (completed: number, total: number) => {
        tracker.setPhaseTotal(total)
        tracker.update(completed)
      } : void 0

    const startTime = Date.now()
    const [extractionResult, scene] =
      conwayGeometry.extractIFCGeometryData(geometryTick)

    const endTime = Date.now()

    tracker?.endPhase()

    if (extractionResult !== ExtractResult.COMPLETE) {
      Logger.error('[OpenModel]: Error extracting geometry, exiting...')
      statistics?.setLoadStatus('FAIL')
      throw new Error( 'Couldn\'t extract model' )
    }

    statistics?.setProductCount(model.typeCount(IfcProduct))
    statistics?.setGeometryTypeCounts(conwayGeometry.geometryTypeCounts)

    return {
      conwaywasm,
      allTimeStart,
      stepHeader,
      model,
      scene,
      conwayGeometry,
      geometryTimeInMs: endTime - startTime,
    }
  }

  /**
   * Cooperative twin of parseAndExtract: awaits the *Async parser/extraction
   * variants so the event loop can run between progress ticks.
   *
   * @param modelID The model ID being opened.
   * @param data The IFC data buffer.
   * @param conwaywasm The conway geometry wasm wrapper.
   * @param settings Loader settings (ON_PROGRESS is honored).
   * @return {Promise<IfcProxyLoadState>} Everything the constructor tail needs.
   */
  private static async parseAndExtractAsync(
      modelID: number,
      data: Uint8Array,
      conwaywasm: ConwayGeometry,
      settings?: Loadersettings ): Promise<IfcProxyLoadState> {

    const tracker = IfcApiProxyIfc.makeTracker(settings)

    const allTimeStart = Date.now()
    const parser = IfcStepParser.Instance
    const bufferInput = new ParsingBuffer(data)

    tracker?.beginPhase('headerParse', 'bytes', data.length)

    const [stepHeader, result0] = parser.parseHeader(bufferInput)

    Logger.createStatistics(modelID)

    const statistics = Logger.getStatistics(modelID)

    IfcApiProxyIfc.reportHeaderParseResult(result0, bufferInput, modelID)

    // Model line as early as possible — header-only, before the full file
    // parse (issue #301 follow-up, log line 3).
    const modelInfo = extractModelInfo(stepHeader, data.length)

    Logger.info(formatModelLine(modelInfo))
    settings?.ON_MODEL_INFO?.(modelInfo)

    // No builder here: the data parse reads the whole resident `data`
    // buffer, and `stepHeader` came from that same buffer, so routing on it
    // has no sniff-vs-parse-window gap (codex review of #713, P1). An
    // IFC4X3 header takes the IFC4-compatible route inside
    // parseDataToModelForHeader (ifc4x3_ifc4_compat.ts); an ineligible file
    // throws there, before anything is extracted.
    tracker?.beginPhase('dataParse', 'bytes', data.length)

    const parseTick = tracker !== void 0 ?
      (cursorBytes: number) => tracker.update(cursorBytes) : void 0

    const parseStartTime = Date.now()
    const model = await IfcApiProxyIfc.ifc4x3CompatOrRefuse( modelID, async () =>
      ( await parser.parseDataToModelForHeaderAsync(stepHeader, bufferInput, parseTick) )[1] )

    const parseEndTime = Date.now()

    // See parseAndExtract: the parse-time digest for the sidecar export,
    // here cooperative so the open keeps yielding (conway#756).
    if ( model !== void 0 && settings?.RECORD_SOURCE_HASH === true &&
      !IfcApiProxyIfc.isIfc4x3Header( stepHeader ) ) {
      const hashOptions = sourceHashOptionsFor( settings.SOURCE_HASH_ALGORITHM )

      model.indexedSourceHash =
        await hashSourceAsync( new BufferByteSource( data ), void 0, hashOptions )
      model.indexedSourceHashAlgorithm = sidecarHashAlgorithmId( hashOptions.algorithm! )
      model.indexedSampledHash = hashSampledBuffer( data )
    }

    tracker?.endPhase(data.length)

    if (model === void 0) {
      Logger.error('[OpenModel]: model === undefined')
      statistics?.setLoadStatus('PARSE_FAIL')
      throw new Error( 'Failed to load model' )
    }

    statistics?.setParseTime(parseEndTime - parseStartTime)

    const conwayGeometry = new IfcGeometryExtraction(conwaywasm, model)

    tracker?.beginPhase('geometry', 'products')

    const geometryTick = tracker !== void 0 ?
      (completed: number, total: number) => {
        tracker.setPhaseTotal(total)
        tracker.update(completed)
      } : void 0

    const startTime = Date.now()
    const [extractionResult, scene] =
      await conwayGeometry.extractIFCGeometryDataAsync(geometryTick)

    const endTime = Date.now()

    tracker?.endPhase()

    if (extractionResult !== ExtractResult.COMPLETE) {
      Logger.error('[OpenModel]: Error extracting geometry, exiting...')
      statistics?.setLoadStatus('FAIL')
      throw new Error( 'Couldn\'t extract model' )
    }

    statistics?.setProductCount(model.typeCount(IfcProduct))
    statistics?.setGeometryTypeCounts(conwayGeometry.geometryTypeCounts)

    return {
      conwaywasm,
      allTimeStart,
      stepHeader,
      model,
      scene,
      conwayGeometry,
      geometryTimeInMs: endTime - startTime,
    }
  }

  /**
   * Streamed twin of parseAndExtractAsync: the data parse runs through
   * the streaming columnar indexer over a moving window instead of the
   * per-record object parse, so the index is columnar from birth (no
   * object phase). The source buffer stays resident behind the model —
   * extraction and synchronous property reads behave exactly like a
   * classic open, and `spillSourceToExternalStore` works afterwards as
   * usual.
   *
   * The columnar build is cooperative (periodic event-loop yields, like
   * the classic parseDataBlockAsync) with absolute byte-cursor progress
   * ticks, and extraction is cooperative too — the streamed open keeps
   * the repaint/no-stall property of OpenModelAsync (#301 §2). Throws
   * when the streamed parse is anything but COMPLETE — the caller
   * (OpenModelStreamed) falls back to the classic path, which tolerates
   * recoverable parses.
   *
   * @param modelID The model ID being opened.
   * @param data The IFC data buffer.
   * @param conwaywasm The conway geometry wasm wrapper.
   * @param settings Loader settings (ON_PROGRESS is honored).
   * @return {Promise<IfcProxyLoadState>} Everything the constructor tail needs.
   */
  private static async parseColumnarAndExtractAsync(
      modelID: number,
      data: Uint8Array,
      conwaywasm: ConwayGeometry,
      settings?: Loadersettings,
      deferGeometry: boolean = false ): Promise<IfcProxyLoadState> {

    const tracker = IfcApiProxyIfc.makeTracker(settings)

    const allTimeStart = Date.now()
    const parser = IfcStepParser.Instance
    const bufferInput = new ParsingBuffer(data)

    tracker?.beginPhase('headerParse', 'bytes', data.length)

    // Header parsed standalone first so the model line fires before the
    // full parse, exactly like the classic path (the columnar build
    // re-reads the tiny header internally; the cost is negligible).
    const [stepHeader, result0] = parser.parseHeader(bufferInput)

    Logger.createStatistics(modelID)

    const statistics = Logger.getStatistics(modelID)

    IfcApiProxyIfc.reportHeaderParseResult(result0, bufferInput, modelID)

    const modelInfo = extractModelInfo(stepHeader, data.length)

    Logger.info(formatModelLine(modelInfo))
    settings?.ON_MODEL_INFO?.(modelInfo)

    tracker?.beginPhase('dataParse', 'bytes', data.length)

    const parseTick = tracker !== void 0 ?
      (cursorBytes: number) => tracker.update(cursorBytes) : void 0

    const parseStartTime = Date.now()

    // Inline twin of buildColumnarIndexStreamingAsync — the sink is created
    // here so the parse-time preview channel (slice A2) can watch it grow
    // and snapshot prefix models between the parse's cooperative yields.
    const sink = new ColumnarIndexSink<EntityTypesIfc>()

    let previewChannel =
      deferGeometry && settings?.ON_PREVIEW_MESH !== void 0 ?
        new StreamedPreviewChannel(
            data, conwaywasm, sink, ifcPreviewAdapter(),
            settings.COORDINATE_TO_ORIGIN === true,
            settings.ON_PREVIEW_MESH ) : void 0

    previewChannel?.start()

    // Channel ticks ride the parse's own progress callback (see
    // maybeTickInline) — timer ticks alone starve under the parse's
    // scheduler-priority yields in browsers. Progress ticks only fire from
    // inside parseDataBlockStreamedAsync, strictly after `onHeaderParsed`
    // below runs and would have thrown, so `previewChannel.start()` above
    // cannot leak a tick ahead of the gate.
    const parsePreviewChannel = previewChannel
    const parseProgress = parsePreviewChannel !== void 0 ?
      (cursorBytes: number) => {
        parseTick?.(cursorBytes)
        parsePreviewChannel.maybeTickInline()
      } : parseTick

    let result: ParseResult
    let compatIndex: Ifc4x3CompatIndex | undefined

    // RECORD_SOURCE_HASH folds the source digest into the parse's own pass,
    // for the index sidecar export (conway#756; StepModelBase.indexedSourceHash).
    const hashingSource = settings?.RECORD_SOURCE_HASH === true ?
      new HashingByteSource(
          new BufferByteSource(data),
          sourceHashOptionsFor( settings.SOURCE_HASH_ALGORITHM ) ) : void 0

    try {
      try {
        ( { result } = await buildIndexStreamingAsync(
            hashingSource ?? new BufferByteSource(data), parser, STREAMED_PARSE_POOL_BYTES,
            void 0, sink, parseProgress, void 0,
            // codex review of #713 (P1/round 4): gate through the builder's
            // own seam — see streaming_index_builder.ts's doc-comment —
            // rather than a standalone pre-parse check. It throws before
            // the first record reaches `sink`, so the preview channel has
            // nothing to emit.
            assertNativeSchemaSupported ) )
      } finally {
        previewChannel?.stop()
      }
    } catch ( error ) {

      if ( !( error instanceof Ifc4x3CompatRouteRequired ) ) {
        throw error
      }

      // IFC4-compatible IFC4X3 route (ifc4x3_ifc4_compat.ts): index the
      // whole file privately, and decide eligibility, before anything is
      // emitted. The preview channel is already stopped and stays out of
      // this open (IFC4X3 files load without progressive preview). Only
      // byte progress is reported during the build.
      previewChannel = void 0
      compatIndex = await IfcApiProxyIfc.ifc4x3CompatOrRefuse( modelID, () =>
        buildIfc4x3CompatIndexAsync(
            new BufferByteSource(data), STREAMED_PARSE_POOL_BYTES, parseTick ) )
      result = compatIndex.result
    }

    const columns = compatIndex?.columns ?? sink.finalize()

    const parseEndTime = Date.now()

    tracker?.endPhase(data.length)

    if (result !== ParseResult.COMPLETE) {
      Logger.warning(`[OpenModelStreamed]: streamed parse result ${result}`)
      statistics?.setLoadStatus('PARSE_FAIL')
      throw new Error( 'Streamed parse did not complete' )
    }

    const model = new IfcStepModel(data, columns)

    if ( compatIndex !== void 0 ) {
      applyIfc4x3CompatDecoding( model, compatIndex )
    } else {
      model.indexedSourceHash = await hashingSource?.finishAsync()
      model.indexedSourceHashAlgorithm = hashingSource !== void 0 ?
        sidecarHashAlgorithmId( hashingSource.algorithm ) : void 0
      model.indexedSampledHash = hashingSource?.sampledHash
    }

    statistics?.setParseTime(parseEndTime - parseStartTime)

    const conwayGeometry = new IfcGeometryExtraction(conwaywasm, model)

    // Deferred mode (createDeferred): no extraction now — prime the
    // per-product demand seam and hand back the (empty) live scene the
    // batch pump populates. `scene` is the same object streamAllMeshes
    // walks, so meshes appear to consumers as batches extract.
    if (deferGeometry) {

      // Units only (conway#748). The rest of the prep — every relationship
      // sweep and the styled-item map, 0.3–0.4 s on sp-231MB — waits for the
      // first geometry batch, so an open that never asks for geometry (the
      // spatial tree, properties: a CLI/MCP-style read) never pays for it.
      // The units cannot wait: the proxy constructor reads
      // getLinearScalingFactor() at open, and so do the imposters below.
      conwayGeometry.prepareUnits()

      if ( settings?.ON_PREVIEW_MESH !== void 0 ) {

        try {
          // After prepareUnits, not before: the plates are composed under
          // the coordination frame, whose scaling comes from
          // getLinearScalingFactor() — which reads 1 until the unit
          // assignment has been read. Both calls run in the same
          // synchronous stretch after the parse, so nothing reaches the
          // screen any later.
          await emitSpatialStructureImposters(
              model,
              settings.ON_PREVIEW_MESH,
              imposterCoordination( settings, previewChannel?.coordinationMatrix ),
              conwayGeometry.getLinearScalingFactor() )
        } catch {
          // Spatial imposters must never break a deferred open.
        }
      }

      statistics?.setProductCount(model.typeCount(IfcProduct))

      return {
        conwaywasm,
        deferred: true,
        // Pin the durable pump's coordination to the preview channel's
        // (derived from the same first instance with the same math), so
        // preview payloads and durable meshes share one frame.
        previewCoordinationMatrix: previewChannel?.coordinationMatrix,
        previewEmitted: previewChannel !== void 0,
        allTimeStart,
        stepHeader,
        model,
        scene: conwayGeometry.scene,
        conwayGeometry,
        geometryTimeInMs: 0,
        tracker,
      }
    }

    tracker?.beginPhase('geometry', 'products')

    const geometryTick = tracker !== void 0 ?
      (completed: number, total: number) => {
        tracker.setPhaseTotal(total)
        tracker.update(completed)
      } : void 0

    const startTime = Date.now()
    const [extractionResult, scene] =
      await conwayGeometry.extractIFCGeometryDataAsync(geometryTick)

    const endTime = Date.now()

    tracker?.endPhase()

    if (extractionResult !== ExtractResult.COMPLETE) {
      Logger.error('[OpenModelStreamed]: Error extracting geometry, exiting...')
      statistics?.setLoadStatus('FAIL')
      throw new Error( 'Couldn\'t extract model' )
    }

    statistics?.setProductCount(model.typeCount(IfcProduct))
    statistics?.setGeometryTypeCounts(conwayGeometry.geometryTypeCounts)

    return {
      conwaywasm,
      allTimeStart,
      stepHeader,
      model,
      scene,
      conwayGeometry,
      geometryTimeInMs: endTime - startTime,
    }
  }


  /**
   * The half of a store-backed open that is **index-agnostic**: everything
   * from a constructed model onward — demand prep, the spatial-structure
   * imposters, and either the deferred hand-off or the full
   * product/aggregate extraction.
   *
   * Shared verbatim by {@link parseColumnarFromStore} (index built by
   * parsing) and {@link parseColumnarFromIndex} (index restored from a
   * sidecar), because the only thing that differs between them is where the
   * columns came from — the seam this issue turned out to need is exactly
   * the one `sink.finalize()` already marked. Keeping one body is the
   * point: an index-first open that diverged here would be a second
   * extraction path with no CI coverage (conway#541).
   *
   * @param modelID The model ID being opened.
   * @param conwaywasm The conway geometry wasm wrapper.
   * @param model The model over the windowed store.
   * @param stepHeader The STEP header (statistics / the load report).
   * @param allTimeStart Open start timestamp.
   * @param tracker The progress tracker, if any.
   * @param settings Loader settings.
   * @param deferGeometry Skip extraction (Share demand pump).
   * @param previewCoordinationMatrix The frame a parse-time preview channel
   * latched, when one ran. An index-first open has no parse and therefore
   * never has one — `imposterCoordination` then lets the imposter walk
   * derive an equivalent frame itself.
   * @return {Promise<IfcProxyLoadState>} Everything the constructor tail
   * needs.
   */
  private static async finishWindowedOpen(
      modelID: number,
      conwaywasm: ConwayGeometry,
      model: IfcStepModel,
      stepHeader: StepHeader,
      allTimeStart: number,
      tracker: ProgressTracker | undefined,
      settings: Loadersettings | undefined,
      deferGeometry: boolean,
      previewCoordinationMatrix: number[] | undefined ):
      Promise<IfcProxyLoadState> {

    const statistics = Logger.getStatistics(modelID)

    const conwayGeometry = new IfcGeometryExtraction(conwaywasm, model)

    // A deferred open reads only the units here, paging just the project's
    // closure; the full prep — and the much larger residency it needs —
    // waits for the first ExtractGeometryBatchAsync (conway#748; see the
    // resident path's note). A non-deferred open extracts everything next,
    // so it still prepares everything now.
    const prepPins = deferGeometry ?
      await conwayGeometry.ensureResidentForUnits() :
      await conwayGeometry.ensureResidentForDemandPrep()

    try {
      if ( deferGeometry ) {
        conwayGeometry.prepareUnits()
      } else {
        conwayGeometry.prepareDemandExtraction()
      }
    } finally {
      model.releaseSourceViews( prepPins )
      model.unpinLocalIDs( prepPins )
    }

    if ( settings?.ON_PREVIEW_MESH !== void 0 ) {

      try {
        // Emitted after the units are read so getLinearScalingFactor()
        // reports the model's real units — see the resident path's note.
        await emitSpatialStructureImposters(
            model,
            settings.ON_PREVIEW_MESH,
            imposterCoordination( settings, previewCoordinationMatrix ),
            conwayGeometry.getLinearScalingFactor() )
      } catch {
        // Spatial imposters must never break a store-backed open.
      }
    }

    if (deferGeometry) {

      statistics?.setProductCount(model.typeCount(IfcProduct))

      return {
        conwaywasm,
        deferred: true,
        previewCoordinationMatrix: previewCoordinationMatrix,
        allTimeStart,
        stepHeader,
        model,
        scene: conwayGeometry.scene,
        conwayGeometry,
        geometryTimeInMs: 0,
        tracker,
      }
    }

    tracker?.beginPhase('geometry', 'products')

    const startTime = Date.now()

    const aggregateTargets = conwayGeometry.aggregateTargetLocalIDs()
    let completed = 0

    tracker?.setPhaseTotal( model.typeCount( IfcProduct ) )

    // eslint-disable-next-line no-magic-numbers
    const EXTRACT_BATCH = 8
    const pending: number[] = []

    // The same rule as the deferred pump (see pumpGeometryBatchAsync_,
    // conway#786): over a store that faults windows in, extract without the
    // per-product closure walk, tracking and dropping what each batch's
    // synchronous extract captured, after one sweep of the views earlier
    // readers left behind; over an async-only store, walk and pin as before.
    const faultsIn = model.sourceReadsSynchronously

    if ( faultsIn ) {
      model.releaseAllSourceViews()
    }

    const flushProductBatch = async () => {

      if ( pending.length === 0 ) {
        return
      }

      const pins = new Set< number >()
      const leafSpans: { address: number, length: number }[] = []

      try {

        if ( !faultsIn ) {
          await Promise.all( pending.map( ( localID ) =>
            conwayGeometry.ensureResidentForProductExtract(
                localID, pins, leafSpans ) ) )
        }

        // Synchronous, and views released once per batch, for the reasons
        // given in pumpGeometryBatchAsync_.
        const extractBatch = () => {

          for ( const localID of pending ) {

            try {
              conwayGeometry.extractProductGeometryByLocalID( localID )
            } catch ( error ) {
              Logger.error(
                  `Error extracting product localID ${localID}: ` +
                  `${error instanceof Error ? error.message : String( error )}` )
            }

            ++completed
          }
        }

        if ( faultsIn ) {
          model.readTrackingSourceViews( extractBatch )
        } else {
          extractBatch()
        }
      } finally {
        model.releaseSourceViews( pins )
        model.unpinLocalIDs( pins )
        for ( const span of leafSpans ) {
          model.unpinAddressRange( span.address, span.length )
        }
        pending.length = 0
      }

      tracker?.update( completed, {
        residentSourceMb: model.residentSourceBytes / BYTES_PER_MIB,
      } )
    }

    // Both passes under one geometry memoization scope (conway#824), as
    // the whole-model walk runs under one budget: the product list itself
    // is read here, so product entities are memoized inside it and
    // released at product boundaries rather than kept until invalidate.
    await conwayGeometry.withBoundedMemoizationAsync( async () => {

      for ( const product of model.types( IfcProduct ) ) {

        if ( aggregateTargets.has( product.localID ) ) {
          continue
        }

        pending.push( product.localID )

        if ( pending.length >= EXTRACT_BATCH ) {
          await flushProductBatch()
        }
      }

      await flushProductBatch()

      // The aggregate pass follows the same rule as the product loop above
      // (see the note in pumpGeometryBatchAsync_'s aggregate loop): over a
      // store that faults windows in, no relationship prefetch, and each
      // related product's step runs with its captured views tracked and
      // dropped; over an async-only store, prefetch and pin as before.
      //
      // Per step, not per relationship: a view keeps its window alive after
      // the LRU evicts it, so tracking across a whole relationship would hold
      // every window that relationship read until its last part, and a
      // relationship can span most of a file.
      for ( const relAggregate of model.types( IfcRelAggregates ) ) {

        const leafSpans: { address: number, length: number }[] = []
        const pins = faultsIn ? new Set< number >() :
          await conwayGeometry.ensureResidentForAggregateExtract(
              relAggregate, leafSpans )

        try {
          if ( faultsIn ) {

            const stepper =
              conwayGeometry.extractRelAggregateGeometryIncremental( relAggregate )

            while ( model.readTrackingSourceViews( () => stepper.next() ).done !== true ) {
              // Each step is one related product; see above.
            }
          } else {
            conwayGeometry.extractRelAggregateGeometry( relAggregate )
          }
        } catch ( error ) {
          Logger.error(
              `Error extracting aggregate ${relAggregate.expressID}: ` +
              `${error instanceof Error ? error.message : String( error )}` )
        } finally {
          model.releaseSourceViews( pins )
          model.unpinLocalIDs( pins )
          for ( const span of leafSpans ) {
            model.unpinAddressRange( span.address, span.length )
          }
        }

        ++completed
        tracker?.update( completed, {
          residentSourceMb: model.residentSourceBytes / BYTES_PER_MIB,
        } )
      }
    } )

    const endTime = Date.now()

    tracker?.endPhase()

    statistics?.setProductCount(model.typeCount(IfcProduct))
    statistics?.setGeometryTypeCounts(conwayGeometry.geometryTypeCounts)

    return {
      conwaywasm,
      allTimeStart,
      stepHeader,
      model,
      scene: conwayGeometry.scene,
      conwayGeometry,
      geometryTimeInMs: endTime - startTime,
    }
  }


  /**
   * The index-first twin of {@link parseColumnarFromStore}: restore the
   * columns from a sidecar instead of building them, then hand off to the
   * shared {@link finishWindowedOpen}.
   *
   * Three things this path does NOT have, each deliberate:
   *
   *  - **no cold-parse fallback.** A bad sidecar throws out to
   *    `IfcApiModelPassthroughFactory.fromIndex`, which returns `undefined`
   *    so `OpenModelFromIndex` reports `-1`; the caller then chooses
   *    `OpenModelStream`. Re-parsing silently here would spend exactly the
   *    cost the caller asked to avoid, and hide a stale index behind a slow
   *    success.
   *  - **no preview channel.** The preview channel snapshots a *live*
   *    parse; there is none, so there is no preview and no derived
   *    coordination frame. Fine for a worker (it takes the coordinator's
   *    via `SetCoordinationFrame`), which is also why index-first must not
   *    silently become the coordinator's own path.
   *  - **no whole-file hash by default.** See `index_sidecar.ts`
   *    §"The trust gate": the length check is the distribution gate, and
   *    `VERIFY_INDEX_SOURCE_HASH` opts into the full one for a persisted
   *    sidecar.
   *
   * @param modelID The model ID being opened.
   * @param store External store holding the source bytes.
   * @param sidecar The serialised index.
   * @param conwaywasm The conway geometry wasm wrapper.
   * @param settings Loader settings (ON_PROGRESS is honored).
   * @param deferGeometry Skip extraction (Share demand pump).
   * @return {Promise<IfcProxyLoadState>} Everything the constructor tail
   * needs.
   */
  private static async parseColumnarFromIndex(
      modelID: number,
      store: StepExternalByteStore,
      sidecar: Uint8Array,
      conwaywasm: ConwayGeometry,
      settings?: Loadersettings,
      deferGeometry: boolean = false ): Promise<IfcProxyLoadState> {

    const tracker = IfcApiProxyIfc.makeTracker(settings)
    const allTimeStart = Date.now()
    const fileSize = store.byteLength

    Logger.createStatistics(modelID)

    const statistics = Logger.getStatistics(modelID)

    // Reported as the dataParse phase because that is the phase it
    // replaces — a consumer's progress UI should see the index arriving
    // where it used to see the parse, not a gap. It is one step, so it
    // opens and closes around the restore rather than ticking.
    tracker?.beginPhase('dataParse', 'bytes', fileSize)

    const restoreStartTime = Date.now()

    const opened = await openIfcModelFromIndex( store, sidecar, {
      verifySourceHash: settings?.VERIFY_INDEX_SOURCE_HASH ?? false,
    } )

    const restoreEndTime = Date.now()

    const model = opened.model

    if ( model === void 0 ) {
      statistics?.setLoadStatus('INDEX_RESTORE_FAIL')
      throw new Error( 'Index-first open produced no model' )
    }

    const stepHeader = opened.header

    // The header comes off a bounded prefix read rather than the parse, so
    // the Model line is real on this path too — a blank one would only ever
    // show up here, the path with no CI coverage.
    const modelInfo = extractModelInfo(stepHeader, fileSize)

    Logger.info(formatModelLine(modelInfo))
    settings?.ON_MODEL_INFO?.(modelInfo)

    // This path has no builder to attach `onHeaderParsed` to — the sidecar
    // supplies the index, `openIfcModelFromIndex` runs no data parse at all
    // — so unlike every builder-backed entry point above, it keeps its own
    // explicit gate (codex review of #713, P1) rather than the seam. See
    // `openIfcModelFromIndex`'s own gate comment (ifc_stream_open.ts) for
    // why this is the one path that must.
    IfcApiProxyIfc.assertSchemaSupported(modelID, stepHeader)

    tracker?.endPhase(fileSize)

    statistics?.setParseTime(restoreEndTime - restoreStartTime)

    return await IfcApiProxyIfc.finishWindowedOpen(
        modelID,
        conwaywasm,
        model,
        stepHeader,
        allTimeStart,
        tracker,
        settings,
        deferGeometry,
        void 0 )
  }


  /**
   * Windowed-from-birth twin of parseColumnarAndExtractAsync: the
   * source stays in `store`, parse windows are filled through it, and
   * the model never holds a resident copy. During parse a bounded
   * prefix extract pages product closures from the store and emits
   * placed meshes (same COORDINATE_TO_ORIGIN frame as durable). After
   * the index exists, spatial-structure AABB plates go out too.
   * Deferred opens page only the project's units at open and prepare the
   * extraction maps on the first ExtractGeometryBatchAsync (conway#748);
   * non-deferred opens drain the demand pump with per-product residency.
   *
   * @param modelID The model ID being opened.
   * @param store External store holding the source bytes.
   * @param conwaywasm The conway geometry wasm wrapper.
   * @param settings Loader settings (ON_PROGRESS is honored).
   * @param deferGeometry Skip extraction (Share demand pump).
   * @return {Promise<IfcProxyLoadState>} Everything the constructor tail needs.
   */
  private static async parseColumnarFromStore(
      modelID: number,
      store: StepExternalByteStore,
      conwaywasm: ConwayGeometry,
      settings?: Loadersettings,
      deferGeometry: boolean = false ): Promise<IfcProxyLoadState> {

    const tracker = IfcApiProxyIfc.makeTracker(settings)
    const allTimeStart = Date.now()
    const parser = IfcStepParser.Instance
    const fileSize = store.byteLength

    Logger.createStatistics(modelID)

    const statistics = Logger.getStatistics(modelID)

    tracker?.beginPhase('dataParse', 'bytes', fileSize)

    const parseTick = tracker !== void 0 ?
      (cursorBytes: number) => tracker.update(cursorBytes) : void 0

    const parseStartTime = Date.now()

    // Live sink so the preview channel can snapshot a prefix mid-parse
    // without a resident source buffer. The same channel as the buffered
    // open's, with the windowed adapter: its prefix models page the store
    // and its ticks await that paging, which is why this parse's progress
    // callback is async (conway#775, which retired StorePreviewChannel).
    const sink = new ColumnarIndexSink< EntityTypesIfc >()
    let storePreview = settings?.ON_PREVIEW_MESH !== void 0 ?
      windowedIfcPreviewChannel(
          store,
          conwaywasm,
          sink,
          settings.COORDINATE_TO_ORIGIN === true,
          settings.ON_PREVIEW_MESH ) : void 0

    const parseProgress = async ( cursorBytes: number ): Promise< void > => {
      parseTick?.( cursorBytes )
      await storePreview?.maybeTickAsync()
    }

    // One windowed pass: header comes out of the same slide as the
    // data block so we do not hold a second 16 MiB prefix copy. The schema
    // gate rides `onHeaderParsed`, the builder's own seam (codex review of
    // bldrs-ai/conway#713, P1/P2/round 4 — see streaming_index_builder.ts):
    // it fires from the real parse's own header, after COMPLETE and
    // strictly before any record reaches `sink` or the preview channel
    // above gets to tick, so a throw here still means zero IFC4-typed
    // preview meshes or index rows ever reach the caller. This replaces the
    // old two-gate arrangement (an up-front bounded sniff of `store`, plus a
    // post-parse fallback for when that sniff's smaller window disagreed
    // with the real parse's) — the seam collapses both into one gate that
    // cannot disagree with itself.
    let result
    let stepHeader
    let compatIndex: Ifc4x3CompatIndex | undefined

    // RECORD_SOURCE_HASH folds the source digest into the parse's own pass,
    // for the index sidecar export (conway#756; StepModelBase.indexedSourceHash)
    // — zero extra I/O on the path whose source is never materialised.
    const hashingSource = settings?.RECORD_SOURCE_HASH === true ?
      new HashingByteSource(
          new StoreByteSource( store ),
          sourceHashOptionsFor( settings.SOURCE_HASH_ALGORITHM ) ) : void 0

    try {
      try {
        ( { result, header: stepHeader } = await buildIndexStreamingAsync(
            hashingSource ?? new StoreByteSource( store ),
            parser,
            STORE_PARSE_POOL_BYTES,
            void 0,
            sink,
            parseProgress,
            void 0,
            assertNativeSchemaSupported ) )

        if ( storePreview !== void 0 ) {
          await storePreview.flushAsync()
        }
      } finally {
        storePreview?.stop()
      }
    } catch ( error ) {

      if ( !( error instanceof Ifc4x3CompatRouteRequired ) ) {
        throw error
      }

      // IFC4-compatible IFC4X3 route — see parseColumnarAndExtractAsync's
      // identical branch. The store preview channel never ticked (the seam
      // threw before the first record) and stays out of this open.
      storePreview = void 0
      compatIndex = await IfcApiProxyIfc.ifc4x3CompatOrRefuse( modelID, () =>
        buildIfc4x3CompatIndexAsync(
            new StoreByteSource( store ), STORE_PARSE_POOL_BYTES, parseTick ) )
      result = compatIndex.result
      stepHeader = compatIndex.header
    }

    const columns = compatIndex?.columns ?? sink.finalize()

    // Parse window is out of scope; drop the module scratch in case a
    // numeric read during the slide left it pointed at that 16 MiB view.
    releaseScratchParsingBuffer()

    IfcApiProxyIfc.reportHeaderParseResult(
        result, new ParsingBuffer( new Uint8Array( 0 ) ), modelID )

    const modelInfo = extractModelInfo(stepHeader, fileSize)

    Logger.info(formatModelLine(modelInfo))
    settings?.ON_MODEL_INFO?.(modelInfo)

    // No second gate needed here: the `onHeaderParsed` call passed into
    // `buildIndexStreamingAsync` above already ran (and would have thrown,
    // unwinding out of the `try` before any of this) — see that call's
    // comment.
    const parseEndTime = Date.now()

    tracker?.endPhase(fileSize)

    if (result !== ParseResult.COMPLETE) {
      Logger.warning(`[OpenModelStream]: streamed parse result ${result}`)
      statistics?.setLoadStatus('PARSE_FAIL')
      throw new Error( 'Streamed parse did not complete' )
    }

    const provider = new WindowedStepBufferProvider( store )
    const model = new IfcStepModel( void 0, columns, provider )

    if ( compatIndex !== void 0 ) {
      applyIfc4x3CompatDecoding( model, compatIndex )
    } else {
      model.indexedSourceHash = await hashingSource?.finishAsync()
      model.indexedSourceHashAlgorithm = hashingSource !== void 0 ?
        sidecarHashAlgorithmId( hashingSource.algorithm ) : void 0
      model.indexedSampledHash = hashingSource?.sampledHash
    }

    statistics?.setParseTime(parseEndTime - parseStartTime)

    return await IfcApiProxyIfc.finishWindowedOpen(
        modelID,
        conwaywasm,
        model,
        stepHeader,
        allTimeStart,
        tracker,
        settings,
        deferGeometry,
        storePreview?.coordinationMatrix )
  }


  /**
   *
   * @param input - FILE_HEADER from step header
   * @return {string[]} array of fields in FILE_NAME
   */
  parseFileHeader(input: string): string[] {
    const result: string[] = []
    let currentSegment = ''
    let parenthesesCount = 0

    for (const char of input) {
      if (char === '(') {
        parenthesesCount++
      } else if (char === ')') {
        parenthesesCount--
      }

      if (char === ',' && parenthesesCount === 0) {
        result.push(currentSegment.trim())
        currentSegment = ''
      } else {
        currentSegment += char
      }
    }

    // Add the last segment if it's not empty
    if (currentSegment.trim() !== '') {
      result.push(currentSegment.trim())
    }

    return result
  }

  /**
   * Creates a new model and returns a modelID number (unimplemented)
   *
   * @param settings settings for generating data the model
   * @return {number} model ID
   */
  createModel(settings?: Loadersettings): number {

    Logger.warning('[CreateModel]: Shim - Unimplemented')
    return 0
  }

  /**
   *
   * @param modelID
   * @return {Uint8Array} unimplemented
   */
  exportFileAsIFC(modelID: number): Uint8Array {
    Logger.warning(`[ExportFileAsIFC]: Model ${modelID}: Shim - Unimplemented`)
    const emptyArray = new Uint8Array(1)
    return emptyArray
  }


  /**
   * Opens a model and returns a modelID number
   *
   * @param modelID handle retrieved by OpenModel, model must not be closed
   * @param geometryExpressID containing IFC data (bytes)
   * @return {IfcGeometry}
   */
  getGeometry(geometryExpressID: number): IfcGeometry {
    const result = this.model

    if (result !== void 0) {
      const geometryMap = result[3]

      const mapResult = geometryMap.get(geometryExpressID)

      if (mapResult !== undefined) {

        // eslint-disable-next-line no-unused-vars
        const [geometryObject, _] = mapResult
        if (geometryObject !== void 0) {

          // A map entry is not proof the native is still alive — eviction
          // under GEOMETRY_BUDGET_MB frees it without purging this map, and
          // cloning a freed handle aborts inside embind rather than
          // returning. See isNativeDeleted for the full account; the catch
          // is the backstop for any other way the handle can be unusable.
          // Either way this degrades to the dummy below, which is the
          // documented behaviour for an evicted asset.
          if (!isNativeDeleted(geometryObject)) {

            try {
              const clone = geometryObject.clone()

              return clone
            } catch (error) {
              Logger.error(
                  `[GetGeometry]: clone failed for expressID ` +
                  `${geometryExpressID}: ` +
                  `${error instanceof Error ? error.message : String(error)}`)
            }
          } else {
            Logger.error(
                `[GetGeometry]: geometry for expressID ${geometryExpressID} ` +
                `was freed (evicted under the geometry budget, or released)`)
          }
        } else {
          Logger.error(`[GetGeometry]: Geometry Object not found for expressID: \n          ${geometryExpressID}`)
        }
      }
    } else {
      Logger.error('[GetGeometry]: model === undefined')
    }

    Logger.error('[GetGeometry]: Error - returning dummyGeometry object')
    const dummyGeometry: IfcGeometry = (new (this.wasmModule.IfcGeometry)())
    return dummyGeometry
  }

  /**
   *
   * @param modelID
   * @param expressID
   * @param flatten
   * @param skipRepresentations With `flatten`, leave references to
   * geometry representations (see isRepresentationRoot) as handles rather
   * than inlining them. The web-ifc-parity default is false.
   * @return {any} line data
   */
  getLine(expressID: number, flatten: boolean = false, skipRepresentations: boolean = false) {


    const rawLineData = this.getRawLineData(expressID)

    if (rawLineData.type === -1) {
      Logger.warning(`RawLineData null, expressID: ${expressID}`)
      return
    }

    // A foreign IFC4X3 record is named by its ADD2 layout, never by
    // ifc2x4_helper's converter for the same code (ifc4x3_foreign_lines.ts).
    // It is flattened like any other line: an ordinary record reaches
    // records through it (an IfcReferent's IfcLinearPlacement holds its
    // RelativePlacement), and a flattened read promises no handles left.
    const foreignType = this.model[0].ifc4x3Overlay?.foreignType(expressID)

    if (foreignType !== void 0) {
      const foreign = foreignLine(expressID, foreignLineLayout(foreignType)!, rawLineData.arguments)

      if (flatten) {
        this.flattenLine(foreign, skipRepresentations)
      }

      return foreign
    }

    // Check if the type exists in FromRawLineData mapping
    const typeConverter = FromRawLineData[rawLineData.type]
    if (typeof typeConverter !== 'function') {
      Logger.warning(`No converter function for type ${rawLineData.type}, expressID: ${expressID}`)
      return rawLineData // Return raw data as fallback
    }

    const lineData = typeConverter(rawLineData)
    if (flatten) {

      this.flattenLine(lineData, skipRepresentations)
    }

    return lineData
  }

  /**
   * Run a read under bounded entity memoization (conway#824): what it
   * memoizes is released when the last open scope on the model closes,
   * instead of staying memoized until invalidate. See
   * StepModelBase.beginBoundedMemoization.
   *
   * For index-time reads that touch most products, such as the spatial
   * tree: a product entity memoized outside any scope keeps the decoded
   * fields the geometry pump later hangs its representation graph on, for
   * the model's life, which undoes the pump's own bound.
   *
   * @param unit The read.
   * @return {Promise<T>} What `unit` resolved to.
   */
  async withBoundedEntityMemoization< T >( unit: () => Promise< T > ): Promise< T > {

    return this.model[0].withBoundedMemoizationAsync( unit )
  }

  /**
   * Light attribute read: Name / LongName / GlobalId as web-ifc value
   * handles, WITHOUT materialising the entity's full flattened record.
   * Reads go through the typed entity's lazy per-field getters — the
   * first access tokenizes the record's field offsets into the shared
   * vtable, but only these attributes' values are deserialized. Used by
   * the spatial structure's `'names'` mode.
   *
   * @param expressID
   * @return {object} `{ Name?, LongName?, GlobalId? }` string handles
   * (`{type: 1, value}`), each present only when the attribute exists
   * and is non-null on the entity.
   */
  getLineNameAttributes(expressID: number):
    { Name?: NodeValueHandle,
      LongName?: NodeValueHandle,
      GlobalId?: NodeValueHandle } {

    const result: {
      Name?: NodeValueHandle,
      LongName?: NodeValueHandle,
      GlobalId?: NodeValueHandle } = {}

    const entity = this.model[0].getElementByExpressID(expressID) as any

    if (entity === void 0) {
      return result
    }

    // web-ifc tape type 1 = string; ifclib's deref switches on this code.
    const WEB_IFC_STRING_TYPE = 1

    // Absent attributes (e.g. LongName on non-spatial types) read as
    // undefined and are omitted via the typeof check. The catch guards
    // malformed records: field extraction throws on truncated records
    // regardless of the model's nullOnErrors setting.
    for (const attribute of ['Name', 'LongName', 'GlobalId'] as const) {
      try {
        const value = entity[attribute]

        if (typeof value === 'string') {
          result[attribute] = { type: WEB_IFC_STRING_TYPE, value }
        }
      } catch (e) {
        Logger.warning(
            `[getLineNameAttributes]: unreadable ${attribute} for expressID: ${expressID}`)
      }
    }

    return result
  }

  /**
   * Drop this model's materialised entity/descriptor cache (and lazily
   * rebuilt vtable data), returning that memory to the JS heap. Entities
   * and attributes rematerialise transparently on next access, so this is
   * safe to call between UI interactions to keep the property working set
   * bounded to what the active UI has touched.
   */
  releaseEntityCache(): void {
    this.model[0].invalidate(true)
  }

  /**
   * Are the model's source bytes spilled to an external store (served
   * through on-demand windows) rather than fully resident?
   *
   * @return {boolean} True after spillSourceToExternalStore.
   */
  get sourceIsExternal(): boolean {
    return this.model[0].isSourceExternal
  }

  /**
   * Store-backed pump split (prefetch / extract / release).
   *
   * @return {object} Cumulative milliseconds and pin telemetry.
   */
  get extractProfile(): {
    prefetchMs: number
    extractMs: number
    releaseMs: number
    batches: number
    lastPins: number
    pinMax: number
  } {
    return this.extractProfile_
  }

  /**
   * Release the resident source buffer and serve subsequent record
   * reads through fixed-size windows paged in from the given external
   * store (which must hold exactly the model's source bytes — e.g.
   * the original file already sitting in OPFS). See
   * StepModelBase.spillSourceToExternalStore.
   *
   * Supported between `ExtractGeometryBatchAsync` calls, or while a batch
   * is still in its prep phase. Those are the only places a spill can land:
   * on a resident source the only macrotask yields inside an async batch
   * are in prep, before the worklists and the aggregate stepper exist, and
   * the aggregate pager is dropped below only if a stepper already exists.
   *
   * @param store The external byte store.
   * @param chunkBytes Optional window size in bytes.
   * @param maxResidentChunks Optional residency cap in windows.
   */
  spillSourceToExternalStore(
      store: StepExternalByteStore,
      chunkBytes?: number,
      maxResidentChunks?: number ): void {
    this.model[0].spillSourceToExternalStore(store, chunkBytes, maxResidentChunks)

    // A relationship the async pump is part-way through was paged for a
    // resident source, which is to say not at all: its pager's `begin`
    // returned before listing the related products, so every later
    // `ensureForStep` would page nothing and the rest of the relationship
    // would read unpaged windows and be lost (bldrs-ai/Share#2139). Drop
    // it; the pump begins a fresh one, over the store, before its next
    // step. The stepper itself carries on from where it was.
    if (this.demandAggregateStepper_ !== void 0) {
      this.demandAggregatePager_?.release()
      this.demandAggregatePager_ = void 0
    }
  }

  /**
   * Does this header name the IFC4X3 family? Never throws: an unverified
   * 4X3 spelling makes `selectIfcSchemaKindForHeader` throw, and every open
   * path refuses one long before the constructor runs — but this is read in
   * the constructor, where a throw would turn a sidecar-export detail into a
   * failed open. An unreadable answer reads as 4X3, which only ever refuses
   * an export.
   *
   * @param stepHeader The model's STEP header.
   * @return {boolean} True for an IFC4X3 (or unclassifiable) header.
   */
  private static isIfc4x3Header( stepHeader: StepHeader ): boolean {

    try {
      return selectIfcSchemaKindForHeader( stepHeader ) === 'ifc4x3'
    } catch {
      return true
    }
  }

  /**
   * Serialise this model's entity index to a v2 index sidecar
   * (conway#756) — see `exportIfcIndexSidecar` for what it reads and what
   * it guarantees, and `IfcAPI.ExportIndexSidecar` for the embedder's view.
   *
   * Refuses an IFC4X3 model with {@link IndexSidecarUnsupportedError}. The
   * engine function already refuses the compat route's masked index; the
   * header check here covers an eligible file the route had nothing to mask,
   * whose sidecar would be representable but useless — the index-first open
   * refuses every IFC4X3 header, so it could never be opened.
   *
   * @return {Promise<IfcIndexSidecarExport>} The sidecar and its cost.
   */
  async exportIndexSidecar(): Promise<IfcIndexSidecarExport> {

    if ( this.openedFromIfc4x3Header_ ) {
      throw new IndexSidecarUnsupportedError(
          'IFC4X3 models cannot be reopened from an index sidecar (the ' +
          'index-first open refuses IFC4X3 headers); reopen with a parse' )
    }

    return await exportIfcIndexSidecar( this.model[0] )
  }

  /**
   * Page in the byte range backing a record so a following synchronous
   * read (getLine / attribute access) succeeds. Fast no-op while the
   * source is fully resident.
   *
   * Note: covers the record itself (including its inline elements),
   * NOT entities it merely references — recursive flattening across
   * references needs each referenced record ensured in turn.
   *
   * @param expressID The record's express ID.
   * @return {Promise<void>} Resolves when resident.
   */
  async ensureLineResident(expressID: number): Promise<void> {
    await this.model[0].ensureResidentByExpressID(expressID)
  }

  /**
   * `getLine(expressID, flatten)` that is safe on a spilled source, and
   * that by default leaves geometry representations out of a flatten.
   *
   * Flattening follows `#ref`s synchronously, so on a windowed source
   * every record it reaches has to be resident first, not just the seed:
   * ensuring only the seed threw `StepBufferNotResidentError` whenever
   * a referenced record (an IfcProperty, a unit) sat in a window the LRU
   * had dropped (conway#761). This pins the seed's `#ref` closure
   * (StepModelBase.ensureResidentClosureByLocalID — the same walk
   * geometry extraction uses), reads, then unpins, drops the captured
   * window views and trims the window back to its cap.
   *
   * Representations: unless `includeRepresentations`, a reference to a
   * representation root (an IfcProductRepresentation such as a product's
   * IfcProductDefinitionShape, or a type's IfcRepresentationMap) stays a
   * `{type: 5, value}` handle, and the closure walk leaves the root out:
   * its handle is read from the parent's bytes, so neither the root nor
   * anything under it is paged in. These are property reads, and a product's representation is its
   * whole shape graph down to every face and point: one 860 MB model's
   * largest sampled product reached 9,659 records, which pinned at once
   * holds the window far over its cap. web-ifc's flatten inlines them;
   * pass `includeRepresentations` for that (head-to-heads). The seed itself
   * is always flattened, even when it is a representation.
   *
   * Unflattened, or on a fully resident source, it is a getLine after
   * paging in just the record.
   *
   * @param expressID The record's express ID.
   * @param flatten Inline every referenced record, recursively.
   * @param includeRepresentations Inline geometry representations too
   * (web-ifc parity).
   * @return {Promise<any>} The line data, as getLine returns it.
   */
  async getLineResident(
      expressID: number,
      flatten: boolean = false,
      includeRepresentations: boolean = false): Promise<any> {

    const skip = !includeRepresentations

    if (!this.sourceIsExternal) {
      return this.getLine(expressID, flatten, skip)
    }

    const model = this.model[0]

    const seed = model.resolveExpressID(expressID)

    if (!flatten) {
      if (seed === void 0) {
        return this.getLine(expressID, false)
      }

      // Pinned across the await, as the closure walk pins: another read's
      // eviction (a concurrent ensure, or a recursive read's trim back to
      // the cap) can otherwise drop the window between the ensure and the
      // synchronous read below.
      model.pinByLocalID(seed)

      try {
        await model.ensureResidentByLocalID(seed)

        return this.getLine(expressID, false)
      } finally {
        model.unpinByLocalID(seed)
        model.releaseSourceViews([seed])
      }
    }

    // The flatten reads a representation root's handle from its parent's
    // bytes, never the root's own, so the walk leaves roots out entirely.
    const skipRoot = skip ? (localID: number) => this.isRepresentationRootLocal(localID) : void 0
    // Our own `seen`, so a throw part-way through the closure walk still
    // leaves every pin it took reachable for the unpin below.
    const pinned = new Set<number>()

    try {
      if (seed !== void 0) {
        await model.ensureResidentClosureByLocalID(
            seed, void 0, pinned, void 0, void 0, void 0, void 0, skipRoot)
      }

      return this.getLine(expressID, true, skip)
    } finally {
      model.unpinLocalIDs(pinned)
      model.releaseSourceViews(pinned)
      model.trimSourceResidency()
    }
  }

  /**
   * Call `visit` once per record with that record resident, paging a
   * spilled source in file order rather than the caller's order (see
   * StepModelBase.visitResidentInFileOrder, conway#752). Use this for
   * walks that read many scattered records, where an `ensureLineResident`
   * per record in walk order re-reads the same windows over and over.
   *
   * @param expressIDs The records to visit.
   * @param visit Synchronous reader; copy out what you need, as views are
   * released after it returns.
   * @return {Promise<void>} Resolves after every record is visited.
   */
  async visitLinesInFileOrder(
      expressIDs: Iterable<number>,
      visit: (expressID: number) => void): Promise<void> {
    await this.model[0].visitResidentInFileOrder(expressIDs, visit)
  }

  /**
   * Call `visit` once per record with its unflattened line data, exactly
   * as `getLine(expressID)` returns it, reading a spilled source as
   * coalesced record spans in file order rather than paging whole windows
   * (StepModelBase.visitRecordBytesInFileOrder, conway#755). For sweeps
   * over a sparse type, where the windows holding its records add up to
   * most of the file. No window is paged in and no entity is materialised,
   * so nothing is left cached.
   *
   * Records the span path cannot parse (complex or untyped records, an
   * unknown ID) are read through {@link visitLinesInFileOrder} after the
   * rest, so the visit order is file order only within each of the two
   * passes. A fully resident source reads through getLine.
   *
   * @param expressIDs The records to visit.
   * @param visit Synchronous receiver of each record's line data.
   * @return {Promise<void>} Resolves after every record is visited.
   */
  async visitLineDataInFileOrder(
      expressIDs: Iterable<number>,
      visit: (expressID: number, line: any) => void): Promise<void> {

    const model = this.model[0]

    if (!this.sourceIsExternal) {
      await model.visitResidentInFileOrder(expressIDs, (expressID) => {
        visit(expressID, this.getLine(expressID, false))
      })
      return
    }

    const localToExpress = new Map<number, number>()
    const fallback: number[] = []

    for (const expressID of expressIDs) {
      const localID = model.resolveExpressID(expressID)

      if (localID === void 0 || model.typeIDOf(localID) === void 0) {
        fallback.push(expressID)
      } else {
        localToExpress.set(localID, expressID)
      }
    }

    const complex = await model.visitRecordBytesInFileOrder(
        localToExpress.keys(), (localID, bytes) => {
          const expressID = localToExpress.get(localID)!
          const typeID = model.typeIDOf(localID)!
          const raw = this.rawLineDataFromArguments(expressID, localID, typeID, bytes)
          const converter = raw === void 0 ? void 0 : FromRawLineData[raw.type]

          if (typeof converter !== 'function') {
            fallback.push(expressID)
            return
          }

          visit(expressID, converter(raw))
        })

    for (const localID of complex) {
      fallback.push(localToExpress.get(localID)!)
    }

    if (fallback.length > 0) {
      await this.visitLinesInFileOrder(fallback, (expressID) => {
        visit(expressID, this.getLine(expressID, false))
      })
    }
  }

  /**
   * Lazily iterate the express IDs of all IfcRoot-derived entities
   * (products, relationships, property sets, quantities — everything
   * carrying a GlobalId) straight from the type index, without
   * materialising entity descriptors or touching the source buffer.
   *
   * This lets property sweeps skip the ~96% of records in large models
   * that are geometric resources, and stays safe on a spilled source.
   * Multi-mapped entities may repeat, so callers should dedupe.
   *
   * @return {IterableIterator<number>} Express IDs of IfcRoot subtypes.
   */
  rootExpressIDs(): IterableIterator<number> {
    return this.model[0].expressIDsOfTypes(IfcRoot)
  }

  /**
   *
   * @param modelID
   * @return {Vector<LoaderError>}
   */
  getAndClearErrors(): Vector<LoaderError> {
    Logger.warning('[GetAndClearErrors]: Shim - Unimplemented')
    const wasmErrorsDummy: Vector<LoaderError> = {
      get(index: number): LoaderError {
        // Implementation here
        return { type: '', message: '', expressID: 0, ifcType: 0 }
      },
      size(): number {
        // Implementation here
        return 0
      },
      push(): void {
        // eslint-disable-next-line no-useless-return
        return
      },
    }

    return wasmErrorsDummy
  }

  /**
   *
   * @param modelID
   * @param lineObject
   */
  writeLine(lineObject: any) {
    Logger.warning('[WriteLine]: Shim - Unimplemented')
  }

  /**
   *
   * @param modelID
   * @param line
   */
  flattenLine(line: any, skipRepresentations: boolean = false): void {
    Logger.warning('[FlattenLine]: Shim - implemented')
    const inline = (handle: any) =>
      skipRepresentations && this.isRepresentationRoot(handle.value) ?
        handle : this.getLine(handle.value, true, skipRepresentations)
    Object.keys(line).forEach((propertyName) => {
      const property = line[propertyName]
      // eslint-disable-next-line no-magic-numbers
      if (property && property.type === 5) {

        line[propertyName] = inline(property)
        // eslint-disable-next-line no-magic-numbers
      } else if (Array.isArray(property) && property.length > 0 && property[0].type === 5) {
        for (let i = 0; i < property.length; i++) {

          line[propertyName][i] = inline(property[i])
        }
      }
    })
  }

  /**
   * Is this record the root of a geometry representation, which a
   * property read's flatten leaves as a handle: an IfcProductRepresentation
   * (a product's `Representation`, e.g. IfcProductDefinitionShape) or an
   * IfcRepresentationMap (a type's `RepresentationMaps`)? Everything below
   * one is shape — representations, items, faces, points — and a
   * product's can run to thousands of records.
   *
   * @param expressID The record.
   * @return {boolean} True for a representation root.
   */
  private isRepresentationRoot(expressID: number): boolean {
    const model = this.model[0]
    const localID = model.resolveExpressID(expressID)

    return localID !== void 0 && this.isRepresentationRootLocal(localID)
  }

  /**
   * Local-ID twin of {@link isRepresentationRoot}.
   *
   * @param localID The record.
   * @return {boolean} True for a representation root.
   */
  private isRepresentationRootLocal(localID: number): boolean {
    const model = this.model[0]
    const typeID = model.typeIDOf(localID)

    return typeID !== void 0 &&
      (model.typeIDIsA(typeID, IfcProductRepresentation) ||
        model.typeIDIsA(typeID, IfcRepresentationMap))
  }

  /**
   * Parse a record's argument bytes into raw line data — the step of
   * getRawLineData after it has the bytes, shared with
   * visitLineDataInFileOrder, which reads them without materialising the
   * entity.
   *
   * @param expressID The record's express ID.
   * @param localID The record's local ID.
   * @param typeID The record's schema type.
   * @param lineArguments The record's argument list bytes.
   * @return {RawLineData | undefined} The raw line, or undefined when the
   * arguments do not parse completely.
   */
  private rawLineDataFromArguments(
      expressID: number,
      localID: number,
      typeID: EntityTypesIfc,
      lineArguments: Uint8Array): RawLineData | undefined {

    const parsingBuffer = new ParsingBuffer(lineArguments)
    const result_ = IfcStepParser.Instance.extractArguments(parsingBuffer, expressID)

    if (result_[1] !== ParseResult.COMPLETE) {
      return
    }

    // A record translated from IFC4X3 (ifc4x3_ifc4_compat.ts) must not
    // expose its masked tail through the raw path either.
    const decodedFieldCount = this.model[0].fieldMaskOf(localID)

    return {
      ID: expressID,
      type: shimIfcEntityReverseMap[typeID],
      arguments: decodedFieldCount === void 0 ? result_[0] :
        maskRawArguments(result_[0], typeID, decodedFieldCount),
    }
  }

  /**
   *
   * @param modelID
   * @param expressID
   * @return {RawLineData}
   */
  getRawLineData(expressID: number): RawLineData {

    // eslint-disable-next-line no-unused-vars
    const [model, scene] = this.model

    const foreign = this.foreignRawLineData_(expressID)

    if (foreign !== void 0) {
      return foreign
    }

    const element = model.getElementByExpressID(expressID)

    const args: any[] = []

    if (element !== void 0) {
      const lineArguments = element.extractLineArguments()

      if (element.expressID !== void 0) {
        const rawLineData = this.rawLineDataFromArguments(
            expressID, element.localID, element.type, lineArguments)
        if (rawLineData !== void 0) {
          return rawLineData
        }
      } else {
        Logger.warning('element express ID null')
      }

      const rawLineData: RawLineData = {
        ID: expressID,
        type: shimIfcEntityReverseMap[element.type],
        arguments: args,
      }

      return rawLineData
    } else {
      Logger.warning(`element === undefined, expressID: ${expressID}`)
    }

    const dummyRawLineData: RawLineData = {
      ID: expressID,
      type: -1,
      arguments: ['invalid'],
    }

    return dummyRawLineData
  }

  /**
   * The raw line of a FOREIGN IFC4X3 record (ifc4x3_foreign_lines.ts): its
   * bytes come from the IFC4X3 overlay, which has a type for it, and its
   * type is web-ifc's code for the ADD2 keyword.
   *
   * @param expressID The record's express ID.
   * @return {RawLineData | undefined} The raw line, or undefined when the
   * record is not foreign (or its arguments do not parse).
   */
  private foreignRawLineData_(expressID: number): RawLineData | undefined {

    const overlay = this.model[0].ifc4x3Overlay
    const foreignType = overlay?.foreignType(expressID)

    if (foreignType === void 0) {
      return
    }

    const element = overlay!.model.getElementByExpressID(expressID)

    if (element === void 0) {
      return
    }

    const parsingBuffer = new ParsingBuffer(element.extractLineArguments())
    const [args, result] = IfcStepParser.Instance.extractArguments(parsingBuffer, expressID)

    if (result !== ParseResult.COMPLETE) {
      return
    }

    return {
      ID: expressID,
      type: foreignLineLayout(foreignType)!.typeCode,
      arguments: args,
    }
  }

  /**
   *
   * @param modelID
   * @param data
   */
  writeRawLineData(data: RawLineData) {
    Logger.warning('[WriteRawLineData]: Shim - Unimplemented')
  }

  /**
   *
   * @param modelID
   * @param type
   * @return {Vector<number>}
   */
  getLineIDsWithType(type: number): Vector<number> {
    const vectorArray: Array<number> = []
    const expressIDVector: Vector<number> = {
      get(index: number): number {
        // Your implementation here
        if (index >= vectorArray.length) {
          return -1
        }

        return vectorArray[index]
      },
      size(): number {
        // Your implementation here
        return vectorArray.length
      },

      push(parameter: number): void {
        vectorArray.push(parameter)
      },
    }

    // eslint-disable-next-line no-unused-vars
    const [model, _] = this.model
    if (type in shimIfcEntityMap) {
      const value = shimIfcEntityMap[type]
      // Do something with value
      const results = model.typeIDs(value)
      const arr = Array.from(results)

      for (let arrIndex = 0; arrIndex < arr.length; ++arrIndex) {

        if (arr[arrIndex].expressID !== void 0) {
          expressIDVector.push(arr[arrIndex].expressID!)
        } else {
          Logger.warning('[GetLineIDsWithType] No express ID found?')
        }
      }

    } else if (foreignTypeOfCode(type) !== void 0) {

      // A foreign IFC4X3 keyword (ifc4x3_foreign_lines.ts): its records have
      // no IFC4 type to look up, so they are listed from the overlay.
      const wanted = foreignTypeOfCode(type)

      for (const [expressID, foreignType] of model.ifc4x3Overlay?.foreignRecords() ?? []) {
        if (foreignType === wanted) {
          expressIDVector.push(expressID)
        }
      }
    } else {
      // Handle case where key does not exist
      Logger.warning(`[GetLineIDsWithType] Type: ${type} does not exist in shimIfcEntityMap`)
    }
    return expressIDVector
  }

  /**
   *
   * @param modelID
   * @return {Vector<number>}
   */
  getAllLines(): Vector<number> {
    const vectorArray: Array<number> = []
    const expressIDVector: Vector<number> = {
      get(index: number): number {
        // Your implementation here
        if (index >= vectorArray.length) {
          return -1
        }

        return vectorArray[index]
      },
      size(): number {
        // Your implementation here
        return vectorArray.length
      },

      push(parameter: number): void {
        vectorArray.push(parameter)
      },
    }

    // eslint-disable-next-line no-unused-vars
    const [model, scene] = this.model
    // TODO(nickcastel50): This is absolutely horrid but I don't know a better way yet.
    // This implementation also kills our lazy loading...
    for (let typeIndex = 0; typeIndex < EntityTypesIfcCount; ++typeIndex) {
      const results = model.typeIDs(typeIndex)
      const arr = Array.from(results)

      for (let arrIndex = 0; arrIndex < arr.length; ++arrIndex) {

        if (arr[arrIndex].expressID !== void 0) {
          expressIDVector.push(arr[arrIndex].expressID!)
        } else {
          Logger.warning('[GetLineIDsWithType] No express ID found?')
        }
      }
    }

    // Foreign IFC4X3 records have no IFC4 type, so the walk above misses
    // them (ifc4x3_foreign_lines.ts).
    for (const [expressID] of model.ifc4x3Overlay?.foreignRecords() ?? []) {
      expressIDVector.push(expressID)
    }

    return expressIDVector
  }

  /**
   *
   * @param modelID
   * @param transformationMatrix
   */
  setGeometryTransformation(transformationMatrix: Array<number>) {
    /* if (transformationMatrix.length != 16) {
            Logger.error(`Bad transformation matrix size: ${transformationMatrix.length}`)
            return
        }
        this.wasmModule.setGeometryTransformation(modelID, transformationMatrix)*/

    Logger.warning('[setGeometryTransformation]: Shim - Unimplemented')
  }

  /**
   * The classic web-ifc coordination matrix, held at identity on purpose
   * — consumers stamp it onto the assembled model, so returning the real
   * recentre here would apply it twice. For the frame this instance
   * actually composed into its placements, see
   * {@link getAppliedCoordination}.
   *
   * @param modelID
   * @return {Array<number>}
   */
  getCoordinationMatrix(): Array<number> {
    // TODO: Add coordination matrix to models map

    /* eslint-disable no-unused-vars */
    const [model,
      scene,
      meshMap,
      geometryMaterialTransformMap,
      vectorFlatMesh, coordinationMatrix] = this.model
    /* eslint-enable no-unused-vars */

    return Array.from(coordinationMatrix)
  }


  /**
   * The coordination frame this instance actually composed into the
   * placements it emitted — derived, supplied, or an adopted preview
   * frame the durable walk has since validated; identity while nothing
   * has been composed and nothing handed in.
   *
   * "Handed in" is the exception to the emitted-placements reading, and
   * it is deliberate: {@link setCoordinationFrame} stores its matrix at
   * call time, so a supplied frame reports from that moment rather than
   * from the first placement composed under it. M3's pool needs exactly
   * that — a worker is asked which frame it will apply, not which one it
   * has finished applying — and a supplied frame is final, so the early
   * answer is never revised.
   *
   * Every emit site (classic `streamAllMeshes` /
   * `streamAllMeshesWithTypes` / `loadAllGeometry`, and the deferred
   * `streamNewMeshes_`) writes `demandCoordination_` at the moment it
   * derives, which is what makes the classic and deferred opens report
   * the same frame for the same model.
   *
   * The contract this satisfies — composition order, the
   * `world = inverse(A) * rendered` inverse, and when identity is owed —
   * is stated on `IfcAPI.GetAppliedCoordinationMatrix`.
   *
   * @return {Array<number>} column-major mat4, a fresh array; `identity`
   * is a mutable field, so the copy is what keeps a caller from editing
   * this instance's own zero frame.
   */
  getAppliedCoordination(): Array<number> {
    return [...(this.demandCoordination_ ?? this.identity)]
  }


  /**
   * This model's IfcGrid axes as polylines in authored world space — see
   * grid_axes.ts for the frame and what is drawn, and
   * `IfcAPI.GetGridAxes` for the contract. Reads the schema layer only, so
   * it is safe at any point after the open, index-only opens included, and
   * leaves the extraction and its outputs untouched.
   *
   * @return {Promise<GridAxes[]>} One record per IfcGrid.
   */
  getGridAxes(): Promise<GridAxes[]> {
    return extractGridAxes(this.model[0])
  }


  /**
   * The frame a classic walk composes under: whatever this model has
   * already derived, and only failing that the model tuple's identity
   * seed.
   *
   * The classic walks derive a frame only while `_isCoordinated` is
   * false, which is right — a model must not re-anchor halfway through
   * its life — but they used to seed their local from `model[5]`'s
   * identity regardless. So a SECOND walk of one live model
   * (`streamAllMeshes` and then `loadAllGeometry`, both legal on a
   * classic open) skipped the derivation AND started from identity,
   * composing every placement without the recentre while
   * {@link getAppliedCoordination} went on reporting the real frame:
   * emitted geometry and accessor answer disagreeing precisely on the
   * georeferenced models where the difference is 2.6e6 m (#703). Before
   * the accessor existed the two were accidentally consistent, both
   * identity, which is why this surfaced only now.
   *
   * Skipping the re-derivation was never the bug; seeding identity was.
   * Reading the persisted frame here is what keeps
   * `world = inverse(A) * rendered` true for every walk rather than only
   * the first.
   *
   * `demandCoordination_` is undefined until something derives, so a
   * first walk still starts from the identity seed and emits exactly
   * what it did before this existed.
   *
   * @return {ArrayLike<number>} The frame to seed a classic walk with.
   */
  private classicCoordinationSeed_(): ArrayLike<number> {
    return this.demandCoordination_ ?? this.model[5]
  }

  /**
   *
   * @param ptr
   * @param size
   * @return {Float32Array}
   */
  getVertexArray(ptr: number, size: number): Float32Array {
    return this.getSubArray(this.wasmModule.HEAPF32, ptr, size) as Float32Array
  }

  /**
   *
   * @param ptr
   * @param size
   * @return {Uint32Array}
   */
  getIndexArray(ptr: number, size: number): Uint32Array {
    return this.getSubArray(this.wasmModule.HEAPU32, ptr, size) as Uint32Array
  }

  /**
   *
   * @param heap
   * @param startPtr
   * @param sizeBytes
   * @return {Float32Array | Uint32Array}
   */
  getSubArray(heap: Float32Array | Uint32Array, startPtr: number, sizeBytes: number):
    Float32Array | Uint32Array {

    // `heap` stays in the signature because web-ifc's API puts it there, but
    // it is now read only for its element type. The view itself is rebuilt
    // over the module's CURRENT heap buffer: a caller-held HEAPF32/HEAPU32 can
    // be bound to a pre-growth buffer on the MT build, and subarray() on such
    // a view clamps the window silently and returns short data rather than
    // failing (#485, and see core/wasm_heap.ts).
    const arrayType =
      heap.constructor as WasmHeapArrayConstructor<Float32Array | Uint32Array>

    // slice(0) as before, so the result outlives the next call into wasm.
    return wasmHeapView(this.wasmModule, arrayType, startPtr, sizeBytes).slice(0)
  }

  /**
   * Closes a model and frees all related memory
   *
   * @param modelID Model handle retrieved by OpenModel, model must not be closed
   */
  closeModel() {
    // Null operation.
  }

  /**
   * Free this model's native geometry (conway extension): every
   * canonical mesh the extraction produced plus the GetGeometry map.
   * Call AFTER the consumer has built its own scene from the meshes —
   * subsequent GetGeometry calls return an empty dummy. On a deferred
   * model whose pump has not drained, this is a no-op (releasing would
   * break the remaining extraction).
   *
   * The wasm heap never shrinks, but freed pages are reused: repeated
   * loads in one tab plateau instead of stacking whole model scenes
   * (the multi-load crash).
   *
   * @return {boolean} True when geometry was released.
   */
  releaseGeometry(): boolean {

    if (this.deferredMode_ &&
        this.demandProducts_ !== void 0 &&
        (this.demandCursor_ < this.demandProducts_.length ||
          this.demandAggregatesCursor_ <
            (this.demandAggregates_?.length ?? 0))) {
      Logger.warning(
          '[ReleaseModelGeometry]: deferred pump not drained — not releasing')
      return false
    }

    const model = this.model[0]
    const localIDs: number[] = []

    for (const mesh of model.geometry) {
      localIDs.push((mesh as {localID: number}).localID)
    }

    for (const localID of localIDs) {
      try {
        model.geometry.delete(localID)
      } catch {
        // Never let a free break a loaded model.
      }
    }

    // Rel-void results later products replaced in the store: no later pump
    // head would free the last batch's, so they go with the rest.
    this.conwayGeometry_.releaseReplacedGeometry(true)

    // And the few placement natives the scenes cache (conway#817).
    this.conwayGeometry_.scene.releaseNatives()
    this.conwayGeometry_.voidScene.releaseNatives()

    // The GetGeometry map holds references to the now-freed natives —
    // clear it so lookups degrade to the dummy instead of touching them.
    this.model[3].clear()

    this.released_ = true

    return true
  }

  /** Native geometry freed (releaseGeometry) — scene walks would touch
   * freed objects, so mesh serving degrades to the accumulated maps. */
  private released_ = false

  /**
   * Deferred-mode batch pump (conway extension; Share demand/tiled
   * rendering slice A): extract the next `batchSize` products (file
   * order) through the per-product demand seam and emit THIS BATCH's
   * meshes through `meshCallback` — the incremental twin of
   * streamAllMeshes. Placed-geometry math (coordination, scaling,
   * centering) is identical; the shared meshMap is updated so
   * getFlatMesh keeps working. Call repeatedly until
   * `remaining === 0 && extracted === 0` — one call past `remaining` alone
   * first reaching 0, needed only to run the geometry budget's head
   * eviction against the final real batch (see the trailing-batch
   * paragraph on `pumpGeometryBatch_` below).
   *
   * Requires a model opened with deferred geometry
   * (`OpenModelStreamed(data, {..., DEFER_GEOMETRY: true})`); on a
   * fully-extracted model this is a no-op returning remaining 0.
   *
   * @param batchSize Max products to extract this call (min 1).
   * @param meshCallback Receives each newly-extracted product's mesh.
   * @return {object} `{extracted, remaining}` — products processed this
   * call and products still pending.
   */
  extractGeometryBatch(
      batchSize: number,
      meshCallback?: (mesh: FlatMesh) => void ): {extracted: number, remaining: number} {

    // Fully-extracted opens have nothing to pump — re-running the
    // per-product extraction on them would duplicate scene work.
    if (!this.deferredMode_) {
      return {extracted: 0, remaining: 0}
    }

    if (this.model[0].isSourceExternal) {
      throw new Error(
          'ExtractGeometryBatch is synchronous and cannot page a windowed ' +
          'source — use ExtractGeometryBatchAsync' )
    }

    // Under a geometry memoization budget for this call only (conway#824):
    // the entities the call reads, product entities included (the worklist
    // walks them), are released when it ends, instead of staying memoized
    // until invalidate.
    return this.conwayGeometry_.withBoundedMemoization(() => {

      this.checkShardPreconditions_()
      this.ensureDemandWorklists_()

      return this.prepareAndPumpGeometryBatch_(batchSize, meshCallback)
    })
  }

  /**
   * The rest of {@link extractGeometryBatch}, inside its memoization scope.
   *
   * @param batchSize Max products to extract this call (min 1).
   * @param meshCallback Receives each newly-extracted product's mesh.
   * @return {object} `{extracted, remaining}`.
   */
  private prepareAndPumpGeometryBatch_(
      batchSize: number,
      meshCallback?: (mesh: FlatMesh) => void ): {extracted: number, remaining: number} {

    // The prep a deferred open used to run at open (conway#748). Here
    // rather than left to the first extractProductGeometryByLocalID, which
    // would also prepare: the product worklist can be empty while
    // rel-aggregates entries remain — every product an aggregate target, or
    // a shard's empty slice — and that pass extracts through
    // extractProductGeometry directly, reading the styled-item, material and
    // rel-voids maps without going through the per-product seam.
    // Idempotent; one synchronous block, the same one the open used to
    // carry — the async pump below is the one that yields through it.
    this.conwayGeometry_.prepareDemandExtraction()

    return this.pumpGeometryBatch_(batchSize, meshCallback)
  }

  /**
   * Async twin of {@link extractGeometryBatch}: pages each product's
   * `#ref` closure before extracting it, so a model opened through
   * {@link IfcApiProxyIfc.createFromStore} (windowed from birth) can
   * be pumped. Safe on a resident source (prefetch is a no-op).
   *
   * @param batchSize Max products to extract this call (min 1).
   * @param meshCallback Receives each newly-extracted product's mesh.
   * @return {Promise<object>} `{extracted, remaining}`.
   */
  async extractGeometryBatchAsync(
      batchSize: number,
      meshCallback?: (mesh: FlatMesh) => void ):
      Promise<{extracted: number, remaining: number}> {

    // Serialised, because the pump body below is NOT re-entrant across its
    // awaits and this is the only place that can enforce it.
    //
    // The body selects its batch — `productEnd` and `batchIDs` off
    // `demandCursor_` — synchronously, then awaits the prefetch, and only
    // assigns `this.demandCursor_ = productEnd` after extracting. Two calls
    // in flight therefore both read the SAME un-advanced cursor and extract
    // the same products, duplicating scene nodes so that a later whole-model
    // re-walk serves each of them twice; and each then writes its own saved
    // `productEnd`, so the later finisher can move the cursor BACKWARD over
    // ground a call that started after it already covered, leaving those
    // products to be extracted a second time as well. Measured unlocked on
    // data/mapped_shared_representation.ifc with two overlapping calls: both
    // returned `{extracted: 4, remaining: 12}` for the SAME four products,
    // and the whole-model ask afterwards served 20 placements against the
    // model's true 16.
    //
    // That was latent while `ExtractGeometryBatchAsync` was the only door
    // into this body and a consumer awaited each call before the next.
    // conway#660 adds a second door — `streamAllMeshesAsync` drains through
    // this same pump — and a consumer reaching for a whole-model ask while
    // its own batch pump is still in flight is an ordinary thing to do
    // (Share's degraded end-of-load fires from an error handler, not from
    // inside the pump loop). So overlapping calls QUEUE here rather than
    // interleave: each waits for the previous to finish before it reads the
    // cursor, which is what makes the cursor monotonic.
    //
    // `previous` only ever resolves — the release is in a `finally` — so one
    // call's rejection cannot wedge the chain for every later call.
    const previous = this.pumpChain_

    let release: () => void = () => { /* replaced below, before any await */ }

    this.pumpChain_ = new Promise<void>((resolve) => {
      release = resolve
    })

    await previous

    try {
      // Under a geometry memoization budget for this call only (conway#824),
      // inside the pump lock: the entities the batch reads, product entities
      // included, are released when it ends, instead of staying memoized
      // until invalidate. A pump abandoned between calls holds no budget.
      return await this.conwayGeometry_.withBoundedMemoizationAsync(
          () => this.pumpGeometryBatchAsync_(batchSize, meshCallback))
    } finally {
      release()
    }
  }

  /**
   * The body behind {@link extractGeometryBatchAsync}, which holds the pump
   * lock across this whole call. Never call it directly: it reads and writes
   * `demandCursor_` across an await and is not safe to re-enter.
   *
   * @param batchSize Max products to extract this call (min 1).
   * @param meshCallback Receives each newly-extracted product's mesh.
   * @return {Promise<object>} `{extracted, remaining}`.
   */
  private async pumpGeometryBatchAsync_(
      batchSize: number,
      meshCallback?: (mesh: FlatMesh) => void ):
      Promise<{extracted: number, remaining: number}> {

    if (!this.deferredMode_) {
      return {extracted: 0, remaining: 0}
    }

    this.checkShardPreconditions_()
    await this.ensureDemandWorklistsAsync_()

    // The extraction maps, on the first call (conway#748): paged and pinned
    // on a windowed source, and swept with a yield between sweeps on
    // either, so the prep a deferred open used to carry is neither paid by
    // opens that never extract nor one long task when it is paid. Under
    // the pump lock, so no batch can run against half-built maps. See
    // extractGeometryBatch's note for why it is not left to the first
    // per-product extract.
    await this.conwayGeometry_.prepareDemandExtractionAsync()

    if (!this.model[0].isSourceExternal) {
      return this.pumpGeometryBatch_(batchSize, meshCallback)
    }

    // Evict at the START of the call, never at its end — see the identical
    // note in pumpGeometryBatch_ for why. This is the pump Share drives, and
    // the one the SHARE-1NK crash came from.
    this.model[0].geometryResidency.evictToBudget()

    // Replaced rel-void results go at the same point, for the same reason:
    // the previous batch's meshes have been copied out by now.
    this.conwayGeometry_.releaseReplacedGeometry()

    const products = this.demandProducts_ ?? []
    const aggregates = this.demandAggregates_ ?? []
    const budget = Math.max(batchSize, 1)
    let extracted = 0

    if (this.progressTracker_ !== void 0 && !this.geometryPhaseStarted_) {
      this.progressTracker_.beginPhase(
          'geometry', 'products', this.demandProgress_().totalWork)
      this.geometryPhaseStarted_ = true
    }

    const productEnd = Math.min(this.demandCursor_ + budget, products.length)
    const batchIDs = products.slice(this.demandCursor_, productEnd)

    if (batchIDs.length > 0) {

      const model = this.model[0]

      // A store that reads synchronously faults every missing window in at
      // the read itself (WindowedStepBufferProvider.acquire), so the
      // per-product #ref closure walk below buys this batch nothing it would
      // not get anyway: the walk only makes records resident and pins them,
      // and the extract reads exactly those records (conway#786). It costs a
      // lot on faceted-brep models. A 309 MB ARCHICAD 22 IFC2X3 model walks
      // 14.0 M records (963 per product, 96% IfcPolyLoop / IfcFace /
      // IfcFaceOuterBound / IfcCartesianPoint). In headless Chromium its
      // geometry took 22.3 s windowed against 9.7 s buffered, and a worker
      // CPU profile put 7.5 s in the walk and 2.5 s in releasing its
      // views after every product. Skipping both, the
      // phase takes about 12.5 s, and the 860 MB Revit model (26 records
      // per product) does not get slower. Geometry is byte-identical on all
      // four models measured.
      //
      // What the walk guaranteed, and why each holds without it here:
      //  - Residency for the synchronous extract. With `readSync` a miss
      //    faults in; without it a miss throws, so an async-only store
      //    keeps the walk.
      //  - Pins against eviction mid-batch. A view of an evicted window
      //    stays valid (eviction only drops the provider's reference; see
      //    WindowedStepBufferProvider.faultInSync_), and a record without a
      //    view faults its window in again, so eviction mid-product costs a
      //    re-read, never a wrong or failed one.
      //  - Containment of a failed read to its product (conway#526). A
      //    readSync that throws surfaces in the extract, inside the
      //    per-product catch below.
      //  - Dropping the views so the LRU's evictions free memory. The walk
      //    named the records to release; here the extract is synchronous, so
      //    tracking captured views for its duration catches exactly what it
      //    read (StepModelBase.readTrackingSourceViews), and the views that
      //    readers before the pump left behind are swept once, on the first
      //    batch. Without that sweep those views kept 260-330 MB of evicted
      //    windows alive through the whole phase (GC'd worker backing store,
      //    Chromium): the walk had been releasing them as it reached them.
      const faultsIn = model.sourceReadsSynchronously

      if (faultsIn && !this.sourceViewsSwept_) {
        model.releaseAllSourceViews()
        this.sourceViewsSwept_ = true
      }

      // One pin set for the batch so mapped geometry stays resident
      // across the instances that share it.
      const pins = new Set<number>()
      const leafSpans: { address: number, length: number }[] = []
      const profile = this.extractProfile_

      try {

        const prefetchStart = Date.now()
        if (!faultsIn) {
          await Promise.all(batchIDs.map((localID) =>
            this.conwayGeometry_.ensureResidentForProductExtract(
                localID, pins, leafSpans)))
        }
        profile.prefetchMs += Date.now() - prefetchStart
        if ( pins.size > profile.pinMax ) {
          profile.pinMax = pins.size
        }
        profile.lastPins = pins.size

        const extractStart = Date.now()

        // Synchronous by construction: no await between the first product
        // and the last, which is what readTrackingSourceViews requires.
        // Views are released once per batch, not after every product as
        // they were: on a store without readSync nothing can be evicted
        // during this loop (only an ensure evicts, and none runs until the
        // loop ends), so releasing views of pinned windows freed nothing
        // and cost 2.5 s on the model above.
        const extractBatch = () => {

          for (const localID of batchIDs) {

            try {
              if (this.conwayGeometry_.extractProductGeometryByLocalID(localID)) {
                ++extracted
              }
            } catch (error) {
              Logger.error(
                  `Error extracting product localID ${localID}: ` +
                  `${error instanceof Error ? error.message : String(error)}`)
            }
          }
        }

        if (faultsIn) {
          model.readTrackingSourceViews(extractBatch)
        } else {
          extractBatch()
        }
        profile.extractMs += Date.now() - extractStart

        this.demandCursor_ = productEnd
      } finally {
        const releaseStart = Date.now()
        this.model[0].releaseSourceViews(pins)
        this.model[0].unpinLocalIDs(pins)
        for (const span of leafSpans) {
          this.model[0].unpinAddressRange(span.address, span.length)
        }
        profile.releaseMs += Date.now() - releaseStart
        profile.batches++
      }
    }

    // Budget spent per RELATED PRODUCT, stepping one relationship across as
    // many batches as it takes, rather than per relationship — see
    // demandAggregateStepper_ and conway#549 §7. The prefetch and its pins
    // stay attached to the relationship, not to the batch, so a relationship
    // that spans batches is paged in once.
    //
    // Over a store that reads synchronously the aggregate pass gets the
    // product pass's treatment (conway#786, above): no AggregateExtractPager,
    // whose `begin` pages the relationship and its relating product's closure
    // and whose `ensureForStep` pages and pins each wave of related products'
    // closures ahead of the stepper. Each step is synchronous between its
    // yields, so it runs inside readTrackingSourceViews and drops what it
    // captured, and a miss faults its window in. The pager's waves pinned
    // windows the LRU then could not evict, so the window grew and evicted
    // other windows that were read again. On D3D (headless Chromium, OPFS
    // sync access handle, medians of 5) store reads went 684 -> 586, the
    // final window 158 -> 126 MB, peak worker backing store 1,389 -> 989 MB
    // and geometry 52.1 -> 46.7 s; geometry is byte-identical on all four
    // models measured, and none got slower.
    // An async-only store keeps the pager, since a miss there throws. A read
    // that fails fails its related product, not the relationship
    // (IfcGeometryExtraction.extractRelatedProductGeometry_).
    const aggregateModel = this.model[0]
    const aggregateFaultsIn = aggregateModel.sourceReadsSynchronously

    // The product pass sweeps on its first batch; a model whose products
    // are all aggregate targets reaches here without one.
    if (this.demandCursor_ >= products.length && aggregateFaultsIn &&
        !this.sourceViewsSwept_) {
      aggregateModel.releaseAllSourceViews()
      this.sourceViewsSwept_ = true
    }

    if (this.demandCursor_ >= products.length) {

      while (extracted < budget &&
          (this.demandAggregateStepper_ !== void 0 ||
            this.demandAggregatesCursor_ < aggregates.length)) {

        if (this.demandAggregateStepper_ === void 0) {

          const relAggregate = this.relAggregateAt_(this.demandAggregatesCursor_)

          if (!aggregateFaultsIn) {
            this.demandAggregatePager_ =
              await this.conwayGeometry_.beginAggregateExtract(
                  relAggregate, budget)
          }
          this.demandAggregateSteps_ = 0
          this.demandAggregateStepper_ =
            this.conwayGeometry_.extractRelAggregateGeometryIncremental(
                relAggregate)
        } else if (this.demandAggregatePager_ === void 0 && !aggregateFaultsIn) {

          // Dropped by a spill mid-relationship (spillSourceToExternalStore):
          // page what is left of it through the store, from the step the
          // stepper is on.
          this.demandAggregatePager_ =
            await this.conwayGeometry_.beginAggregateExtract(
                this.relAggregateAt_(this.demandAggregatesCursor_), budget)
        }

        // Per step, not per relationship: this is the await that spends the
        // pump's budget across the paging instead of paying for all of it
        // before the first step, and the suspension point that lets the
        // store's reads and the caller's progress reach the event loop
        // during it (conway#561 §5).
        await this.demandAggregatePager_?.ensureForStep(
            this.demandAggregateSteps_)

        let done = false

        try {
          const stepper = this.demandAggregateStepper_
          done = (aggregateFaultsIn ?
            aggregateModel.readTrackingSourceViews(() => stepper.next()) :
            stepper.next()).done === true
        } catch (error) {
          Logger.error(
              'Error extracting aggregate ' +
              `${this.relAggregateAt_(this.demandAggregatesCursor_).expressID}: ` +
              `${error instanceof Error ? error.message : String(error)}`)
          done = true
        }

        ++this.demandAggregateSteps_

        if (done) {
          this.releaseDemandAggregate_()
          ++this.demandAggregatesCursor_
        }

        ++extracted
      }
    }

    // Capture even when nobody asked for meshes. The deferred
    // StreamAllMeshes drain pumps with `noCallback` for every batch and
    // captures once at the end (see streamAllMeshes), which works only while
    // geometry survives to be captured. With a budget it does not: anything
    // evicted before that final capture can no longer be resolved, so those
    // instances vanish from the model with no error. On the
    // shared-representation fixture at a 2 KiB budget that path delivered 3
    // placements against classic's 16.
    //
    // STREAMING_CONSUMER makes that capture a no-op — there is no meshMap to
    // save anything into — so it is skipped rather than run for its side
    // effect of advancing the scene cursor, which the only whole-model path
    // on such a model rewinds to zero anyway (recaptureWholeModel_).
    //
    // Note what is NOT being claimed: that nothing is lost. Under a budget,
    // geometry evicted before a no-callback drain finishes is unrecoverable
    // on this contract exactly as it is here, and the re-walk does not get
    // it back — it reports it, and throws when that accounts for the whole
    // model. Skipping the capture is not what loses it; having no cache to
    // capture INTO is, and that is the contract the caller opted into.
    if (meshCallback !== void 0) {
      this.streamNewMeshes_(meshCallback)
    } else if (this.model[0].geometryResidency.enabled &&
        !this.streamingConsumer_) {
      this.streamNewMeshes_(() => { /* capture into meshMap */ })
    }

    const {totalWork, remaining} = this.demandProgress_()

    const windowMb = this.model[0].residentSourceBytes / BYTES_PER_MIB

    if (this.progressTracker_ !== void 0) {
      const completed = totalWork - remaining
      if (remaining === 0) {
        this.progressTracker_.update(completed, { residentSourceMb: windowMb })
        this.progressTracker_.endPhase(totalWork)
      } else {
        this.progressTracker_.update(completed, { residentSourceMb: windowMb })
      }
    }

    return {extracted, remaining}
  }

  /**
   * Enumerate the deferred worklists once (file-order products, then
   * rel-aggregates). Shared by the sync and async pumps.
   */
  private ensureDemandWorklists_(): void {

    if (this.demandProducts_ !== void 0) {
      return
    }

    // Three timestamps for a build that runs once per model and costs
    // 0.02-1.7 s — the instrument is far below its own resolution, which is
    // what lets it stay unconditional. See recordDemandPrep_ for why it is
    // not gated behind a flag.
    const startedMs = Date.now()

    const {products, aggregates} = this.collectDemandCandidates_()

    const candidatesEndedMs = Date.now()

    if (this.shard_ === void 0) {
      this.adoptDemandWorklists_(products, aggregates)
      this.recordDemandPrep_(
          startedMs, candidatesEndedMs, void 0,
          products.length, aggregates.length)
      return
    }

    // Reachable only on a resident source: the sync pump refuses a windowed
    // one outright, and the async pump routes a sharded model through
    // ensureDemandWorklistsAsync_. Asserted rather than assumed, because the
    // failure it guards against is a silently wrong partition — a walk that
    // hit a non-resident record here would throw out of the load instead
    // (see geometryDispatchKey), but the diagnostic would name a record
    // rather than the missing await.
    if (this.model[0].isSourceExternal) {

      throw new Error(
          'a sharded windowed model needs the async worklist build, which ' +
          'pages each product\'s dispatch closure — reached the synchronous ' +
          'one instead')
    }

    const productKeys = new Uint32Array(products.length)

    for (let where = 0; where < products.length; ++where) {
      productKeys[where] = geometryDispatchKey(this.model[0], products[where])
    }

    const aggregateKeys = new Uint32Array(aggregates.length)

    for (let where = 0; where < aggregates.length; ++where) {
      aggregateKeys[where] = geometryDispatchKey(
          this.model[0],
          relatingLocalIDOf(this.model[0], aggregates[where]))
    }

    const keysEndedMs = Date.now()

    this.adoptShardedWorklists_(
        products, aggregates, productKeys, aggregateKeys)

    this.recordDemandPrep_(
        startedMs, candidatesEndedMs, keysEndedMs,
        products.length, aggregates.length)
  }


  /**
   * Worklist build for a windowed source — the same partition, with the
   * dispatch walk's records paged before they are read.
   *
   * Sharding a windowed model rests on every worker computing the SAME key
   * for a product, and an inline walk cannot promise that: whether a record
   * read resolves depends on which chunks THIS worker holds, so workers
   * disagree and both moduli select a product (extracted twice) or neither
   * (dropped). computeDispatchKeys pages each hop of the walk first, which
   * is what makes the keys a function of the file rather than of paging —
   * and is why the pool can finally serve a store-backed open, the only kind
   * Share performs.
   *
   * Resident sources take the same route with the paging short-circuited, so
   * there is one partition rather than a windowed one and a resident one.
   */
  private async ensureDemandWorklistsAsync_(): Promise<void> {

    if (this.demandProducts_ !== void 0) {
      return
    }

    // Started before the aggregate-target paging below, which is part of
    // what a windowed build costs — the yield's `windowed` flag is what
    // says this number contains I/O rather than only compute.
    const startedMs = Date.now()

    // BEFORE collecting: the aggregate-target set is read from the
    // IfcRelAggregates records themselves, and on a windowed source those
    // pages are long gone by the first pump. The sync walk swallows the
    // non-resident read and caches the incomplete set for the model's life,
    // so a child it missed is extracted BOTH by the per-product worklist
    // (with the uncut content that deferral exists to suppress) and again by
    // the aggregates pass. Measured at 0 targets against a resident open's 1
    // on aggregate_master_voids.ifc behind 512-byte windows.
    //
    // Not a sharding bug — it costs an unsharded windowed load the same
    // duplicate — but this is the pump entry every windowed model reaches,
    // so it is the place that can page first.
    await this.conwayGeometry_.ensureAggregateTargetLocalIDs()

    const {products, aggregates} = this.collectDemandCandidates_()

    const candidatesEndedMs = Date.now()

    if (this.shard_ === void 0) {
      this.adoptDemandWorklists_(products, aggregates)
      this.recordDemandPrep_(
          startedMs, candidatesEndedMs, void 0,
          products.length, aggregates.length)
      return
    }

    const productKeys = await computeDispatchKeys(this.model[0], products)

    const aggregateKeys = await computeDispatchKeys(
        this.model[0],
        await computeRelatingLocalIDs(
            this.model[0], aggregates))

    const keysEndedMs = Date.now()

    // Re-checked after the awaits: a concurrent pump could have built the
    // worklists while this one was paging, and adopting a second set would
    // reset the cursors under it, re-extracting everything already pumped.
    //
    // Nothing is recorded on this branch either: the yield describes the
    // build that WON, and overwriting it with a discarded one's timings
    // would report kept counts against worklists this call never installed.
    if (this.demandProducts_ !== void 0) {
      return
    }

    this.adoptShardedWorklists_(
        products, aggregates, productKeys, aggregateKeys)

    this.recordDemandPrep_(
        startedMs, candidatesEndedMs, keysEndedMs,
        products.length, aggregates.length)
  }


  /**
   * Everything the pump could extract, before any shard narrows it.
   *
   * Unchanged from what the pump enumerated before sharding existed, and
   * deliberately shared by both key computations so they start from the same
   * lists in the same order — that order is what makes the keys align to the
   * worklists.
   *
   * The product walk itself reads no record bytes (the type index and the
   * local-ID column answer it). `aggregateTargetLocalIDs` does scan the
   * IfcRelAggregates records, so a windowed caller must have paged them —
   * `ensureDemandWorklistsAsync_` does, and carries the reasoning.
   *
   * @return {object} The unsharded product and rel-aggregates worklists.
   */
  private collectDemandCandidates_():
      {products: number[], aggregates: number[]} {

    // Aggregate-target products are extracted ONLY by the
    // rel-aggregates pass below (with the relating object's master
    // rel-voids), never by the per-product pass: extracting them here
    // first would emit their instances with the uncut/placeholder
    // content and the pass's later replacement would never reach an
    // incremental consumer (it copies at delivery), while the pass's
    // second scene instance would draw over the first (see
    // aggregateTargetLocalIDs).
    const aggregateTargets = this.conwayGeometry_.aggregateTargetLocalIDs()

    const products: number[] = []

    for (const product of this.model[0].types(IfcProduct)) {

      if (aggregateTargets.has(product.localID)) {
        continue
      }
      products.push(product.localID)
    }

    const aggregates: number[] = []

    for (const relAggregate of this.model[0].types(IfcRelAggregates)) {
      aggregates.push(relAggregate.localID)
    }

    return {products, aggregates}
  }


  /**
   * Install the whole model's worklists — the unsharded case.
   *
   * @param products Every extractable product, in index order.
   * @param aggregates Every rel-aggregates entry, in index order.
   */
  private adoptDemandWorklists_(
      products: number[],
      aggregates: number[]): void {

    this.releaseDemandAggregate_()

    permuteDemandWorklists(products, aggregates)

    this.demandProducts_ = products
    this.demandAggregates_ = aggregates
    this.demandCursor_ = 0
    this.demandAggregatesCursor_ = 0

    this.adoptAggregateStepPrefix_()
  }


  /**
   * Install the worklists narrowed to this instance's shard.
   *
   * Keys are passed in rather than computed here because where they come
   * from is the whole difference between a resident and a windowed source —
   * one walks the attributes directly, the other pages the walk's closure
   * first — while the narrowing itself is identical. Separate from
   * {@link adoptDemandWorklists_} so the keys are required by the signature
   * rather than by a comment.
   *
   * @param products Every extractable product, in index order.
   * @param aggregates Every rel-aggregates entry, in index order.
   * @param productKeys Placement keys aligned to `products`.
   * @param aggregateKeys Placement keys aligned to `aggregates`.
   */
  private adoptShardedWorklists_(
      products: number[],
      aggregates: number[],
      productKeys: Uint32Array,
      aggregateKeys: Uint32Array): void {

    const shard = this.shard_!

    let placed = 0
    let positional = 0

    const keptProducts = products.filter((localID, where) => {

      const key = productKeys[where]

      // A key equal to the product's own local ID means the walk found
      // nothing to place by — a product with no representation. That
      // costs affinity, not correctness: the key is still a pure
      // function of the product, so every worker computes the same one
      // and the partition holds; it just stops avoiding duplication.
      key === localID ? ++positional : ++placed

      return shardOfDispatchKey(key, shard.count) === shard.index
    })

    if (positional > placed) {

      Logger.warning(
          `[shard ${shard.index}/${shard.count}] ` +
          `${positional} of ${positional + placed} products have no ` +
          'placement key, so sharding is mostly positional and shared ' +
          'geometry will be rebuilt per shard.')
    }

    // Aggregates place by the RELATING OBJECT's key — the assembly whose
    // geometry the pass builds — not the relationship record's. An
    // IfcRelAggregates is not an IfcProduct, so keying on it would fall
    // straight through geometryDispatchKey to its own local ID and shard
    // by record position while claiming to place by representation.
    //
    // This matters most exactly where placement matters most: on an
    // assembly-heavy model the rel-aggregates pass creates most of the
    // geometry, so getting it wrong leaves placement with almost nothing
    // to control (measured on D3D, where that mistake made every strategy
    // look identical).
    const keptAggregates = aggregates.filter((_relAggregate, where) =>
      shardOfDispatchKey(aggregateKeys[where], shard.count) === shard.index)

    // After the narrowing, so the lever reorders what this shard will
    // actually walk without touching which products that is.
    permuteDemandWorklists(keptProducts, keptAggregates)

    this.demandProducts_ = keptProducts
    this.demandAggregates_ = keptAggregates

    this.releaseDemandAggregate_()

    this.demandCursor_ = 0
    this.demandAggregatesCursor_ = 0

    this.adoptAggregateStepPrefix_()
  }


  /**
   * Record what the worklist build just cost — the direct measurement of
   * the window conway#682 is about.
   *
   * **Why this lives in the engine.** The build runs lazily inside the
   * FIRST `ExtractGeometryBatch` call, so from outside it can only be
   * timed by differencing two pump calls — and `pumpGeometryBatch_` floors
   * a batch at one product, so every window an external probe can time
   * carries a product of real geometry inside it. On two of the four
   * models `scripts/m3_worker_pool.mjs --prep-probe` measured, that
   * geometry was larger than the term being measured and the split was
   * reported `NOT RESOLVED` rather than as a number
   * (`design/new/load-performance-ledger.md` §11.4). This timer has no
   * geometry inside it at all, so those models resolve by construction
   * rather than by subtraction.
   *
   * **Why it is unconditional rather than flag-gated.** It is three
   * `Date.now()` calls and four array lengths, once per model, against a
   * build measured at 21 ms on Schependomlaan and 1.7 s on D3D — the
   * instrument sits several orders of magnitude below its own subject, so
   * a flag would buy nothing and add a configuration in which the number
   * silently does not exist. Nothing is emitted: the value is held for a
   * caller that asks (`IfcAPI.GetDemandPrepYield`, rendered by
   * `formatDemandPrepLine`), and a load that never asks logs nothing and
   * formats nothing. That is the same shape as the preview channels'
   * `previewYield`, one report per run rather than a stream.
   *
   * **`candidatesMs` is the replicated term.** Every worker in a pool runs
   * `collectDemandCandidates_` over the WHOLE model — a shard narrows what
   * is built, not what is walked — so this is what N workers duplicate N
   * times. `keysMs` is its opposite: work that exists only because
   * sharding exists, which an unsharded reference never performs and so
   * cannot be divided by.
   *
   * **The clock is `Date.now`, so the floor is one millisecond**, matching
   * the rest of this load-log channel (the preview channels' `firstMeshMs`
   * is the same clock rendered through the same formatter). That is three
   * orders of magnitude under the terms it has to separate — the ledger's
   * smallest per-worker prep is Schependomlaan's ~21 ms, against the
   * ±0.628 s the external probe could not beat on Snowdon — but it is NOT
   * under a small fixture's. A few dozen products build their worklists in
   * well under a millisecond and will report `0.000s` here; that is the
   * clock, not a measurement, and the counts are the fields to read on a
   * model that size.
   *
   * @param startedMs When the build began.
   * @param candidatesEndedMs When the whole-model candidate walk finished.
   * @param keysEndedMs When the dispatch-key pass finished; undefined on an
   * unsharded build, which runs none.
   * @param candidateProducts Products the walk produced, before filtering.
   * @param candidateAggregates Rel-aggregates the walk produced, before
   * filtering.
   */
  private recordDemandPrep_(
      startedMs: number,
      candidatesEndedMs: number,
      keysEndedMs: number | undefined,
      candidateProducts: number,
      candidateAggregates: number): void {

    this.demandPrepYield_ = {
      totalMs: Date.now() - startedMs,
      candidatesMs: candidatesEndedMs - startedMs,
      keysMs: keysEndedMs !== void 0 ?
        keysEndedMs - candidatesEndedMs : void 0,
      candidateProducts,
      candidateAggregates,
      // The ADOPTED lists, not the arguments: on a sharded build these are
      // the filtered ones, and the gap between the two pairs is the whole
      // replication claim.
      keptProducts: (this.demandProducts_ ?? []).length,
      keptAggregates: (this.demandAggregates_ ?? []).length,
      shardIndex: this.shard_?.index,
      shardCount: this.shard_?.count,
      windowed: this.model[0].isSourceExternal,
    }
  }


  /**
   * What building this model's demand worklists cost, once they exist.
   *
   * Undefined before the first pump, and on a model opened without
   * `DEFER_GEOMETRY` (which builds no worklists at all). See
   * {@link recordDemandPrep_} for what the fields mean and
   * `core/progress_log.ts`'s `formatDemandPrepLine` for the canonical
   * rendering.
   *
   * @return {DemandPrepYieldLike | undefined} The build's cost, or
   * undefined if no build has run.
   */
  public get demandPrepYield(): DemandPrepYieldLike | undefined {
    return this.demandPrepYield_
  }


  /**
   * Hand this model the recentre frame to apply, instead of letting it
   * derive one — the other half of what a worker pool needs.
   *
   * `COORDINATE_TO_ORIGIN` normally recentres a model onto an anchor taken
   * from the FIRST geometry the instance captures. That is fine for one
   * instance and fatal for N: each worker starts on a different product, so
   * each derives a different frame, and a model spanning more than one
   * recentre cell reassembles with its shards offset by whole cells. Nothing
   * downstream can detect it — the placements are individually plausible.
   *
   * So the frame becomes an input. A coordinator derives it once (Share's
   * parse-time preview channel already does, and
   * {@link getAppliedCoordination} reports what any instance applied), hands
   * the same matrix to every worker, and the shards agree by construction
   * rather than by luck. This is what lifts the COORDINATE_TO_ORIGIN refusal
   * in {@link setGeometryShard}.
   *
   * A supplied frame is FINAL. The adopted-preview path re-derives when the
   * first durable placement lands outside the large-coordinate budget
   * (Share#1634); that check is disabled here, because a worker that
   * re-derived would silently leave the frame its siblings are still using.
   * A coordinator that wants that validation runs it on its own instance,
   * before it hands the frame out.
   *
   * Deferred models only, like sharding itself: a classic open has already
   * placed everything by the time this could be called.
   *
   * Supply it BEFORE claiming a shard: {@link setGeometryShard} refuses a
   * COORDINATE_TO_ORIGIN model that has no frame yet, so the reverse order
   * fails at the claim rather than at the pump.
   *
   * @param matrix Column-major mat4 of 16 finite numbers, or undefined to
   * drop a previously supplied frame and go back to deriving.
   */
  public setCoordinationFrame( matrix?: number[] ): void {

    // Same "before the first pump" rule as setGeometryShard, and for a
    // sharper reason: placements already emitted carry the old frame, and
    // nothing re-places them, so a late call would leave one model in two
    // coordinate systems.
    if (this.demandProducts_ !== void 0) {

      throw new Error(
          'SetCoordinationFrame must be called before the first ' +
          'ExtractGeometryBatch: placements already emitted carry the frame ' +
          'that was in force when they were captured, and are not re-placed.')
    }

    if (!this.deferredMode_) {

      throw new Error(
          'SetCoordinationFrame requires DEFER_GEOMETRY: a classic open has ' +
          'already placed every product, so a frame supplied now would be ' +
          'accepted and then ignored.')
    }

    if (matrix === void 0) {

      if (this.coordinationSupplied_) {
        this.demandCoordination_ = void 0
        this.coordinationSupplied_ = false
        this._isCoordinated = false
      }

      return
    }

    if (matrix.length !== IDENTITY_MAT4.length ||
        !matrix.every((element) => Number.isFinite(element))) {

      throw new Error(
          `invalid coordination frame: expected ${IDENTITY_MAT4.length} ` +
          `finite numbers (column-major mat4), got ${matrix.length}`)
    }

    // A frame this instance DERIVED (or adopted from its own preview) is not
    // one a coordinator can reconcile with — geometry has already been placed
    // in it. Overwriting would leave that geometry in the old frame and
    // everything after it in the new one.
    if (this.demandCoordination_ !== void 0 && !this.coordinationSupplied_) {

      throw new Error(
          'this model has already adopted a coordination frame of its own ' +
          '(a preview channel, or a first durable capture), so it cannot be ' +
          'given another: geometry placed in the old frame is not re-placed.')
    }

    // Copied, not retained: a coordinator handing one array to N instances
    // and mutating it between calls would otherwise leave every instance
    // pointing at the last frame written. Same aliasing class as the shard
    // descriptor below.
    this.demandCoordination_ = [...matrix]
    this.coordinationSupplied_ = true

    // Stops the capture path from deriving over the top of it (see
    // streamNewMeshes_), and stops the adopted-preview revalidation from
    // replacing it.
    this._isCoordinated = true
    this.demandCoordinationFromPreview_ = false
  }


  /**
   * Extract only one shard of this model's geometry — the across-product
   * parallelism seam.
   *
   * Each worker in a pool opens the model, claims a shard, and pumps: no
   * scheduling channel between them, because placement is a pure function of
   * the product (see geometryDispatchKey). Products sharing a representation
   * land on the same shard, so shards do not rebuild each other's geometry —
   * round-robin costs +25 % assets on MB-Khaya and +40.7 % on D3D at N=4,
   * where this key costs +0 % and +38.1 % respectively, for 1.76x and 2.34x
   * wall-clock.
   *
   * **A shard extracts a SUBSET, and the consumer is responsible for the
   * union.** One shard's output is not a model; assembling all of them is.
   * Must be set before the first pump call, since the worklists are built
   * once — setting it later throws rather than silently extracting the wrong
   * subset.
   *
   * @param shard `{index, count}`, or undefined for the whole model.
   */
  public setGeometryShard( shard?: { index: number, count: number } ): void {

    if (this.demandProducts_ !== void 0) {

      throw new Error(
          'setGeometryShard must be called before the first ' +
          'ExtractGeometryBatch: the worklists are already built, and ' +
          'narrowing them now would drop products this model has already ' +
          'reported as pending.')
    }

    if (shard === void 0) {
      this.shard_ = void 0
      return
    }

    // Validated before anything is decided from it, so a malformed
    // descriptor is reported as malformed rather than as whichever
    // incompatibility it happens to trip first.
    if (!Number.isInteger(shard.count) || shard.count < 1 ||
        !Number.isInteger(shard.index) || shard.index < 0 ||
        shard.index >= shard.count) {

      throw new Error(
          `invalid shard ${shard.index}/${shard.count}: index must be an ` +
          'integer in [0, count) and count a positive integer')
    }

    // A single worker is the unsharded model, so it is normalised here —
    // BEFORE the checks below, every one of which exists because workers
    // have to agree with each other. One worker agrees with nobody, and a
    // coordinator that calls this uniformly for its N=1 baseline is doing
    // nothing that needs a shared frame or a residency-independent key.
    // Refusing it would fail a configuration that is exactly equivalent to
    // never having called this at all.
    if (shard.count === 1) {
      this.shard_ = void 0
      return
    }

    // Refused rather than silently wrong. With COORDINATE_TO_ORIGIN the
    // recentre anchor is derived from the FIRST geometry a model captures
    // (see demandCoordination_ in streamNewMeshes_), so shards that begin on
    // different products derive different frames — and a model spanning more
    // than one recentre cell then merges subsets shifted by whole grid cells.
    // Nothing in a union-of-placements check catches that on a model sitting
    // at the origin, which is every fixture here.
    //
    // Sharding a recentred model therefore needs one anchor agreed before
    // the split: either derived independently of the shard, or established
    // once and handed to every worker. Until that exists, the combination
    // is an error rather than a quiet coordinate bug — which does mean the
    // pool cannot serve Share's own open settings yet.
    // Sharding only means anything on the deferred pump: it narrows the
    // worklists ensureDemandWorklists_ builds. A classic open has already
    // extracted everything, so ExtractGeometryBatch returns zero work and
    // StreamAllMeshes serves the whole scene — a coordinator that forgot
    // DEFER_GEOMETRY would see every worker claim successfully and then
    // receive the COMPLETE model from each, which is the silent-wrong
    // outcome every other check here exists to prevent.
    //
    // Placed after the N=1 normalisation above: {index: 0, count: 1} is a
    // request for the whole model, which is exactly what a classic open
    // delivers, so there is nothing to refuse.
    if (!this.deferredMode_) {

      throw new Error(
          'SetGeometryShard requires DEFER_GEOMETRY: a classic open has ' +
          'already extracted the whole model, so a shard claim would be ' +
          'accepted and then ignored, and every worker would deliver ' +
          'everything.')
    }

    // The preview channel runs during open, before a shard can be claimed,
    // so its payloads are never partitioned: every worker performs the same
    // capped preview extraction and emits the same imposters, and a pool
    // forwarding those callbacks gets N overlapping copies. Only the
    // durable pump is sharded.
    //
    // Refused rather than deduplicated, because the fix is to make the
    // shard available during open so the preview path can filter by it —
    // an open-signature change, not a dispatch one. Same shape as the
    // other two refusals: close the path that has no caller, and name the
    // precondition for reopening it.
    if (this.previewEmitted_) {

      throw new Error(
          'SetGeometryShard cannot be used on a model opened with ' +
          'ON_PREVIEW_MESH: the preview runs during open, before a shard ' +
          'exists, so every worker would emit the same unpartitioned ' +
          'preview payloads.')
    }

    // Already-adopted frame, not just the current flag — see
    // checkShardPreconditions_, which carries the reasoning. A SUPPLIED
    // frame is the exception both refusals exist to allow: it is the same
    // matrix in every worker, so there is nothing left to disagree about.
    if (this.demandCoordination_ !== void 0 && !this.coordinationSupplied_) {

      throw new Error(
          'SetGeometryShard cannot be used on a model that has already ' +
          'adopted a recentre frame (for example via ON_PREVIEW_MESH): the ' +
          'frame is derived from whichever geometry this instance saw ' +
          'first, so workers would not share it.')
    }

    if (this.settings?.COORDINATE_TO_ORIGIN === true && !this.coordinationSupplied_) {

      throw new Error(
          'SetGeometryShard cannot be combined with COORDINATE_TO_ORIGIN ' +
          'unless a coordination frame was supplied: each shard would ' +
          'otherwise derive its own recentre anchor from whichever product ' +
          'it happens to extract first, so merged output can be shifted ' +
          'between shards. Call SetCoordinationFrame with one frame for the ' +
          'whole pool, or open without COORDINATE_TO_ORIGIN.')
    }

    // Snapshotted, not retained. A coordinator configuring several engine
    // instances from one descriptor object — mutating `index` between calls
    // — would otherwise leave every proxy pointing at the same object, and
    // ensureDemandWorklists_ reads it later, at first pump. Every descriptor
    // would pass validation here and the partition would still collapse:
    // several workers claiming the final index, nobody claiming the rest.
    //
    // Same class as the settings-object aliasing above: values validated at
    // one moment and consumed at another have to be copied at the boundary.
    this.shard_ = { index: shard.index, count: shard.count }
  }

  /**
   * Synchronous extract of the next batch. Caller must have paged
   * ranges if the source is windowed.
   *
   * @param batchSize Max products this call.
   * @param meshCallback Optional mesh consumer.
   * @return {object} `{extracted, remaining}`.
   */
  /**
   * The conditions a sharded pump requires, re-checked on every batch.
   *
   * Not only in setGeometryShard, because `this.settings` is the CALLER'S
   * object, held by reference, and the model reads it live — a caller can
   * open with a flag off, claim a shard past the claim-time check, then set
   * the flag on its own object. The check that has to hold is the one at the
   * point the property is consumed, so this runs from both pump entries,
   * upstream of every capture.
   *
   * Unsharded models are unaffected: every condition here is about workers
   * having to agree with each other.
   */
  /**
   * Whether this model should recentre — the question the CAPTURE path asks.
   *
   * Distinct from the refusals in checkShardPreconditions_, and deliberately
   * so. Those refuse the combination when they can observe it; this makes
   * the combination harmless when they cannot. A guard checks at one moment
   * and the frame is derived at another, and the caller owns the settings
   * object throughout — so anything running in between can flip the flag.
   * ON_PROGRESS is one such window (it is invoked synchronously from
   * beginPhase, between the precondition check and the first capture), and
   * it is the third such window found in this review; patching each one as
   * it turns up is losing strategy.
   *
   * So a sharded model never DERIVES a frame, whatever the flag says at the
   * instant one would be derived. The refusals still fire first in every
   * observable case, which is what a caller should see; this is what makes a
   * missed one merely refused-late rather than silently wrong.
   *
   * Deriving is all this governs. A frame handed in by
   * {@link setCoordinationFrame} is applied by the capture path
   * unconditionally — that is the point of supplying one — and this staying
   * false for a sharded model is exactly what keeps a worker from deriving
   * over the top of it.
   *
   * @return {boolean} Whether to derive a recentre frame from this
   * instance's first geometry.
   */
  private recentreEnabled_(): boolean {

    return this.shard_ === void 0 && this.settings?.COORDINATE_TO_ORIGIN === true
  }


  /**
   * Report — once for the whole model — that a composed placement escaped
   * LARGE_COORDINATE_BUDGET_M while COORDINATE_TO_ORIGIN was asking for
   * exactly the opposite.
   *
   * Every emitted placement on a georeferenced model is over budget when
   * this goes wrong, so the latch is not tidiness: unlatched, Ecobau.ifc
   * logs 3,691 identical lines. One is enough to turn a silent
   * render-quality defect into something greppable in a load report.
   *
   * @param transform The composed placement about to be emitted.
   * @param geometry The geometry it draws — empty geometry is exempt (see
   * exceedsLargeCoordinateBudget).
   */
  private reportLargeCoordinate_(
      transform: ArrayLike<number>,
      geometry: { getVertexCount(): number }): void {

    if (this.largeCoordinateReported_ ||
        this.settings?.COORDINATE_TO_ORIGIN !== true ||
        !exceedsLargeCoordinateBudget(transform, geometry)) {
      return
    }

    this.largeCoordinateReported_ = true

    Logger.warning(
        `COORDINATE_TO_ORIGIN did not recentre this model: a placement is ` +
        `${Math.round(placementMagnitudeM(transform))}m from the origin, past ` +
        `the ${LARGE_COORDINATE_BUDGET_M}m float32 budget. Expect visible ` +
        `jitter; geometry at this magnitude quantizes to ` +
        `~${(2 ** (Math.floor(Math.log2(placementMagnitudeM(transform))) - 23) * 1000)
            .toFixed(1)}mm.`)
  }


  private checkShardPreconditions_(): void {

    if (this.shard_ === void 0) {
      return
    }

    // Each shard would derive its own recentre anchor from whichever product
    // it extracts first (see demandCoordination_ in streamNewMeshes_), so a
    // model spanning more than one recentre cell merges subsets shifted by
    // whole grid cells.
    // Two questions, because neither answers the other. The FLAG says
    // whether recentring is wanted from here on; demandCoordination_ says
    // whether a frame has already been adopted. A caller that opened with
    // ON_PREVIEW_MESH and COORDINATE_TO_ORIGIN, let the preview channel
    // adopt a frame, then set the flag false on its own settings object
    // would pass a flag-only check while already sitting in a
    // preview-derived frame that other workers do not share.
    if (this.previewEmitted_) {

      throw new Error(
          'a preview channel already emitted for this model, so it cannot ' +
          'be sharded: the preview runs during open, before a shard ' +
          'exists, so its payloads are not partitioned.')
    }

    if (this.demandCoordination_ !== void 0 && !this.coordinationSupplied_) {

      throw new Error(
          'a recentre frame has already been adopted on this model, so it ' +
          'cannot be sharded: the frame came from whichever geometry this ' +
          'instance saw first, and other workers will have adopted their ' +
          'own.')
    }

    if (this.settings?.COORDINATE_TO_ORIGIN === true && !this.coordinationSupplied_) {

      throw new Error(
          'COORDINATE_TO_ORIGIN was enabled on a sharded model with no ' +
          'supplied coordination frame: each shard would derive its own ' +
          'recentre anchor from whichever product it extracts first, so ' +
          'merged output can be shifted between shards. Supply one frame ' +
          'for the pool with SetCoordinationFrame.')
    }

  }


  /**
   * The IfcRelAggregates at a position in demandAggregates_, resolved
   * through the model on every call rather than held (see
   * demandAggregates_ for why holding it pinned a spilled source). With
   * element memoization on this is the same object until the model's
   * cache is invalidated, so a resident load reads exactly the entity it
   * used to.
   *
   * @param where Index into demandAggregates_.
   * @return {IfcRelAggregates} The relationship.
   */
  private relAggregateAt_(where: number): IfcRelAggregates {

    // Every entry came from `types(IfcRelAggregates)` over this model's
    // fixed index, so the lookup cannot miss or change type.
    return this.model[0].getElementByLocalID(
        this.demandAggregates_![where]) as IfcRelAggregates
  }


  /**
   * Finish with the relationship demandAggregateStepper_ is on: close a
   * stepper that has not run out (its finally frees the master rel-voids
   * vector, which is native memory), and drop the source pins the async
   * prefetch took for it.
   *
   * Safe to call when nothing is in flight — that is the whole point of
   * calling it from the worklist installers, where a stepper left over from
   * a previous walk would otherwise hold both.
   */
  private releaseDemandAggregate_(): void {

    this.demandAggregateStepper_?.return()
    this.demandAggregateStepper_ = void 0
    this.demandAggregateSteps_ = 0

    this.demandAggregatePager_?.release()
    this.demandAggregatePager_ = void 0
  }


  /**
   * Cost every relationship in the adopted worklist, in pump budget units,
   * as the running prefix demandAggregateStepPrefix_ describes.
   *
   * Called from both worklist installers rather than lazily in the pump:
   * the windowed half of the counts comes from the aggregate-target walk,
   * which has already run by the time a worklist exists (the async
   * installer awaits its paged twin first), so there is no point later at
   * which this gets cheaper.
   */
  private adoptAggregateStepPrefix_(): void {

    const aggregates = this.demandAggregates_ ?? []
    const prefix: number[] = new Array( aggregates.length + 1 )

    // Taken, not read: the extraction hands the map over and drops its own
    // reference, so nothing outlives this loop but the prefix — which is
    // the structure the pump actually needs (conway#569 review). Undefined
    // on a resident source, which never ran the paged walk.
    const paged = this.conwayGeometry_.takeAggregateRelatedProductCounts()

    let running = 0

    prefix[0] = 0

    for ( let where = 0; where < aggregates.length; ++where ) {

      const localID = aggregates[where]

      // One definition of the count, whichever source it comes from: the
      // windowed walk fills `paged` by calling aggregateRelatedProductCount
      // while the record is resident, and a resident model calls it right
      // here for nothing — no paging, no wave. The map is a cache of that
      // call, not a second way of computing it (conway#569 review), which
      // is what keeps a windowed load and a resident load of the same model
      // reporting the same denominator.
      const related = paged?.get(localID) ??
        this.conwayGeometry_.aggregateRelatedProductCount(
            this.relAggregateAt_(where))

      // +1 for the terminating next(): see demandAggregateStepPrefix_.
      running += related + 1
      prefix[where + 1] = running
    }

    this.demandAggregateStepPrefix_ = prefix
  }


  /**
   * The geometry phase's denominator and what is left of it, both in pump
   * budget units — products for the per-product pass, stepper steps for the
   * aggregates pass.
   *
   * Shared by the two pumps so the synchronous embedder and the async pump
   * Share drives report the same numbers. conway#565 is what happens when
   * they do not have one definition: `aggregates.length` counted a
   * relationship as one unit however many products it carried, so
   * SKYLARK250 — 0 per-product entries and 2 relationships, one holding
   * ~1,960 products — reported `1/2` for 186 consecutive events across a
   * minute and a half of extraction.
   *
   * **`remaining` is derived from the cursors, never from the estimate.**
   * Callers pump until it reads 0, so the drain test has to be exact even
   * where the counts are approximate (see
   * {@link IfcGeometryExtraction.aggregateRelatedProductCount}). It reads 0
   * exactly when the pass is drained, and is floored at 1 while any work is
   * outstanding — an under-counted relationship makes the bar pause just
   * short of full, not finish early.
   *
   * @return {object} `totalWork` for the phase and `remaining` of it.
   */
  private demandProgress_(): {totalWork: number, remaining: number} {

    const products = this.demandProducts_ ?? []
    const aggregates = this.demandAggregates_ ?? []

    // TODO(conway#574): the prefix is a PREDICTION, and the pass has more
    // early-abandon points than it enumerates — a product whose extraction
    // throws abandons the relationship too, and the unrun tail drops in one
    // step when the cursor advances. The fix is to adjust the prefix from
    // the stepper's actual termination rather than to add a reason at a
    // time; three review rounds found three boundaries.
    const prefix = this.demandAggregateStepPrefix_ ?? [0]
    const aggregateSteps = prefix[prefix.length - 1]

    const totalWork = products.length + aggregateSteps

    const drained =
      this.demandAggregateStepper_ === void 0 &&
      this.demandAggregatesCursor_ >= aggregates.length

    let aggregateRemaining = 0

    if (!drained) {

      const cursor = Math.min(this.demandAggregatesCursor_, aggregates.length)
      const inFlight = Math.min(
          this.demandAggregateSteps_,
          (prefix[cursor + 1] ?? prefix[cursor]) - prefix[cursor])

      aggregateRemaining =
        Math.max(1, aggregateSteps - (prefix[cursor] + inFlight))
    }

    return {
      totalWork,
      remaining: (products.length - this.demandCursor_) + aggregateRemaining,
    }
  }


  private pumpGeometryBatch_(
      batchSize: number,
      meshCallback?: (mesh: FlatMesh) => void ): {extracted: number, remaining: number} {

    // Evict at the START of the call, not at its end. The contract this buys:
    // every asset a pump call delivers stays resident at least until the NEXT
    // pump call begins, so an embedder that copies payloads out between calls
    // can never be handed a geometry ID whose native has already been freed.
    //
    // This used to run at the tail, after the delta capture, on the reasoning
    // that the capture had to resolve each new node's geometry first. True,
    // but incomplete: the capture is not the last read of that geometry. The
    // embedder's is, and it happens AFTER the call returns — Share's
    // onMeshBatch calls GetGeometry/GetVertexArray on the delta it just
    // received, then yields and pumps again (the "copy at delivery"
    // invariant of Share#1640). Tail eviction could therefore free geometry
    // the very same call had just delivered — trivially so whenever one
    // batch's assets exceed the whole budget, as they do on 1.9 GB Revit
    // exports at GEOMETRY_BUDGET_MB=64 — and the embedder's copy then hit a
    // freed embind handle: "Cannot pass deleted object as a pointer of type
    // IfcGeometry" (Sentry SHARE-1NK).
    //
    // The cost is a transient overshoot of up to one batch's bytes, which is
    // the deliberate trade: a budget that is momentarily exceeded by a batch
    // beats a budget that hands out dangling handles. A no-op unless a
    // budget is configured. Both pumps need this — the async twin is what
    // Share drives, this one is what a synchronous embedder and the test
    // suite drive, and a budget honoured on only one of them is a budget
    // that silently does not apply.
    //
    // That "transient" word only holds while pumping continues. Nothing
    // forces a caller to make another call: a consumer that stops the
    // instant `remaining` reaches 0 never triggers another head eviction,
    // so if the FINAL batch pushed liveBytes over budget, that overshoot is
    // permanent for the model's lifetime rather than transient. Tail-evicting
    // that last call instead is not on the table — it would reintroduce the
    // exact SHARE-1NK crash above for that one batch, because the embedder's
    // copy still happens after the call returns and there is no in-engine
    // signal for "the embedder has finished copying the last batch." The
    // trim is therefore the consumer's one remaining obligation: make one
    // more pump call after `remaining` reaches 0 (it extracts nothing, but
    // still runs this head eviction) or call `SetGeometryBudget` directly.
    // Share's production loop already does the former — its stop condition
    // is `remaining === 0 && extracted === 0`, which guarantees exactly one
    // such zero-work call — and geometry_budget_copy_window.test.ts's drain
    // helper stops the same way, mirroring the real consumer rather than
    // masking the issue. See
    // GEOMETRY_BUDGET_MB's and ExtractGeometryBatch's doc comments in
    // ifc_api.ts for the same contract stated from the embedder side.
    this.model[0].geometryResidency.evictToBudget()

    // Rel-void results a later product replaced in the store: freed here,
    // with the eviction, once the previous batch has been copied out.
    this.conwayGeometry_.releaseReplacedGeometry()

    const products = this.demandProducts_ ?? []
    const aggregates = this.demandAggregates_ ?? []

    if (this.progressTracker_ !== void 0 && !this.geometryPhaseStarted_) {
      this.progressTracker_.beginPhase(
          'geometry', 'products', this.demandProgress_().totalWork)
      this.geometryPhaseStarted_ = true
    }

    const budget = Math.max(batchSize, 1)
    const end = Math.min(
        this.demandCursor_ + budget,
        products.length)

    let extracted = 0

    for (; this.demandCursor_ < end; ++this.demandCursor_) {

      const localID = products[this.demandCursor_]

      // Same per-product guard as the async twin (pumpGeometryBatchAsync_)
      // and the classic whole-model walk: one product that throws is logged
      // and skipped. Without it the throw escaped ExtractGeometryBatch and
      // stranded the cursor on that product, so a synchronous embedder could
      // not get past it — data/grid_placement_tail_axes.ifc (an
      // IfcVirtualGridIntersection with a mistyped axis reference) renders 3
      // meshes classically and through the async pump, and threw here on the
      // first batch (conway#741).
      try {
        if (this.conwayGeometry_.extractProductGeometryByLocalID(localID)) {
          ++extracted
        }
      } catch (error) {
        Logger.error(
            `Error extracting product localID ${localID}: ` +
            `${error instanceof Error ? error.message : String(error)}`)
      }
    }

    // Classic parity: once the product walk completes, pump the
    // whole-model walk's second (rel-aggregates master-voids) pass with
    // the same per-call budget — batch-by-batch, not as one end-of-load
    // stall — so aggregate parts stream in cut, exactly once, with
    // final content (see demandAggregates_). The budget is spent per
    // RELATED PRODUCT, stepping through one relationship across as many
    // batches as it takes (demandAggregateStepper_), plus one unit for
    // reaching the end of each relationship so an empty one still costs
    // what it used to.
    if (this.demandCursor_ >= products.length) {

      while (extracted < budget &&
          (this.demandAggregateStepper_ !== void 0 ||
            this.demandAggregatesCursor_ < aggregates.length)) {

        if (this.demandAggregateStepper_ === void 0) {
          this.demandAggregateStepper_ =
            this.conwayGeometry_.extractRelAggregateGeometryIncremental(
                this.relAggregateAt_(this.demandAggregatesCursor_))
          this.demandAggregateSteps_ = 0
        }

        let done: boolean

        try {
          done = this.demandAggregateStepper_.next().done === true
        } catch (error) {
          // Strict mode (MATERIAL_RELATED_OBJECTS_PERMISSIVE off) is the only
          // way out of the stepper by exception. Drop the half-consumed
          // stepper but leave the cursor, so a retry re-runs the
          // relationship from the top exactly as it did when this was one
          // unyielding call — which is why the step count resets with it.
          this.demandAggregateStepper_ = void 0
          this.demandAggregateSteps_ = 0
          throw error
        }

        // Counted on this pump too, not just the async twin: it is what
        // demandProgress_ reads to place the bar inside the relationship in
        // flight, and a synchronous embedder reporting the old numbers is
        // half of conway#565 left in place.
        ++this.demandAggregateSteps_

        if (done) {
          this.demandAggregateStepper_ = void 0
          this.demandAggregateSteps_ = 0
          ++this.demandAggregatesCursor_
        }

        ++extracted
      }
    }

    // Capture even when nobody asked for meshes. The deferred
    // StreamAllMeshes drain pumps with `noCallback` for every batch and
    // captures once at the end (see streamAllMeshes), which works only while
    // geometry survives to be captured. With a budget it does not: anything
    // evicted before that final capture can no longer be resolved, so those
    // instances vanish from the model with no error. On the
    // shared-representation fixture at a 2 KiB budget that path delivered 3
    // placements against classic's 16.
    //
    // STREAMING_CONSUMER makes that capture a no-op — there is no meshMap to
    // save anything into — so it is skipped rather than run for its side
    // effect of advancing the scene cursor, which the only whole-model path
    // on such a model rewinds to zero anyway (recaptureWholeModel_).
    //
    // Note what is NOT being claimed: that nothing is lost. Under a budget,
    // geometry evicted before a no-callback drain finishes is unrecoverable
    // on this contract exactly as it is here, and the re-walk does not get
    // it back — it reports it, and throws when that accounts for the whole
    // model. Skipping the capture is not what loses it; having no cache to
    // capture INTO is, and that is the contract the caller opted into.
    if (meshCallback !== void 0) {
      this.streamNewMeshes_(meshCallback)
    } else if (this.model[0].geometryResidency.enabled &&
        !this.streamingConsumer_) {
      this.streamNewMeshes_(() => { /* capture into meshMap */ })
    }

    const {totalWork, remaining} = this.demandProgress_()

    if (this.progressTracker_ !== void 0) {
      if (remaining === 0) {
        this.progressTracker_.endPhase(totalWork)
      } else {
        this.progressTracker_.update(totalWork - remaining)
      }
    }

    return {
      extracted,
      remaining,
    }
  }

  /**
   * Set the resident-geometry budget, in bytes, after the open.
   *
   * The setting form (GEOMETRY_BUDGET_MB) fixes the budget for a model's
   * lifetime; this exists because the right number is a property of the
   * device and the moment — a tab under pressure wants a smaller one than
   * the same tab on load — and re-opening an 860 MB model to change it is
   * not a real option.
   *
   * Takes effect at the next pump batch, so lowering it mid-load does not
   * stall the current one freeing memory.
   *
   * **Where "the next pump batch" is, precisely.** Each pump call evicts
   * exactly once, and that eviction precedes all of the call's extraction
   * and delivery — on the resident path it is the first thing the call does,
   * and on the async path it follows the pump lock and the worklist build
   * but still runs before any product is extracted or any mesh handed over.
   * So a budget landing while a pump call is suspended on either of those
   * awaits is honoured by that same call's eviction, and a consumer never
   * receives geometry from a batch that was evicted after it was delivered:
   * #654's copy window — everything call N delivers stays resident until
   * call N+1 begins — holds on both source types.
   *
   * **Deferred while a whole-model ask is running** (`StreamAllMeshesAsync`).
   * That ask suspends the budget for its whole duration — asking for every
   * mesh at once means accepting the unbudgeted peak — and decides, from a
   * snapshot taken before the drain, whether it must filter freed placements
   * out of what it serves. A budget arriving mid-drain would break both
   * halves at once: eviction would resume at the next pump batch's head and
   * free geometry EARLIER batches already captured, while the snapshot still
   * said nothing had ever been evicted, so the filter would be skipped and
   * FlatMeshes pointing at freed natives would reach the callback — the
   * embind abort SHARE-1NK was (`isNativeDeleted`'s doc comment has the
   * mechanism). Reproduced before this coordination existed: a mid-drain
   * `SetGeometryBudget( 1 byte )` on a partially pumped retaining model
   * delivered 16 placements of which 1 carried a freed handle.
   *
   * So the request is remembered and applied when the ask finishes, in place
   * of the value it suspended — the caller's latest request wins, and it
   * takes effect a moment later than usual rather than being dropped. The
   * returned `budgetBytes` is therefore what WILL be in force, not what is
   * in force this instant.
   *
   * **And `liveBytes` reads 0 for the duration of an ask**, which is not a
   * measurement of anything. Suspending the budget goes through
   * `setBudgetBytes( 0 )`, and that clears the residency's bookkeeping
   * outright — with no budget the accounting can only go stale, and a stale
   * eviction order would free the wrong things if a budget were set later.
   * The real resident figure comes back after the ask, when restoring a
   * finite budget reseeds from the stores.
   *
   * The synchronous entry points need no such coordination: they cannot
   * yield, so nothing can call this between their drain and their serving.
   *
   * @param bytes The ceiling; non-finite or non-positive disables eviction.
   * @return {{budgetBytes: number, liveBytes: number}} The budget now in
   * force — or, during a whole-model ask, the one that will be — and what is
   * currently accounted resident, which is 0 during an ask (see above).
   */
  public setGeometryBudget( bytes: number ): { budgetBytes: number, liveBytes: number } {

    const residency = this.model[0].geometryResidency

    if ( this.budgetSuspendedForAsk_ ) {

      // Normalised here rather than at application, so the value reported
      // back is the one that will actually be in force and the ask's own
      // `Number.isFinite` resume test reads the caller's intent. Mirrors
      // GeometryResidency.setBudgetBytes' own rule: non-finite or
      // non-positive means "no budget".
      this.pendingBudgetBytes_ =
        Number.isFinite( bytes ) && bytes > 0 ?
          bytes : Number.POSITIVE_INFINITY

      return {
        budgetBytes: this.pendingBudgetBytes_,
        liveBytes: residency.liveBytes,
      }
    }

    residency.setBudgetBytes( bytes )

    return { budgetBytes: residency.budgetBytes, liveBytes: residency.liveBytes }
  }

  /**
   * Walk the scene and emit every not-yet-captured placed instance as
   * per-entity DELTA FlatMeshes — the incremental core of
   * streamAllMeshes with identical placed-geometry math, processed in
   * walk order exactly once per instance (per-entity watermarks). An
   * entity re-emits with only its NEW instances when shared/mapped
   * geometry attributes more to it in later batches; consumers render
   * deltas additively (the shared meshMap accumulates each entity's FULL
   * vector so getFlatMesh stays whole-model correct — unless `retain` is
   * off, which is the STREAMING_CONSUMER contract; see that parameter).
   *
   * Also fixes a latent multi-call bug: the derived coordination
   * matrix is remembered (demandCoordination_), so later batches place
   * with the SAME coordination the first batch established
   * (streamAllMeshes never needed this — it runs once). It is NOT
   * exposed through getCoordinationMatrix, which keeps the classic
   * identity contract consumers stamp onto assembled models.
   *
   * @param meshCallback Receives one delta FlatMesh per entity that
   * gained instances this call.
   * @param retain Whether to file each placement into the cumulative
   * meshMap/vectorFlatMesh as well as delivering it. Defaults to the
   * inverse of streamingConsumer_, which is the whole of the
   * STREAMING_CONSUMER contract; recaptureWholeModel_ is the one caller
   * that forces it true on such a model, to rebuild the cache for a late
   * whole-model ask.
   */
  private streamNewMeshes_(
      meshCallback: (mesh: FlatMesh) => void,
      retain: boolean = !this.streamingConsumer_ ): void {

    // Released models: the scene's natives are freed — nothing new can
    // exist to capture, and walking would touch freed objects.
    if (this.released_) {
      return
    }

    const [model, scene, meshMap, geometryMaterialTransformMap] = this.model

    let coordinationMatrix: ArrayLike<number> =
      this.demandCoordination_ ?? glmatrix.mat4.create()
    const deltas = new Map<number, PlacedGeometry[]>()

    // Everything the scene has gained since the last capture, plus any
    // node parked earlier for unresolvable geometry. Each node passes
    // through exactly once, so no watermark is needed to suppress
    // re-emission - the cursor IS the watermark, one for the whole scene
    // rather than one per entity.
    const capturedCursor = this.demandSceneCursor_
    const pending = this.demandPendingNodes_

    this.demandSceneCursor_ = scene.nodeCount

    const candidates = function* (this: void ) {

      for (const [index, attempts] of [...pending]) {

        const retried = scene.walkNode(index)

        if (retried === void 0 || retried[1] === void 0) {

          if (attempts + 1 >= DEMAND_PARKED_NODE_RETRIES) {
            pending.delete(index)
          } else {
            pending.set(index, attempts + 1)
          }

          continue
        }

        pending.delete(index)
        yield retried
      }

      for (const candidate of scene.walkFrom(capturedCursor)) {

        if (candidate[1] === void 0) {
          pending.set(candidate[4], 0)
          continue
        }

        yield candidate
      }
    }

    for (const [absoluteTransform, geometry, material, entity] of candidates()) {

      // `candidates` never yields an unresolved geometry — the undefined
      // arm is the parked-node signal, handled there — but the tuple type
      // allows it, so narrow here rather than asserting at each use.
      if (geometry === void 0 ||
          entity?.localID === void 0 || entity.expressID === void 0) {
        continue
      }

      if (geometry.type !== CanonicalMeshType.BUFFER_GEOMETRY || geometry.temporary) {
        continue
      }

      const material_: CanonicalMaterial = material ?? {
        name: '',
        // eslint-disable-next-line no-magic-numbers
        baseColor: [0.8, 0.8, 0.8, 1],
        // eslint-disable-next-line no-magic-numbers
        legacyColor: [0.8, 0.8, 0.8, 1],
        doubleSided: true,
        blend: 0,
      }

      const validatePreviewFrame = this.demandCoordinationFromPreview_ &&
        this.recentreEnabled_()

      let nativePt: Vector3
      if ((!this._isCoordinated || validatePreviewFrame) &&
          this.recentreEnabled_()) {
        nativePt = geometry.geometry.getPoint(0)
      }

      // Recenters the shared geometry buffer (side effect) and MEASURES
      // the local centre used to place it — normalize()'s own return
      // value is (0,0,0) on the pinned wasm, and its stale float32
      // reification is what put LV95 coordinates on the GPU
      // (see geometry_recentre).
      const center = normalizeWithCentreF64(geometry.geometry)

      // From the index, not from an entity: a FOREIGN IFC4X3 item (an
      // IfcSectionedSolidHorizontal on the IFC4-compatible route) has an
      // express ID but no IFC4 entity, so `getElementByLocalID(...)?.expressID`
      // left every such geometry keyed `undefined`, and GetGeometry served
      // all of them the one geometry last stored under that key.
      const expressID = model.getExpressIDByLocalID(geometry.localID) as number

      // Full-precision float64 placement: the doubles the scene read out of
      // the glm::dmat4 it composed, kept in its Float64Array column
      // (conway#817). NOT re-truncated through a gl-matrix Float32Array —
      // the recentre math runs in double precision (see coordination_f64).
      const geometryTransform = absoluteTransform

      if (!this._isCoordinated && this.recentreEnabled_()) {

        const derived = deriveCoordinationF64(
            geometryTransform, nativePt!, this.NormalizeMat, this.linearScalingFactor)

        coordinationMatrix = derived

        // Persist for every later batch (internal only — see
        // demandCoordination_'s identity-contract note).
        this.demandCoordination_ = derived
        this._isCoordinated = true
      } else if (validatePreviewFrame) {
        // One-shot check of an adopted preview frame against the durable
        // walk's first geometry: when the composed placement still lands
        // beyond the large-coordinate budget, the preview anchored in a
        // different frame than the model body (Share#1634) — re-derive
        // from this geometry, the classic path's anchor. The throwaway
        // preview scene may briefly disagree; the durable model must
        // place like the classic open.
        this.demandCoordinationFromPreview_ = false

        const probe = composeTransformF64(coordinationMatrix, geometryTransform, center)
        const magnitude = Math.max(
            Math.abs(probe[TRANSLATION_X]),
            Math.abs(probe[TRANSLATION_Y]),
            Math.abs(probe[TRANSLATION_Z]))

        if (magnitude > LARGE_COORDINATE_BUDGET_M) {
          const derived = deriveCoordinationF64(
              geometryTransform, nativePt!, this.NormalizeMat, this.linearScalingFactor)

          coordinationMatrix = derived
          this.demandCoordination_ = derived
          Logger.info(
              `[deferred] preview coordination frame rejected (first durable ` +
              `placement at ${Math.round(magnitude)}m); re-derived from the durable anchor`)
        }
      }

      const newTransformArr =
          composeTransformF64(coordinationMatrix, geometryTransform, center)

      this.reportLargeCoordinate_(newTransformArr, geometry.geometry)

      geometryMaterialTransformMap.set(expressID,
          [geometry.geometry, material_, newTransformArr])

      const color = {
        x: material_.legacyColor[0],
        y: material_.legacyColor[1],
        z: material_.legacyColor[2],
        w: material_.legacyColor[3],
      }

      const placed: PlacedGeometry = {
        color,
        geometryExpressID: expressID,
        flatTransformation: newTransformArr,
      }

      // The cumulative per-entity cache, and the bulk of what
      // STREAMING_CONSUMER exists to not build: every placement ever
      // pumped, kept for the lifetime of the model against the chance
      // that someone later asks for the whole thing. The delta below is
      // a separate array, so skipping this costs the callback nothing —
      // the consumer receives exactly the same stream either way.
      if (retain) {

        let mesh = meshMap.get(entity.expressID)

        if (mesh === void 0) {

          const placedArray = new Array<PlacedGeometry>()
          const placedVector: Vector<PlacedGeometry> = {
            get: (index: number) => placedArray[index] ?? placed,
            size: () => placedArray.length,
            push: (parameter: PlacedGeometry) => {
              placedArray.push(parameter)
            },
          }
          const flatMesh: FlatMesh = {
            geometries: placedVector,
            expressID: entity.expressID,
          }

          mesh = [placedVector, flatMesh]
          meshMap.set(entity.expressID, mesh)
        }

        mesh[0].push(placed)
        mesh[1].geometries = mesh[0]
      }

      let delta = deltas.get(entity.expressID)
      if (delta === void 0) {
        delta = []
        deltas.set(entity.expressID, delta)
      }
      delta.push(placed)
    }

    const vectorFlatMesh = this.model[4]

    for (const [expressID, placedList] of deltas) {

      const placedVector: Vector<PlacedGeometry> = {
        get: (index: number) => placedList[index] ?? placedList[0],
        size: () => placedList.length,
        push: (parameter: PlacedGeometry) => {
          placedList.push(parameter)
        },
      }
      const deltaMesh: FlatMesh = {geometries: placedVector, expressID}

      // The second spine over the same graph (conway#638): one entry per
      // delta mesh, never dropped. Read only by loadAllGeometry's return
      // value, which a streaming consumer is not using — it took delivery
      // through the callback below instead.
      if (retain) {
        vectorFlatMesh.push(deltaMesh)
      }

      meshCallback(deltaMesh)
    }
  }

  /**
   * Re-materialise the whole-model per-entity meshes on a
   * STREAMING_CONSUMER model, which by contract has kept none.
   *
   * Re-walks with the DELTA capture from instance zero rather than with the
   * classic walk at the bottom of streamAllMeshes, and the difference is
   * load-bearing: the classic walk seeds its coordination from `model[5]`,
   * which a deferred open never writes, so it would place every instance in
   * an identity frame while the placements the consumer already received are
   * in the frame `demandCoordination_` holds. streamNewMeshes_ seeds from
   * that field, so what this rebuilds is what was streamed.
   *
   * Clearing first is what makes the ask idempotent. On the retaining path a
   * second StreamAllMeshes re-pushes every instance into the still-populated
   * cache and doubles every triangle count (documented from the consumer
   * side in Share's IfcItemsMap.js:274-283); here each call starts from an
   * empty map and instance zero, so the second returns exactly what the
   * first did.
   *
   * The cost is honest and worth stating: a model that is asked for the
   * whole stream ends up holding the cache the contract was avoiding. That
   * is the price of the ask, paid at the moment of the ask rather than on
   * every load against the chance of one.
   *
   * **A re-walk does not recover evicted geometry, and this is how the
   * caller finds that out.** `GEOMETRY_BUDGET_MB` eviction deletes the mesh
   * from the model's geometry store (`IfcModelGeometry.delete`), so the walk
   * resolves nothing for that scene node, parks it, and the placement never
   * enters the rebuilt map at all — it is missing rather than present-and-
   * dead. That makes the retaining path's `livePlacements` filter blind here
   * (it can only see placements that made it into the map, and all of those
   * are live), which is why the count this returns, not that filter, is what
   * streamAllMeshes reports and throws on.
   *
   * @param entryPoint The public method being served, for the error message.
   * @return {number} Scene nodes the re-walk could not resolve — placed
   * instances whose geometry is gone, and so missing from what the rebuilt
   * map can serve. Zero on a healthy model.
   */
  private recaptureWholeModel_( entryPoint: string ): number {

    // The natives a re-walk would read are freed. There is no cache to fall
    // back on — that is the contract — so say so instead of walking an empty
    // scene and returning a model with no geometry in it.
    if (this.released_) {

      throw new Error(
          `${entryPoint}: this model was opened with STREAMING_CONSUMER, so ` +
          `conway kept no reference to the meshes the pump delivered — the ` +
          `caller owns them — and ReleaseModelGeometry has since freed the ` +
          `natives a re-walk would need. Nothing can be served. Copy at ` +
          `delivery, or open without STREAMING_CONSUMER if a whole-model ` +
          `ask after release is required.` )
    }

    this.model[2].clear()

    // Rewind the delta cursor so the walk starts at instance zero. The
    // parked-node map goes with it: those nodes are below the cursor now
    // and the walk yields them again on its own, so leaving their retry
    // counts behind would only expire nodes early on a second ask.
    this.demandSceneCursor_ = 0
    this.demandPendingNodes_.clear()

    this.streamNewMeshes_(() => { /* rebuilding the cache, not delivering */ },
        true)

    // Truncated AFTER the walk, not before: retaining also pushes each delta
    // into the spine, and the caller (streamAllMeshes / loadAllGeometry) then
    // pushes one entry per whole-model entity on top. Emptying it here leaves
    // the caller's own pass as the only writer, so LoadAllGeometry returns
    // each entity exactly once however many times it is asked.
    this.flatMeshArray_.length = 0

    // The parked map was emptied above and this walk is the only thing that
    // has written to it since, so its size IS the number of instances this
    // re-walk could not resolve. The drain has already run to completion by
    // the time anything calls this, so a node still unresolved here is not
    // waiting on extraction — its geometry is gone.
    return this.demandPendingNodes_.size
  }

  /**
   * Serve a whole-model ask on a deferred model whose pump has just been
   * drained to completion: rebuild the per-entity cache (or absorb the
   * stragglers into it), hand every entity to the callback, and account
   * for whatever a `GEOMETRY_BUDGET_MB` eviction took out from under the
   * walk.
   *
   * Shared verbatim by the synchronous {@link streamAllMeshes} and the
   * async {@link streamAllMeshesAsync}. Those two differ in exactly one
   * thing — which pump they drain through, and so whether they can page a
   * windowed source — and single-sourcing everything after the drain is
   * deliberate: the throw/warn accounting here is the part of #638's
   * contract a second copy would drift from silently, and a consumer that
   * feature-detects its way onto the async entry point must get the same
   * semantics for the same model, not a second implementation of them.
   *
   * The caller owns the budget suspension around the drain and this call;
   * see the reasoning at each call site.
   *
   * @param meshCallback Receives one whole-model FlatMesh per entity.
   * @param degraded Whether this model has ever evicted under a budget,
   * sampled by the caller BEFORE it suspended that budget.
   * @param entryPoint The public method being served, for the messages.
   */
  private serveDeferredWholeModel_(
      meshCallback: (mesh: FlatMesh) => void,
      degraded: boolean,
      entryPoint: string ): void {

    // Placed instances the re-walk could not resolve, which on this path
    // is the ONLY signal that anything was lost: evicted geometry is
    // deleted from the store, so those placements never reach the
    // rebuilt map and the livePlacements filter below cannot see them.
    // Zero on the retaining path, where that filter is the signal.
    let unresolvedInstances = 0

    if (this.streamingConsumer_) {
      // Nothing was accumulated to absorb stragglers into: this open
      // declared the caller the owner of the stream. Rebuild the whole
      // model from the live scene instead — same placements, one walk,
      // and it throws rather than serving an empty model when the
      // natives are gone.
      unresolvedInstances = this.recaptureWholeModel_(entryPoint)
    } else {
      this.streamNewMeshes_(() => { /* absorb stragglers into meshMap */ })
    }

    const [, , meshMap, geometryMaterialTransformMap, vectorFlatMesh] =
      this.model

    let droppedInstances = 0
    let droppedEntities = 0
    let servedEntities = 0

    meshMap.forEach((mesh) => {

      if (degraded) {

        const live = livePlacements(mesh[1], geometryMaterialTransformMap)

        droppedInstances += mesh[1].geometries.size() - live.length

        if (live.length === 0) {
          ++droppedEntities
          return
        }
      }

      ++servedEntities
      vectorFlatMesh.push(mesh[1])
      meshCallback(mesh[1])
    })

    if (this.streamingConsumer_) {

      // Served nothing, and the re-walk found instances it could not
      // resolve: the geometry behind them is gone. What must NOT throw is
      // a model that genuinely has no geometry — nothing parked, nothing
      // to serve — where empty is the right answer and classic returns it
      // too.
      //
      // `unresolvedInstances` is the whole signal today; `degraded` is a
      // failsafe that is NOT independently reachable, and saying so is
      // the point of this paragraph. Eviction removes geometry from the
      // store and never touches the scene, which is append-only
      // (IfcSceneBuilder.nodeCount's contract) — so every instance an
      // eviction costs us is an instance the walk parks, and there is no
      // state today in which the model evicted but the walk parked
      // nothing. It is kept because it costs a boolean read and it fails
      // in the safe direction: any future path that removes geometry
      // WITHOUT leaving a parked node behind would otherwise reintroduce
      // exactly the silent empty model this guard exists to prevent. No
      // test pins it, and none can, because the state cannot be
      // constructed through the public API.
      //
      // What this deliberately does NOT key on is droppedEntities, the
      // way the retaining path below does. That counter is fed by the
      // livePlacements filter, which can only ever see placements that
      // reached the rebuilt map — and evicted ones never do, because
      // eviction deletes the mesh from the store rather than leaving a
      // dead handle in it. Keying on it made this throw unreachable and
      // let a fully-evicted model return silently empty: measured at a
      // 1-byte budget on mapped_shared_representation.ifc as 0 placements
      // served, "0 instance(s) across 0 entit(ies)" logged, no throw.
      if (servedEntities === 0 && (unresolvedInstances > 0 || degraded)) {

        throw new Error(
            `${entryPoint}: this model was opened with ` +
            `STREAMING_CONSUMER, so conway kept no reference to the ` +
            `meshes the pump delivered — the caller owns them — and the ` +
            `re-walk that serves a late whole-model ask resolved none of ` +
            `the model (${unresolvedInstances} placed instance(s) ` +
            `unresolved), because a GEOMETRY_BUDGET_MB eviction has ` +
            `already freed the geometry behind them. Nothing can be ` +
            `served. Copy at delivery, raise the budget, or open without ` +
            `STREAMING_CONSUMER.` )
      }

      // Partial loss is a warning, matching the retaining path, but the
      // number comes from the re-walk rather than the filter — see above
      // for why the filter reads zero here however much was lost.
      if (unresolvedInstances > 0) {
        Logger.warning(
            `[geometry budget] ${entryPoint} re-walked a ` +
            `STREAMING_CONSUMER model that evicted under a budget: ` +
            `${unresolvedInstances} placed instance(s) could not be ` +
            `resolved because their geometry was freed, and are missing ` +
            `from the ${servedEntities} entit(ies) this call served. ` +
            `Pump ExtractGeometryBatch and copy at delivery to receive ` +
            `everything.`)
      }

    } else if (degraded) {

      // One line for the whole call, not one per dropped instance: this
      // fires on a path that may drop thousands, and a per-instance log
      // would bury the fact that anything was dropped at all.
      Logger.warning(
          `[geometry budget] ${entryPoint} served a model that evicted ` +
          `under a budget: ${droppedInstances} instance(s) across ` +
          `${droppedEntities} entit(ies) were dropped because their ` +
          `geometry was freed. Pump ExtractGeometryBatch and copy at ` +
          `delivery to receive everything.`)
    }
  }

  /**
   * Async twin of {@link streamAllMeshes} (conway#660): the whole-model ask
   * for a model whose source is **windowed**, where the synchronous one
   * cannot go.
   *
   * The sync entry point drains through `extractGeometryBatch`, which
   * refuses an external source outright — *"ExtractGeometryBatch is
   * synchronous and cannot page a windowed source"* — so on a model opened
   * through {@link IfcApiProxyIfc.createFromStore} the late whole-model ask
   * was unreachable however the model was opened, flag or no flag. That is
   * the gap this closes, and it closes it in the one place it existed: the
   * DRAIN. Everything after the drain is
   * {@link serveDeferredWholeModel_}, shared with the sync path.
   *
   * **What the re-walk does for geometry a window would have to page back,
   * verified rather than assumed.** It does not page anything, and it does
   * not need to. The walk resolves each scene node through
   * `IfcSceneBuilder.resolveGeometryNode_`, which reads
   * `node.model.geometry.getByLocalID(...)` — the in-memory geometry store —
   * and never touches the byte source. So the source being windowed is
   * irrelevant to the re-walk: what a fully drained windowed model can serve
   * is exactly what a fully drained buffered one can, and the only thing
   * that removes geometry from under either is `GEOMETRY_BUDGET_MB`
   * eviction, which is reported here identically for both. Re-extracting an
   * evicted product through the window would NOT help: extraction files the
   * result under a fresh localID, so the scene node that parked still
   * resolves nothing while a new node emits the same instance again — the
   * measured "21 placements against classic's 16" in
   * {@link streamAllMeshes}' degraded note is that path.
   *
   * Safe on a resident source (the async pump's prefetch is a no-op there)
   * and on a non-deferred model, which has no pump and is delegated to the
   * sync entry point.
   *
   * @param meshCallback Receives one whole-model FlatMesh per entity.
   * @return {Promise<void>} Resolves once every entity has been delivered.
   */
  async streamAllMeshesAsync(
      meshCallback: (mesh: FlatMesh) => void ): Promise<void> {

    // No pump to drain, so nothing here can page anything: the classic walk
    // and the released-model replay are already whole-model answers, and
    // both read the geometry store rather than the source.
    if (!this.deferredMode_) {

      this.streamAllMeshes(meshCallback)
      return
    }

    // Serialised against other asks, so exactly one owner holds the budget
    // suspension below. Two overlapping asks would each snapshot the other's
    // suspended (infinite) budget as the value to restore, and whichever
    // finished first would re-enable eviction underneath the one still
    // draining — whose own snapshot says nothing was ever evicted. Same
    // chain shape as the pump lock, one level up; the two cannot deadlock
    // because they are different chains and the pump lock is only ever taken
    // inside a call this one has already admitted.
    const previousAsk = this.askChain_

    let releaseAsk: () => void = () => { /* replaced before any await */ }

    this.askChain_ = new Promise<void>((resolve) => {
      releaseAsk = resolve
    })

    await previousAsk

    // Nothing between registering on the chain and this `try`, and nothing
    // in its `finally` but the release — the same shape as the pump lock, and
    // for the same reason. Everything the ask does to shared state happens
    // inside, so any throw still reaches releaseAsk(). Get this wrong and the
    // failure is not a lost call but a wedged proxy: an unresolved chain
    // hangs every later ask, and a `budgetSuspendedForAsk_` stuck true makes
    // setGeometryBudget defer forever while REPORTING the value as applied.
    try {

      // The budget cannot hold across a whole-model ask, for the reasons the
      // sync entry point sets out at length — the peak during this call is
      // the unbudgeted peak, which is what asking for every mesh at once
      // means. Sampled before the suspension, because everEvicted is what
      // tells the accounting below whether anything was already lost.
      const residency = this.model[0].geometryResidency
      const suspendedBudgetBytes = residency.budgetBytes
      const degraded = residency.everEvicted

      // From here until serving completes, budget state and that snapshot
      // must stay coherent, so setGeometryBudget defers instead of applying
      // — see there for what a mid-drain budget change did before this
      // existed. Inside the inner try/finally below, so the deferral window
      // is closed and the budget put back however this call leaves.
      this.budgetSuspendedForAsk_ = true
      this.pendingBudgetBytes_ = void 0

      residency.setBudgetBytes(0)

      try {

        const noCallback = void 0

        // The line that differs from the sync path. Each call pages the
        // batch's product closures in before extracting them, so a source
        // that is a moving window over an external store is drained the same
        // way Share drains it.
        //
        // The yield before each batch is what makes the `async` on this
        // method mean something on a RESIDENT deferred source, where the
        // pump has no real I/O to await: it would otherwise reach only
        // microtasks (the pump lock, the worklist check), which do not let
        // timers or I/O run, so an awaiting consumer would be starved
        // exactly as the sync entry point starves it. Placed before the
        // batch rather than after, so the caller gets the promise back
        // before any extraction runs, and so a single-batch model still
        // yields once.
        for ( ; ; ) {

          await yieldToEventLoop()

          const { remaining } = await this.extractGeometryBatchAsync(
              DEFERRED_DRAIN_BATCH, noCallback)

          if (remaining === 0) {
            break
          }
        }

        // Re-read rather than reusing the pre-drain snapshot alone, so the
        // filter decision is made on POST-drain state.
        //
        // Defence in depth behind the deferral above, and the two were
        // measured separately rather than assumed to overlap. With the
        // deferral in place this cannot fire: the budget stays suspended for
        // the whole drain, `evictToBudget` is a no-op while disabled, and
        // eviction is the only thing that sets `everEvicted`. Revert the
        // deferral alone and it becomes live — a mid-drain
        // `SetGeometryBudget( 1 byte )` on a partially pumped retaining
        // model then evicts, and this re-read is what runs the
        // live-placement filter so the freed placement is dropped instead of
        // delivered (measured: 15 placements served rather than 16, and no
        // freed handle). Revert both and the freed handle reaches the
        // callback (measured: 16 served, 1 with a deleted native) — the
        // embind abort of SHARE-1NK.
        //
        // So the deferral is what keeps the answer COMPLETE, and this is
        // what keeps it SAFE if anything ever evicts during a drain anyway.
        // OR-ed, never replaced, so a model already degraded on entry stays
        // degraded.
        const degradedNow = degraded || residency.everEvicted

        this.serveDeferredWholeModel_(
            meshCallback, degradedNow, 'StreamAllMeshesAsync')

      } finally {

        // In a finally for the same reason as the sync path: meshCallback is
        // the CALLER's code, and an early return through it would leave the
        // model permanently unbudgeted with nothing to signal it.
        //
        // Cleared FIRST, so that even if putting the budget back throws the
        // deferral window is shut — a stuck-true flag would make every later
        // setGeometryBudget defer forever while reporting the value as
        // applied. This whole block sits inside the ask lock's try, so a
        // throw here still reaches releaseAsk().
        this.budgetSuspendedForAsk_ = false

        // A budget requested during the ask wins over the one suspended on
        // the way in — it is the caller's latest word, and deferring it was
        // this method's doing, not the caller's. `resume` carries the
        // normalised value either way, so the finite test below reads "is
        // there a budget to put back" for both.
        const resume = this.pendingBudgetBytes_ ?? suspendedBudgetBytes

        this.pendingBudgetBytes_ = void 0

        if (Number.isFinite(resume)) {
          residency.setBudgetBytes(resume)
          residency.evictToBudget()
        }

        // The whole model has been served through meshCallback by now.
        this.conwayGeometry_.releaseReplacedGeometry()
      }

    } finally {
      releaseAsk()
    }
  }

  /**
   *
   * @param modelID
   * @param meshCallback
   */
  streamAllMeshes( meshCallback: (mesh: FlatMesh) => void) {

    // Released models: the natives behind the scene are freed — serve
    // the accumulated per-entity meshes instead of re-walking.
    if (this.released_ && !this.deferredMode_) {

      const [, , meshMap, , vectorFlatMesh] = this.model

      meshMap.forEach((mesh) => {
        vectorFlatMesh.push(mesh[1])
        meshCallback(mesh[1])
      })

      return
    }

    // Deferred models: the delta capture has already populated (or will
    // populate) the shared meshMap — re-running the classic walk would
    // push every instance a second time. Pump any remainder to
    // completion and serve the accumulated full per-entity meshes.
    //
    // Under STREAMING_CONSUMER there is no such accumulation, by contract,
    // and the drain below is followed by a full re-walk instead — see
    // recaptureWholeModel_.
    if (this.deferredMode_) {

      // A budget cannot hold across this call, and pretending otherwise
      // hands the consumer freed memory.
      //
      // StreamAllMeshes asks for the WHOLE model at once and delivers every
      // entity after the drain completes, so a consumer reading geometry in
      // its callback — the classic contract, and the only way to copy a
      // payload here — reaches natives evicted batches ago. Capturing before
      // eviction (see the pumps) saves the FlatMesh metadata but not the
      // natives it points at, so it fixes the silent-omission half of this
      // and not the dangling half.
      //
      // So the budget is suspended for the call and restored after, with one
      // eviction pass to trim what the drain accumulated. The peak during
      // StreamAllMeshes is therefore the UNBUDGETED peak, which is what
      // asking for every mesh at once means. A consumer that wants the
      // budget honoured throughout should pump ExtractGeometryBatch and copy
      // per batch, which is what Share does.
      const residency = this.model[0].geometryResidency
      const suspendedBudgetBytes = residency.budgetBytes

      // Degraded, and said so once. Suspending stops future eviction, but
      // nothing recovers what a caller's own budgeted batches already freed:
      // the accumulated meshes reference natives that are gone, and
      // re-extracting the owning products restores geometry under NEW local
      // IDs, so the old meshes still fail to resolve while a fresh capture
      // emits the same instances again (21 placements against classic's 16
      // on the shared-representation fixture). Rather than hand out dangling
      // handles, this delivers what is still resident and drops the rest —
      // see the livePlacements filter in serveDeferredWholeModel_, which is
      // what this flag feeds. Properly serving this combination needs the
      // meshes re-keyed onto re-extracted geometry, which is follow-up work.
      const degraded = residency.everEvicted

      residency.setBudgetBytes(0)

      try {

        const noCallback = void 0

        while (this.extractGeometryBatch(
            DEFERRED_DRAIN_BATCH, noCallback).remaining > 0) {
          // draining
        }

        // Everything past the drain is shared with streamAllMeshesAsync —
        // see serveDeferredWholeModel_ for why the two entry points must not
        // grow separate copies of this accounting.
        this.serveDeferredWholeModel_(meshCallback, degraded, 'StreamAllMeshes')

      } finally {

        // In a finally because meshCallback is the CALLER's code: if it
        // throws — including from a geometry read — an early return would
        // leave the model permanently unbudgeted, holding the unbudgeted
        // drain's whole resident set, with nothing to signal it.
        if (Number.isFinite(suspendedBudgetBytes)) {

          // Restoring seeds from everything now resident; the pass then
          // trims to the ceiling, so the model is back under budget by the
          // time this returns rather than at some later pump that may never
          // come.
          residency.setBudgetBytes(suspendedBudgetBytes)
          residency.evictToBudget()
        }

        // The whole model has been served through meshCallback by now.
        this.conwayGeometry_.releaseReplacedGeometry()
      }

      return
    }

    const [model,
      scene,
      meshMap,
      geometryMaterialTransformMap,
      vectorFlatMesh] = this.model

    let coordinationMatrix: ArrayLike<number> = this.classicCoordinationSeed_()

    for (const [absoluteTransform, geometry, material, entity] of scene.walk()) {

      if (geometry.type === CanonicalMeshType.BUFFER_GEOMETRY && !geometry.temporary) {
        let material_: CanonicalMaterial | undefined
        if (material === void 0) {
          material_ = {
            name: '',
            // eslint-disable-next-line no-magic-numbers
            baseColor: [0.8, 0.8, 0.8, 1],
            // eslint-disable-next-line no-magic-numbers
            legacyColor: [0.8, 0.8, 0.8, 1],
            doubleSided: true,
            blend: 0,
          }
        } else {
          material_ = material
        }

        let nativePt:Vector3
        if (!this._isCoordinated && this.recentreEnabled_()) {
          nativePt = geometry.geometry.getPoint(0)
        }

        // Recenters the geometry buffer (side effect) and MEASURES the
        // local centre used to place it; normalize()'s own return value
        // is (0,0,0) on the pinned wasm (see geometry_recentre).
        const center = normalizeWithCentreF64(geometry.geometry)

        // create PlacedGeometry
        const expressID = model.getExpressIDByLocalID(geometry.localID) as number

        // Full-precision float64 placement, the glm::dmat4 doubles the scene
        // keeps in its column (conway#817) — never truncated through a gl-matrix Float32Array;
        // the recentre math runs in double precision (see coordination_f64).
        const geometryTransform = absoluteTransform

        if (!this._isCoordinated && this.recentreEnabled_()) {
          coordinationMatrix = deriveCoordinationF64(
              geometryTransform, nativePt!, this.NormalizeMat, this.linearScalingFactor)
          // Persisted for getAppliedCoordination (Share#1634): report
          // the real applied frame, not the classic silent identity.
          this.demandCoordination_ = Array.from(coordinationMatrix)
          this._isCoordinated = true
        }

        const newTransformArr =
            composeTransformF64(coordinationMatrix, geometryTransform, center)

        this.reportLargeCoordinate_(newTransformArr, geometry.geometry)

        geometryMaterialTransformMap.set(expressID,
            [geometry.geometry, material_!, newTransformArr])

        if (entity?.localID !== void 0) {
          if (entity?.expressID !== void 0) {
            const mesh = meshMap.get(entity.expressID)
            if (mesh !== void 0) {
              // set color
              const color = {
                x: material_!.legacyColor[0],
                y: material_!.legacyColor[1],
                z: material_!.legacyColor[2],
                w: material_!.legacyColor[3],
              }

              // Single PlacedGeometry variable
              const singlePlacedGeometry: PlacedGeometry = {
                color: color,
                geometryExpressID: expressID,
                flatTransformation: newTransformArr,
              }

              mesh[0].push(singlePlacedGeometry)
              mesh[1].geometries = mesh[0]

              meshMap.set(entity.expressID, [mesh[0], mesh[1]])


            } else {
              // set color
              const color = {
                x: material_!.legacyColor[0],
                y: material_!.legacyColor[1],
                z: material_!.legacyColor[2],
                w: material_!.legacyColor[3],
              }

              // Single PlacedGeometry variable
              const singlePlacedGeometry_: PlacedGeometry = {
                color: color,
                geometryExpressID: expressID,
                flatTransformation: newTransformArr,
              }

              // eslint-disable-next-line no-array-constructor
              const placedGeometryArray_ = new Array<PlacedGeometry>()

              // Vector of PlacedGeometry
              const vectorOfPlacedGeometry_: Vector<PlacedGeometry> = {
                get(index: number): PlacedGeometry {
                  if (index >= placedGeometryArray_.length) {
                    return singlePlacedGeometry_
                  }

                  return placedGeometryArray_[index]
                },
                size(): number {
                  return placedGeometryArray_.length
                },
                push(parameter: PlacedGeometry): void {
                  placedGeometryArray_.push(parameter)
                },
              }

              vectorOfPlacedGeometry_.push(singlePlacedGeometry_)

              const singleFlatMesh: FlatMesh = {
                geometries: vectorOfPlacedGeometry_,
                expressID: entity.expressID,
              }

              meshMap.set(entity.expressID, [vectorOfPlacedGeometry_, singleFlatMesh])
            }
          }
        }
      }
    }

    meshMap.forEach((mesh, productLocalID) => {

      vectorFlatMesh.push(mesh[1])

      meshCallback(mesh[1])
    })
  }

  /**
   * Deliberately NOT routed through recaptureWholeModel_ under
   * STREAMING_CONSUMER. This entry point has no deferred branch at all — it
   * runs the classic walk on a deferred model today, seeding coordination
   * from model[5] — so it is already wrong there for reasons that predate
   * and are wider than this contract, and gating it here would only hide
   * that behind a flag. Under the contract meshMap is at least empty when it
   * starts, so its walk builds a clean set rather than doubling a cached
   * one. Fixing the deferred coordination seed here is separate work.
   *
   * @param modelID
   * @param types
   * @param meshCallback
   */
  streamAllMeshesWithTypes(
      types: Array<number>,
      meshCallback: (mesh: FlatMesh) => void) {
    const [model,
      scene,
      meshMap,
      geometryMaterialTransformMap,
      vectorFlatMesh] = this.model

    let coordinationMatrix: ArrayLike<number> = this.classicCoordinationSeed_()

    const conwayTypesArray: number[] = []
    types.forEach((type) => {
      const value = shimIfcEntityMap[type]
      // Do something with value
      conwayTypesArray.push(value)
    })

    for (const [absoluteTransform, geometry, material, entity] of scene.walk()) {

      if (geometry.type === CanonicalMeshType.BUFFER_GEOMETRY && !geometry.temporary) {

        let material_: CanonicalMaterial | undefined
        if (material === void 0) {
          material_ = {
            name: '',
            // eslint-disable-next-line no-magic-numbers
            baseColor: [0.8, 0.8, 0.8, 1],
            // eslint-disable-next-line no-magic-numbers
            legacyColor: [0.8, 0.8, 0.8, 1],
            doubleSided: true,
            blend: 0,
          }
        } else {
          material_ = material
        }

        // type check
        const typedElement = model.getElementByLocalID(geometry.localID)

        if (typedElement !== void 0) {
          if (conwayTypesArray.indexOf(typedElement.type.valueOf()) === -1) {
            continue
          }
        }

        let nativePt:Vector3
        if (!this._isCoordinated && this.recentreEnabled_()) {
          nativePt = geometry.geometry.getPoint(0)
        }

        // Recenters the geometry buffer (side effect) and MEASURES the
        // local centre used to place it; normalize()'s own return value
        // is (0,0,0) on the pinned wasm (see geometry_recentre).
        const center = normalizeWithCentreF64(geometry.geometry)

        // create PlacedGeometry
        const expressID = model.getExpressIDByLocalID(geometry.localID) as number

        // Full-precision float64 placement, the glm::dmat4 doubles the scene
        // keeps in its column (conway#817) — never truncated through a gl-matrix Float32Array;
        // the recentre math runs in double precision (see coordination_f64).
        const geometryTransform = absoluteTransform

        if (!this._isCoordinated && this.recentreEnabled_()) {
          Logger.info('Setting up coordinationMatrix')
          coordinationMatrix = deriveCoordinationF64(
              geometryTransform, nativePt!, this.NormalizeMat, this.linearScalingFactor)
          // Persisted for getAppliedCoordination (Share#1634).
          this.demandCoordination_ = Array.from(coordinationMatrix)
          this._isCoordinated = true
        }

        const newTransformArr =
            composeTransformF64(coordinationMatrix, geometryTransform, center)

        this.reportLargeCoordinate_(newTransformArr, geometry.geometry)

        geometryMaterialTransformMap.set(expressID,
            [geometry.geometry, material_!, newTransformArr])

        if (entity?.localID !== void 0) {
          if (entity?.expressID !== void 0) {
            const mesh = meshMap.get(entity.expressID)
            if (mesh !== void 0) {
              // set color
              const color = {
                x: material_!.legacyColor[0],
                y: material_!.legacyColor[1],
                z: material_!.legacyColor[2],
                w: material_!.legacyColor[3],
              }

              // Single PlacedGeometry variable
              const singlePlacedGeometry: PlacedGeometry = {
                color: color,
                geometryExpressID: expressID,
                flatTransformation: newTransformArr,
              }

              mesh[0].push(singlePlacedGeometry)
              mesh[1].geometries = mesh[0]

              meshMap.set(entity.expressID, [mesh[0], mesh[1]])


            } else {
              // set color
              const color = {
                x: material_!.legacyColor[0],
                y: material_!.legacyColor[1],
                z: material_!.legacyColor[2],
                w: material_!.legacyColor[3],
              }

              // Single PlacedGeometry variable
              const singlePlacedGeometry_: PlacedGeometry = {
                color: color,
                geometryExpressID: expressID,
                flatTransformation: newTransformArr,
              }

              // eslint-disable-next-line no-array-constructor
              const placedGeometryArray_ = new Array<PlacedGeometry>()

              // Vector of PlacedGeometry
              const vectorOfPlacedGeometry_: Vector<PlacedGeometry> = {
                get(index: number): PlacedGeometry {
                  if (index >= placedGeometryArray_.length) {
                    return singlePlacedGeometry_
                  }

                  return placedGeometryArray_[index]
                },
                size(): number {
                  return placedGeometryArray_.length
                },
                push(parameter: PlacedGeometry): void {
                  placedGeometryArray_.push(parameter)
                },
              }

              vectorOfPlacedGeometry_.push(singlePlacedGeometry_)

              const singleFlatMesh: FlatMesh = {
                geometries: vectorOfPlacedGeometry_,
                expressID: entity.expressID,
              }

              meshMap.set(entity.expressID, [vectorOfPlacedGeometry_, singleFlatMesh])
            }
          }
        }
      }


      meshMap.forEach((mesh, productLocalID) => {

        vectorFlatMesh.push(mesh[1])

        meshCallback(mesh[1])
      })
    }
  }

  /**
   * Load all geometry in a model
   *
   * @return {Vector<FlatMesh>}
   */
  loadAllGeometry(): Vector<FlatMesh> {

    // A STREAMING_CONSUMER model has no cached meshes to hand back, and the
    // classic walk below cannot build them: it seeds coordination from
    // model[5], which a deferred open never writes. Route the whole ask
    // through streamAllMeshes, which drains the pump, re-walks with the
    // frame the stream actually used, and throws if the natives are gone.
    // It leaves one entry per entity in the spine, which is what this
    // returns.
    if (this.streamingConsumer_) {

      this.streamAllMeshes(() => { /* the spine is the return value */ })

      return this.model[4]
    }

    const [model,
      scene,
      meshMap,
      geometryMaterialTransformMap,
      vectorFlatMesh] = this.model

    let coordinationMatrix: ArrayLike<number> = this.classicCoordinationSeed_()

    for (const [absoluteTransform, geometry, material, entity] of scene.walk()) {

      if (geometry.type === CanonicalMeshType.BUFFER_GEOMETRY && !geometry.temporary) {
        let material_: CanonicalMaterial | undefined
        if (material === void 0) {
          material_ = {
            name: '',
            // eslint-disable-next-line no-magic-numbers
            baseColor: [0.8, 0.8, 0.8, 1],
            // eslint-disable-next-line no-magic-numbers
            legacyColor: [0.8, 0.8, 0.8, 1],
            doubleSided: true,
            blend: 0,
          }
        } else {
          material_ = material
        }

        let nativePt:Vector3
        if (!this._isCoordinated && this.recentreEnabled_()) {
          nativePt = geometry.geometry.getPoint(0)
        }

        // Recenters the geometry buffer (side effect) and MEASURES the
        // local centre used to place it; normalize()'s own return value
        // is (0,0,0) on the pinned wasm (see geometry_recentre).
        const center = normalizeWithCentreF64(geometry.geometry)

        // create PlacedGeometry
        const expressID = model.getExpressIDByLocalID(geometry.localID) as number

        // Full-precision float64 placement, the glm::dmat4 doubles the scene
        // keeps in its column (conway#817) — never truncated through a gl-matrix Float32Array;
        // the recentre math runs in double precision (see coordination_f64).
        const geometryTransform = absoluteTransform

        if (!this._isCoordinated && this.recentreEnabled_()) {
          Logger.info('Setting up coordinationMatrix')
          coordinationMatrix = deriveCoordinationF64(
              geometryTransform, nativePt!, this.NormalizeMat, this.linearScalingFactor)
          // Persisted for getAppliedCoordination (Share#1634).
          this.demandCoordination_ = Array.from(coordinationMatrix)
          this._isCoordinated = true
        }

        const newTransformArr =
            composeTransformF64(coordinationMatrix, geometryTransform, center)

        this.reportLargeCoordinate_(newTransformArr, geometry.geometry)

        geometryMaterialTransformMap.set(expressID,
            [geometry.geometry, material_!, newTransformArr])

        if (entity?.localID !== void 0) {
          if (entity?.expressID !== void 0) {
            const mesh = meshMap.get(entity.expressID)
            if (mesh !== void 0) {
              // set color
              const color = {
                x: material_!.legacyColor[0],
                y: material_!.legacyColor[1],
                z: material_!.legacyColor[2],
                w: material_!.legacyColor[3],
              }

              // Single PlacedGeometry variable
              const singlePlacedGeometry: PlacedGeometry = {
                color: color,
                geometryExpressID: expressID,
                flatTransformation: newTransformArr,
              }

              mesh[0].push(singlePlacedGeometry)
              mesh[1].geometries = mesh[0]

              meshMap.set(entity.expressID, [mesh[0], mesh[1]])


            } else {
              // set color
              const color = {
                x: material_!.legacyColor[0],
                y: material_!.legacyColor[1],
                z: material_!.legacyColor[2],
                w: material_!.legacyColor[3],
              }

              // Single PlacedGeometry variable
              const singlePlacedGeometry_: PlacedGeometry = {
                color: color,
                geometryExpressID: expressID,
                flatTransformation: newTransformArr,
              }

              // eslint-disable-next-line no-array-constructor
              const placedGeometryArray_ = new Array<PlacedGeometry>()

              // Vector of PlacedGeometry
              const vectorOfPlacedGeometry_: Vector<PlacedGeometry> = {
                get(index: number): PlacedGeometry {
                  if (index >= placedGeometryArray_.length) {
                    return singlePlacedGeometry_
                  }

                  return placedGeometryArray_[index]
                },
                size(): number {
                  return placedGeometryArray_.length
                },
                push(parameter: PlacedGeometry): void {
                  placedGeometryArray_.push(parameter)
                },
              }

              vectorOfPlacedGeometry_.push(singlePlacedGeometry_)

              const singleFlatMesh: FlatMesh = {
                geometries: vectorOfPlacedGeometry_,
                expressID: entity.expressID,
              }

              meshMap.set(entity.expressID, [vectorOfPlacedGeometry_, singleFlatMesh])
            }
          }
        }
      }

      meshMap.forEach((mesh, productLocalID) => {

        vectorFlatMesh.push(mesh[1])
      })

      return vectorFlatMesh
    }

    // dummy vars
    const dummyColor = {
      x: 0,
      y: 0,
      z: 0,
      w: 0,
    }

    // Single PlacedGeometry variable
    const singlePlacedGeometry: PlacedGeometry = {
      color: dummyColor,
      geometryExpressID: 0, // replace with actual ID
      flatTransformation: this.identity,
    }

    // eslint-disable-next-line no-array-constructor
    const placedGeometryArray = new Array<PlacedGeometry>()

    // Vector of PlacedGeometry
    const vectorOfPlacedGeometry: Vector<PlacedGeometry> = {
      get(index: number): PlacedGeometry {
        if (index >= placedGeometryArray.length) {
          return singlePlacedGeometry
        }

        return placedGeometryArray[index]
      },
      size(): number {
        return placedGeometryArray.length
      },
      push(parameter: PlacedGeometry): void {
        placedGeometryArray.push(parameter)
      },
    }

    // eslint-disable-next-line no-array-constructor
    const flatMeshArray = new Array<FlatMesh>()
    const flatMeshDummy: FlatMesh = {
      geometries: vectorOfPlacedGeometry,
      expressID: 0, // replace with actual expressID
    }

    // Vector of FlatMesh
    const vectorOfFlatMesh: Vector<FlatMesh> = {
      get(index: number): FlatMesh {
        if (index >= placedGeometryArray.length) {
          return flatMeshDummy
        }

        return flatMeshArray[index]
      },
      size(): number {
        // Your implementation here
        return flatMeshArray.length
      },
      push(parameter: FlatMesh): void {
        flatMeshArray.push(parameter)
      },
    }
    return vectorOfFlatMesh
  }

  /**
   * Load geometry for a single element
   *
   * @param expressID express ID of flat mesh
   * @return {FlatMesh}
   */
  getFlatMesh(expressID: number): FlatMesh {

    // eslint-disable-next-line no-unused-vars
    const [model, scene, meshMap] = this.model

    // Empty is the STEADY state under STREAMING_CONSUMER, not the
    // not-loaded-yet state it means elsewhere, so this fires on the FIRST
    // single-mesh ask on such a model and the re-walk it routes into (see
    // loadAllGeometry) is what serves it. That re-walk repopulates the map,
    // so subsequent asks are cache hits again — the contract stops conway
    // paying for the cache on every load, not from ever building one when a
    // caller asks for something only the cache can answer.
    if (meshMap.size <= 0) {

      this.loadAllGeometry()
    }

    const mesh = meshMap.get(expressID)

    if (mesh !== void 0) {
      return mesh[1]
    }

    // Single PlacedGeometry variable
    const dummyColor = {
      x: 0,
      y: 0,
      z: 0,
      w: 0,
    }
    const singlePlacedGeometry: PlacedGeometry = {
      color: dummyColor,
      geometryExpressID: 0, // replace with actual ID
      flatTransformation: [/* your array of numbers here */],
    }

    // Vector of PlacedGeometry
    const vectorOfPlacedGeometry: Vector<PlacedGeometry> = {
      get(index: number): PlacedGeometry {
        // Your implementation here
        return singlePlacedGeometry // Dummy return, replace with actual implementation
      },
      size(): number {
        // Your implementation here
        return 1 // Dummy return, replace with actual implementation
      },
      push(): void {
        // eslint-disable-next-line no-useless-return
        return
      },
    }

    const flatMeshDummy: FlatMesh = {
      geometries: vectorOfPlacedGeometry,
      expressID: 0, // replace with actual expressID
    }

    return flatMeshDummy
  }

  /**
   * Creates a map between element ExpressIDs and GlobalIDs.
   * Each element has two entries, (ExpressID -> GlobalID) and (GlobalID -> ExpressID).
   *
   * @param modelID handle retrieved by OpenModel
   */
  createGuidToExpressIdMapping(): void {
    /* const map = new Map<string | number, string | number>()

        for (let x = 0; x < IfcElements.length; x++) {

            const type = IfcElements[x]
            const lines = this.GetLineIDsWithType(modelID, type)
            const size = lines.size()

            for (let y = 0; y < size; y++) {

                const expressID = lines.get(y)
                const info = this.GetLine(modelID, expressID)
                const globalID = info.GlobalId.value

                map.set(expressID, globalID)
                map.set(globalID, expressID)
            }
        }

        this.ifcGuidMap.push(modelID, map)*/

    Logger.warning(`[CreateIfcGuidToExpressIdMapping]: Model ${this.modelID}: Shim - Unimplemented`)
  }
}
