import { Model } from './model'


 
export enum SceneNodeModelType {
    GEOMETRY  = 0,
    TRANSFORM = 1
}

/** Base type for scene nodes */
export interface SceneNodeModelBase {

  /**
   * Type of the scene node.
   */
  readonly type: SceneNodeModelType

  /**
   * Model of the scene node.
   */
  readonly model: Model

  /**
   * Local id the scene node represents in the model.
   */
  readonly localID: number

  /**
   * The index of a parent node for this node within
   * the scene array.
   */
  readonly parentIndex?: number

  /**
   * The index of this node within the scene array.
   */
  readonly index: number
}


/**
 * A placement's absolute transform as handed out by a scene: 16 doubles,
 * column-major (OpenGL convention). An IFC scene hands out a view into its
 * transform column (conway#817), so copy it to keep it.
 */
export type SceneAbsoluteTransform = Float64Array | ReadonlyArray< number >

/**
 * A transform scene node.
 *
 * Carries no native matrix (conway#817): scenes no longer keep one per
 * node. A caller that needs a native loads `absoluteTransform` into one,
 * e.g. a NativeTransformScratch.
 */
export interface SceneNodeTransform extends SceneNodeModelBase {

  /**
   * The type of this scene node.
   */
  readonly type: SceneNodeModelType.TRANSFORM

  /**
   * The model this node relates to.
   */
  readonly model: Model

  /**
   * The absolute (non-relative) transform of this as a 4x4 matrix in OpenGL convention
   */
  readonly absoluteTransform: SceneAbsoluteTransform

  /**
   * The local id of the matching entity in the model of this.
   */
  readonly localID: number

  /**
   * The index of this in the scene array
   */
  readonly index: number

  /**
   * The index of the parent scene node of this, will always be a
   * transform node or undefined.
   */
  readonly parentIndex?: number
}

export interface SceneNodeGeometry extends SceneNodeModelBase {

  /**
   * Geometry node.
   */
  readonly type: SceneNodeModelType.GEOMETRY

  /**
   * The model it came from.
   */
  readonly model: Model

  /**
   * The local id of the related element in the model (i.e. the IfcProduct).
   */
  readonly relatedElementLocalId?: number

  /**
   * The local id of the geometry in the model.
   */
  readonly localID: number

  /**
   * The index of this node in the scene array.
   */
  readonly index: number

  /**
   * The index of the parent of this node in the scene array,
   * note it will always be a transform if it exists.
   */
  readonly parentIndex?: number

  /**
   * Does this geometry represent a "space" (i.e. is it an "empty area",
   * not part of the regular body geometry)
   */
  readonly isSpace: boolean

  /**
   * Overrides the geometry id used to lookup a material for this,
   * used where a proxy piece of geometry (for example, in a boolean operation)
   * is used to give this a material.
   */
  readonly materialOverideLocalID?: number
}

/** Composite scene node tagged union type */
export type SceneNode = SceneNodeGeometry | SceneNodeTransform
