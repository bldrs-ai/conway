import { exit } from 'process'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import EntityTypesAP214 from './AP214E3_2010_gen/entity_types_ap214.gen'
import { ap214TypeByName, ap214TypeName } from './ap214_tessellated_types'
import yargs from 'yargs/yargs'
import fs from 'fs'
import StepEntityBase from '../step/step_entity_base'
import AP214StepModel from './ap214_step_model'
import AP214StepParser from './ap214_step_parser'
import { AP214SceneBuilder } from './ap214_scene_builder'
import { ConwayGeometry } from '../../dependencies/conway-geom'
import { maxChunkBytes } from '../core/geometry_aggregator'
import { exportGltf } from '../core/gltf_export'
import { CliGltfFlags, addGltfExportOptions, cliGltfTargets, gltfExportFlags } from '../cli/cli_gltf_targets'
import { ProgressTracker } from '../core/progress'
import { CliProgressRenderer } from '../cli/cli_progress_renderer'
import { wasmHeapByteLength } from '../core/wasm_heap'
import { AP214GeometryExtraction } from './ap214_geometry_extraction'
import { ExtractResult } from '../core/shared_constants'
import Environment from '../utilities/environment'
import Logger from '../logging/logger'
import path from 'path'
import { parseFileHeader } from '../loaders/loading_utilities'
import Memory from '../memory/memory'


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

    await doWork()
  } catch (error) {
    console.error('An error occurred:', error)
    // Same as ifc_command_line_main.ts's catch (#713): without this an
    // uncaught throw exits 0, and a caller can't tell it from a success.
    // scripts/visual_diff_report.cjs relies on it to flag an export that
    // threw after writing its GLBs (#795).
    process.exitCode = 1
  }
}

/**
 * Actual execution function.
 */
async function doWork() {
  const allTimeStart = Date.now()
  const SKIP_PARAMS = 2
  
  await yargs(process.argv.slice(SKIP_PARAMS))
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
        describe: 'Output geometry: <model>.glb, Draco-compressed (see --draco, --gltf, --glb)',
        type: 'boolean',
        alias: 'g',
      })
      addGltfExportOptions(yargs2)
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
      yargs2.option('maxchunk', {
        describe: 'Maximum chunk size in megabytes (note, this is the allocation size, not the output size)',
        type: 'number',
        alias: 'm',
        default: 128,
      })
      yargs2.option('strict', {
        describe: 'Makes parser/reference errors on nullable fields return null instead of an error',
        type: 'boolean',
        alias: 's',
        default: false,
      })
      yargs2.positional('filename', { describe: 'AP214 STEP-File Paths', type: 'string' })
    }, (argv) => {
      const ap214File = argv['filename'] as string

      let indexAP214Buffer: Buffer | undefined

      const expressIDs = (argv['express_ids'] as number[] | undefined)
      const types = (argv['types'] as string[] | undefined)?.map((value) => {
        return ap214TypeByName(value)
      }).filter((value) => value !== void 0)
      const fields = (argv['fields'] as string[] | undefined) ??
            ['expressID', 'type', 'localID']
      const geometry = (argv['geometry'] as boolean | undefined)
      const strict = (argv['strict'] as boolean | undefined) ?? false
      const noOutput = (argv['nooutput'] as boolean | undefined)
      const limitCSG = !(argv['limitcsg'] as boolean | undefined)
      const maxCSGDepth = (argv['csgdepth'] as number | undefined)
      let maxGeometrySize: number
      let exportFlags: CliGltfFlags

      // Before the parse, like --maxchunk: a removed flag fails at once.
      try {
        exportFlags = gltfExportFlags(argv)
      } catch (error) {
        Logger.error(`${(error as Error).message}`)
        process.exitCode = 1
        return
      }

      // Checked before the parse, so a bad --maxchunk fails at once rather
      // than after the whole geometry pass.
      try {
        maxGeometrySize =
          maxChunkBytes(argv['maxchunk'] as number)
      } catch (error) {
        Logger.error(`${(error as Error).message}`)
        process.exitCode = 1
        return
      }

      try {
        indexAP214Buffer = fs.readFileSync(ap214File)
      } catch {
        console.log(
          'Error: couldn\'t read file, check that it is accessible at the specified path.')
        exit(1)
      }

      if (indexAP214Buffer === void 0) {
        console.log(
          'Error: couldn\'t read file, check that it is accessible at the specified path.')
        exit(1)
      }

      // create a statistics object
      Logger.createStatistics(modelID)

      const parser = AP214StepParser.Instance
      const bufferInput = new ParsingBuffer(indexAP214Buffer)
      const headerDataTimeStart = Date.now()
      const [stepHeader, result0] = parser.parseHeader(bufferInput)
      const headerDataTimeEnd = Date.now()

      switch (result0) {
      case ParseResult.COMPLETE:

        break

      case ParseResult.INCOMPLETE:

        console.log('Parse incomplete but no errors')
        break

      case ParseResult.INVALID_STEP:

        console.log('Error: Invalid STEP detected in parse, but no syntax error detected')
        break

      case ParseResult.MISSING_TYPE:

        console.log('Error: missing STEP type, but no syntax error detected')
        break

      case ParseResult.SYNTAX_ERROR:

        console.log(`Error: Syntax error detected on line ${bufferInput.lineCount}`)
        break

      default:
      }

      const parseDataTimeStart = Date.now()
      const model: AP214StepModel | undefined =
            parser.parseDataToModel(bufferInput)[1]
      const parseDataTimeEnd = Date.now()

      if (model === void 0) {
        process.exitCode = 1
        return
      }

      model.nullOnErrors = !strict

      if (geometry) {

        console.log(`Data parse time ${parseDataTimeEnd - parseDataTimeStart} ms`)

        const fileName =
          path.join(
              path.dirname( ap214File ),
              path.basename( ap214File, path.extname( ap214File ) ) )

        const result = geometryExtraction(model, limitCSG, maxCSGDepth)

        if (result !== void 0) {
          const scene = result


          if (noOutput === undefined || !noOutput) {
            serializeGeometry(scene, fileName, maxGeometrySize, exportFlags)
          } 
        }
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
               model) as StepEntityBase<EntityTypesAP214>[] |
              IterableIterator<StepEntityBase<EntityTypesAP214>>

              for (const element of elements) {
                const elementTypeID = ap214TypeName(element.type)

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
                    } catch {
                      result = 'err'
                    }

                    return `${previous}${(currentIndex === 0) ? '|' : ''}${result}|`
                  }, ''))

                ++rowCount
              }

        console.log('\n')  
        Logger.info(`Row Count: ${rowCount}`)
        Logger.info(`Header parse time ${headerDataTimeEnd - headerDataTimeStart} ms`)
        Logger.info(`Data parse time ${parseDataTimeEnd - parseDataTimeStart} ms`)   
      }

      const allTimeEnd = Date.now()

      const allTime = allTimeEnd - allTimeStart

      const statistics = Logger.getStatistics(modelID)

      if (statistics !== void 0) {
        const dataParseTime = parseDataTimeEnd - parseDataTimeStart

        statistics.setLoadStatus('OK')
        statistics.setWriter('ap214-cli')
        statistics.setParseTime(dataParseTime)
        statistics.setTotalTime(allTime)

        let FILE_NAME = stepHeader.headers.get('FILE_NAME')

        if (FILE_NAME !== void 0) {
          // strip start / end parenthesis
          FILE_NAME = FILE_NAME.substring(1, FILE_NAME.length - 1)
        }
        const version = stepHeader.headers.get('FILE_SCHEMA')

        if (version !== void 0) {
          statistics.setVersion(version)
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

      Logger.displayLogs()
      Logger.printStatistics(modelID)
   
    })
    .help().argv
}


/**
 * Write one export buffer. `bytes` views wasm memory and is only valid during
 * the call (see writeGltfOutputs).
 *
 * @param uri The file to write.
 * @param bytes The buffer's bytes.
 */
function writeOutputFile(uri: string, bytes: Uint8Array): void {
  try {
    fs.writeFileSync(uri, bytes)
  } catch (error) {
    // A write that fails partway (ENOSPC) leaves a truncated file a later
    // reader globbing for outputs would take for a real one.
    fs.rmSync(uri, { force: true })
    throw error
  }
}

/**
 * Log one export failure.
 *
 * @param message The failure message.
 */
function logOutputError(message: string): void {
  Logger.error(message)
}

/**
 * Serialize the geometry.
 *
 * A failure here logs and sets `process.exitCode = 1` rather than throwing:
 * what was already written stays usable, but the exit status still says the
 * run failed, so a caller such as scripts/visual_diff_report.cjs doesn't take
 * it for a clean export. A failed generation or file write carries on with
 * the other outputs. Buffers are written from zero-copy views of the native
 * output, one chunk at a time (GeometryConvertor.toGltfOutputs, conway#833),
 * through the shared exportGltf the IFC CLI uses too.
 *
 * This CLI has no load progress display, so the export brings its own: the
 * same renderer and line format as the IFC CLI's, on stderr, from the
 * aggregate stage to a Total line that covers the export alone.
 *
 * @param scene The scene to serialize
 * @param fileNameNoExtension The file name of the AP214 file sans extension.
 * @param maxGeometrySize The max geometry size per segment.
 * @param flags Which outputs to write (cli/cli_gltf_targets.ts).
 */
function serializeGeometry(
    scene: AP214SceneBuilder,
    fileNameNoExtension: string,
    maxGeometrySize: number,
    flags: CliGltfFlags ) {

  const targets = cliGltfTargets(fileNameNoExtension, flags)

  if (targets.length === 0) {
    Logger.warning('--no-glb without --gltf: no output requested')
    return
  }

  const progressRenderer = new CliProgressRenderer()
  const tracker = new ProgressTracker(progressRenderer.onProgress)
  const exportStart = Date.now()

  const result = exportGltf(conwaywasm, scene, {
    maxGeometrySize: maxGeometrySize,
    targets: targets,
    write: writeOutputFile,
    logError: logOutputError,
    progress: tracker,
  })

  progressRenderer.done(Date.now() - exportStart, Memory.usedHeapMb())

  if (result.geometryCount === 0) {
    Logger.warning('No Geometry Found')
    return
  }

  if (result.failures > 0) {
    process.exitCode = 1
  }

  Logger.info(`There were ${result.chunkCount} geometry chunks`)

  targets.forEach((target, index) => {
    Logger.info(`${target.label} Generation took ${result.targetMs[index]} milliseconds to execute.`)
  })
}


/**
 * Function to extract Geometry from an IfcStepModel
 *
 * @param model
 * @param limitCSGDepth
 * @param maxCSGDepth
 * @return {AP214SceneBuilder | undefined} The scene or undefined on error.
 */
function geometryExtraction(
  model: AP214StepModel,
  limitCSGDepth: boolean = true,
  maxCSGDepth: number = 20 ):
  AP214SceneBuilder | undefined {

  const conwayModel = new AP214GeometryExtraction(
    conwaywasm,
    model,
    limitCSGDepth,
    maxCSGDepth)

  // parse + extract data model + geometry data
  const startTime = Date.now()

  // parse + extract data model + geometry data
  const [extractionResult, scene] =
    conwayModel.extractAP214GeometryData(true)

  const endTime = Date.now()
  const executionTimeInMs = endTime - startTime

  const statistics = Logger.getStatistics(modelID)
  statistics?.setGeometryTime(executionTimeInMs)

  const ONE_KB = 1024
  const ONE_MB = ONE_KB * ONE_KB

  // Recorded on the statistics rather than logged on its own line, so the one
  // spelling of this number reaches the benchmark's `peakWasmHeapMb` column
  // through the same load-status line as every other measurement (#552).
  // Measured through wasmHeapByteLength rather than HEAPU8.length: the
  // module's cached view can be a growth step behind the real heap (#485), and
  // a high-water figure that under-reports is worse than none.
  const wasmModule = conwaywasm.wasmModule

  if (wasmModule !== void 0) {
    statistics?.setWasmHeapPeak(wasmHeapByteLength(wasmModule) / ONE_MB)
  }

  statistics?.setGeometryMemory(conwayModel.model.geometry.calculateGeometrySize() / (ONE_MB))

  // Deflection-floor coverage (conway#564 §5). Recorded on the statistics for
  // the same reason the wasm heap peak is: one spelling of the number, on the
  // load-status line, rather than a log line of its own.
  statistics?.setRepresentationExtentCoverage(
      conwayModel.extentMeasuredFaceCount,
      conwayModel.extentMissingFaceCount,
      conwayModel.extentDegenerateFaceCount)

  model.invalidate( true )

  if (extractionResult !== ExtractResult.COMPLETE) {
    console.error('Could not extract geometry, exiting...')
    process.exitCode = 1
    return void 0
  }

  return scene
}

