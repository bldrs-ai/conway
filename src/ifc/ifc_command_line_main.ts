import { exit } from 'process'
import IfcStepParser from './ifc_step_parser'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import EntityTypesIfc from '../ifc/ifc4_gen/entity_types_ifc.gen'
import yargs from 'yargs/yargs'
import fs from 'fs'
import StepEntityBase from '../step/step_entity_base'
import IfcStepModel from './ifc_step_model'
import { IfcGeometryExtraction, RELEASED_TOPOLOGY_EXIT_CODE } from './ifc_geometry_extraction'
import { IfcPropertyExtraction } from './ifc_property_extraction'
import { ConwayGeometry }
  from '../../dependencies/conway-geom'
import { IfcSceneBuilder } from './ifc_scene_builder'
import GeometryConvertor from '../core/geometry_convertor'
import { wasmHeapByteLength } from '../core/wasm_heap'
import GeometryAggregator from '../core/geometry_aggregator'
import Logger, { LogLevel } from '../logging/logger'
import { CountProgressCallback, ProgressTracker } from '../core/progress'
import { CliProgressRenderer } from '../cli/cli_progress_renderer'
import Environment from '../utilities/environment'
import Memory from '../memory/memory'
import { ExtractResult } from '../core/shared_constants'
import path from 'path'
import { extractModelInfo, parseFileHeader } from '../loaders/loading_utilities'
import { Ifc4x3IneligibleError } from './ifc4x3_ifc4_compat'

// create a model ID
const modelID: number = 0


const conwaywasm = new ConwayGeometry()


main()


/**
 * Generalised error handling wrapper
 */
async function main() {

  try {

    const initializationStatus = await conwaywasm.initialize()

    if (!initializationStatus) {
      console.error('Conway geometry engine failed to initialize')
      process.exitCode = 1
      return
    }

    Environment.checkEnvironment()
    Logger.initializeWasmCallbacks()

    doWork()
  } catch (error) {
    console.error('An error occurred:', error)
    // Setting exitCode rather than calling exit()/process.exit() here: this
    // catch is the ONLY thing standing between an uncaught throw (e.g.
    // selectIfcSchemaKindForHeader's UnrecognizedIfc4x3SchemaError for a
    // schema identifier this repo hasn't verified, such as IFC4X3_TC1) and
    // exiting 0 -- `exit()` with no argument uses process.exitCode, which
    // defaults to 0, so a caller/shell script driving this CLI could not
    // tell a crash from success. process.exitCode lets Node finish flushing
    // any pending output before exiting non-zero, rather than truncating it
    // the way a forced process.exit() can (codex review of
    // bldrs-ai/conway#713, P1: the same gap fixed for the explicit exit(1)
    // calls below in e5696915 also applies to whatever this catch swallows).
    process.exitCode = 1
  }
}

/**
 * Actual execution function.
 */
function doWork() {
  const allTimeStart = Date.now()
  const SKIP_PARAMS = 2

  const args =  
        yargs(process.argv.slice(SKIP_PARAMS))
        .command('$0 <filename>', 'Query file', (yargs2) => {
          yargs2.option('express_ids', {
            describe: 'A list of express IDs',
            type: 'number',
            array: true,
            alias: 'e',
          })
          yargs2.option('types', {
            describe: 'A list of express IDs',
            type: 'string',
            array: true, alias: 't',
          })
          yargs2.option('fields', {
            describe: 'A list of fields to extract',
            type: 'string',
            array: true,
            alias: 'f',
          })
          yargs2.option('geometry', {
            describe: 'Output Geometry in GLTF + GLB formats',
            type: 'boolean',
            alias: 'g',
          })
          yargs2.option("gltf", {
            describe: "Output GLTF format",
            type: "boolean",
            alias: "gltf",
          })
          yargs2.option("glb", {
            describe: "Output GLB format",
            type: "boolean",
            alias: "glb",
          })
          yargs2.option("gltf-draco", {
            describe: "Output GLTF format with Draco compression",
            type: "boolean",
            alias: "gltf-draco",
          })
          yargs2.option("glb-draco", {
            describe: "Output GLB format with Draco compression",
            type: "boolean",
            alias: "glb-draco",
          })
          yargs2.option('nooutput', {
            describe: 'Run geometry processing but do not output files.',
            type: 'boolean',
            alias: 'n',
          })
          yargs2.option('limitcsg', {
            describe: 'Don\'t limit the CSG recursion depth.',
            type: 'boolean',
            alias: 'l',
          })
          yargs2.option('csgdepth', {
            describe: 'The maximum CSG (for recursion if limited, memoization otherwise).',
            type: 'number',
            alias: 'd',
          })
          yargs2.option('properties', {
            describe: 'Output PropertySets',
            type: 'boolean',
            alias: 'p',
          })
          yargs2.option('maxchunk', {
            describe: 'Maximum chunk size in megabytes (note, this is the allocation size, not the output size)',
            type: 'number',
            alias: 'm',
            default: 1024,
          })
          yargs2.option('strict', {
            describe: 'Makes parser/reference errors on nullable fields return null instead of an error',
            type: 'boolean',
            alias: 's',
            default: false,
          })
          yargs2.option('spaces', {
            describe: 'Output Spaces within Rel-Aggregates',
            type: 'boolean',
            alias: 'r',
          })
          yargs2.option('verbose', {
            describe: 'Verbose logging (full deduped log table + debug lines)',
            type: 'boolean',
            alias: 'v',
          })
          yargs2.option('quiet', {
            describe: 'Errors only; also disables the progress display',
            type: 'boolean',
            alias: 'q',
          })
          yargs2.positional('filename', { describe: 'IFC File Paths', type: 'string' })
        }, (argv) => {
          const ifcFile = argv['filename'] as string

          let indexIfcBuffer: Buffer | undefined

          const expressIDs = (argv['express_ids'] as number[] | undefined)
          const types = (argv['types'] as string[] | undefined)?.map((value) => {
            return EntityTypesIfc[value.toLocaleUpperCase() as keyof typeof EntityTypesIfc]
          }).filter((value) => value !== void 0)
          const fields = (argv['fields'] as string[] | undefined) ??
          ['expressID', 'type', 'localID']
          const geometry = (argv['geometry'] as boolean | undefined)

          const outputProperties = (argv['properties'] as boolean | undefined)
          const strict = (argv['strict'] as boolean | undefined) ?? false
          const includeSpace = (argv['spaces'] as boolean | undefined)
          const noOutput = (argv['nooutput'] as boolean | undefined)
          const limitCSG = !(argv['limitcsg'] as boolean | undefined)
          const maxCSGDepth = (argv['csgdepth'] as number | undefined)
          const outputGltf = (argv['gltf'] as boolean | undefined)
          const outputGlb = (argv['glb'] as boolean | undefined)
          const outputGltfDraco = (argv['gltf-draco'] as boolean |
            undefined)
          const outputGlbDraco = (argv['glb-draco'] as boolean | undefined)
          const verbose = (argv['verbose'] as boolean | undefined) ?? false
          const quiet = (argv['quiet'] as boolean | undefined) ?? false

          // Logs (and the load summary) echo on stderr so stdout carries
          // only data output (query table / serialized paths) — issue #301.
          Logger.setSink((_level, message) => process.stderr.write(`${message}\n`))
          Logger.setLogLevel(
              quiet ? LogLevel.ERROR : (verbose ? LogLevel.DEBUG : LogLevel.INFO))

          // Live progress: single repainting status line on a TTY, sparse
          // plain lines when redirected. Rendering on stderr, like the logs.
          const progressRenderer = quiet ? void 0 : new CliProgressRenderer()
          const tracker = progressRenderer !== void 0 ?
            new ProgressTracker(progressRenderer.onProgress) : void 0

          try {
            indexIfcBuffer = fs.readFileSync(ifcFile)
          } catch (_ex) {
            Logger.error(
                'Couldn\'t read file, check that it is accessible at the specified path.')
            exit(1)
          }

          if (indexIfcBuffer === void 0) {
            Logger.error(
                'Couldn\'t read file, check that it is accessible at the specified path.')
            exit(1)
          }

          // create a statistics object
          Logger.createStatistics(modelID)

          const parser = IfcStepParser.Instance
          const bufferInput = new ParsingBuffer(indexIfcBuffer)

          const headerDataTimeStart = Date.now()

          tracker?.beginPhase('headerParse', 'bytes', indexIfcBuffer.length)

          const [stepHeader, result0] = parser.parseHeader(bufferInput)

          const headerDataTimeEnd = Date.now()

          // Model line as early as possible — header-only (issue #301).
          progressRenderer?.onModelInfo(extractModelInfo(stepHeader, indexIfcBuffer.length))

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

          tracker?.beginPhase('dataParse', 'bytes', indexIfcBuffer.length)

          const parseTick = tracker !== void 0 ?
            (cursorBytes: number) => tracker.update(cursorBytes) : void 0

          const parseDataTimeStart = Date.now()
          // An IFC4X3 header takes the IFC4-compatible route
          // (ifc4x3_ifc4_compat.ts) inside parseDataToModelForHeader: indexed
          // privately, then decoded as IFC4 with translated records masked,
          // or refused with Ifc4x3IneligibleError before corrupted geometry
          // could reach `-g`'s output (codex review of bldrs-ai/conway#713,
          // P1, round 5: this CLI had no gate at all).
          let parsed: ReturnType<typeof parser.parseDataToModelForHeader>

          try {
            parsed = parser.parseDataToModelForHeader(stepHeader, bufferInput, parseTick)
          } catch (error) {

            if (!(error instanceof Ifc4x3IneligibleError)) {
              throw error
            }

            Logger.error(
                `${error.message} (FILE_SCHEMA ${extractModelInfo(stepHeader,
                    indexIfcBuffer.length).schema})`)
            // `exit()` with no argument exits 0 (Node uses the current
            // `process.exitCode`, which defaults to 0): a bin that refuses
            // its input still has to report failure to `$?`, or a
            // caller/shell script driving it treats the refusal as a success.
            exit(1)
          }

          const [result1, model] = parsed
          const parseDataTimeEnd = Date.now()

          tracker?.endPhase(indexIfcBuffer.length)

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

          if (model === void 0) {
            process.exitCode = 1
            return
          }

          model.nullOnErrors = !strict

          if (geometry) {


            // Get the filename without extension
            const fileName =
              path.join(
                  path.dirname( ifcFile ),
                  path.basename( ifcFile, path.extname( ifcFile) ) )

            tracker?.beginPhase('geometry', 'products')

            const geometryTick: CountProgressCallback | undefined = tracker !== void 0 ?
              (completed: number, total: number) => {
                tracker.setPhaseTotal(total)
                tracker.update(completed)
              } : void 0

            const result = geometryExtraction(model, limitCSG, maxCSGDepth, geometryTick)

            tracker?.endPhase()

            if (result !== void 0) {
              const scene = result

              if (outputProperties) {
                propertyExtraction(model)
              }

              const DEFAULT_CHUNK = 128
              const MEGABYTE_SHIFT = 20
              const maxChunk = (argv['maxchunk'] as number | undefined) ?? DEFAULT_CHUNK
              const maxGeometrySize = maxChunk << MEGABYTE_SHIFT

              if (noOutput === undefined || !noOutput) {
                // Heartbeat only: chunk counts aren't known until the
                // aggregator runs inside serializeGeometry.
                tracker?.beginPhase('serialize', 'chunks')

                if (outputGltf === undefined && outputGlb === undefined &&
                    outputGltfDraco === undefined && outputGlbDraco === undefined) {
                    serializeGeometry(scene, fileName, maxGeometrySize, true, true, true, true, includeSpace)
                  } else {
                  serializeGeometry(scene, fileName, maxGeometrySize, outputGltf, outputGlb, outputGltfDraco, outputGlbDraco, includeSpace)
                }

                tracker?.endPhase()
              }
            }

            // Again after serialization: a reader there would be missed by
            // the check right after the walk, and a serialization failure
            // may have set exitCode 1 over the 3.
            failOnReleasedTopologyReads()
          } else {

            console.log('\n')

            console.log(fields.reduce((previous, current, currentIndex) => {
              return `${previous}${(currentIndex === 0) ? '|' : ''}${current}|`
            }, ''))

            console.log(fields.reduce((previous, current, currentIndex) => {
              return `${previous}${(currentIndex === 0) ? '|' : ''}---|`
            }, ''))

            let rowCount = 0

            const elements =
            (expressIDs?.map((value) => model?.getElementByExpressID(value))?.filter(
                (value) => value !== void 0 && (types === void 0 ||
                types.includes(value.type))) ??
              (types !== void 0 ? model.typeIDs(...types) : void 0) ??
              model) as StepEntityBase<EntityTypesIfc>[] |
            IterableIterator<StepEntityBase<EntityTypesIfc>>

            for (const element of elements) {
              const elementTypeID = EntityTypesIfc[element.type]

              console.log(
                  fields.reduce((previous, current, currentIndex) => {
                    let result

                    try {
                      if (current === 'type') {
                        result = elementTypeID
                      } else {
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        result = ((element as { [key: string]: any })[current])

                        if (result === null) {
                          result = 'null'
                        } else if (result === void 0) {
                          result = '   '
                        } else if (current === 'expressID') {
                          result = `#${result}`
                        }
                      }
                    } catch (_ex) {
                      result = 'err'
                    }

                    return `${previous}${(currentIndex === 0) ? '|' : ''}${result}|`
                  }, ''))

              ++rowCount
            }

            console.log('\n')
            Logger.info(`Row Count: ${rowCount}`)
            Logger.info(`Header parse time ${headerDataTimeEnd - headerDataTimeStart} ms`)
          }

          if (!geometry) {
            if (outputProperties) {
              propertyExtraction(model!)
            }
          }

          const allTimeEnd = Date.now()

          const allTime = allTimeEnd - allTimeStart

          const statistics = Logger.getStatistics(modelID)

          if (statistics !== void 0) {
            const dataParseTime = parseDataTimeEnd - parseDataTimeStart

            statistics.setLoadStatus('OK')
            statistics.setWriter('ifc-cli')
            statistics.setParseTime(dataParseTime)
            statistics.setTotalTime(allTime)

            let FILE_NAME = stepHeader.headers.get('FILE_NAME')

            if (FILE_NAME !== void 0) {
              // strip start / end parenthesis
              FILE_NAME = FILE_NAME.substring(1, FILE_NAME.length - 1)
            }
            const ifcVersion = stepHeader.headers.get('FILE_SCHEMA')

            if (ifcVersion !== void 0) {
              statistics.setVersion(ifcVersion)
            }

            if (FILE_NAME !== void 0) {
              const fileNameSplit: string[] = parseFileHeader(FILE_NAME)
               
              if (fileNameSplit.length > 6) {
                const preprocessorVersion = fileNameSplit[5]
                const originatingSystem = fileNameSplit[6]

                statistics.setPreprocessorVersion(preprocessorVersion)
                statistics.setOriginatingSystem(originatingSystem)
              }
            }

            statistics.setMemoryStatistics(Memory.checkMemoryUsage())
          }

          progressRenderer?.done(
              Date.now() - allTimeStart, Memory.usedHeapMb())

          Logger.displayLogs()
          Logger.printStatistics(modelID)
        })
        .help().argv
}


/**
 * Serialize the geometry.
 *
 * A failure here logs and sets `process.exitCode = 1` rather than throwing:
 * what was already written stays usable, but the exit status still says the
 * run failed, so a caller such as scripts/visual_diff_report.cjs doesn't take
 * it for a clean export. A failed generation or file write carries on with
 * the other outputs; a buffer/URI count mismatch returns at once, skipping
 * the formats after it.
 *
 * @param scene
 * @param fileNameNoExtension
 * @param maxGeometrySize
 * @param outputGltf
 * @param outputGlb
 * @param outputGltfDraco
 * @param outputGlbDraco
 * @param includeSpaces
 */
function serializeGeometry(
    scene: IfcSceneBuilder,
    fileNameNoExtension: string,
    maxGeometrySize: number,
    outputGltf:boolean = false,
    outputGlb:boolean = false,
    outputGltfDraco:boolean = false,
    outputGlbDraco:boolean = false,
    includeSpaces?: boolean  ) {

  let executionTimeInMsGlb = 0
  let executionTimeInMsGlbDraco = 0
  let executionTimeInMsGltf = 0
  let executionTimeInMsGltfDraco = 0

  const geometryAggregator =
    new GeometryAggregator(
        conwaywasm, { maxGeometrySize: maxGeometrySize, outputSpaces: includeSpaces } )

  geometryAggregator.append(scene)

  const aggregatedGeometry = geometryAggregator.aggregateNative()

  if (aggregatedGeometry.geometry.size() === 0) {
    Logger.warning('No Geometry Found')
    return
  }

  const convertor = new GeometryConvertor(conwaywasm)

  const startTimeGlb = Date.now()

  if (outputGlb) {
    const glbResults =
      convertor.toGltfs(
          aggregatedGeometry,
          true,
          false,
          `${fileNameNoExtension}_test`)

    for (const glbResult of glbResults) {
      if (glbResult.success) {

        if (glbResult.buffers.size() !== glbResult.bufferUris.size()) {
          Logger.error('Buffer size != Buffer URI size!\n')
          process.exitCode = 1
          return
        }

        for (let uriIndex = 0; uriIndex < glbResult.bufferUris.size(); uriIndex++) {
          const uri = glbResult.bufferUris.get(uriIndex)

          try {
            // A view of the native buffer, freed after the write — see
            // GeometryConvertor.withBufferView (conway#807).
            convertor.withBufferView(glbResult.buffers, uriIndex, (managedBuffer) =>
              fs.writeFileSync(uri, managedBuffer))
          } catch (err) {
            Logger.error(`Error writing to file: ${err}`)
            process.exitCode = 1
          }
        }
      } else {
        Logger.error('GLB generation unsuccessful')
        process.exitCode = 1
      }

      glbResult.bufferUris?.delete()
      glbResult.buffers?.delete()
    }

    const endTimeGlb = Date.now()
    executionTimeInMsGlb = endTimeGlb - startTimeGlb
  }

  // draco test
  if (outputGlbDraco) {
    const startTimeGlbDraco = Date.now()
    const glbDracoResults =
      convertor.toGltfs(
          aggregatedGeometry,
          true,
          true,
          `${fileNameNoExtension}_test_draco`)

    for (const glbDracoResult of glbDracoResults) {

      if (glbDracoResult.success) {

        if (glbDracoResult.buffers.size() !== glbDracoResult.bufferUris.size()) {
          Logger.error('Buffer size != Buffer URI size!\n')
          process.exitCode = 1
          return
        }

        for (let uriIndex = 0; uriIndex < glbDracoResult.bufferUris.size(); uriIndex++) {
          const uri = glbDracoResult.bufferUris.get(uriIndex)

          try {
            // A view of the native buffer, freed after the write — see
            // GeometryConvertor.withBufferView (conway#807).
            convertor.withBufferView(glbDracoResult.buffers, uriIndex, (managedBuffer) =>
              fs.writeFileSync(uri, managedBuffer))
          } catch (err) {
            Logger.error(`Error writing to file: ${err}`)
            process.exitCode = 1
          }
        }
      } else {
        console.error('GLB Draco generation unsuccessful')
        process.exitCode = 1
      }

      glbDracoResult.bufferUris?.delete()
      glbDracoResult.buffers?.delete()
    }

    const endTimeGlbDraco = Date.now()
    executionTimeInMsGlbDraco = endTimeGlbDraco - startTimeGlbDraco
  }

  if (outputGltf) {
    const startTimeGltf = Date.now()
    const gltfResults =
      convertor.toGltfs(
          aggregatedGeometry,
          false,
          false,
          `${fileNameNoExtension}`)

    for (const gltfResult of gltfResults) {

      if (gltfResult.success) {

        if (gltfResult.buffers.size() !== gltfResult.bufferUris.size()) {
          Logger.error('Buffer size !== Buffer URI size!\n')
          process.exitCode = 1
          return
        }

        for (let uriIndex = 0; uriIndex < gltfResult.bufferUris.size(); uriIndex++) {
          const uri = gltfResult.bufferUris.get(uriIndex)

          try {
            // A view of the native buffer, freed after the write — see
            // GeometryConvertor.withBufferView (conway#807).
            convertor.withBufferView(gltfResult.buffers, uriIndex, (managedBuffer) =>
              fs.writeFileSync(uri, managedBuffer))
          } catch (err) {
            Logger.error(`Error writing to file: ${err}`)
            process.exitCode = 1
          }
        }
      } else {
        Logger.error('GLTF generation unsuccessful')
        process.exitCode = 1
      }

      gltfResult.bufferUris?.delete()
      gltfResult.buffers?.delete()
    }

    const endTimeGltf = Date.now()
    executionTimeInMsGltf = endTimeGltf - startTimeGltf
  }

  if (outputGltfDraco) {
    const startTimeGltfDraco = Date.now()
    const gltfResultsDraco =
      convertor.toGltfs(
          aggregatedGeometry,
          false,
          true,
          `${fileNameNoExtension}_draco`)

    for (const gltfResultDraco of gltfResultsDraco) {

      if (gltfResultDraco.success) {

        if (gltfResultDraco.buffers.size() !== gltfResultDraco.bufferUris.size()) {
          Logger.error('Buffer size !== Buffer URI size!\n')
          process.exitCode = 1
          return
        }

        for (let uriIndex = 0; uriIndex < gltfResultDraco.bufferUris.size(); uriIndex++) {
          const uri = gltfResultDraco.bufferUris.get(uriIndex)

          try {
            // A view of the native buffer, freed after the write — see
            // GeometryConvertor.withBufferView (conway#807).
            convertor.withBufferView(gltfResultDraco.buffers, uriIndex, (managedBuffer) =>
              fs.writeFileSync(uri, managedBuffer))
          } catch (err) {
            Logger.error(`Error writing to file: ${err}`)
            process.exitCode = 1
          }
        }
      } else {
        Logger.error('Draco GLTF generation unsuccessful')
        process.exitCode = 1
      }

      gltfResultDraco.bufferUris?.delete()
      gltfResultDraco.buffers?.delete()
    }

    const endTimeGltfDraco = Date.now()
    executionTimeInMsGltfDraco = endTimeGltfDraco - startTimeGltfDraco
  }

  // clean up
  aggregatedGeometry.geometry.delete()
  aggregatedGeometry.materials.delete()

  Logger.info(`There were ${aggregatedGeometry.chunks.length} geometry chunks`)
  if (outputGlb)
    Logger.info(`GLB Generation took ${executionTimeInMsGlb} milliseconds to execute.`)

  if (outputGltf)
    Logger.info(`GLTF Generation took ${executionTimeInMsGltf} milliseconds to execute.`)

  if (outputGlbDraco)
    Logger.info(`GLB Draco Generation took ${executionTimeInMsGlbDraco} milliseconds to execute.`)

  if (outputGltfDraco)
    Logger.info(`GLTF Draco Generation took ${executionTimeInMsGltfDraco} milliseconds to execute.`)
}

/**
 * Function to extract PropertySets from an IfcStepModel
 *
 * @param model
 */
function propertyExtraction(model: IfcStepModel) {

  IfcPropertyExtraction.extractIFCProperties(model, true)
}

/** The extraction whose released-topology count the run checks. */
let releaseGate: IfcGeometryExtraction | undefined

/**
 * Set the run's exit code to RELEASED_TOPOLOGY_EXIT_CODE if anything read a
 * geometry's canonical topology after the walk released it (conway#818).
 * Called after the walk and again at the end of the run, after
 * serialization, where it also restores the code if a later failure set
 * `process.exitCode = 1` over it: both are failures, and this one is the
 * more specific.
 */
function failOnReleasedTopologyReads(): void {

  const violations = releaseGate?.releasedTopologyViolations ?? 0

  if ( violations === 0 ) {
    return
  }

  if ( process.exitCode !== RELEASED_TOPOLOGY_EXIT_CODE ) {
    Logger.error( `Released canonical topology was read ${violations} time(s) (conway#818)` )
  }

  process.exitCode = RELEASED_TOPOLOGY_EXIT_CODE
}

/**
 * Function to extract Geometry from an IfcStepModel
 *
 * @param model
 * @param limitCSGDepth
 * @param maxCSGDepth
 * @param onProgress Optional per-product progress callback (completed, total).
 * @return {IfcSceneBuilder | undefined} The scene or undefined on error.
 */
function geometryExtraction(
  model: IfcStepModel,
  limitCSGDepth: boolean = true,
  maxCSGDepth: number = 20,
  onProgress?: CountProgressCallback):
  IfcSceneBuilder | undefined {

  const conwayModel =
    new IfcGeometryExtraction(
      conwaywasm,
      model,
      limitCSGDepth,
      maxCSGDepth)

  // What this CLI does after the walk — the native GLB writer, statistics —
  // reads only the reified stream, so the canonical copy of each geometry
  // can go as its product finishes (conway#818).
  conwayModel.releaseCanonicalTopology = true

  // parse + extract data model + geometry data
  const startTime = Date.now()
  const [extractionResult, scene] =
    conwayModel.extractIFCGeometryData(onProgress)
  const endTime = Date.now()
  const executionTimeInMs = endTime - startTime

  // A wrong release threw inside the walk and was logged as an ordinary
  // extraction error; the counter is where it shows. Checked here and again
  // when the run ends (failOnReleasedTopologyReads), so the exit code says
  // so. The CLI's exit code is a signal, not a gate: visual-diff's export
  // records a non-zero exit and renders whatever GLBs were written. The
  // regression main's failed.csv row is the gate (conway#818).
  releaseGate = conwayModel
  failOnReleasedTopologyReads()

  const statistics = Logger.getStatistics(modelID)
  statistics?.setGeometryTime(executionTimeInMs)

  const ONE_KB = 1024
  const ONE_MB = ONE_KB * ONE_KB
   
  statistics?.setGeometryMemory(conwayModel.model.geometry.calculateGeometrySize() / (ONE_MB))

  // The wasm heap, which nothing else here can see: geometryMemory above is
  // the vertex+index payload only, and the JS-side heap/external figures do
  // not include emscripten's linear memory at all. Grow-only, so one reading
  // is the high-water mark. Measured through wasmHeapByteLength rather than
  // HEAPU8.length: the module's cached view can be a growth step behind the
  // real heap (#485), and a high-water figure that under-reports is worse
  // than none.
  const wasmModule = conwaywasm.wasmModule

  if (wasmModule !== void 0) {
    statistics?.setWasmHeapPeak(wasmHeapByteLength(wasmModule) / ONE_MB)
  }

  const ifcProjectName = conwayModel.getIfcProjectName()

  if (ifcProjectName !== null) {
    statistics?.setProjectName(ifcProjectName)
  }

  model.invalidate(true)

  if (extractionResult !== ExtractResult.COMPLETE) {
    console.error('Could not extract geometry, exiting...')
    process.exitCode = 1
    return void 0
  }

  return scene
}
