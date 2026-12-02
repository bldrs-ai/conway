import fs from 'fs'
import { describe, expect, test, beforeAll, afterAll } from '@jest/globals'
import { ConwayGeometry, GltfOutput } from '../../dependencies/conway-geom'
import { IfcGeometryExtraction } from '../ifc/ifc_geometry_extraction'
import IfcStepParser from '../ifc/ifc_step_parser'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import GeometryAggregator, { AggregatedNativeGeometry, maxChunkBytes } from './geometry_aggregator'
import GeometryConvertor, { writeGltfOutputs } from './geometry_convertor'
import { ExtractResult } from './shared_constants'
import { WasmHeapModule, wasmHeapByteLength } from './wasm_heap'


/* eslint-disable no-magic-numbers -- byte counts and megabyte figures read
   best as the literals the issue quotes. */

/**
 * GLB / glTF export reads its buffers through zero-copy views
 * (bldrs-ai/conway#833).
 *
 * The old path, toGltfs + `buffers.get(i)`, copied each buffer three times
 * on its way to JS: once when embind read the value_object's `buffers` field,
 * and twice in register_vector's `get`. On D3D224 exported as one ~1.34 GB
 * GLB those copies threw std::bad_alloc in the 4 GB wasm heap, so no plain GLB was
 * written. Jest cannot afford a geometry that large, so these tests pin the
 * mechanism on index.ifc instead — the bytes come from a view of wasm memory,
 * not a buffer of their own, and they are the same bytes the copying path
 * writes — and the full-size check is the manual D3D224 run recorded on the
 * PR.
 *
 * The same issue's other half: `--maxchunk 2048` computed `2048 << 20`, which
 * is -2147483648 in 32-bit arithmetic, so every geometry became its own chunk.
 */

const conwayGeometry = new ConwayGeometry()

let aggregated: AggregatedNativeGeometry | undefined
let extraction: IfcGeometryExtraction | undefined

beforeAll( async () => {

  expect( await conwayGeometry.initialize() ).toBe( true )

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer( fs.readFileSync( 'data/index.ifc' ) )

  expect( parser.parseHeader( input )[1] ).toBe( ParseResult.COMPLETE )

  const [, model] = parser.parseDataToModel( input )

  expect( model ).toBeDefined()

  extraction = new IfcGeometryExtraction( conwayGeometry, model! )

  expect( extraction.extractIFCGeometryData()[0] ).toBe( ExtractResult.COMPLETE )

  const aggregator =
    new GeometryAggregator( conwayGeometry, { maxGeometrySize: maxChunkBytes( 1024 ) } )

  aggregator.append( extraction.scene )
  aggregated = aggregator.aggregateNative()

  expect( aggregated.geometry.size() ).toBeGreaterThan( 0 )
} )

afterAll( () => {
  aggregated?.geometry.delete()
  aggregated?.materials.delete()
} )

/**
 * The wasm module, as wasm_heap's helpers see it.
 *
 * @return The module.
 */
function heapModule(): WasmHeapModule {
  return conwayGeometry.wasmModule as unknown as WasmHeapModule
}

/**
 * Every buffer of every chunk the old, copying path writes.
 *
 * @param isGlb GLB rather than .gltf + .bin.
 * @param draco Draco-compress.
 * @param uri Base file name.
 * @return uri → bytes, in write order.
 */
function copyPathFiles( isGlb: boolean, draco: boolean, uri: string ): [string, Uint8Array][] {

  const convertor = new GeometryConvertor( conwayGeometry )
  const files: [string, Uint8Array][] = []
  const getUint8Array = ( conwayGeometry.wasmModule as unknown as {
    getUint8Array( buffer: unknown ): Uint8Array
  } ).getUint8Array

  for ( const result of convertor.toGltfs( aggregated!, isGlb, draco, uri ) ) {

    expect( result.success ).toBe( true )

    for ( let index = 0; index < result.buffers!.size(); ++index ) {
      const buffer = result.buffers!.get( index )

      files.push( [ result.bufferUris!.get( index ), getUint8Array( buffer ).slice() ] )
      buffer.delete()
    }

    result.buffers?.delete()
    result.bufferUris?.delete()
  }

  return files
}

/**
 * Every buffer of every chunk the zero-copy path writes, checking each one is
 * a view of wasm memory as it is written.
 *
 * @param isGlb GLB rather than .gltf + .bin.
 * @param draco Draco-compress.
 * @param uri Base file name.
 * @return uri → bytes, in write order.
 */
function zeroCopyFiles( isGlb: boolean, draco: boolean, uri: string ): [string, Uint8Array][] {

  const convertor = new GeometryConvertor( conwayGeometry )
  const files: [string, Uint8Array][] = []
  const errors: string[] = []

  const failures = writeGltfOutputs(
      convertor.toGltfOutputs( aggregated!, isGlb, draco, uri ),
      'test',
      ( fileUri, bytes ) => {
        // A view, not a copy: its buffer is the whole wasm memory. A copy
        // would sit in an ArrayBuffer exactly its own size.
        expect( bytes.buffer ).toBe( heapModule().HEAPU8.buffer )
        expect( bytes.buffer.byteLength ).toBe( wasmHeapByteLength( heapModule() ) )
        expect( bytes.buffer.byteLength ).toBeGreaterThan( bytes.byteLength )
        files.push( [ fileUri, bytes.slice() ] )
      },
      ( message ) => errors.push( message ) )

  expect( errors ).toEqual( [] )
  expect( failures ).toBe( 0 )

  return files
}

describe( 'GeometryConvertor.toGltfOutputs (conway#833)', () => {

  test.each( [
    [ 'GLB', true, false ],
    [ 'Draco GLB', true, true ],
    [ 'glTF', false, false ],
    [ 'Draco glTF', false, true ],
  ] )( '%s: same files, byte for byte, as the copying path', ( _label, isGlb, draco ) => {

    const copied = copyPathFiles( isGlb, draco, 'conway-833' )
    const viewed = zeroCopyFiles( isGlb, draco, 'conway-833' )

    expect( viewed.length ).toBeGreaterThan( 0 )
    expect( viewed.map( ( [ uri ] ) => uri ) ).toEqual( copied.map( ( [ uri ] ) => uri ) )

    for ( let index = 0; index < viewed.length; ++index ) {
      expect( viewed[index][1].byteLength ).toBeGreaterThan( 0 )
      expect( Buffer.from( viewed[index][1] ).equals( Buffer.from( copied[index][1] ) ) )
          .toBe( true )
    }
  } )

  test( 'bytes(i) views the same native storage on every call', () => {

    const convertor = new GeometryConvertor( conwayGeometry )
    const [ output ] = Array.from( convertor.toGltfOutputs( aggregated!, true, false, 'x' ) )

    try {
      expect( output.success() ).toBe( true )
      expect( output.size() ).toBe( 1 )

      const first = output.bytes( 0 )
      const second = output.bytes( 0 )

      expect( first.byteLength ).toBe( output.byteLength( 0 ) )
      expect( second.byteOffset ).toBe( first.byteOffset )
      // GLB magic, read straight off the native buffer.
      expect( Buffer.from( first.subarray( 0, 4 ) ).toString( 'latin1' ) ).toBe( 'glTF' )
      // Out of range throws a RangeError: an empty view would be written as
      // an empty file without an error.
      expect( () => output.bytes( 1 ) ).toThrow( RangeError )
      expect( () => output.byteLength( 1 ) ).toThrow( RangeError )
      expect( () => output.uri( 1 ) ).toThrow( RangeError )
    } finally {
      output.delete()
    }
  } )
} )

/**
 * A fake output that records its lifecycle into `log`.
 *
 * @param name Names it in the log.
 * @param log Shared event log.
 * @param buffers Its buffers' contents; undefined for an unsuccessful chunk.
 * @return The fake.
 */
function fakeOutput(
    name: string,
    log: string[],
    buffers?: number[][],
    calls?: string[],
    viewOverride?: ( index: number ) => Uint8Array ): GltfOutput {
  return {
    success: () => buffers !== void 0,
    size: () => buffers?.length ?? 0,
    uri: ( index: number ) => {
      calls?.push( `uri ${index}` )
      return `${name}.${index}`
    },
    byteLength: ( index: number ) => {
      calls?.push( `byteLength ${index}` )
      return buffers![index].length
    },
    bytes: ( index: number ) => {
      calls?.push( `bytes ${index}` )
      return viewOverride?.( index ) ?? new Uint8Array( buffers![index] )
    },
    delete: () => {
      log.push( `delete ${name}` )
    },
  } as unknown as GltfOutput
}

describe( 'writeGltfOutputs', () => {

  test( 'writes every buffer and deletes each output before the next is made', () => {

    const log: string[] = []

    /**
     * @yields Two outputs, logging when each is made.
     */
    function* outputs(): IterableIterator< GltfOutput > {
      log.push( 'make a' )
      yield fakeOutput( 'a', log, [ [ 1, 2 ], [ 3 ] ] )
      log.push( 'make b' )
      yield fakeOutput( 'b', log, [ [ 4 ] ] )
    }

    const failures = writeGltfOutputs(
        outputs(),
        'GLB',
        ( uri, bytes ) => log.push( `write ${uri} ${Array.from( bytes )}` ),
        ( message ) => log.push( `error ${message}` ) )

    expect( failures ).toBe( 0 )
    expect( log ).toEqual( [
      'make a', 'write a.0 1,2', 'write a.1 3', 'delete a',
      'make b', 'write b.0 4', 'delete b',
    ] )
  } )

  test( 'counts an unsuccessful chunk and a failed write, and still deletes and carries on', () => {

    const log: string[] = []
    const errors: string[] = []

    const failures = writeGltfOutputs(
        [
          fakeOutput( 'bad', log ),
          fakeOutput( 'full', log, [ [ 1 ], [ 2 ] ] ),
        ],
        'GLB Draco',
        ( uri ) => {
          if ( uri === 'full.0' ) {
            throw new Error( 'disk full' )
          }
          log.push( `write ${uri}` )
        },
        ( message ) => errors.push( message ) )

    expect( failures ).toBe( 2 )
    expect( errors ).toEqual( [
      'GLB Draco generation unsuccessful',
      'Error writing to file: Error: disk full',
    ] )
    expect( log ).toEqual( [ 'delete bad', 'write full.1', 'delete full' ] )
  } )
} )

describe( 'writeGltfOutputs onChunkDone (export progress)', () => {

  test( 'reports each chunk once it is written and deleted, a failed one too', () => {

    const log: string[] = []

    const failures = writeGltfOutputs(
        [
          fakeOutput( 'a', log, [ [ 1 ] ] ),
          fakeOutput( 'bad', log ),
          fakeOutput( 'c', log, [ [ 2 ], [ 3 ] ] ),
        ],
        'GLB',
        ( uri ) => log.push( `write ${uri}` ),
        () => void 0,
        ( chunkIndex ) => log.push( `done ${chunkIndex}` ) )

    expect( failures ).toBe( 1 )
    expect( log ).toEqual( [
      'write a.0', 'delete a', 'done 0',
      'delete bad', 'done 1',
      'write c.0', 'write c.1', 'delete c', 'done 2',
    ] )
  } )

  test( 'does not report a chunk whose handling threw out of the loop', () => {

    const log: string[] = []

    expect( () => writeGltfOutputs(
        [ fakeOutput( 'a', log, [ [ 1 ] ] ) ],
        'GLB',
        () => {
          throw new Error( 'EACCES' )
        },
        () => {
          throw new Error( 'logger down' )
        },
        ( chunkIndex ) => log.push( `done ${chunkIndex}` ) ) ).toThrow( 'logger down' )

    expect( log ).toEqual( [ 'delete a' ] )
  } )
} )

describe( 'writeGltfOutputs lifetime contract (conway-geom#227 review)', () => {

  test( 'deletes the output when an error escapes the loop', () => {

    // A write that throws is caught per buffer (next test), so what the
    // `finally` guards is an error that escapes: here, the logger throwing.
    const log: string[] = []

    expect( () => writeGltfOutputs(
        [ fakeOutput( 'a', log, [ [ 1 ] ] ) ],
        'GLB',
        () => {
          throw new Error( 'EACCES' )
        },
        () => {
          throw new Error( 'logger down' )
        } ) ).toThrow( 'logger down' )

    expect( log ).toEqual( [ 'delete a' ] )
  } )

  test( 'deletes the output when the write throws', () => {

    const log: string[] = []
    const errors: string[] = []

    const failures = writeGltfOutputs(
        [ fakeOutput( 'a', log, [ [ 1 ] ] ) ],
        'GLB',
        () => {
          throw new Error( 'EACCES' )
        },
        ( message ) => errors.push( message ) )

    expect( failures ).toBe( 1 )
    expect( errors ).toEqual( [ 'Error writing to file: Error: EACCES' ] )
    expect( log ).toEqual( [ 'delete a' ] )
  } )

  test( 'reads the length and the uri (which can grow memory) before the view', () => {

    const calls: string[] = []

    writeGltfOutputs(
        [ fakeOutput( 'a', [], [ [ 1 ], [ 2, 3 ] ], calls ) ],
        'GLB',
        ( uri ) => calls.push( `write ${uri}` ),
        () => {} )

    expect( calls ).toEqual( [
      'byteLength 0', 'uri 0', 'bytes 0', 'write a.0',
      'byteLength 1', 'uri 1', 'bytes 1', 'write a.1',
    ] )
  } )

  test( 'refuses a view shorter than byteLength (a detached view) instead of writing it', () => {

    const log: string[] = []
    const errors: string[] = []
    const written: string[] = []

    const failures = writeGltfOutputs(
        // A detached ArrayBuffer's views read as length 0.
        [ fakeOutput( 'a', log, [ [ 1, 2, 3 ] ], void 0, () => new Uint8Array( 0 ) ) ],
        'GLB',
        ( uri ) => written.push( uri ),
        ( message ) => errors.push( message ) )

    expect( failures ).toBe( 1 )
    expect( written ).toEqual( [] )
    expect( errors ).toEqual( [
      'Error writing to file: Error: a.0: view of 0 bytes, expected 3',
    ] )
    expect( log ).toEqual( [ 'delete a' ] )
  } )
} )

describe( 'maxChunkBytes (conway#833)', () => {

  test( 'is megabytes times 2^20, past the 32-bit range a shift wraps in', () => {
    expect( maxChunkBytes( 1024 ) ).toBe( 1024 << 20 )
    expect( maxChunkBytes( 2048 ) ).toBe( 2 ** 31 )
    expect( maxChunkBytes( 4096 ) ).toBe( 2 ** 32 )
    expect( maxChunkBytes( 0.5 ) ).toBe( 2 ** 19 )
  } )

  test( 'rejects a ceiling that is not a finite positive number', () => {
    for ( const bad of [ 0, -1, NaN, Infinity ] ) {
      expect( () => maxChunkBytes( bad ) ).toThrow( RangeError )
    }
  } )

  test( '2048 and 4096 MB keep index.ifc in one chunk, where the old shift split every geometry', () => {

    const chunkCount = ( maxGeometrySize: number ) => {
      const aggregator = new GeometryAggregator( conwayGeometry, { maxGeometrySize } )

      aggregator.append( extraction!.scene )

      const result = aggregator.aggregateNative()
      const count = result.chunks.length
      const geometries = result.geometry.size()

      result.geometry.delete()
      result.materials.delete()

      return { count, geometries }
    }

    const fixed = chunkCount( maxChunkBytes( 2048 ) )
    const shifted = chunkCount( 2048 << 20 )

    expect( fixed.count ).toBe( 1 )
    // 2^32, which the old shift made 0: one chunk, so nothing on the path
    // coerces the ceiling to uint32.
    expect( chunkCount( maxChunkBytes( 4096 ) ).count ).toBe( 1 )
    expect( shifted.geometries ).toBeGreaterThan( 1 )
    expect( shifted.count ).toBe( shifted.geometries )
  } )
} )
