import { ConwayGeometry, GeometryObject, ParamsLocalPlacement } from
  '../../dependencies/conway-geom'
import { CanonicalMaterial } from '../core/canonical_material'
import { CanonicalMesh, CanonicalMeshType } from '../core/canonical_mesh'
import { Model } from '../core/model'
import { NativeTransform4x4 } from '../../dependencies/conway-geom'
import { NativeTransformScratch } from '../core/native_transform_scratch'
import { PackedMesh } from '../core/packed_mesh'
import { SceneListener, SceneListenerOptions, WalkableScene } from '../core/scene'
import {
  SceneNodeModelType,
  SceneNodeGeometry,
  SceneNodeTransform,
}
  from '../core/scene_node'
import { TriangleElementMap } from '../core/triangle_element_map'
import StepEntityBase from '../step/step_entity_base'
import EntityTypesIfc from './ifc4_gen/entity_types_ifc.gen'
import { IfcMaterialCache } from './ifc_material_cache'
import IfcStepModel from './ifc_step_model'


/**
 * A transform node of an {@link IfcSceneBuilder}, as handed out by
 * `getByNodeIndex`, `getTransform`, `currentTransform` and listener events.
 *
 * A view, made when asked for: the scene stores its nodes in columns
 * (conway#817), not as one object per node, so two calls for the same node
 * return equal but distinct objects. `absoluteTransform` is a view into the
 * scene's transform column: read it, or copy it to keep it past the scene.
 */
export class IfcSceneTransform implements SceneNodeTransform {

  readonly type = SceneNodeModelType.TRANSFORM

  /**
   * @param model
   * @param localID
   * @param index
   * @param absoluteTransform 16 doubles, column-major (OpenGL convention).
   * @param parentIndex
   */
  constructor(
    public readonly model: Model,
    public readonly localID: number,
    public readonly index: number,
    public readonly absoluteTransform: Float64Array,
    public readonly parentIndex?: number) { }
}

/**
 * A geometry node of an {@link IfcSceneBuilder}; a view, like
 * {@link IfcSceneTransform}.
 */
export class IfcSceneGeometry implements SceneNodeGeometry {

  readonly type = SceneNodeModelType.GEOMETRY

  /**
   * Construct a scene geometry node
   *
   * @param model
   * @param localID
   * @param index
   * @param relatedElementLocalId
   * @param parentIndex
   * @param isSpace
   * @param materialOverideLocalID
   */
  constructor(
    public readonly model: Model,
    public readonly localID: number,
    public readonly index: number,
    public readonly relatedElementLocalId?: number,
    public readonly parentIndex?: number,
    public readonly isSpace: boolean = false,
    public readonly materialOverideLocalID?: number ) { }
}

export type IfcSceneNode = IfcSceneTransform | IfcSceneGeometry

/** What {@link IfcSceneBuilder.walk} yields per geometry node. */
export type IfcSceneWalkTuple = [
  Float64Array | undefined,
  CanonicalMesh,
  CanonicalMaterial | undefined,
  StepEntityBase<EntityTypesIfc> | undefined,
]

/**
 * What {@link IfcSceneBuilder.walkFrom} / {@link IfcSceneBuilder.walkNode}
 * yield: the walk tuple, with the mesh slot undefined for a node whose
 * geometry does not resolve, plus the node's index.
 */
export type IfcSceneWalkFromTuple = [
  Float64Array | undefined,
  CanonicalMesh | undefined,
  CanonicalMaterial | undefined,
  StepEntityBase<EntityTypesIfc> | undefined,
  number,
]

/** Elements in one stored matrix. */
const MATRIX_ELEMENTS = 16

/** Column value for "none" (no parent, no owner, no material override). */
const NONE = -1

/** Node kind column values; SPACE_FLAG is or-ed onto a geometry node. */
const KIND_GEOMETRY = 0
const KIND_TRANSFORM = 1
const SPACE_FLAG = 2

const INITIAL_NODE_CAPACITY = 1024
const INITIAL_TRANSFORM_CAPACITY = 256

/**
 * How many absolute transforms the scene keeps as natives at once (see
 * {@link IfcSceneBuilder.absoluteNativeTransform}). Composing a child onto
 * its parent needs the parent as a native, and placements nest a few levels
 * deep under a parent that is usually the one just added, so a handful
 * covers nearly every composition; a miss costs one `setValues`.
 */
const NATIVE_CACHE_CAPACITY = 16

/**
 * Grow a typed array to at least `minimum` elements, keeping its contents.
 *
 * @param array The column.
 * @param minimum Elements required.
 * @return {T} The column, or a larger copy.
 */
function grow< T extends Int32Array | Uint32Array | Uint8Array | Float64Array >(
    array: T, minimum: number ): T {

  if ( array.length >= minimum ) {
    return array
  }

  // 1.5x rather than 2x: on a scene of ~850k nodes the slack is the
  // difference between ~5 MB and ~15 MB of unused column (conway#817).
  // eslint-disable-next-line no-magic-numbers
  const capacity = Math.max( minimum, Math.ceil( array.length * 1.5 ) )
  const grown = new ( array.constructor as new ( length: number ) => T )( capacity )

  grown.set( array )

  return grown
}

/**
 * The placement graph of an IFC extraction.
 *
 * Stored in columns (conway#817). Each node is a row across a few typed
 * arrays — kind, local ID, parent, and either the owning element (geometry)
 * or the row of its absolute transform (transform) — and each transform's
 * absolute matrix is 16 doubles in one `Float64Array`. On D3D224 (854,589
 * nodes) the object-per-node form held 377 MB of JS heap and 67 MB of wasm:
 * two 16-number arrays and two retained native `dmat4`s per transform, plus
 * an object and a children array per node.
 *
 * No native matrix is kept per node. A placement's local native, handed to
 * {@link addTransform}, is composed onto its parent and freed; the absolute
 * result is read into the column. Natives are made again on demand by
 * {@link absoluteNativeTransform}, which keeps a few in a bounded cache.
 *
 * Stored values are exactly the doubles the natives held, so walks, the GLB
 * writer and the web-ifc proxy see the same placements as before.
 */
export class IfcSceneBuilder implements WalkableScene< StepEntityBase< EntityTypesIfc > > {

  public roots: number[] = []

  private nodeCount_ = 0
  private kind_ = new Uint8Array( INITIAL_NODE_CAPACITY )
  private localID_ = new Uint32Array( INITIAL_NODE_CAPACITY )
  private parent_ = new Int32Array( INITIAL_NODE_CAPACITY )
  /** Geometry: owning element's local ID. Transform: its transform row. */
  private aux_ = new Int32Array( INITIAL_NODE_CAPACITY )
  /** Geometry only: material override local ID. */
  private materialOverride_ = new Int32Array( INITIAL_NODE_CAPACITY )

  private transformCount_ = 0
  private absolute_ = new Float64Array( INITIAL_TRANSFORM_CAPACITY * MATRIX_ELEMENTS )

  /**
   * Natives for recently used transform nodes, by node index, oldest first
   * (Map iteration order). Bounded by NATIVE_CACHE_CAPACITY; an evicted
   * native is reused for the next miss rather than freed.
   */
  private nativeCache_ = new Map< number, NativeTransform4x4 >()

  private sceneLocalIdMap_ = new Map<number, number>()
  private geometrySet_ = new Set< number >()
  /**
   * Owning elements that received at least one geometry node whose mesh
   * existed when the node was added (conway#740). A node is added even for
   * an item whose extraction produced nothing (an unsupported type, a
   * failed face) — those leave no mesh, so they do not count here.
   */
  private geometryOwners_ = new Set< number >()

  /** Node indices of the transform stack below the current parent. */
  private sceneStack_: number[] = []
  private currentParent_: number = NONE

  private transformListeners_?: SceneListener[]
  private geometryListeners_?: SceneListener[]

  /**
   * Get the current transform for this.
   *
   * @return {IfcSceneTransform|undefined} A view of the current parent.
   */
  public get currentTransform(): IfcSceneTransform | undefined {
    return this.currentParent_ !== NONE ? this.transformView_( this.currentParent_ ) : void 0
  }

  /**
   * The current parent's local ID (the placement or mapped item it was
   * added for), without building a view of it.
   *
   * @return {number} The local ID, or -1 with no current parent.
   */
  public get currentTransformLocalID(): number {
    return this.currentParent_ !== NONE ? this.localID_[ this.currentParent_ ] : NONE
  }

  /**
   * @return {number|undefined} The current parent's node index.
   */
  public get currentTransformIndex(): number | undefined {
    return this.currentParent_ !== NONE ? this.currentParent_ : void 0
  }


  /**
   *
   * @param model
   * @param conwayGeometry
   * @param materials
   */
  public constructor(
    public readonly model: IfcStepModel,
    public readonly conwayGeometry: ConwayGeometry,
    public readonly materials: IfcMaterialCache) {

  }

  /**
   * Whether any listener receives geometry events.
   *
   * @return {boolean} True while one is attached.
   */
  public get hasGeometryListeners(): boolean {
    return this.geometryListeners_ !== void 0 && this.geometryListeners_.length > 0
  }

  /**
   * Attach a listener to scene changes.
   *
   * A geometry listener attached while extraction is still running must copy
   * what it needs from a mesh inside `onGeometryAdded`, or keep only the
   * node, not the mesh's native or a heap view over it: a mesh the store
   * later replaces under the same key is not re-notified (conway#816). While
   * any geometry listener is attached, the extraction keeps replaced rel-void
   * results alive (IfcGeometryExtraction.releaseReplacedGeometry) so a
   * listener that did cache a view, like SceneObject.getMeshItem, does not
   * read freed memory.
   *
   * Nodes handed to a listener are views (see {@link IfcSceneTransform}).
   *
   * @param listener
   * @param options
   */
  addSceneListener(
      listener: SceneListener,
      options?: SceneListenerOptions ): void {

    options ??= SceneListenerOptions.defaults

    if ( !options.disableTransformEvents ) {

      this.transformListeners_ ??= []
      this.transformListeners_.push( listener )
    }

    if ( !options.disableGeometryEvents ) {

      this.geometryListeners_ ??= []
      this.geometryListeners_.push( listener )
    }

    if ( options.replayCurrentScene ) {

      // Children in insertion order, which is node order: the order the
      // per-node children arrays held before conway#817, so the replay
      // visits nodes in the same order as it did then.
      const nodeCount = this.nodeCount_
      const parents = this.parent_
      const childStart = new Uint32Array( nodeCount + 1 )

      for ( let index = 0; index < nodeCount; ++index ) {
        const parent = parents[ index ]
        if ( parent !== NONE ) {
          ++childStart[ parent + 1 ]
        }
      }

      for ( let index = 0; index < nodeCount; ++index ) {
        childStart[ index + 1 ] += childStart[ index ]
      }

      const children = new Uint32Array( childStart[ nodeCount ] )
      const fill = childStart.slice( 0, nodeCount )

      for ( let index = 0; index < nodeCount; ++index ) {
        const parent = parents[ index ]
        if ( parent !== NONE ) {
          children[ fill[ parent ]++ ] = index
        }
      }

      const sceneStack = [...this.roots]
      const model = this.model

      while ( sceneStack.length > 0 ) {

        const nodeIndex = sceneStack.pop()!

        if ( this.isTransform_( nodeIndex ) ) {

          if ( !options.disableTransformEvents ) {

            listener.onTransformAdded( this.transformView_( nodeIndex ) )
          }

          for ( let child = childStart[ nodeIndex ]; child < childStart[ nodeIndex + 1 ]; ++child ) {
            sceneStack.push( children[ child ] )
          }

        } else if ( !options.disableGeometryEvents ) {

          const geometry = model.geometry?.getByLocalID( this.localID_[ nodeIndex ] )

          if ( geometry === void 0 ) {
            continue
          }

          const parentIndex = parents[ nodeIndex ]

          listener.onGeometryAdded(
              this.geometryView_( nodeIndex ),
              parentIndex !== NONE ? this.transformView_( parentIndex ) : void 0 )
        }
      }
    }
  }

  /**
   *
   * @param listener
   */
  removeSceneListener( listener: SceneListener ): void {

    const geoemtryListeners = this.geometryListeners_
    const transformListeners = this.transformListeners_

    if ( geoemtryListeners !== void 0 ) {

      const indexOfListener =  geoemtryListeners.indexOf( listener )

      if ( indexOfListener >= 0 ) {

        geoemtryListeners[ indexOfListener ] = geoemtryListeners[ geoemtryListeners.length - 1 ]
        geoemtryListeners.pop()

        if ( geoemtryListeners.length === 0 ) {

          this.geometryListeners_ = void 0
        }
      }
    }

    if ( transformListeners !== void 0 ) {

      const indexOfListener =  transformListeners.indexOf( listener )

      if ( indexOfListener >= 0 ) {

        transformListeners[ indexOfListener ] = transformListeners[ transformListeners.length - 1 ]
        transformListeners.pop()

        if ( transformListeners.length === 0 ) {

          this.transformListeners_ = void 0
        }
      }
    }
  }

  /**
   * @param nodeIndex
   * @return {boolean} Whether the node is a transform node.
   */
  private isTransform_( nodeIndex: number ): boolean {
    return this.kind_[ nodeIndex ] === KIND_TRANSFORM
  }

  /**
   * @param nodeIndex A transform node's index.
   * @return {Float64Array} A view of its absolute matrix in the column.
   */
  private absoluteView_( nodeIndex: number ): Float64Array {

    const offset = this.aux_[ nodeIndex ] * MATRIX_ELEMENTS

    return this.absolute_.subarray( offset, offset + MATRIX_ELEMENTS )
  }

  /**
   * @param nodeIndex A transform node's index.
   * @return {IfcSceneTransform} A view of the node.
   */
  private transformView_( nodeIndex: number ): IfcSceneTransform {

    const parent = this.parent_[ nodeIndex ]

    return new IfcSceneTransform(
        this.model,
        this.localID_[ nodeIndex ],
        nodeIndex,
        this.absoluteView_( nodeIndex ),
        parent !== NONE ? parent : void 0 )
  }

  /**
   * @param nodeIndex A geometry node's index.
   * @return {IfcSceneGeometry} A view of the node.
   */
  private geometryView_( nodeIndex: number ): IfcSceneGeometry {

    const parent = this.parent_[ nodeIndex ]
    const owner = this.aux_[ nodeIndex ]
    const materialOverride = this.materialOverride_[ nodeIndex ]

    return new IfcSceneGeometry(
        this.model,
        this.localID_[ nodeIndex ],
        nodeIndex,
        owner !== NONE ? owner : void 0,
        parent !== NONE ? parent : void 0,
        ( this.kind_[ nodeIndex ] & SPACE_FLAG ) !== 0,
        materialOverride !== NONE ? materialOverride : void 0 )
  }

  /**
   *
   * @param nodeIndex
   * @return {IfcSceneNode | undefined} A view of the node.
   */
  public getByNodeIndex(nodeIndex: number): IfcSceneNode | undefined {

    if ( !( nodeIndex >= 0 && nodeIndex < this.nodeCount_ ) ) {
      return void 0
    }

    return this.isTransform_( nodeIndex ) ?
      this.transformView_( nodeIndex ) : this.geometryView_( nodeIndex )
  }

  /**
   * The absolute transform of a transform node as a native matrix, for a
   * binding that takes one (conway#817).
   *
   * The native is owned by the scene, and kept in a small cache: it stays
   * valid until the next {@link addTransform} or the next call to this on
   * the same scene. Use it straight away, and ask again rather than hold
   * it across extraction work that may add a placement.
   *
   * Only for a transform node: a geometry node has no matrix row, and its
   * index would read another node's.
   *
   * @param nodeIndex A transform node's index.
   * @return {NativeTransform4x4} The native.
   */
  public absoluteNativeTransform( nodeIndex: number ): NativeTransform4x4 {

    const cache = this.nativeCache_
    const cached = cache.get( nodeIndex )

    if ( cached !== void 0 ) {

      // Most recently used last.
      cache.delete( nodeIndex )
      cache.set( nodeIndex, cached )

      return cached
    }

    const native = this.recycleNative_() ?? this.conwayGeometry.getIdentityTransform()

    native.setValues( this.absoluteView_( nodeIndex ) )
    cache.set( nodeIndex, native )

    return native
  }

  /**
   * @return {NativeTransform4x4|undefined} The current parent's absolute
   * transform as a native — see {@link absoluteNativeTransform} for how
   * long it stays valid.
   */
  public currentAbsoluteNativeTransform(): NativeTransform4x4 | undefined {

    return this.currentParent_ !== NONE ?
      this.absoluteNativeTransform( this.currentParent_ ) : void 0
  }

  /**
   * Take the least recently used native out of a full cache, to be loaded
   * with other values.
   *
   * @return {NativeTransform4x4|undefined} A native, or undefined while the
   * cache has room.
   */
  private recycleNative_(): NativeTransform4x4 | undefined {

    const cache = this.nativeCache_

    if ( cache.size < NATIVE_CACHE_CAPACITY ) {
      return void 0
    }

    const [ oldestIndex, oldest ] = cache.entries().next().value!

    cache.delete( oldestIndex )

    return oldest
  }

  /**
   * Free the natives {@link absoluteNativeTransform} cached. The scene keeps
   * working; natives are made again when next asked for.
   */
  public releaseNatives(): void {

    for ( const native of this.nativeCache_.values() ) {
      native.delete()
    }

    this.nativeCache_.clear()
  }

  /**
   *
   * @param localID
   * @return {number | undefined} The node index of the local ID's node.
   */
  private get(localID: number): number | undefined {

    return this.sceneLocalIdMap_.get(localID)
  }

  /**
   *
   */
  public clearParentStack(): void {

    this.sceneStack_.length = 0

    this.currentParent_ = NONE
  }

  /**
   *
   * @param localID
   * @return {IfcSceneTransform | undefined} A view of the transform node.
   */
  public getTransform(localID: number): IfcSceneTransform | undefined {

    const nodeIndex = this.get(localID)

    if ( nodeIndex !== void 0 && this.isTransform_( nodeIndex ) ) {

      return this.transformView_( nodeIndex )
    }

    return void 0
  }

  /**
   *
   * @param localID
   * @return {IfcSceneGeometry | undefined} A view of the geometry node.
   */
  public getGeometry(localID: number): IfcSceneGeometry | undefined {

    const nodeIndex = this.get(localID)

    if ( nodeIndex !== void 0 && !this.isTransform_( nodeIndex ) ) {

      return this.geometryView_( nodeIndex )
    }

    return void 0
  }

  /**
   * Build a packed/optimised mesh model with triangle element maps.
   *
   * @return {PackedMesh< IfcStepModel >} Maps materials to a geometry object
   * and triangle element map.
   */
  public buildPackedMeshModel(): PackedMesh<IfcStepModel> {

    const materialMap = new Map<CanonicalMaterial | undefined, number>()
    const materials: CanonicalMaterial[] = []
    const primitives: [GeometryObject, number | undefined][] = []
    const triangleMaps: TriangleElementMap[] = []
    const elementMap = new Map<number, number[]>()

    // applyTransform reads the matrix and keeps nothing, so one native
    // serves every mesh.
    const scratch = new NativeTransformScratch( this.conwayGeometry )

    try {

      for (const [absoluteTransform, geometry, material, entity] of this.walk()) {
        if (geometry.type === CanonicalMeshType.BUFFER_GEOMETRY) {

          const clonedGeometry = geometry.geometry.clone()

          if ( absoluteTransform !== void 0 ) {
            clonedGeometry.applyTransform(scratch.set(absoluteTransform))
          }

          const primitiveIndex = materialMap.get(material)

          if (primitiveIndex === void 0) {

            const triangleMap = new TriangleElementMap()

            let materialIndex: number | undefined

            if (material !== void 0) {
              materialIndex = materials.length
              materials.push(material)
            } else {
              materialIndex = void 0
            }

            const entityLocalId = entity?.localID

            triangleMap.addMappingRange(
                0,

                Math.trunc(clonedGeometry.GetIndexDataSize() / 3),
                entityLocalId ?? TriangleElementMap.NO_ELEMENT)

            const newPrimitiveIndex = primitives.length

            if (entityLocalId !== void 0) {

              let currentPrimitives = elementMap.get(entityLocalId)

              if (currentPrimitives === void 0) {

                currentPrimitives = []
                elementMap.set(entityLocalId, currentPrimitives)
              }

              if (!currentPrimitives.includes(newPrimitiveIndex)) {
                currentPrimitives.push(newPrimitiveIndex)
              }
            }

            materialMap.set(material, newPrimitiveIndex)

            primitives.push([clonedGeometry, materialIndex])
            triangleMaps.push(triangleMap)

          } else {

            const fullGeometry = primitives[primitiveIndex][0]
            const triangleMap = triangleMaps[primitiveIndex]

            const entityLocalId = entity?.localID

            triangleMap.addMappingRange(
                triangleMap.size,

                triangleMap.size + Math.trunc(clonedGeometry.GetIndexDataSize() / 3),
                entityLocalId ?? TriangleElementMap.NO_ELEMENT)

            if (entityLocalId !== void 0) {

              let currentPrimitives = elementMap.get(entityLocalId)

              if (currentPrimitives === void 0) {

                currentPrimitives = []
                elementMap.set(entityLocalId, currentPrimitives)
              }

              if (!currentPrimitives.includes(primitiveIndex)) {
                currentPrimitives.push(primitiveIndex)
              }
            }

            fullGeometry.appendGeometry(clonedGeometry)
          }
        }
      }
    } finally {
      scratch.delete()
    }

    return new PackedMesh<IfcStepModel>(
        this.model,
        materials,
        primitives,
        triangleMaps,
        elementMap)
  }

  /**
   * Are all the geometry nodes in the scene spaces
   *
   * @return {boolean} Are all the geometry nodes in the scene spaces
   */
  public isAllSpaces(): boolean {

    const kinds = this.kind_

    for ( let index = 0; index < this.nodeCount_; ++index ) {
      if ( kinds[ index ] === KIND_GEOMETRY ) {
        return false
      }
    }

    return true
  }

  private geometryNodeVisits_ = 0

  /**
   * Walk the current scene.
   *
   * @param includeSpaces Include space geometry.
   * @yields The parent's absolute transform (16 doubles, a view into the
   * scene's column: copy it to keep it), the canonical mesh, the canonical
   * material and the owning element, per geometry node whose mesh resolves.
   */
  public* walk(includeSpaces: boolean = false): IterableIterator<IfcSceneWalkTuple> {

    for (let index = 0; index < this.nodeCount_; ++index) {

      const resolved = this.resolveGeometryNode_(index, includeSpaces)

      // A node whose geometry doesn't resolve is skipped here, exactly as
      // before. walkFrom's callers need to know about it (see there); a
      // whole-scene walk simply has no use for it.
      if (resolved === void 0 || resolved[1] === void 0) {
        continue
      }

      yield [resolved[0], resolved[1], resolved[2], resolved[3]]
    }
  }

  /**
   * The number of nodes in the scene array. Append-only, so a caller that
   * remembers this value has a stable cursor into the scene: everything
   * added after it sits at a higher index.
   *
   * @return {number} The node count.
   */
  public get nodeCount(): number {
    return this.nodeCount_
  }

  /**
   * The number of transform nodes, each with one stored absolute matrix.
   *
   * @return {number} The transform count.
   */
  public get transformCount(): number {
    return this.transformCount_
  }

  /**
   * How many times a node has been considered by any walk form since this
   * scene was built.
   *
   * Exists so the *complexity* of an incremental consumer can be asserted
   * rather than timed: a capture that walks only what the scene gained
   * visits each node about once for the whole load, where one that
   * re-walks from zero visits every node once per call. Output parity
   * cannot distinguish those — both deliver the same meshes — so without
   * this a regression from O(new nodes) back to O(batches x scene) passes
   * every correctness test while restoring the cost. See the batch-size
   * invariance test in ifc_api_deferred_open.test.ts.
   *
   * @return {number} The visit count.
   */
  public get geometryNodeVisits(): number {
    return this.geometryNodeVisits_
  }

  /**
   * Walk only the nodes added at or after `startIndex` — the incremental
   * form of {@link walk}, for a consumer draining the scene in batches.
   *
   * Unlike `walk`, this yields nodes whose geometry does NOT resolve, with
   * `undefined` in the geometry slot and the node's index last. That is
   * deliberate: a cursor-based caller passes each index exactly once, so a
   * node skipped for missing geometry would be lost forever, where the
   * whole-scene walk would have picked it up on its next pass. Geometry can
   * appear late — a product that maps geometry a release freed re-extracts
   * it — so the caller must park those indices and retry them with
   * {@link walkNode}. Yielding them is what makes that possible.
   *
   * @param startIndex First node index to consider.
   * @param includeSpaces Include space geometry.
   * @yields The walk tuple plus the node's index.
   */
  public* walkFrom(startIndex: number, includeSpaces: boolean = false):
      IterableIterator<IfcSceneWalkFromTuple> {

    for (let index = startIndex; index < this.nodeCount_; ++index) {

      const resolved = this.resolveGeometryNode_(index, includeSpaces)

      if (resolved === void 0) {
        continue
      }

      yield resolved
    }
  }

  /**
   * The products owning geometry nodes whose geometry does not currently
   * resolve — everything that would be silently missing from a whole-scene
   * walk right now.
   *
   * Exists for recovery after eviction: a budget can free geometry that the
   * accumulated per-entity meshes still reference, and re-extracting the
   * owning products is what puts it back. Returns owners rather than nodes
   * because extraction is per-product.
   *
   * @return {Set<number>} Local IDs of the owning products, possibly empty.
   */
  public unresolvedGeometryOwners(): Set< number > {

    const owners = new Set< number >()
    const geometryStore = this.model.geometry

    for ( let index = 0; index < this.nodeCount_; ++index ) {

      const owner = this.aux_[ index ]

      if ( this.isTransform_( index ) || owner === NONE ) {
        continue
      }

      if ( geometryStore?.getByLocalID( this.localID_[ index ] ) === void 0 ) {
        owners.add( owner )
      }
    }

    return owners
  }

  /**
   * Resolve one node by index, for retrying a node {@link walkFrom} yielded
   * without geometry.
   *
   * @param index The node's index in the scene array.
   * @param includeSpaces Include space geometry.
   * @return {IfcSceneWalkFromTuple|undefined} The walk tuple plus the index,
   * or undefined when the node isn't geometry this walk covers.
   */
  public walkNode(index: number, includeSpaces: boolean = false):
      IfcSceneWalkFromTuple | undefined {

    return this.resolveGeometryNode_(index, includeSpaces)
  }

  /**
   * The shared body of walk/walkFrom/walkNode: one node in, one walk tuple
   * out. Single-sourced so the incremental walk cannot drift from the whole
   * -scene one — a drift here would show up as geometry placed differently
   * depending on batch size.
   *
   * @param index The node's index in the scene array.
   * @param includeSpaces Include space geometry.
   * @return {IfcSceneWalkFromTuple|undefined} Undefined when the node isn't a
   * geometry node this walk covers; otherwise the tuple, whose geometry slot
   * is undefined if the geometry doesn't currently resolve.
   */
  private resolveGeometryNode_(index: number, includeSpaces: boolean):
      IfcSceneWalkFromTuple | undefined {

    ++this.geometryNodeVisits_

    if ( !( index >= 0 && index < this.nodeCount_ ) ) {
      return void 0
    }

    const kind = this.kind_[ index ]

    if ( kind === KIND_TRANSFORM || ( !includeSpaces && ( kind & SPACE_FLAG ) !== 0 ) ) {
      return void 0
    }

    const geometry = this.model.geometry?.getByLocalID( this.localID_[ index ] )

    if (geometry === void 0) {
      return [void 0, void 0, void 0, void 0, index]
    }

    const parentIndex = this.parent_[ index ]
    const materialOverride = this.materialOverride_[ index ]
    const owner = this.aux_[ index ]

    const material =
      this.materials.getMaterialByGeometryID(
          materialOverride !== NONE ? materialOverride : geometry.localID )

    return [
      parentIndex !== NONE ? this.absoluteView_( parentIndex ) : void 0,
      geometry,
      material !== void 0 ? material[0] : void 0,
      owner !== NONE ? this.model.getElementByLocalID( owner ) : void 0,
      index,
    ]
  }

  /**
   *
   */
  public popTransform(): void {

    this.currentParent_ = this.sceneStack_.pop() ?? NONE
  }

  /**
   * Make a transform node the current parent, pushing the previous one.
   *
   * @param transform The node, or its index.
   */
  public pushTransform(transform: IfcSceneTransform | number) {

    if (this.currentParent_ !== NONE) {
      this.sceneStack_.push(this.currentParent_)
    }

    this.currentParent_ = typeof transform === 'number' ? transform : transform.index
  }

  /**
   * @return {number} Distinct owning elements with at least one built,
   * placed geometry so far (see geometryOwners_).
   */
  public get geometryOwnerCount(): number {

    return this.geometryOwners_.size
  }

  /**
   * Does this scene have a particular piece of geometry?
   *
   * @param localID The local ID of the geometry
   * @return {boolean} True if the scene has this geometry.
   */
  public hasGeometry(localID: number): boolean {

    return this.geometrySet_.has( localID )
  }

  /**
   * Append a node row and return its index.
   *
   * @param kind
   * @param localID
   * @param parent
   * @param aux
   * @param materialOverride
   * @return {number} The new node's index.
   */
  private appendNode_(
      kind: number,
      localID: number,
      parent: number,
      aux: number,
      materialOverride: number ): number {

    const nodeIndex = this.nodeCount_
    const required = nodeIndex + 1

    if ( required > this.kind_.length ) {
      this.kind_ = grow( this.kind_, required )
      this.localID_ = grow( this.localID_, required )
      this.parent_ = grow( this.parent_, required )
      this.aux_ = grow( this.aux_, required )
      this.materialOverride_ = grow( this.materialOverride_, required )
    }

    this.kind_[ nodeIndex ] = kind
    this.localID_[ nodeIndex ] = localID
    this.parent_[ nodeIndex ] = parent
    this.aux_[ nodeIndex ] = aux
    this.materialOverride_[ nodeIndex ] = materialOverride

    this.nodeCount_ = required

    if ( parent === NONE ) {
      this.roots.push( nodeIndex )
    }

    return nodeIndex
  }

  /**
   *
   * @param localID
   * @param owningElementLocalID
   * @param isSpace
   * @param materialOverrideLocalID
   * @return {IfcSceneGeometry} A view of the new node.
   */
  public addGeometry(
      localID: number,
      owningElementLocalID?: number,
      isSpace?: boolean,
      materialOverrideLocalID?: number ): IfcSceneGeometry {

    this.geometrySet_.add( localID )

    if ( owningElementLocalID !== void 0 && this.model.geometry.hasLocalID( localID ) ) {
      this.geometryOwners_.add( owningElementLocalID )
    }

    const parentIndex = this.currentParent_

    const nodeIndex = this.appendNode_(
        isSpace === true ? KIND_GEOMETRY | SPACE_FLAG : KIND_GEOMETRY,
        localID,
        parentIndex,
        owningElementLocalID ?? NONE,
        materialOverrideLocalID ?? NONE )

    const result = this.geometryView_( nodeIndex )

    const geoemtryListeners = this.geometryListeners_

    if ( geoemtryListeners !== void 0 ) {

      const geometry = this.model.geometry?.getByLocalID(localID)

      if ( geometry === void 0 ) {
        return result
      }

      const transform = parentIndex !== NONE ? this.transformView_( parentIndex ) : void 0

      for ( const listener of geoemtryListeners ) {

        listener.onGeometryAdded( result, transform )
      }
    }

    return result
  }

  /**
   * Add a transform node and make the current transform stack parent its parent.
   *
   * Items added will be made the top of the transform stack.
   *
   * To prevent a node being used as a parent, pop it subsequently.
   *
   * Takes ownership of `nativeTransform` (conway#817): the caller must not
   * use or free it after this returns. Composed onto a parent, it is freed
   * here; a root's is kept as that node's cached absolute native, and freed
   * when the cache evicts it or {@link releaseNatives} runs. The values are
   * kept in the scene's column either way.
   *
   * @param localID
   * @param nativeTransform The transform relative to the current parent.
   * @param isMappedItem
   * @return {IfcSceneTransform} A view of the node.
   */
  public addTransform(
      localID: number,
      nativeTransform: NativeTransform4x4,
      isMappedItem:boolean = false): IfcSceneTransform {

    if (this.sceneLocalIdMap_.has(localID)) {

      const existing = this.sceneLocalIdMap_.get(localID)!

      if ( this.isTransform_( existing ) ) {

        // Before conway#817 the native passed here was dropped without
        // being freed, one leaked dmat4 per repeat.
        nativeTransform.delete()

        this.pushTransform(existing)

        return this.transformView_( existing )
      }
    }

    const parentIndex = this.currentParent_

    let absoluteNativeTransform: NativeTransform4x4

    if (parentIndex !== NONE) {

      const localPlacementParameters: ParamsLocalPlacement = {
        useRelPlacement: true,
        axis2Placement: nativeTransform,
        relPlacement: this.absoluteNativeTransform( parentIndex ),
      }

      // By value: the binding returns a new native, ours to keep or free.
      absoluteNativeTransform = this.conwayGeometry
          .getLocalPlacement(localPlacementParameters)

      nativeTransform.delete()

    } else {

      absoluteNativeTransform = nativeTransform
    }

    const row = this.transformCount_
    const required = ( row + 1 ) * MATRIX_ELEMENTS

    if ( required > this.absolute_.length ) {
      this.absolute_ = grow( this.absolute_, required )
    }

    this.absolute_.set( absoluteNativeTransform.getValues(), row * MATRIX_ELEMENTS )
    this.transformCount_ = row + 1

    const nodeIndex = this.appendNode_( KIND_TRANSFORM, localID, parentIndex, row, NONE )

    // The new node becomes the current parent below, so its children
    // compose onto this very native: keep it in the cache rather than free
    // it and remake it from the column on the next call.
    const evicted = this.recycleNative_()

    evicted?.delete()
    this.nativeCache_.set( nodeIndex, absoluteNativeTransform )

    if (!isMappedItem) {
      this.sceneLocalIdMap_.set(localID, nodeIndex)
    }

    const transformListeners = this.transformListeners_

    if ( transformListeners !== void 0 ) {

      const result = this.transformView_( nodeIndex )

      for ( const listener of transformListeners ) {

        listener.onTransformAdded( result )
      }
    }

    this.pushTransform(nodeIndex)

    return this.transformView_( nodeIndex )
  }
}
