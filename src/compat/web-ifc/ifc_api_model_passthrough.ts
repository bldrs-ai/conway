import { DemandPrepYieldLike } from '../../core/progress_log'
import { StepExternalByteStore } from '../../step/step_buffer_provider'
import { IfcIndexSidecarExport } from '../../ifc/ifc_index_sidecar_export'
import { FlatMesh, IfcGeometry, RawLineData, Vector } from './ifc_api'
import type { GridAxes } from './grid_axes'
import { PropertiesPassthrough } from './properties_passthrough'


export interface IfcApiModelPassthrough {

  properties: PropertiesPassthrough

  getFlatMesh(expressID: number): FlatMesh
  loadAllGeometry(): Vector<FlatMesh>
  streamAllMeshesWithTypes(types: number[], meshCallback: (mesh: FlatMesh) => void): void
  streamAllMeshes(meshCallback: (mesh: FlatMesh) => void): void

  /**
   * Async twin of streamAllMeshes (conway#660) — drains a deferred model's
   * pump through the ASYNC pump before serving, so a windowed source can be
   * paged. Optional, and feature-detected with typeof: the sync entry point
   * refuses a windowed source outright, so this is the only whole-model ask
   * such a model can answer. See IfcApiProxyIfc.streamAllMeshesAsync.
   */
  streamAllMeshesAsync?(meshCallback: (mesh: FlatMesh) => void): Promise<void>
  /**
   * Deferred-mode batch pump (IFC proxies opened with DEFER_GEOMETRY) —
   * see IfcApiProxyIfc.extractGeometryBatch.
   */
  /** Free the model's native geometry after the consumer's scene build
   * (conway extension) — see the proxies' releaseGeometry. */
  releaseGeometry?(): boolean

  /** Metres per model unit (see IfcAPI.GetLinearScalingFactor). */
  linearScalingFactor?: number

  /**
   * Claim one shard of this model's geometry (conway extension, M3) — see
   * IfcAPI.SetGeometryShard. Optional: passthroughs without demand worklists
   * (AP214/STEP) have nothing to shard.
   */
  setGeometryShard?( shard?: { index: number, count: number } ): void

  /**
   * Supply the recentre frame instead of deriving one (conway extension,
   * M3) — see IfcAPI.SetCoordinationFrame. Optional: passthroughs with no
   * deferred pump (AP214/STEP) have no frame to supply.
   */
  setCoordinationFrame?( matrix?: number[] ): void

  /**
   * What building this model's demand worklists cost (conway extension,
   * M3) — see IfcAPI.GetDemandPrepYield. Optional and undefined until the
   * first pump: passthroughs with no demand worklists (AP214/STEP) never
   * build any, and a deferred model has none before it pumps.
   */
  readonly demandPrepYield?: DemandPrepYieldLike

  /**
   * Set the resident-geometry budget in bytes (conway extension, M3) —
   * see IfcAPI.SetGeometryBudget. Optional so non-IFC passthroughs, whose
   * models have no evictable geometry store, simply do not offer it.
   */
  setGeometryBudget?( bytes: number ): { budgetBytes: number, liveBytes: number }

  extractGeometryBatch?(
    batchSize: number,
    meshCallback?: (mesh: FlatMesh) => void): {extracted: number, remaining: number}

  /**
   * Async twin of extractGeometryBatch — pages windowed source ranges
   * before each product extract (M1b). Feature-detect with typeof.
   */
  extractGeometryBatchAsync?(
    batchSize: number,
    meshCallback?: (mesh: FlatMesh) => void):
    Promise<{extracted: number, remaining: number}>

  /**
   * Distinct owning elements (IFC products; STEP product definitions or
   * representations) that so far own at least one placed geometry whose
   * mesh was built (conway#740). Grows as a demand pump extracts; IfcAPI
   * copies it onto the model's Statistics.
   */
  getProductsWithGeometryCount?(): number

  /**
   * The most geometry bytes the model's geometry store has held at once
   * (GeometrySizeTracker's peak). Grows as a demand pump extracts, and stays
   * at its high-water mark when a residency budget evicts; IfcAPI copies it
   * onto the model's Statistics as geometryMemory (MB).
   *
   * Undefined on a classic (non-deferred) open, whose geometryMemory was
   * measured after its CSG temporaries were deleted and must stand.
   */
  getGeometryPeakBytes?(): number | undefined

  getCoordinationMatrix(): number[]

  /**
   * Optional: the coordination frame the open ACTUALLY composed into the
   * placements it emitted (the COORDINATE_TO_ORIGIN recentre, plus the
   * Z-up -> Y-up normalize and unit scale that ride with it). Unlike
   * getCoordinationMatrix — whose classic identity contract consumers
   * stamp onto assembled models — this reports the real frame, so
   * embedders can map rendered points back to authored world coordinates
   * (Share#1634 acceptance).
   *
   * The full contract an implementation must satisfy — the composition
   * order, the `world = inverse(A) * rendered` inverse it has to make
   * computable from the return value ALONE, when identity is owed, and
   * the preview-adopted-versus-durable rule — is stated once on
   * `IfcAPI.GetAppliedCoordinationMatrix`. Read it before changing an
   * implementation of this.
   */
  getAppliedCoordination?(): number[]
  /**
   * The model's IfcGrid axes as polylines in authored world space
   * (grid_axes.ts, Share#2421). Optional: the AP214 passthrough has no
   * grids, and `IfcAPI.GetGridAxes` answers `[]` for one without it.
   */
  getGridAxes?(): Promise<GridAxes[]>
  getAllLines(): Vector<number>
  getLineIDsWithType(type: number): Vector<number>
  getRawLineData(expressID: number): RawLineData
  flattenLine(line: any): void
  getLine(expressID: number, flatten?: boolean): string | void
  getGeometry(geometryExpressID: number): IfcGeometry

  /**
   * Optional: drop the model's materialised entity/descriptor caches,
   * returning that memory. Entities rematerialise on next access.
   */
  releaseEntityCache?(): void

  /**
   * Optional: true when the model's source bytes are spilled to an
   * external store and served through on-demand windows.
   */
  readonly sourceIsExternal?: boolean

  /** Optional: store-backed pump split (prefetch / extract / release). */
  readonly extractProfile?: {
    prefetchMs: number
    extractMs: number
    releaseMs: number
    batches: number
    lastPins: number
    pinMax: number
  }

  /**
   * Optional: release the resident source buffer, serving subsequent
   * record reads through windows paged from the given external store.
   */
  spillSourceToExternalStore?(
    store: StepExternalByteStore,
    chunkBytes?: number,
    maxResidentChunks?: number ): void

  /**
   * Optional: page in the byte range backing a record so a following
   * synchronous read succeeds. Fast no-op while fully resident.
   */
  ensureLineResident?( expressID: number ): Promise< void >

  /**
   * Optional: lazily iterate the express IDs of all root-derived
   * (GlobalId-bearing) entities via the type index, without
   * materialising entities or touching the source buffer.
   * Multi-mapped entities may repeat; callers should dedupe.
   */
  rootExpressIDs?(): IterableIterator< number >

  /**
   * Optional: serialise the model's entity index to a v2 index sidecar, so
   * a later engine can `OpenModelFromIndex` instead of re-parsing
   * (conway#756; STEP since conway#757). See `IfcAPI.ExportIndexSidecar`.
   */
  exportIndexSidecar?(): Promise< IfcIndexSidecarExport >

  /**
   * Optional: `getLine` that is safe on a windowed source (IFC: pages the
   * read's closure in; AP214: faults windows in synchronously).
   */
  getLineResident?(
    expressID: number, flatten?: boolean, includeRepresentations?: boolean ): Promise< any >

  /**
   * Optional: visit records' line data in file order, paging a windowed
   * source about once per window (conway#752/#755).
   */
  visitLineDataInFileOrder?(
    expressIDs: Iterable< number >,
    visit: ( expressID: number, line: any ) => void ): Promise< void >
}
