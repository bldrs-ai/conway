import { ConwayGeometry, GeometryCollection, NativeTransform4x4 } from
  '../../dependencies/conway-geom'
import { CanonicalMaterial, toNativeMaterial } from './canonical_material'
import { CanonicalMeshType } from './canonical_mesh'
import { NativeTransformScratch } from './native_transform_scratch'
import { NativeVectorGeometryCollection, NativeVectorMaterial } from './native_types'
import { WalkableScene } from './scene'


export interface GeometryAggregatorOptions {

  /**
   * The maximum aggregate total geometry size that will be passed
   * through as a chunk (total allocation) on output. The aggregator
   * will break into chunks by size. Chunks will be output in material
   * order, but in the case where all the components in a particular
   * element don't fit in a chunk size, be broken up.
   *
   * Individual geometry components will not be broken below this size, but will effectively stand
   * alone.
   */
  maxGeometrySize?: number

  outputSpaces?: boolean
}

export interface GeometryChunk {

  offset: number

  count: number

  /**
   * The chunk's geometry allocation in bytes: the sum of its collections'
   * `currentSize`, the same measure `maxGeometrySize` caps. Export progress
   * (core/gltf_export.ts) weights each chunk by it, because a chunk's
   * encode time follows its geometry, not its position in the list.
   */
  geometryBytes: number
}

export interface AggregatedNativeGeometry {

  geometry: NativeVectorGeometryCollection

  materials: NativeVectorMaterial

  chunks: GeometryChunk[]

}

/**
 * Convert the CLIs' `--maxchunk` (megabytes of geometry allocation per chunk)
 * to the byte ceiling GeometryAggregator takes as `maxGeometrySize`.
 *
 * Multiplies rather than shifting: `<<` truncates to a signed 32-bit integer,
 * so `2048 << 20` was -2147483648 and `4096 << 20` was 0, and every geometry
 * then overflowed the ceiling into a chunk of its own — on D3D224 that was
 * about 1.85 million glTF/bin pairs instead of one GLB (conway#833).
 *
 * @param megabytes The ceiling in megabytes; must be finite and positive.
 * @return The ceiling in bytes.
 * @throws {RangeError} When `megabytes` is not a finite positive number.
 */
export function maxChunkBytes( megabytes: number ): number {

  if ( !Number.isFinite( megabytes ) || megabytes <= 0 ) {
    throw new RangeError( `--maxchunk must be a positive number of megabytes, got ${megabytes}` )
  }

  // eslint-disable-next-line no-magic-numbers
  return megabytes * ( 1024 * 1024 )
}

/**
 * Aggregates scene geometry and then allows incremental batches
 * of geometry output to be fed to a convertor.
 */
export default class GeometryAggregator {

  private readonly materialGeometry = new Map<CanonicalMaterial | undefined, GeometryCollection[]>()

  /**
   * Construct this with a wasm module.
   *
   * @param wasmModule The current wasm module.
   * @param options
   */
   
  constructor(
    private readonly wasmModule: ConwayGeometry,
     
    public readonly options: Readonly< GeometryAggregatorOptions > ) {}

  /**
   * Add a scene to this aggregator's batch geometry.
   *
   * @param scene
   * @param onAppended Called after each geometry is added, with the running
   * count of geometries this call has added. Export progress uses it as the
   * aggregation stage's tick; it must not throw.
   * @return {void}
   */
  public append< SceneEntityType >(
      scene: WalkableScene< SceneEntityType >,
      onAppended?: ( appended: number ) => void ): void {

    const conwaywasm = this.wasmModule

    const identityTransform = conwaywasm.getIdentityTransform()

    // Walks yield transforms as values (conway#817). addComponentWithTransform
    // copies the matrix by value into the collection, so one native serves
    // every component.
    const scratch = new NativeTransformScratch( conwaywasm )

    const outputSpaces = scene.isAllSpaces() || (!!this.options.outputSpaces)

    try {
      this.appendWalk_( scene, outputSpaces, scratch, identityTransform, onAppended )
    } finally {
      scratch.delete()
      identityTransform.delete()
    }
  }

  /**
   * The body of {@link append}.
   *
   * @param scene The scene to walk.
   * @param outputSpaces Include space geometry.
   * @param scratch Holds each placement as a native for the binding.
   * @param identityTransform The native for a node with no placement.
   * @param onAppended See {@link append}.
   */
  private appendWalk_< SceneEntityType >(
      scene: WalkableScene< SceneEntityType >,
      outputSpaces: boolean,
      scratch: NativeTransformScratch,
      identityTransform: NativeTransform4x4,
      onAppended?: ( appended: number ) => void ): void {

    const conwaywasm       = this.wasmModule
    const materialGeometry = this.materialGeometry
    const maxGeometrySize  = this.options.maxGeometrySize

    let appended = 0

    for (const [absoluteTransform, geometry, material] of scene.walk( outputSpaces )) {
      if (geometry.type === CanonicalMeshType.BUFFER_GEOMETRY && !geometry.temporary) {

        let geometryCollections = materialGeometry.get(material)

        if (geometryCollections === void 0) {

          geometryCollections = []

          geometryCollections.push( conwaywasm.nativeGeometryCollection() )
          materialGeometry.set( material, geometryCollections )
        }

        let fullGeometry = geometryCollections.at( -1 ) as GeometryCollection

        if (
          maxGeometrySize !== void 0 &&
          fullGeometry.currentSize !== 0 &&
          fullGeometry.currentSize + geometry.geometry.getAllocationSize() > maxGeometrySize ) {

          fullGeometry = conwaywasm.nativeGeometryCollection()
          geometryCollections.push( fullGeometry )
        }

        fullGeometry.addComponentWithTransform(
            geometry.geometry,
            absoluteTransform !== void 0 ? scratch.set( absoluteTransform ) : identityTransform)

        onAppended?.( ++appended )
      }
    }
  }

  /**
   * Aggregate this into a set of native/wasm objects to be passed to conway-geom,
   * and also partition the aggregate into chunks based on the max data size.
   *
   * @return {AggregatedNativeGeometry} The aggregated & chunked geometry.
   */
  public aggregateNative(): AggregatedNativeGeometry {

    const conwaywasm       = this.wasmModule
    const outputGeometry   =
      conwaywasm.nativeVectorGeometryCollection() as NativeVectorGeometryCollection
    const materialVector   =
      conwaywasm.nativeVectorMaterial() as NativeVectorMaterial
    const materialGeometry = this.materialGeometry
    // eslint-disable-next-line no-magic-numbers
    const maxGeometrySize  = this.options.maxGeometrySize ?? 0xFFFFFFFF
    const chunks : GeometryChunk[] = []

    let currentChunk: GeometryChunk = {
      offset: 0,
      count: 0,
      geometryBytes: 0,
    }

    chunks.push( currentChunk )

    let currentChunkByteSize = 0

    for (const [material, geometries] of materialGeometry) {

      let materialIndex: number | undefined = void 0

      if (material !== void 0) {

        materialIndex = materialVector.size()

        const nativeMaterial = toNativeMaterial( this.wasmModule.wasmModule!, material )

        materialVector.push_back(nativeMaterial)
      }

      for ( const geometry of geometries ) {

        if (materialIndex !== void 0) {

          geometry.materialIndex = materialIndex
          geometry.hasDefaultMaterial = false

        } else {

          geometry.hasDefaultMaterial = true
        }

        const geometryCurrentSize = geometry.currentSize

        if ( geometryCurrentSize === 0 ) {
          continue
        }

        if (
          currentChunkByteSize !== 0 &&
          currentChunkByteSize + geometryCurrentSize > maxGeometrySize ) {

          currentChunk = {
            offset: outputGeometry.size(),
            count: 0,
            geometryBytes: 0,
          }

          chunks.push( currentChunk )
          currentChunkByteSize = 0
        }

        ++currentChunk.count
        currentChunkByteSize += geometryCurrentSize
        currentChunk.geometryBytes += geometryCurrentSize

        outputGeometry.push_back(geometry)
      }
    }

    return {
      geometry: outputGeometry,
      materials: materialVector,
      chunks: chunks.filter( ( where ) => where.count !== 0 ),
    }
  }
}
