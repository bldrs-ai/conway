import { ConwayGeometry } from '../../dependencies/conway-geom'
import GeometryAggregator from './geometry_aggregator'
import GeometryConvertor, { ChunkUriScheme, writeGltfOutputs } from './geometry_convertor'
import {
  ExportProgressPhase,
  ProgressCallback,
  ProgressTracker,
} from './progress'
import { WalkableScene } from './scene'


/** The four outputs conway-geom's glTF writer can produce. */
export type GltfExportFormat = 'glb' | 'glbDraco' | 'gltf' | 'gltfDraco'

/** How each format maps onto the writer's flags and the progress phases. */
export const GLTF_EXPORT_FORMATS: Readonly< Record< GltfExportFormat, {
  readonly isGlb: boolean
  readonly draco: boolean
  readonly phase: ExportProgressPhase
} > > = {
  glb:       { isGlb: true,  draco: false, phase: 'exportGlb' },
  glbDraco:  { isGlb: true,  draco: true,  phase: 'exportGlbDraco' },
  gltf:      { isGlb: false, draco: false, phase: 'exportGltf' },
  gltfDraco: { isGlb: false, draco: true,  phase: 'exportGltfDraco' },
}

/** One output to produce. */
export interface GltfExportTarget {

  readonly format: GltfExportFormat

  /**
   * The base uri; {@link chunkUri} derives each chunk's from it, and the
   * writer adds the extension.
   */
  readonly fileUri: string

  /**
   * Names each chunk. Defaults to the convertor's original scheme
   * (`indexedChunkUri`: `model0`, `model1`, ...); the CLIs pass
   * `modelChunkUri` (`model`, `model_1`, ...).
   */
  readonly chunkUri?: ChunkUriScheme

  /** Names the format in failure messages, e.g. `GLB Draco`. */
  readonly label: string
}

export interface GltfExportOptions {

  /** Per-chunk geometry allocation ceiling in bytes (maxChunkBytes). */
  readonly maxGeometrySize?: number

  /** Include space geometry (see GeometryAggregatorOptions). */
  readonly outputSpaces?: boolean

  /** The outputs to produce, in order. */
  readonly targets: readonly GltfExportTarget[]

  /**
   * Writes one buffer synchronously. The view is into wasm memory and is
   * only valid during the call (writeGltfOutputs); a caller that keeps the
   * bytes must copy them.
   */
  readonly write: ( uri: string, bytes: Uint8Array ) => void

  /** Receives each failure message. */
  readonly logError: ( message: string ) => void

  /**
   * Where progress goes. A ProgressTracker continues an existing load's
   * clock, so a CLI's Total line spans the load and the export; a bare
   * callback gets a tracker of its own, so `elapsedMs` counts from the
   * start of the export.
   */
  readonly progress?: ProgressTracker | ProgressCallback
}

export interface GltfExportResult {

  /** Geometry collections aggregated; 0 means nothing was written. */
  readonly geometryCount: number

  /** Chunks each format was written as. */
  readonly chunkCount: number

  /** Unsuccessful chunks plus failed writes, over every target. */
  readonly failures: number

  /** Wall ms per target (generation plus writes), in target order. */
  readonly targetMs: readonly number[]
}

/**
 * Report aggregation progress once per this many geometries, not per
 * geometry: D3D224 appends ~1.85 million, and the tick costs a Date.now()
 * even when the tracker's throttle drops it.
 */
const AGGREGATE_TICK_MASK = 0xFF

/**
 * Aggregate a scene's geometry and write it as one or more glTF / GLB
 * outputs, reporting progress through the load's progress mechanism
 * (core/progress.ts, rendered by core/progress_log.ts).
 *
 * The phases, in order:
 *
 * - `exportAggregate` (unit `meshes`): one tick per geometry appended. The
 *   total is not known until the walk ends, so the stage is indeterminate
 *   while it runs and closes at 100% of the count it reached.
 * - one phase per target's format, `exportGlb` / `exportGlbDraco` /
 *   `exportGltf` / `exportGltfDraco` (unit `bytes`): the total is the
 *   aggregated geometry allocation, and each chunk adds its own bytes once
 *   it has been generated AND written. Bytes rather than chunks, so an
 *   uneven last chunk moves the bar by its share; the encode inside one
 *   chunk is a single conway-geom call with no interior progress, so a
 *   model exported as one chunk goes from 0 to 100% in one step.
 *
 * Progress only observes: the convertor is called with exactly the
 * arguments the CLIs passed before, so every written byte is unchanged.
 *
 * @param wasm The initialised geometry module the scene was built with.
 * @param scene The scene to export.
 * @param options What to write, where, and where progress goes.
 * @return What was written and how long each target took.
 */
export function exportGltf< SceneEntityType >(
    wasm: ConwayGeometry,
    scene: WalkableScene< SceneEntityType >,
    options: GltfExportOptions ): GltfExportResult {

  const tracker =
    typeof options.progress === 'function' ?
      new ProgressTracker( options.progress ) :
      options.progress

  const aggregator = new GeometryAggregator(
      wasm,
      { maxGeometrySize: options.maxGeometrySize, outputSpaces: options.outputSpaces } )

  tracker?.beginPhase( 'exportAggregate', 'meshes' )

  let appended = 0

  aggregator.append( scene, tracker !== void 0 ?
    ( count ) => {
      appended = count

      if ( ( count & AGGREGATE_TICK_MASK ) === 0 ) {
        tracker.update( count )
      }
    } : void 0 )

  const aggregated = aggregator.aggregateNative()

  // Close at 100% of what the walk reached: the stage has no total until
  // now, and a determinate final event is what every other stage ends on.
  tracker?.setPhaseTotal( appended )
  tracker?.endPhase( appended )

  const targetMs: number[] = []
  let failures = 0

  try {
    const geometryCount = aggregated.geometry.size()

    if ( geometryCount === 0 ) {
      return { geometryCount, chunkCount: 0, failures, targetMs }
    }

    const convertor = new GeometryConvertor( wasm )
    const chunks = aggregated.chunks
    const totalBytes = chunks.reduce( ( sum, chunk ) => sum + chunk.geometryBytes, 0 )

    for ( const target of options.targets ) {

      const format = GLTF_EXPORT_FORMATS[ target.format ]
      const start = Date.now()

      tracker?.beginPhase( format.phase, 'bytes', totalBytes )

      let doneBytes = 0

      failures += writeGltfOutputs(
          convertor.toGltfOutputs(
              aggregated, format.isGlb, format.draco, target.fileUri, target.chunkUri ),
          target.label,
          options.write,
          options.logError,
          tracker !== void 0 ?
            ( chunkIndex ) => {
              doneBytes += chunks[ chunkIndex ].geometryBytes
              tracker.update( doneBytes )
            } : void 0 )

      tracker?.endPhase( totalBytes )
      targetMs.push( Date.now() - start )
    }

    return { geometryCount, chunkCount: chunks.length, failures, targetMs }
  } finally {
    aggregated.geometry.delete()
    aggregated.materials.delete()
  }
}
