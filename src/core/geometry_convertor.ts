import {
  ConwayGeometry,
  GeometryObject,
  ResultsGltf,
  StdVector,
} from '../../dependencies/conway-geom'
import { AggregatedNativeGeometry } from './geometry_aggregator'
import { NativeVectorGeometryCollection, NativeVectorMaterial } from './native_types'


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
   * Run `visit` on a zero-copy view of one buffer of a toGltf result, then
   * free the native copy the view points into.
   *
   * `buffers.get(index)` is embind's register_vector `get`, which returns a
   * COPY of the native vector wrapped in a new handle. Unless that handle is
   * deleted, every buffer read this way stays on the wasm heap until the JS
   * wrapper happens to be garbage collected, which an export never waits for:
   * on D3D224 (bldrs-ai/conway#807) each 600-750 MB GLB chunk's copy stayed
   * resident, and the next export in the same process ran the 4 GB heap out
   * with std::bad_alloc. The view is only valid inside `visit`.
   *
   * @param buffers The `buffers` of a successful toGltf result.
   * @param index Which buffer to read.
   * @param visit Called with a view of the buffer's bytes.
   * @return Whatever `visit` returns.
   */
  public withBufferView< T >(
      buffers: StdVector< StdVector< number > >,
      index: number,
      visit: ( bytes: Uint8Array ) => T ): T {

    const nativeBuffer = buffers.get( index )

    try {
      return visit( this.wasmModule.wasmModule.getUint8Array( nativeBuffer ) )
    } finally {
      nativeBuffer.delete()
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
