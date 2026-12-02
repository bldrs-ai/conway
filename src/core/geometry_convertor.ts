import {
  ConwayGeometry,
  GeometryObject,
  GltfOutput,
  ResultsGltf,
} from '../../dependencies/conway-geom'
import { AggregatedNativeGeometry } from './geometry_aggregator'
import { NativeVectorGeometryCollection, NativeVectorMaterial } from './native_types'


/**
 * Names one chunk's output: the base uri the writer is handed for chunk
 * `chunkIndex` of `chunkCount`. The writer appends the extension (`.glb`, or
 * `.gltf` and `.bin`).
 */
export type ChunkUriScheme =
  ( fileUri: string, chunkIndex: number, chunkCount: number ) => string

/**
 * The original scheme: every chunk, the first included, gets its index,
 * zero-padded to the width of the chunk count (`model0`, or `model00` ...
 * `model11` for twelve chunks). Kept as toGltfOutputs's default so a caller
 * that names nothing writes the names it always has.
 *
 * @param fileUri The base uri.
 * @param chunkIndex The chunk's index.
 * @param chunkCount How many chunks there are.
 * @return The chunk's base uri.
 */
export function indexedChunkUri(
    fileUri: string, chunkIndex: number, chunkCount: number ): string {

  return `${fileUri}${chunkIndex.toString().padStart( chunkCount.toString().length, '0' )}`
}

/**
 * The CLIs' scheme (one file per model): the first chunk takes the model's
 * own name, and each further chunk adds `_<index>`, unpadded — `model`,
 * `model_1`, `model_2`, ... A single-chunk export, the usual case, is just
 * `model.glb`.
 *
 * Unpadded so a name does not change when the chunk count crosses a power of
 * ten; a consumer that needs chunk order reads the suffix as a number. The
 * scheme cannot tell `foo_1.ifc`'s only chunk from `foo.ifc`'s second, which
 * matters only if both models are exported into one directory.
 *
 * @param fileUri The base uri.
 * @param chunkIndex The chunk's index.
 * @return The chunk's base uri.
 */
export function modelChunkUri( fileUri: string, chunkIndex: number ): string {

  return chunkIndex === 0 ? fileUri : `${fileUri}_${chunkIndex}`
}

/**
 * Converts geometry using the native wasm module.
 */
export default class GeometryConvertor {

  /**
   * Construct this given a wasm module.
   *
   * @param wasmModule The wasm module.
   */
   
  constructor( private readonly wasmModule: ConwayGeometry ) {}

  /**
   * @param geometry - GeometryObject to convert to OBJ
   * @return {string} - Obj string or blank string
   */
  toObj(
      geometry: GeometryObject ): string {
    if (this.wasmModule !== void 0) {
      return this.wasmModule.toObj(geometry)
    }

    return ''
  }

  /**
   * Convert chunked geometry to one or more GLTF/GLBs
   *
   * @param geometry - GeometryObject to convert to GLTF / GLB
   * @param isGlb boolean - Should the output be a single GLB file?
   * @param outputDraco boolean - Should the output be Draco compressed?
   * @param fileUri string - base filenames for GLTF / GLB files
   * @yields {ResultsGltf} - Structure containing GLTF / GLB filenames + data vectors
   * corresponding to each chunk.
   */
  public* toGltfs(
      geometry: AggregatedNativeGeometry,
      isGlb: boolean,
      outputDraco: boolean,
      fileUri: string ): IterableIterator< ResultsGltf > {

    if (this.wasmModule !== void 0) {

      const geometryVector  = geometry.geometry
      const materialsVector = geometry.materials

      let currentChunkIndex = 0

      const chunkDigits = geometry.chunks.length.toString().length

      for ( const chunk of geometry.chunks ) {

        const chunkUri =
          geometry.chunks.length > 0 ?
          `${fileUri}${currentChunkIndex.toString().padStart( chunkDigits, '0' )}` :
          fileUri

        yield this.toGltf(
            geometryVector,
            materialsVector,
            isGlb,
            outputDraco,
            chunkUri,
            chunk.offset,
            chunk.count )

        ++currentChunkIndex
      }
    }
  }

  /**
   * Convert chunked geometry to one glTF / GLB per chunk, each result held
   * natively and read through zero-copy views (bldrs-ai/conway#833).
   *
   * Prefer this to toGltfs for writing files: toGltfs's `ResultsGltf.buffers`
   * is copied when it is read, and its `get` copies the buffer twice more; on
   * a single ~1.34 GB GLB those copies ran the 4 GB wasm heap out
   * (std::bad_alloc).
   *
   * Each yielded output must be deleted by the caller, and should be before
   * the next is requested, so only one chunk's output is resident at a time;
   * writeGltfOutputs does both.
   *
   * @param geometry - The aggregated, chunked geometry.
   * @param isGlb - Write a single GLB per chunk rather than a .gltf + .bin.
   * @param outputDraco - Draco-compress the meshes.
   * @param fileUri - Base file name; chunkUri derives each chunk's from it.
   * @param chunkUri - Names each chunk; defaults to toGltfs's rule
   * ({@link indexedChunkUri}). For a GLB the name only reaches the returned
   * uri, never the bytes; a .gltf's JSON names its .bin by it.
   * @yields {GltfOutput} One owned native output per chunk.
   */
  public* toGltfOutputs(
      geometry: AggregatedNativeGeometry,
      isGlb: boolean,
      outputDraco: boolean,
      fileUri: string,
      chunkUri: ChunkUriScheme = indexedChunkUri ): IterableIterator< GltfOutput > {

    if ( this.wasmModule === void 0 ) {
      return
    }

    const chunkCount = geometry.chunks.length

    let currentChunkIndex = 0

    for ( const chunk of geometry.chunks ) {

      yield this.wasmModule.toGltfOutput(
          geometry.geometry,
          geometry.materials,
          isGlb,
          outputDraco,
          chunkUri( fileUri, currentChunkIndex, chunkCount ),
          chunk.offset,
          chunk.count )

      ++currentChunkIndex
    }
  }

  /**
   * Convert geometry to a GLTF/GLB
   *
   * @param geometry - GeometryObject to convert to GLTF / GLB
   * @param materials
   * @param isGlb boolean - Should the output be a single GLB file?
   * @param outputDraco boolean - Should the output be Draco compressed?
   * @param fileUri string - base filenames for GLTF / GLB files
   * @param geometryOffset The starting offset of the geometry span to convert (default 0).
   * @param geometryCount The number of items to convert (default )
   * @return {ResultsGltf} - Structure containing GLTF / GLB filenames + data vectors
   */
  public toGltf(
      geometry: NativeVectorGeometryCollection,
      materials: NativeVectorMaterial,
      isGlb: boolean,
      outputDraco: boolean,
      fileUri: string,
      geometryOffset: number = 0,
      geometryCount: number = geometry.size() - geometryOffset ): ResultsGltf {

    const noResults: ResultsGltf = { success: false, bufferUris: undefined, buffers: undefined }

    if (this.wasmModule !== void 0) {

      return this.wasmModule.toGltf(
          geometry,
          materials,
          isGlb,
          outputDraco,
          fileUri,
          geometryOffset,
          geometryCount)
    }

    return noResults
  }
}


/**
 * Write every buffer of every output to the file its uri names, deleting each
 * output once written (or once it has failed), so one chunk's buffers are
 * freed before the next chunk is generated.
 *
 * Failures are logged and counted rather than thrown, so one bad chunk does
 * not stop the rest being written; the CLIs turn the count into exit code 1.
 *
 * The order of the reads per buffer is load-bearing (GltfOutput's lifetime
 * contract, conway-geom#227): `uri(i)` can grow wasm memory, and on the
 * single-threaded build growth detaches any view already taken, which
 * `fs.writeFileSync` would write as an empty file without an error. So the
 * expected length and the uri are read first, the view last, its length is
 * checked, and it is written synchronously before anything calls into wasm.
 *
 * @param outputs Outputs from GeometryConvertor.toGltfOutputs.
 * @param label Names the format in the failure messages, e.g. `GLB Draco`.
 * @param write Writes one buffer synchronously; the view is only valid
 * during the call.
 * @param logError Receives each failure message.
 * @param onChunkDone Called with each output's index once it has been
 * written (or has failed) and deleted, so a progress report counts a chunk
 * only when its bytes are on their way out. Not called for an output whose
 * handling threw out of the loop.
 * @return The number of failures (unsuccessful chunks plus failed writes).
 */
export function writeGltfOutputs(
    outputs: Iterable< GltfOutput >,
    label: string,
    write: ( uri: string, bytes: Uint8Array ) => void,
    logError: ( message: string ) => void,
    onChunkDone?: ( chunkIndex: number ) => void ): number {

  let failures = 0
  let chunkIndex = 0

  for ( const output of outputs ) {
    let handled = false

    try {
      if ( !output.success() ) {
        logError( `${label} generation unsuccessful` )
        ++failures
        handled = true
        continue
      }

      const bufferCount = output.size()

      for ( let index = 0; index < bufferCount; ++index ) {
        try {
          const expected = output.byteLength( index )
          // May grow wasm memory: must come before bytes().
          const uri = output.uri( index )
          const view = output.bytes( index )

          if ( view.byteLength !== expected ) {
            // A detached view (memory grew under it) reads as length 0.
            throw new Error(
                `${uri}: view of ${view.byteLength} bytes, expected ${expected}`)
          }

          write( uri, view )
        } catch ( err ) {
          logError( `Error writing to file: ${err}` )
          ++failures
        }
      }

      handled = true
    } finally {
      output.delete()

      // In the finally so the `continue` above still reports, but only when
      // the body finished: a progress tick must not run, or throw, while an
      // error is propagating.
      if ( handled ) {
        onChunkDone?.( chunkIndex )
      }

      ++chunkIndex
    }
  }

  return failures
}
