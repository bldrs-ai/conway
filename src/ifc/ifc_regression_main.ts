import { exit } from 'process'
import IfcStepParser from './ifc_step_parser'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import yargs from 'yargs/yargs'
import fs from 'fs'
import IfcStepModel from './ifc_step_model'
import { IfcGeometryExtraction, RELEASED_TOPOLOGY_EXIT_CODE } from './ifc_geometry_extraction'
import { ConwayGeometry }
  from '../../dependencies/conway-geom'
import { IfcSceneBuilder } from './ifc_scene_builder'
import Logger from '../logging/logger'
import Environment from '../utilities/environment'
import { ExtractResult } from '../core/shared_constants'
import path from 'path'
import fsPromises from 'fs/promises'
import EntityTypesIfc from './ifc4_gen/entity_types_ifc.gen'
import { IfcBooleanResult } from './ifc4_gen'
import {
  MemoizationCapture,
  REGRESSION_CAPTURE_ENV,
  RegressionCaptureState,
  memoizationCaptureName,
  parseMemoizationCapture,
} from '../core/regression_capture_state'
import { wasmHeapByteLength } from '../core/wasm_heap'
import { extractModelInfo } from '../loaders/loading_utilities'
import { Ifc4x3IneligibleError } from './ifc4x3_ifc4_compat'
import {
  RetainedMemoryMb,
  retainedMemoryMb,
  settleAndSampleMemoryForPerf,
} from '../core/retained_memory'
import { materialHashes } from './ifc_material_cache_node'
import { dumpGeometryOBJs, geometryHashes } from './ifc_model_geometry_node'
import { curveHashes, dumpCurveOBJs } from './ifc_model_curves_node'
import { dumpProfileOBJs, profileHashes } from './ifc_model_profile_node'
import { Console } from 'console'


const conwayGeom = new ConwayGeometry()

main()

/**
 * Encapsultes a string in a CSV safe way.
 *
 * @param from
 * @return {string}
 */
function csvSafeString( from: string ): string {

  if ( from.includes( '\n' ) ||
    from.includes( '\r') ||
    from.includes( '"') ||
    from.includes( ',' ) ) {

    return `"${from.replaceAll( '"', '""' )}"`
  }

  return from
}

// Bytes per megabyte for memory-stat formatting in the perf CSV.
// eslint-disable-next-line no-magic-numbers
const BYTES_PER_MB = 1024 * 1024

// Kilobytes per megabyte, for resourceUsage().maxRSS which reports kB.
// eslint-disable-next-line no-magic-numbers
const KB_PER_MB = 1024

// Fixed-point precision for perf MB values.
// eslint-disable-next-line no-magic-numbers
const PERF_MB_PRECISION = 2

/** Placeholder for a column this row has no measurement for. */
const UNMEASURED = 'N/A'

/**
 * This child's value for the `writer` column (conway#555).
 *
 * A row is only comparable to another row from the same writer for the
 * pipeline-dependent columns — see the note on `writePerfCsvIfRequested`.
 * The string is the join key `gen_delta_csv.cjs` compares, so it is a
 * stable identifier rather than prose.
 */
const PERF_WRITER = 'ifc-regression'

/**
 * The memoization capture mode this child extracts under (conway#874).
 *
 * OPTIMAL by default: it is the mode every shipped loader runs, and the one
 * in which #871's per-product release of CSG temporaries is on, so the perf
 * row's memory and timing columns are the ones a user's load has.
 *
 * Until conway#874 this child ran at FULL, which keeps every CSG temporary
 * (boolean operands, the intermediate results of nested booleans, a CSG
 * solid's primitives) in `model.geometry` / `model.voidGeometry` — the maps
 * the digest hashes item by item — and turns the per-product release off.
 * Measured over the public corpus (conway#874): the OPTIMAL digest is a
 * strict subset of the FULL one. 33 of 181 digests lose rows (8166 in all,
 * every one a temporary), no row's hash changes, no row appears, and
 * errors.csv and zero_geometry.csv are identical. So a scene item hashes
 * the same either way and renders cannot differ; what FULL adds is a row
 * per intermediate, which localises a CSG regression to the operand that
 * moved rather than only the product it feeds.
 *
 * `CONWAY_REGRESSION_CAPTURE=full` brings those rows back for that kind of
 * diagnosis. Its digests are not comparable with the blessed (OPTIMAL)
 * baselines, and the perf row's `capture` column says which mode wrote it.
 */
const regressionCapture =
  parseMemoizationCapture( process.env[ REGRESSION_CAPTURE_ENV ], MemoizationCapture.OPTIMAL )

/**
 * The memory figures one perf row carries, each captured at the point in the
 * load where it means what its column name says — not at write time.
 *
 * That separation is the reason this exists. The retention columns cannot be
 * filled until after the teardown, but `rssMb`/`heapUsedMb`/`externalMb` are
 * defined as end-of-load instants; sampling them after a teardown and two
 * forced collections would silently redefine four already-blessed columns
 * into something else. So the instants are captured where they always were,
 * carried here, and written later alongside the retention delta.
 */
interface PerfMemory {

  /** Unsettled `process.memoryUsage()`, at the end of the load. */
  instant: NodeJS.MemoryUsage

  /** Kernel high-water RSS, in kB (`resourceUsage().maxRSS`). */
  peakRssKb: number

  /** Geometry payload conway allocated, in bytes, if geometry was extracted. */
  geometryMemoryBytes?: number

  /** Wasm linear-memory high-water in bytes, if the module came up. */
  wasmHeapBytes?: number

  /**
   * Retention over the cycle, from two settled samples straddling the load.
   * Undefined where the settle could not run, which is written as N/A.
   */
  retained?: RetainedMemoryMb
}

/**
 * Capture the end-of-load memory figures for a perf row.
 *
 * @param geometryMemoryBytes Geometry payload conway allocated, in bytes.
 * @param wasmHeapBytes Wasm linear-memory high-water in bytes.
 * @return {PerfMemory} The captured figures, with retention still unset.
 */
function capturePerfMemory(
    geometryMemoryBytes?: number, wasmHeapBytes?: number ): PerfMemory {

  return {
    instant: process.memoryUsage(),
    peakRssKb: process.resourceUsage().maxRSS,
    geometryMemoryBytes,
    wasmHeapBytes,
  }
}

/**
 * Write a single-row per-file perf CSV at the given path. Memory snapshot is
 * taken at call time; for the OK path this is right after geometry extraction
 * — close to peak. No-op when perfPath is empty.
 *
 * WHICH PIPELINE PRODUCED THE ROW (conway#555):
 *
 *   writer           The pipeline that measured this row. It is here because
 *                    the harness decides what the process-level columns
 *                    enclose (a regression child, a CLI and the three.js
 *                    loader hold different things resident), and nothing
 *                    in the file used to say so. `gen_delta_csv.cjs`
 *                    refuses to difference measurements across harnesses.
 *
 *   capture          `RegressionCaptureState.memoization` for this load,
 *                    `optimal` or `full` (conway#874). FULL keeps every CSG
 *                    temporary in `model.geometry`, the map
 *                    `calculateGeometrySize()` sums, and turns off #871's
 *                    per-product release, so the memory columns depend on
 *                    it: MB-Khaya's `geometryMemoryMb` reads 22.3 MB at FULL
 *                    against 16.8 MB at OPTIMAL (conway#555's whole CLI gap),
 *                    and its `peakRssMb` / `heapUsedMb` read ~55-65 MB
 *                    HIGHER at OPTIMAL, from the release's bookkeeping.
 *                    This child runs OPTIMAL unless
 *                    `CONWAY_REGRESSION_CAPTURE=full`; the AP214 child is
 *                    always OPTIMAL. Rows blessed before the column existed
 *                    are FULL for this writer.
 *
 * WHICH COLUMNS ARE TIME, AND OVER WHAT (conway#562):
 *
 *   totalTimeMs      The load's WALL CLOCK: file read through teardown,
 *                    which is what `ConwayModelLoader.loadModelWithScene`
 *                    has always written into this column name. It used to be
 *                    `geomEndMs - parseStartMs` here, which is
 *                    `parseTimeMs + geometryTimeMs` BY CONSTRUCTION —
 *                    `geomStartMs` was taken on the line after `parseEndMs`,
 *                    and the blessed 1.451 snapshot bears it out at 0-5 ms
 *                    of slack on all 46 OK rows. Calling that "Total" hid
 *                    the file read, the wasm init and the teardown, and put
 *                    two different quantities in one column across the two
 *                    pipelines.
 *   parsePlusGeometryMs  That sum, kept as its own column so the identity is
 *                    visible rather than coincidental. The gap between the
 *                    two is everything the stage clocks cannot see.
 *
 * Neither is time-to-first-mesh, and no column here is: this child runs a
 * resident, fully-extracted open, which is not the windowed deferred pump
 * Share drives. See conway#562 §2.
 *
 * WHICH COLUMNS ARE PEAK AND WHICH ARE INSTANTS — they are not comparable and
 * the difference is large (conway#552):
 *
 *   peakRssMb        PEAK. The kernel's high-water mark for this process
 *                    (`resourceUsage().maxRSS`, kB), i.e. the number that
 *                    decides whether a browser tab or a runner survives the
 *                    load. Free to read and perturbs nothing.
 *   rssMb            INSTANT. One `memoryUsage()` sample at write time. A run
 *                    that transiently hit 5 GB and settled to 1 GB reports
 *                    1 GB here and 5 GB in peakRssMb.
 *   heapUsedMb       INSTANT, and *not* live set: it is live data plus
 *                    whatever garbage GC has not collected yet, so it moves
 *                    with GC timing. Measuring SKYLARK250 this way gives
 *                    2547 MB where the same run's live heap after two forced
 *                    full GCs is 981 MB. A live-heap column would need forced
 *                    GC, which wrecks the timing columns, so it is not here.
 *   heapTotalMb      INSTANT. V8's reserved heap.
 *   externalMb       INSTANT. Off-heap bytes V8 knows about, which heapUsed
 *                    does not include and which are a real part of the
 *                    footprint: on MB-Khaya (31 MB IFC) `readFileSync` alone
 *                    moves this 1.7 -> 33.1 MB while heapUsed does not move.
 *   arrayBuffersMb   INSTANT, and a SUBSET of externalMb — the ArrayBuffer
 *                    share of it, which is where the source buffer and the
 *                    parse structures land (31.5 of that 33.1 MB).
 *   geometryMemoryMb Not a process metric at all: the vertex+index PAYLOAD
 *                    conway itself allocated for this model, summed by
 *                    `calculateGeometrySize()` — what a consumer would copy
 *                    out. Unlike rss/heap it excludes everything the harness
 *                    happens to be holding, and unlike peakWasmHeapMb it
 *                    excludes everything the allocator is holding.
 *   peakWasmHeapMb   PEAK, and the only column that sees conway's native
 *                    memory. Emscripten's linear memory grows and never
 *                    shrinks, so one reading of `wasmHeapByteLength` IS the
 *                    high-water mark — nothing to sample, nothing perturbed.
 *                    Read through that helper rather than `HEAPU8.length`,
 *                    whose cached view can be a growth step behind the real
 *                    heap (#485); a high-water figure that under-reports is
 *                    worse than none. This is NOT geometryMemoryMb: it
 *                    includes allocator overhead, fragmentation and the
 *                    intermediate buffers a boolean leaves behind, which on
 *                    MB-Khaya is an 85 MB heap over an 8 MB live payload.
 *   retainedRssMb    DELTA, and the only columns here that answer "do we
 *   retainedHeapUsedMb  leak?" rather than "does this survive?" (conway#554).
 *   retainedExternalMb  Each is a settled sample taken after the model was
 *                    torn down minus a settled sample taken before the load,
 *                    so it is what one full load/teardown cycle left behind.
 *                    Signed: a cycle can legitimately end below its baseline.
 *                    Both samples sit outside the timed region, so the forced
 *                    collections never reach parse/geometry/total time.
 *                    `N/A` where `global.gc` was not exposed — an unsettled
 *                    difference is GC-timing noise, and SKYLARK250's 2547 vs
 *                    981 MB shows how much of it there is.
 *                    There is deliberately NO retainedWasmHeapMb:
 *                    `wasmHeapByteLength` is grow-only, so over one cycle it
 *                    could only ever repeat peakWasmHeapMb under a name that
 *                    claims to mean something else.
 *
 * There is deliberately no `heapUsed + external` total. It looks like a
 * portable stand-in for RSS and is not one: on that same model it reads
 * 284 MB against an RSS of 510 MB after geometry, and wasm init alone adds
 * ~65 MB of RSS while moving `external` by under 2 MB. Emscripten's heap is
 * structurally invisible to JS-side accounting, so such a total would be
 * blind to exactly the memory this bench exists to track. peakRssMb is the
 * headline.
 *
 * `rssMb` and `peakRssMb` include the conway-geom WASM heap (mmap'd into the
 * process) and are the load-bearing memory metrics for geometry work.
 * `heapUsedMb` / `heapTotalMb` are V8-only — useful for tracking JS-side
 * allocation pressure but they exclude WASM-side buffers. Expect a large
 * gap between rss and heap on geometry-heavy models.
 *
 * The column list here is shared with the AP214 regression child
 * (`ap214_regression_main.ts`): `aggregatePerfCsvs` in
 * `ifc_regression_batch_main.ts` keeps the header of whichever per-file CSV it
 * reads first and concatenates the rest as rows, so a mixed IFC/STEP corpus
 * mislabels every column if the two writers drift apart.
 *
 * @param perfPath Path to write the CSV to. Empty string disables.
 * @param ifcFile Source IFC file path (basename used as the row key).
 * @param status OK or FAIL.
 * @param parseTimeMs Parse stage duration in ms.
 * @param geometryTimeMs Geometry extraction duration in ms.
 * @param totalTimeMs The load's WALL CLOCK — file read through teardown. See
 * the column note above for why this stopped being the sum of the two stages
 * above it (conway#562).
 * @param parsePlusGeometryMs That sum, which is what `totalTimeMs` used to
 * hold.
 * @param memory The row's memory figures, captured at the points in the load
 * each is defined at. Defaults to capturing the end-of-load instants here,
 * which is what the FAIL paths want — they have nothing else to report.
 */
async function writePerfCsvIfRequested(
    perfPath: string,
    ifcFile: string,
    status: 'OK' | 'FAIL',
    parseTimeMs: number,
    geometryTimeMs: number,
    totalTimeMs: number,
    parsePlusGeometryMs: number,
    memory: PerfMemory = capturePerfMemory(),
): Promise<void> {

  if ( perfPath.length === 0 ) {
    return
  }

  const mem = memory.instant
  const rssMb = ( mem.rss / BYTES_PER_MB ).toFixed( PERF_MB_PRECISION )
  const heapUsedMb = ( mem.heapUsed / BYTES_PER_MB ).toFixed( PERF_MB_PRECISION )
  const heapTotalMb = ( mem.heapTotal / BYTES_PER_MB ).toFixed( PERF_MB_PRECISION )
  const externalMb = ( mem.external / BYTES_PER_MB ).toFixed( PERF_MB_PRECISION )
  const arrayBuffersMb =
    ( mem.arrayBuffers / BYTES_PER_MB ).toFixed( PERF_MB_PRECISION )
  // maxRSS is reported in kilobytes, unlike memoryUsage() which is in bytes.
  const peakRssMb =
    ( memory.peakRssKb / KB_PER_MB ).toFixed( PERF_MB_PRECISION )
  const geometryMemoryMb = memory.geometryMemoryBytes !== void 0 ?
    ( memory.geometryMemoryBytes / BYTES_PER_MB ).toFixed( PERF_MB_PRECISION ) :
    UNMEASURED
  const peakWasmHeapMb = memory.wasmHeapBytes !== void 0 ?
    ( memory.wasmHeapBytes / BYTES_PER_MB ).toFixed( PERF_MB_PRECISION ) :
    UNMEASURED
  const retained = memory.retained
  const retainedRssMb = retained !== void 0 ?
    retained.rssMb.toFixed( PERF_MB_PRECISION ) : UNMEASURED
  const retainedHeapUsedMb = retained !== void 0 ?
    retained.heapUsedMb.toFixed( PERF_MB_PRECISION ) : UNMEASURED
  const retainedExternalMb = retained !== void 0 ?
    retained.externalMb.toFixed( PERF_MB_PRECISION ) : UNMEASURED

  const fileName = csvSafeString( path.basename( ifcFile ) )

  const header =
    'file,status,writer,capture,parseTimeMs,geometryTimeMs,totalTimeMs,' +
    'parsePlusGeometryMs,geometryMemoryMb,' +
    'peakWasmHeapMb,rssMb,peakRssMb,heapUsedMb,heapTotalMb,externalMb,' +
    'arrayBuffersMb,retainedRssMb,retainedHeapUsedMb,retainedExternalMb\n'
  const row =
    `${fileName},${status},${PERF_WRITER},` +
    `${memoizationCaptureName( regressionCapture )},${parseTimeMs},${geometryTimeMs},` +
    `${totalTimeMs},${parsePlusGeometryMs},` +
    `${geometryMemoryMb},${peakWasmHeapMb},${rssMb},${peakRssMb},` +
    `${heapUsedMb},${heapTotalMb},${externalMb},${arrayBuffersMb},` +
    `${retainedRssMb},${retainedHeapUsedMb},${retainedExternalMb}\n`

  try {
    await fsPromises.writeFile( perfPath, header + row )
  } catch ( e ) {
    // Perf is best-effort; never fail the regression run because of a perf write.
    console.error( `Failed to write perf CSV at ${perfPath}:`, e )
  }
}

/**
 * Display errors and dump errors errors to stderr
 *
 * @param filePath
 */
function displayErrors( filePath: string ) {

  const fileName = csvSafeString( path.basename( filePath ) )

  if ( Logger.getLogs().length > 0 ) {
    Logger.displayLogs()

    const errors = Logger.getErrors()

    if ( errors.length > 0 ) {
      const errConsole = new Console( process.stderr )

      errConsole.log( 'message,count,expressids,file' )

      for ( const error of errors ) {

         
        errConsole.log( `${csvSafeString(error.message)},${error.count},${csvSafeString( Array.from(error.expressIDs.keys()).join(' ') ) },${fileName}`)
      }
    }
  }
}

/**
 * Generalised error handling wrapper
 */
async function main() {

  try {

    const initializationStatus = await conwayGeom.initialize()

    if (!initializationStatus) {
      console.error('Couldn\'t initialize conway-geom, exiting...')
      return
    }

    Environment.checkEnvironment()
    Logger.initializeWasmCallbacks()

    doWork()
  } catch (error) {
    console.error('An error occurred:', error)
    // Setting exitCode rather than calling exit()/process.exit() here: this
    // catch is the ONLY thing standing between an uncaught throw and
    // exiting 0 -- `exit()` with no argument uses process.exitCode, which
    // defaults to 0, so `ifc_regression_batch_main.ts`'s childProcess.exec
    // callback (which reads `err.code` off the child's exit status to
    // decide Failed vs. a clean run) would read this as a clean run.
    // Covers a throw ahead of doWork() (e.g. Environment.checkEnvironment())
    // reaching here synchronously; it does NOT cover a throw inside the
    // command handler below, which is `async` -- yargs' own default
    // fail-and-exit already calls `process.exit(1)` for that case
    // (including selectIfcSchemaKindForHeader's UnrecognizedIfc4x3SchemaError
    // for an unrecognised 4X3-family schema such as IFC4X3_TC1), verified
    // empirically with `--unhandled-rejections=warn` still exiting 1 -- so
    // this catch's own exitCode assignment is defense for the paths yargs
    // does not own, not a fix for that one. process.exitCode also lets Node
    // finish flushing any pending output before exiting non-zero rather than
    // truncating it the way a forced process.exit() can (codex review of
    // bldrs-ai/conway#713, P1: the same gap fixed for the explicit exit(1)
    // calls below in e5696915 also applies to whatever this catch swallows).
    process.exitCode = 1
  }
}

/**
 * Actual execution function.
 */
function doWork() {
  const SKIP_PARAMS = 2

  const args =  
    yargs(process.argv.slice(SKIP_PARAMS))
        .command('$0 <filename> [output]', 'Query file', (yargs2) => {
          yargs2.option('strict', {
           
            describe: 'Makes parser/reference errors on nullable fields return null instead of an error',
            type: 'boolean',
            alias: 's',
            default: false,
          })
          yargs2.option('digest', {

            describe: 'Output a digest ',
            type: 'boolean',
            alias: 'd',
            default: false,
          })
          yargs2.option('verbose', {

            describe: 'Output the verbose full folder structure',
            type: 'boolean',
            alias: 'v',
            default: false,
          })
          yargs2.option('perf', {

            describe:
              'Write a single-row perf CSV (parse/geometry/total time + memory) at this path',
            type: 'string',
            alias: 'p',
            default: '',
          })

          yargs2.option('boolean-diagnostics', {

            describe:
              'Measure whether each boolean result is a closed mesh and print the totals ' +
              '(slows boolean-heavy models; do not combine with --perf)',
            type: 'boolean',
            default: false,
          })

          yargs2.option('prism-openings', {

            describe:
              'Cut openings through prism hosts in 2D (conway-geom prism_openings.h); ' +
              '--no-prism-openings sends every opening to the mesh kernel, for A/B runs',
            type: 'boolean',
            default: true,
          })

          yargs2.option('cutter-batching', {

            describe:
              'Batch mutually disjoint cutters of one difference into one kernel pass ' +
              '(conway-geom cutter_batching.h); --no-cutter-batching gives every cutter ' +
              'its own pass, for A/B runs',
            type: 'boolean',
            default: true,
          })

          yargs2.option('csg-flatten', {

            describe:
              'Evaluate a chain of DIFFERENCE booleans as one subtraction (conway#800); ' +
              '--no-csg-flatten evaluates it link by link under the CSG depth budget, ' +
              'for A/B runs',
            type: 'boolean',
            default: true,
          })

          yargs2.option('manifold-booleans', {

            describe:
              'Experimental: compute booleans with Manifold where it accepts the operands, ' +
              'and print how many it answered and refused (conway-geom manifold_boolean.h)',
            type: 'boolean',
            default: false,
          })

          yargs2.positional('filename', { describe: 'IFC File Paths', type: 'string' })
          yargs2.positional('output', { describe: 'Output path', type: 'string' })

        }, async (argv) => {
          const ifcFile = argv['filename'] as string
          const outputPath =
              argv['output'] as string ??
              path.join( path.dirname( ifcFile ), path.parse( ifcFile ).name )

          let indexIfcBuffer: Buffer | undefined

          const strict = (argv['strict'] as boolean | undefined) ?? false
          const digest = (argv['digest'] as boolean | undefined) ?? false
          const verbose = (argv['verbose'] as boolean | undefined) ?? false
          const perfPath = (argv['perf'] as string | undefined) ?? ''

          // Off by default because the check welds and hashes every boolean
          // operand and result (conway-geom operations/mesh_closure.h), which
          // would move the geometry time a --perf row records.
          const booleanDiagnostics =
              (argv['boolean-diagnostics'] as boolean | undefined) ?? false

          conwayGeom.setBooleanDiagnostics( booleanDiagnostics )
          conwayGeom.setPrismOpeningFastPath(
              (argv['prism-openings'] as boolean | undefined) ?? true )
          conwayGeom.setCutterBatching(
              (argv['cutter-batching'] as boolean | undefined) ?? true )
          flattenCsgChains = (argv['csg-flatten'] as boolean | undefined) ?? true

          const manifoldBooleans = (argv['manifold-booleans'] as boolean | undefined) ?? false

          conwayGeom.setManifoldBooleans( manifoldBooleans )

          // Settled pre-load baseline for the retention columns (conway#554).
          // Here rather than at process start: `main()` has already brought
          // conway-geom up, so the wasm module's fixed cost sits below the
          // baseline instead of being charged to every model as the same
          // constant. Before `readFileSync` because the source buffer is part
          // of what a load must give back, and outside the timed region
          // because `parseStartMs` has not been taken yet.
          //
          // `...ForPerf` skips the settle entirely when no perf row is
          // coming; the batch passes `--expose-gc` to every child, not just
          // the ones given `--perf`. That gate is why the argv unpacking
          // above had to move ahead of this line.
          const memoryBaseline = await settleAndSampleMemoryForPerf( perfPath )

          // `totalTimeMs` starts HERE, not at parseStartMs (conway#562).
          // What sat between the two is a file read, a ParsingBuffer and a
          // header parse — real cost of loading the model that the stage
          // clocks could not see, and that a reader takes "Total" to
          // include. Deliberately after the settle: the retention samples
          // are outside the timed region by design (see
          // design/new/perf-measurement.md), and folding two forced
          // collections into the load's wall clock would undo that.
          const loadStartMs = Date.now()

          try {
            indexIfcBuffer = fs.readFileSync(ifcFile)
          } catch (ex) {
            Logger.error(
                'Couldn\'t read file, check that it is accessible at the specified path.')
            displayErrors(ifcFile)
            exit()
          }

          if (indexIfcBuffer === void 0) {
            Logger.error(
                'Couldn\'t read file, check that it is accessible at the specified path.')
            displayErrors(ifcFile)
            exit()
          }

          const parser = IfcStepParser.Instance
          const bufferInput = new ParsingBuffer(indexIfcBuffer)

          const parseStartMs = Date.now()

          const [stepHeader, result0] = parser.parseHeader(bufferInput)

          switch (result0) {
            case ParseResult.COMPLETE:

              break

            case ParseResult.INCOMPLETE:

              Logger.warning('Parse incomplete but no errors')
              break

            case ParseResult.INVALID_STEP:

              Logger.error('Invalid STEP detected in parse, but no syntax error detected')
              break

            case ParseResult.MISSING_TYPE:

              Logger.error('Missing STEP type, but no syntax error detected')
              break

            case ParseResult.SYNTAX_ERROR:

              Logger.error(`Syntax error detected on line ${bufferInput.lineCount}`)
              break

            default:
          }

          // An IFC4X3 header takes the IFC4-compatible route
          // (ifc4x3_ifc4_compat.ts) inside parseDataToModelForHeader: indexed
          // privately, then decoded as IFC4 with translated records masked,
          // or refused with Ifc4x3IneligibleError before anything reaches
          // the extraction below. This executable parses directly via
          // `IfcStepParser` rather than through the streaming-open surface,
          // so the refusal is handled here (codex review of
          // bldrs-ai/conway#713, P1, round 5 asked this direct parser path
          // be audited; it had no gate at all).
          let parsed: ReturnType< typeof parser.parseDataToModelForHeader >

          try {
            parsed = parser.parseDataToModelForHeader( stepHeader, bufferInput )
          } catch ( error ) {

            if ( !( error instanceof Ifc4x3IneligibleError ) ) {
              throw error
            }

            Logger.error(
                `${error.message} (FILE_SCHEMA ${extractModelInfo(stepHeader,
                    indexIfcBuffer.length).schema})` )
            displayErrors(ifcFile)
            // `exit()` with no argument exits 0 (Node uses the current
            // `process.exitCode`, which defaults to 0). This file is spawned
            // by `ifc_regression_batch_main.ts`'s `safeExecWithCancellation`
            // via `childProcess.exec`, whose callback reads the child's exit
            // status into `err.code`, and `runForFile` turns a non-null
            // `err` into a `failed.csv` row. Exit 0 would instead classify
            // this refusal as "loaded, produced no digest" — the same shape
            // as a model that legitimately has no geometry — which is how an
            // IFC4X3 refusal once hid in regression/zero_geometry_allowlist.txt
            // (bldrs-ai/conway#713).
            exit(1)
          }

          const [result1, model] = parsed

          switch (result1) {
            case ParseResult.COMPLETE:

              break

            case ParseResult.INCOMPLETE:

              Logger.warning('Parse incomplete but no errors')
              break

            case ParseResult.INVALID_STEP:

              Logger.error('Invalid STEP detected in parse, but no syntax error detected')
              break

            case ParseResult.MISSING_TYPE:

              Logger.error('Missing STEP type, but no syntax error detected')
              break

            case ParseResult.SYNTAX_ERROR:

              Logger.error(`Syntax error detected on line ${bufferInput.lineCount}`)
              break

            default:
          }

          const parseEndMs = Date.now()
          const parseTimeMs = parseEndMs - parseStartMs

          if (model === void 0) {
            await writePerfCsvIfRequested(
                perfPath, ifcFile, 'FAIL', parseTimeMs, 0,
                Date.now() - loadStartMs, parseTimeMs)
            return
          }

          model.nullOnErrors = !strict

          const geomStartMs = Date.now()
          const scene = geometryExtraction(model)
          const geomEndMs = Date.now()

          // No perf row or digest for a run the gate fails: it is a failure.
          if ( failOnReleasedTopologyReads() ) {
            displayErrors(ifcFile)
            return
          }
          const geometryTimeMs = geomEndMs - geomStartMs

          // The sum the `totalTimeMs` column used to hold. `geomStartMs` is
          // taken on the line after `parseEndMs`, so this IS
          // parseTimeMs + geometryTimeMs — the identity is now visible in
          // the name instead of being a coincidence a reader has to derive.
          const parsePlusGeometryMs = geomEndMs - parseStartMs

          const perfStatus = scene === void 0 ? 'FAIL' : 'OK'
          // Sized before anything downstream can release meshes, and only on
          // the OK path: a failed extraction leaves a partial cache whose size
          // is not this model's geometry footprint.
          const geometryMemoryBytes = scene !== void 0 ?
            model.geometry.calculateGeometrySize() : void 0
          // The heap is grow-only, so this is the run's high-water mark even
          // though it is read once, after the fact. conwayGeom is the engine
          // every extraction in this process runs against.
          const wasmModule = conwayGeom.wasmModule
          const wasmHeapBytes = wasmModule !== void 0 ?
            wasmHeapByteLength( wasmModule ) : void 0
          // Instants captured here, where they have always been captured, so
          // the teardown below cannot change what rssMb/heapUsedMb/externalMb
          // mean.
          const memory = capturePerfMemory( geometryMemoryBytes, wasmHeapBytes )

          // Teardown, then the settled retained sample.
          //
          // FINDING (conway#554): this path had no explicit release at all.
          // The CLIs both call `model.invalidate(true)` after extraction
          // (ifc_command_line_main.ts, ap214_command_line_main.ts) and so does
          // the loader, but the regression children just ran to process exit.
          // Without a teardown boundary there is nothing to measure retention
          // ACROSS, so the call is added rather than the sample being taken
          // without one. Note what it does and does not release: it drops the
          // vtable, the descriptor cache and the scratch parsing buffer, but
          // NOT geometry/curves/profiles/materials or the source buffer — the
          // digest below iterates those, so they must survive, and they are
          // therefore inside the retention figure. See
          // design/new/perf-measurement.md §Retention, "Where the boundaries
          // are". It runs after the digest-independent work and
          // before the digest itself; `invalidate` drops JS-side caches that
          // rematerialise on demand, so the digest is unaffected (verified
          // byte-identical on Schependomlaan and index.ifc).
          // Deliberately NOT gated on `perfPath`: the digest below runs after
          // this call, so gating it would give perf and digest-only runs two
          // different paths to the blessed output. One path, verified
          // byte-identical, is worth more than the work it costs.
          model.invalidate( true )

          // The load's wall clock closes on the teardown, not on the last
          // stage clock, and before the retained settle so those two forced
          // collections stay outside every timed column.
          const totalTimeMs = Date.now() - loadStartMs

          // Both sides come back undefined on a run with no `--perf`, so
          // `retained` stays unset and the row would read N/A — except no row
          // is written at all in that case.
          memory.retained = retainedMemoryMb(
              memoryBaseline, await settleAndSampleMemoryForPerf( perfPath ) )

          await writePerfCsvIfRequested(
              perfPath, ifcFile, perfStatus, parseTimeMs, geometryTimeMs,
              totalTimeMs, parsePlusGeometryMs, memory)

          // AFTP sizing pass: no-op unless the wasm module was built with
          // CONWAY_ALLOC_TELEMETRY (see conway-geom structures/alloc_telemetry.h).
          conwayGeom.dumpAllocTelemetry(path.basename(ifcFile))

          if ( manifoldBooleans ) {

            const counts = conwayGeom.takeManifoldBooleanCounts()

            console.log(
                counts === void 0 ?
                  '[manifold-booleans] not available in this wasm build' :
                  `[manifold-booleans] ${path.basename(ifcFile)}: ` +
                  `used=${counts.used} refused=${counts.refused}`)
          }

          if ( booleanDiagnostics ) {

            const prism = conwayGeom.takePrismOpeningCounts()

            if ( prism !== void 0 ) {
              console.log(
                  `[prism-openings] ${path.basename(ifcFile)}: ` +
                  `hosts=${prism.hosts} openings=${prism.openings}`)
            }

            const batching = conwayGeom.takeCutterBatchingCounts()

            if ( batching !== void 0 ) {
              console.log(
                  `[cutter-batching] ${path.basename(ifcFile)}: ` +
                  `subtractions=${batching.subtractions} cutters=${batching.cutters} ` +
                  `passes=${batching.passes}`)
            }

            if ( releaseGate !== void 0 ) {
              console.log(
                  `[csg-chains] ${path.basename(ifcFile)}: ` +
                  `flattened=${releaseGate.flattenedCsgChainCount} ` +
                  `cutters=${releaseGate.flattenedCsgCutterCount} ` +
                  `depth-skipped=${releaseGate.csgDepthLimitSkipCount}`)
            }

            const totals = conwayGeom.takeBooleanDiagnostics()

            // One greppable line per model. `kernel-open` is the count to
            // compare engines by: results that came back open although every
            // operand went in closed. The rest of `open` is input quality.
            console.log(
                totals === void 0 ?
                  '[boolean-diagnostics] not available in this wasm build' :
                  `[boolean-diagnostics] ${path.basename(ifcFile)}: ` +
                  `compositions=${totals.compositions} ` +
                  `open-operands=${totals.openOperandCompositions} ` +
                  `open=${totals.openResults} ` +
                  `kernel-open=${totals.openResultsFromClosedOperands} ` +
                  `open-edges=${totals.resultOpenEdges} ` +
                  `non-manifold-edges=${totals.resultNonManifoldEdges}` )
          }

          if ( scene === void 0 ) {
            Logger.error( 'Couldn\'t extract geometry')
          } else {

            if ( digest ) {

              const csvLines: [number | string, string][] = []

              const csvPath       = `${outputPath}.csv`
              const csvFileHandle = await fsPromises.open( csvPath, 'w' )

              await csvFileHandle.write( `ID,Hash,Type,Operand 1,Operand2,Void\n` )

              for ( const [item, hash] of geometryHashes( model.geometry ) ) {

                let operand1 = ''
                let operand2 = ''

                if ( item instanceof IfcBooleanResult ) {

                  operand1 = item.FirstOperand.toString()
                  operand2 = item.SecondOperand.toString()

                }

                csvLines.push([item.expressID ?? item.toString(),
                   
                  `${item.toString()},${Buffer.from(hash).toString( 'hex' )},${EntityTypesIfc[item.type]},${operand1},${operand2},FALSE\n`])
              }

              for ( const [item, hash] of geometryHashes( model.voidGeometry ) ) {

                let operand1 = ''
                let operand2 = ''

                if ( item instanceof IfcBooleanResult ) {

                  operand1 = item.FirstOperand.toString()
                  operand2 = item.SecondOperand.toString()

                }

                csvLines.push([item.expressID ?? item.toString(),
                   
                  `${item.toString()},${Buffer.from(hash).toString( 'hex' )},${EntityTypesIfc[item.type]},${operand1},${operand2},TRUE\n`])
              }

              for ( const [item, hash] of curveHashes( model.curves ) ) {

                csvLines.push([item.expressID ?? item.toString(),
                   
                  `${item.toString()},${Buffer.from(hash).toString( 'hex' )},${EntityTypesIfc[item.type]},,,\n`])
              }

              for ( const [item, hash] of profileHashes( model.profiles ) ) {

                csvLines.push([item.expressID ?? item.toString(),
                   
                  `${item.toString()},${Buffer.from(hash).toString( 'hex' )},${EntityTypesIfc[item.type]},,,\n`])
              }

              for ( const [item, hash] of materialHashes( model.materials ) ) {

                csvLines.push([item.expressID ?? item.toString(),
                   
                  `${item.toString()},${Buffer.from(hash).toString( 'hex' )},${EntityTypesIfc[item.type]},,,\n`])
              }

              for ( const [item, hash] of materialHashes( model.voidMaterials ) ) {

                csvLines.push([item.expressID ?? item.toString(),
                   
                  `${item.toString()},${Buffer.from(hash).toString( 'hex' )},${EntityTypesIfc[item.type]},,,\n`])
              }

              csvLines.sort( ( a, b ) => {

                const a0 = a[0]
                const b0 = b[0]

                if ( typeof a0 === 'number' ) {

                  if ( typeof b0 === 'number' ) {
                    return a0 - b0
                  }

                  return -1
                }

                if ( typeof b0 === 'number' ) {

                  return 1
                }

                return a0.localeCompare( b0 )
              } )

              // Note, we cast to any here because the writeFile supports an iterable
              // but the typescript bindings don't have the option
              await csvFileHandle.writeFile( csvLines.map( ( line ) => line[ 1 ]) as any )

              await csvFileHandle.close()
            }

            if ( verbose ) {

              const objFolder = `${outputPath}_obj`

              dumpGeometryOBJs( model.geometry, objFolder )
              dumpGeometryOBJs( model.voidGeometry, objFolder )
              dumpCurveOBJs( model.curves, objFolder )
              dumpProfileOBJs( model.profiles, objFolder )
            }
          }

          failOnReleasedTopologyReads()

          displayErrors(ifcFile)
        })
        .help().argv
}

/** The extraction whose released-topology count the run gates on. */
let releaseGate: IfcGeometryExtraction | undefined

// --csg-flatten, read in doWork() and applied to each extraction.
let flattenCsgChains = true

/**
 * Fail the run if anything read a geometry's canonical topology after the
 * walk released it (conway#818). Such a read threw, and the item catches
 * logged it as an ordinary extraction error, so conway-geom's counter is the
 * only place it shows. A distinct exit code turns it into a failed.csv row
 * (the batch names it `released-topology`), the gate nobody re-blesses,
 * instead of a changed digest. `process.exitCode`, not exit(), so the log
 * line is not truncated in an exec child (this file's rule, see the
 * top-level catch). Called after the walk and again at the end, after the
 * digest and OBJ dumps, so a post-walk reader would be caught too.
 *
 * @return {boolean} True when the run has been failed.
 */
function failOnReleasedTopologyReads(): boolean {

  const violations = releaseGate?.releasedTopologyViolations ?? 0

  if ( violations === 0 ) {
    return false
  }

  Logger.error( `Released canonical topology was read ${violations} time(s) (conway#818)` )
  process.exitCode = RELEASED_TOPOLOGY_EXIT_CODE

  return true
}

/**
 * Function to extract Geometry from an IfcStepModel.
 *
 * Runs against the module-level `conwayGeom` that `main()` brought up, the
 * way the AP214 child does. It used to construct and initialise a *second*
 * `ConwayGeometry` here (conway#557), which made the engine that did the work
 * a different object from the one `main()` initialised and
 * `dumpAllocTelemetry` reported on — so the telemetry described an idle
 * module, and the second engine's linear memory (106.5 MB on MB-Khaya
 * against engine A's untouched 16 MB arena) was allocated inside the
 * retention window and never released.
 *
 * @param model
 * @return {IfcSceneBuilder | undefined} The extracted scene, or undefined on
 * failure.
 */
function geometryExtraction(model: IfcStepModel): IfcSceneBuilder | undefined {

  const conwayModel = new IfcGeometryExtraction(conwayGeom, model)

  // Everything this main reads after the walk — the digest's dumpToOBJ,
  // calculateGeometrySize — reads the reified stream, so the canonical copy
  // can go product by product (conway#818). On here as well as in the CLI so
  // the regression corpus exercises the release: a released geometry that
  // something still needed throws, the item extraction logs the error, and
  // the item's digest row goes missing or changes — a visible regression
  // diff, where an unguarded empty read would have been a quiet one.
  conwayModel.releaseCanonicalTopology = true
  conwayModel.flattenCsgChains = flattenCsgChains

  // Set before the walk: the per-product temporary release (#871) and the
  // end-of-walk deleteTemporaries() read it as they go. At OPTIMAL, the
  // default, the corpus exercises that release the way a shipped load does,
  // so a released temporary that a later product still needed shows up as a
  // digest diff here rather than only in Share (conway#874).
  RegressionCaptureState.memoization = regressionCapture

  // parse + extract data model + geometry data
  const [extractionResult, scene] =
    conwayModel.extractIFCGeometryData()

  releaseGate = conwayModel

  if (extractionResult !== ExtractResult.COMPLETE) {
    console.error('Could not extract geometry, exiting...')
    return void 0
  }

  return scene
}
