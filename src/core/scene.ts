import { CanonicalMaterial } from './canonical_material'
import { CanonicalMesh } from './canonical_mesh'
import { ConwayGeometry } from '../../dependencies/conway-geom'
import { ReadonlyUint32Array } from './readonly_typed_array'
import {
  SceneAbsoluteTransform,
  SceneNode,
  SceneNodeGeometry,
  SceneNodeTransform,
} from './scene_node'


export interface SceneListener {

  onTransformAdded( node: SceneNodeTransform ): void

  onTransformUpdated( node: SceneNodeTransform ): void

  onTransformRemoved( node: SceneNodeTransform ): void

  onGeometryAdded(
    node: SceneNodeGeometry,
    transform?: SceneNodeTransform ): void

  onGeometryUpdated(
    node: SceneNodeGeometry,
    transform?: SceneNodeTransform  ): void

  onGeometryRemoved( node: SceneNodeGeometry ): void

}

/**
 * Options for a scene listener
 */
export class SceneListenerOptions {

  /**
   * Construct the options with default values as necessary
   *
   * @param replayCurrentScene
   * @param disableGeometryEvents
   * @param disableTransformEvents
   */
  constructor(
    public readonly replayCurrentScene = true,
    public readonly disableGeometryEvents: boolean = false,     
    public readonly  disableTransformEvents: boolean = true ) {}

  /** The default options */
  public static defaults = new SceneListenerOptions()

}

export interface Scene {

  getByNodeIndex( nodeIndex: number ): SceneNode | undefined

  readonly roots: ReadonlyUint32Array | ReadonlyArray< number >

  readonly conwayGeometry: ConwayGeometry

  isAllSpaces(): boolean

  addSceneListener(
    listener: SceneListener,
    options?: SceneListenerOptions ): void

  removeSceneListener( listener: SceneListener ): void

}

export interface WalkableScene< BaseEntityType > extends Scene {

  getByNodeIndex( nodeIndex: number ): SceneNode | undefined

  readonly roots: ReadonlyUint32Array | ReadonlyArray< number >

  readonly conwayGeometry: ConwayGeometry

  isAllSpaces(): boolean

  addSceneListener(
    listener: SceneListener,
    options?: SceneListenerOptions ): void

  removeSceneListener( listener: SceneListener ): void

  /**
   * Walk the scene's geometry nodes.
   *
   * Yields, per geometry node whose mesh resolves: the parent placement's
   * absolute transform (undefined at the root), the mesh, its material and
   * the owning element. The transform is plain values, not a native
   * (conway#817); a consumer that needs a native loads it into one, e.g. a
   * NativeTransformScratch.
   */
  walk( includeSpaces?: boolean ):
    IterableIterator<[SceneAbsoluteTransform | undefined,
      CanonicalMesh,
      CanonicalMaterial | undefined,
      BaseEntityType | undefined]>
}
