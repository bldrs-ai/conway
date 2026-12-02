import fs from 'fs'
import { createHash } from 'crypto'
import { describe, expect, test, beforeAll } from '@jest/globals'
import { ConwayGeometry } from '../../dependencies/conway-geom'
import { IfcGeometryExtraction } from '../ifc/ifc_geometry_extraction'
import IfcStepParser from '../ifc/ifc_step_parser'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import GeometryAggregator from './geometry_aggregator'
import GeometryConvertor, { modelChunkUri, writeGltfOutputs } from './geometry_convertor'
import {
  GLTF_EXPORT_FORMATS,
  GltfExportFormat,
  GltfExportResult,
  GltfExportTarget,
  exportGltf,
} from './gltf_export'
import { ProgressEvent, ProgressTracker } from './progress'
import { LoadLogAccumulator } from './progress_log'
import { ExtractResult } from './shared_constants'


/* eslint-disable no-magic-numbers -- percentages and chunk ceilings read best
   as literals. */

/**
 * Export progress (core/gltf_export.ts): the export reports through the same
 * ProgressTracker / LoadLogAccumulator mechanism as parse and geometry, and
 * reporting must not change a written byte.
 */

const conwayGeometry = new ConwayGeometry()

let extraction: IfcGeometryExtraction | undefined

const ALL_FORMATS: GltfExportFormat[] = [ 'glb', 'glbDraco', 'gltf', 'gltfDraco' ]

const TARGETS: GltfExportTarget[] = ALL_FORMATS.map( ( format ) => ( {
  format,
  fileUri: `out_${format}`,
  label: format,
} ) )

/**
 * A ceiling small enough that index.ifc's collections each overflow it, so
 * the export writes several chunks and the per-chunk ticks are exercised.
 */
const ONE_BYTE = 1

beforeAll( async () => {

  expect( await conwayGeometry.initialize() ).toBe( true )

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer( fs.readFileSync( 'data/index.ifc' ) )

  expect( parser.parseHeader( input )[1] ).toBe( ParseResult.COMPLETE )

  const [, model] = parser.parseDataToModel( input )

  expect( model ).toBeDefined()

  extraction = new IfcGeometryExtraction( conwayGeometry, model! )

  expect( extraction.extractIFCGeometryData()[0] ).toBe( ExtractResult.COMPLETE )
} )

/**
 * Run exportGltf into memory.
 *
 * @param maxGeometrySize The chunk ceiling.
 * @param progress Where progress goes.
 * @return The result, and a sha256 per written uri.
 */
function runExport(
    maxGeometrySize: number | undefined,
    progress?: ProgressTracker | ( ( event: ProgressEvent ) => void ) ):
    { result: GltfExportResult, files: Map< string, string > } {

  const files = new Map< string, string >()
  const errors: string[] = []

  const result = exportGltf( conwayGeometry, extraction!.scene, {
    maxGeometrySize,
    targets: TARGETS,
    write: ( uri, bytes ) => files.set( uri, createHash( 'sha256' ).update( bytes ).digest( 'hex' ) ),
    logError: ( message ) => errors.push( message ),
    progress,
  } )

  expect( errors ).toEqual( [] )
  expect( result.failures ).toBe( 0 )

  return { result, files }
}

/**
 * The same outputs written the way the CLIs did before exportGltf: the
 * aggregator and convertor called directly, with no progress anywhere.
 *
 * @param maxGeometrySize The chunk ceiling.
 * @return A sha256 per written uri.
 */
function directFiles( maxGeometrySize: number | undefined ): Map< string, string > {

  const aggregator = new GeometryAggregator( conwayGeometry, { maxGeometrySize } )

  aggregator.append( extraction!.scene )

  const aggregated = aggregator.aggregateNative()
  const convertor = new GeometryConvertor( conwayGeometry )
  const files = new Map< string, string >()

  try {
    for ( const target of TARGETS ) {
      const format = GLTF_EXPORT_FORMATS[ target.format ]

      expect( writeGltfOutputs(
          convertor.toGltfOutputs( aggregated, format.isGlb, format.draco, target.fileUri ),
          target.label,
          ( uri, bytes ) => files.set( uri, createHash( 'sha256' ).update( bytes ).digest( 'hex' ) ),
          () => void 0 ) ).toBe( 0 )
    }
  } finally {
    aggregated.geometry.delete()
    aggregated.materials.delete()
  }

  return files
}

/**
 * Group events by phase, checking each phase's events are contiguous.
 *
 * @param events The events in arrival order.
 * @return Phase → its events, in phase order.
 */
function byPhase( events: ProgressEvent[] ): Map< string, ProgressEvent[] > {

  const phases = new Map< string, ProgressEvent[] >()
  let previous: string | undefined

  for ( const event of events ) {
    if ( event.phase !== previous ) {
      // A phase that reappears after another began would split its line.
      expect( phases.has( event.phase ) ).toBe( false )
      phases.set( event.phase, [] )
      previous = event.phase
    }

    phases.get( event.phase )!.push( event )
  }

  return phases
}

describe( 'exportGltf progress', () => {

  test( 'emits each export stage in order, monotonic, ending at 100%', () => {

    const events: ProgressEvent[] = []

    // Interval 0: every tick is emitted, so the test sees all of them.
    const { result } = runExport( ONE_BYTE, new ProgressTracker( ( event ) => events.push( event ), 0 ) )

    expect( result.chunkCount ).toBeGreaterThan( 1 )

    const phases = byPhase( events )

    expect( Array.from( phases.keys() ) ).toEqual( [
      'exportAggregate', 'exportGlb', 'exportGlbDraco', 'exportGltf', 'exportGltfDraco',
    ] )

    for ( const [phase, phaseEvents] of phases ) {

      expect( phaseEvents[ 0 ].completed ).toBe( 0 )

      for ( let index = 1; index < phaseEvents.length; ++index ) {
        expect( phaseEvents[ index ].completed )
            .toBeGreaterThanOrEqual( phaseEvents[ index - 1 ].completed )
      }

      const last = phaseEvents[ phaseEvents.length - 1 ]

      expect( last.total ).toBeGreaterThan( 0 )
      expect( last.completed ).toBe( last.total )
      expect( last.unit ).toBe( phase === 'exportAggregate' ? 'meshes' : 'bytes' )
    }

    for ( let index = 1; index < events.length; ++index ) {
      expect( events[ index ].elapsedMs ).toBeGreaterThanOrEqual( events[ index - 1 ].elapsedMs )
    }
  } )

  test( 'ticks once per chunk within a format, by that chunk\'s geometry bytes', () => {

    const events: ProgressEvent[] = []
    const { result } = runExport( ONE_BYTE, new ProgressTracker( ( event ) => events.push( event ), 0 ) )
    const phases = byPhase( events )

    // Else the loop below checks nothing.
    expect( phases.size ).toBe( TARGETS.length + 1 )

    for ( const [phase, phaseEvents] of phases ) {
      if ( phase === 'exportAggregate' ) {
        continue
      }

      // begin, one per chunk, end.
      expect( phaseEvents.length ).toBe( result.chunkCount + 2 )

      const steps = phaseEvents.slice( 1, -1 ).map( ( event ) => event.completed )

      expect( new Set( steps ).size ).toBe( result.chunkCount )
      expect( steps[ steps.length - 1 ] ).toBe( phaseEvents[ 0 ].total )
    }
  } )

  test( 'renders as one load-log line per stage', () => {

    const log = new LoadLogAccumulator()

    runExport( void 0, ( event ) => {
      log.onProgress( event )
    } )
    log.closeCurrentStage()

    const labels = log.finishedLines().map( ( line ) => line.split( ':' )[ 0 ] )

    expect( labels ).toEqual( [
      'Aggregate', 'Export GLB', 'Export GLB Draco', 'Export glTF', 'Export glTF Draco',
    ] )
  } )

  test( 'writes the same bytes as the direct convertor path, chunked or not', () => {

    for ( const ceiling of [ ONE_BYTE, void 0 ] ) {
      const reported = runExport( ceiling, new ProgressTracker( () => void 0, 0 ) ).files
      const silent = runExport( ceiling ).files
      const direct = directFiles( ceiling )

      expect( reported.size ).toBeGreaterThan( 0 )
      expect( Array.from( reported ) ).toEqual( Array.from( direct ) )
      expect( Array.from( silent ) ).toEqual( Array.from( direct ) )
    }
  } )
} )

describe( 'exportGltf on a scene with no geometry', () => {

  test( 'closes Aggregate as a complete stage and writes nothing', () => {

    // Only walk() and isAllSpaces() are read by the aggregator.
    const empty = {
      isAllSpaces: () => false,
      walk: () => [][ Symbol.iterator ](),
    } as unknown as IfcGeometryExtraction[ 'scene' ]

    const events: ProgressEvent[] = []
    const log = new LoadLogAccumulator()
    const written: string[] = []

    const result = exportGltf( conwayGeometry, empty, {
      targets: TARGETS,
      write: ( uri ) => written.push( uri ),
      logError: () => void 0,
      progress: new ProgressTracker( ( event ) => {
        events.push( event )
        log.onProgress( event )
      }, 0 ),
    } )

    expect( result.geometryCount ).toBe( 0 )
    expect( written ).toEqual( [] )
    expect( events.map( ( event ) => event.phase ) )
        .toEqual( [ 'exportAggregate', 'exportAggregate' ] )
    expect( events[ 1 ] ).toMatchObject( { completed: 0, total: 0 } )
    // Complete, not the indeterminate `[...]` of a stage with no total.
    expect( log.currentLine() ).toMatch( /^Aggregate \[0%\.+100%\]/ )
    expect( log.closeCurrentStage() ).toMatch( /^Aggregate: / )
  } )
} )

describe( 'exportGltf chunk naming', () => {

  test( 'modelChunkUri renames the chunks and leaves every GLB byte alone', () => {

    const hashes = ( chunkUri?: typeof modelChunkUri ) => {
      const files: [string, string][] = []

      const result = exportGltf( conwayGeometry, extraction!.scene, {
        maxGeometrySize: ONE_BYTE,
        targets: [ { format: 'glbDraco', fileUri: 'm', label: 'GLB Draco', chunkUri } ],
        write: ( uri, bytes ) =>
          files.push( [ uri, createHash( 'sha256' ).update( bytes ).digest( 'hex' ) ] ),
        logError: () => void 0,
      } )

      expect( result.chunkCount ).toBeGreaterThan( 1 )

      return files
    }

    const indexed = hashes()
    const named = hashes( modelChunkUri )

    expect( named.map( ( [uri] ) => uri ) )
        .toEqual( named.map( ( _file, index ) => `${modelChunkUri( 'm', index )}.glb` ) )
    expect( named.map( ( [, hash] ) => hash ) ).toEqual( indexed.map( ( [, hash] ) => hash ) )
  } )
} )

describe( 'GeometryAggregator.append onAppended', () => {

  test( 'ticks once per geometry, counting up from 1', () => {

    const counts: number[] = []
    const aggregator = new GeometryAggregator( conwayGeometry, {} )

    aggregator.append( extraction!.scene, ( appended ) => counts.push( appended ) )

    const aggregated = aggregator.aggregateNative()

    try {
      expect( counts.length ).toBeGreaterThan( 0 )
      expect( counts ).toEqual( counts.map( ( _count, index ) => index + 1 ) )
      expect( aggregated.chunks.reduce( ( sum, chunk ) => sum + chunk.geometryBytes, 0 ) )
          .toBeGreaterThan( 0 )
    } finally {
      aggregated.geometry.delete()
      aggregated.materials.delete()
    }
  } )
} )
