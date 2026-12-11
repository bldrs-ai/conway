import {
  AxisPlacementRecords,
  AxisPlacementSchema,
  AxisPlacementValues,
  IDENTITY_MATRIX,
  Matrix4,
  RIGID_TOLERANCE,
  appendAxisPlacement,
  assertRigid,
  axisPlacementAppendedTypes,
  axisPlacementMatrixOfValues,
  invertRigid,
  isAxisPlacement2D,
  multiplyMatrix,
  readAxisPlacement,
  rewriteAxisPlacement,
} from '../step/writing/step_axis_placement'
import { StepArgumentText, StepEditOverlay } from '../step/writing/step_edit_overlay'
import {
  Layout,
  StepEditRecords,
  addTo,
  field,
  isNullArgument,
  referenceOf,
} from '../step/writing/step_edit_records'
import { StepSpliceError } from '../step/writing/step_splice_writer'
import { encodeStepValue, stepRef } from '../step/writing/step_value_encoder'
import {
  IfcLocalPlacement as Ifc4LocalPlacement,
  IfcProduct as Ifc4Product,
  IfcRelVoidsElement as Ifc4RelVoidsElement,
} from './ifc4_gen'
import {
  IfcLocalPlacement as Ifc4x3LocalPlacement,
  IfcProduct as Ifc4x3Product,
  IfcRelVoidsElement as Ifc4x3RelVoidsElement,
} from './ifc4x3_gen'
import Ifc4x3StepModel from './ifc4x3_step_model'
import {
  IFC4X3_AXIS_PLACEMENT_SCHEMA,
  IFC4_AXIS_PLACEMENT_SCHEMA,
} from './ifc_axis_placement_schema'
import { AnyIfcStepModel } from './ifc_edit_model'


export type { Matrix4, Vector3 } from '../step/writing/step_axis_placement'

/**
 * A placement's values, IFC's own way: an IfcAxis2Placement3D relative to
 * the placement the element's is relative to (its PlacementRelTo), in the
 * model's length unit. The same values an AP214 axis2_placement_3d holds
 * (`step_axis_placement.ts`).
 */
export type IfcPlacementValues = AxisPlacementValues

/**
 * What a placement edit did.
 *
 * - `placed`: the element got a new placement of its own; whatever shared
 *   its old one keeps it.
 * - `updated`: the element's placement was one this editor made, and was
 *   rewritten in place.
 */
export interface IfcPlacementEditResult {
  readonly kind: 'placed' | 'updated'
  /** The IfcLocalPlacement the element now has. */
  readonly placement: number
  /** Openings voiding the element, which moved with it. */
  readonly followers: readonly number[]
}

/**
 * The explicit attributes the editor reads and writes, by position (see
 * {@link Layout}); the same in IFC2X3, IFC4 and IFC4X3 (4X3 moves
 * PlacementRelTo up to IfcObjectPlacement, at the same place).
 */
const LAYOUT = {
  product: { arity: 7, offsets: { ObjectPlacement: 5 } },
  localPlacement: { arity: 2, offsets: { PlacementRelTo: 0, RelativePlacement: 1 } },
  voids: { arity: 6, offsets: { RelatingBuildingElement: 4, RelatedOpeningElement: 5 } },
} as const satisfies Record< string, Layout >

const LOCAL_PLACEMENT_NAME = 'IFCLOCALPLACEMENT'

/** The entity types the editor reads, from the model's own schema. */
interface PlacementTypes {
  readonly productQuery: readonly number[]
  readonly voidsQuery: readonly number[]
  readonly localPlacement: number
  readonly axes: AxisPlacementSchema
}

const IFC4_TYPES: PlacementTypes = {
  productQuery: Ifc4Product.query,
  voidsQuery: Ifc4RelVoidsElement.query,
  localPlacement: Ifc4LocalPlacement.expectedType,
  axes: IFC4_AXIS_PLACEMENT_SCHEMA,
}

const IFC4X3_TYPES: PlacementTypes = {
  productQuery: Ifc4x3Product.query,
  voidsQuery: Ifc4x3RelVoidsElement.query,
  localPlacement: Ifc4x3LocalPlacement.expectedType,
  axes: IFC4X3_AXIS_PLACEMENT_SCHEMA,
}

/** The records behind a placement this editor made. */
interface Minted {
  /**
   * Its own IfcAxis2Placement and the point and directions in it: 3D, or
   * 2D (no `z`) under a 2D parent.
   */
  axis?: AxisPlacementRecords
  /**
   * The products whose ObjectPlacement it is. An opening that shared its
   * element's placement shares the element's new one, so a placement this
   * editor made can still have two users.
   */
  readonly users: Set< number >
}

/** An opening's move, worked out before anything is written. */
type FollowPlan =
  /** Its placement chain runs through the element's: nothing to write. */
  { readonly kind: 'follows', readonly opening: number } |
  /** Relative to the element's old placement: re-relate it to the new one. */
  {
    readonly kind: 'repoint', readonly opening: number,
    readonly placement: number, readonly relativePlacement: StepArgumentText
  } |
  /** Shares the element's placement: take the element's new one. */
  { readonly kind: 'share', readonly opening: number } |
  /** Placed some other way: moved by the element's world delta. */
  {
    readonly kind: 'place', readonly opening: number, readonly placement: number,
    readonly relativeTo: StepArgumentText, readonly local: Matrix4, readonly planar: boolean
  }

/**
 * Move IFC products through a {@link StepEditOverlay}, keeping everything
 * that shared their placements where it was.
 *
 * An IfcLocalPlacement, and the IfcAxis2Placement3D, IfcCartesianPoint and
 * IfcDirection records under it, are commonly shared: an exporter writes one
 * origin point for a whole model, and a window is placed relative to its
 * opening's placement. So a move never edits a source placement record. It
 * mints a new placement for the element, relative to the same PlacementRelTo,
 * and points the element's ObjectPlacement at it. A later move of the same
 * element through this editor rewrites the records it minted, so a model
 * edited a hundred times does not carry a hundred placements; but only
 * while every product using them moves too; otherwise the moving product
 * gets a placement of its own again.
 *
 * What moves with the element: the openings that void it
 * (IfcRelVoidsElement), because a viewer draws the element with its holes
 * already cut, so the written file must cut them in the same place. Nothing
 * else follows: a window filling an opening, an aggregate's parts and
 * anything else placed relative to the element keep their absolute
 * placement, as they do on screen when Share moves one element (Share
 * `design/new/model-edit.md` §6c). A caller moving an aggregate moves its
 * parts too.
 *
 * A placement under a parent whose own RelativePlacement is 2D is written
 * 2D (IfcAxis2Placement2D), since IFC forbids a 3D one there
 * (`IfcCorrectLocalPlacement`); a move that would lift it out of its
 * parent's plane is refused.
 *
 * Values are in the model's length unit and IFC's own frame (Z up, no
 * offset), not a viewer's. Placements are rigid: a delta with scale or shear
 * is refused. Only IfcLocalPlacement chains are read; an element placed by
 * an IfcGridPlacement, or relative to one, is refused, as is a placement
 * cycle.
 *
 * Share `design/new/create-engine.md` §B2 places this in the splice-writer
 * plan (slice 2); `ifc_property_edit.ts` is slice 1.
 */
export class IfcPlacementEditor {

  private readonly types_: PlacementTypes
  private readonly records_: StepEditRecords
  private readonly minted_ = new Map< number, Minted >()

  private indexed_ = false
  /** element → openings voiding it. */
  private readonly openingsByElement_ = new Map< number, Set< number > >()

  /**
   * @param model The source model (IFC2X3, IFC4 or IFC4X3).
   * @param overlay The overlay the edits are recorded in.
   */
  constructor( model: AnyIfcStepModel, overlay: StepEditOverlay ) {

    const types = model instanceof Ifc4x3StepModel ? IFC4X3_TYPES : IFC4_TYPES

    this.types_ = types
    this.records_ = new StepEditRecords( model, overlay, new Map( [
      [ LOCAL_PLACEMENT_NAME, types.localPlacement ],
      ...axisPlacementAppendedTypes( types.axes ),
    ] ) )
  }

  /**
   * Set a product's placement relative to what it is placed relative to now
   * (its placement's PlacementRelTo, kept).
   *
   * @param productID The product (an IfcProduct, e.g. a wall).
   * @param values The new placement.
   * @return {Promise<IfcPlacementEditResult>} What was done.
   * @throws {StepSpliceError} If the edit is refused.
   */
  public async setPlacement(
      productID: number,
      values: IfcPlacementValues ): Promise< IfcPlacementEditResult > {

    const local = axisPlacementMatrixOfValues( values )

    return this.move_( productID, () => local )
  }

  /**
   * Move a product by a rigid transform in the model's world frame: its
   * new absolute placement is `delta × old`. This is Share's `transform`
   * op once the op's matrix is in the model's frame.
   *
   * @param productID The product.
   * @param delta The transform, column-major, rigid.
   * @return {Promise<IfcPlacementEditResult>} What was done.
   * @throws {StepSpliceError} If the edit is refused.
   */
  public async transformPlacement(
      productID: number,
      delta: Matrix4 ): Promise< IfcPlacementEditResult > {

    assertRigid( delta )

    return this.move_( productID, ( parent, absolute ) =>
      multiplyMatrix( invertRigid( parent ), multiplyMatrix( delta, absolute ) ) )
  }

  /**
   * A product's absolute placement as the overlay has it now, in the
   * model's world frame and length unit.
   *
   * @param productID The product.
   * @return {Promise<Matrix4>} Its placement, column-major.
   * @throws {StepSpliceError} If it is not placed by IfcLocalPlacements.
   */
  public async absolutePlacementOf( productID: number ): Promise< Matrix4 > {
    return this.absoluteOf_( await this.placementOf_( productID ) )
  }

  /**
   * Move a product and the openings voiding it.
   *
   * @param productID The product.
   * @param localFor Its new local placement, given its parent's absolute
   * placement and its own old one.
   * @return {Promise<IfcPlacementEditResult>} What was done.
   */
  private async move_(
      productID: number,
      localFor: ( parent: Matrix4, absolute: Matrix4 ) => Matrix4 ):
    Promise< IfcPlacementEditResult > {

    await this.index_()

    const placement = await this.placementOf_( productID )
    const placementArgs = await this.records_.argumentsOf( placement )
    const relativeTo = placementArgs[ field( LAYOUT.localPlacement, 'PlacementRelTo' ) ]
    const parent = await this.parentOf_( placement, relativeTo )
    const absolute = multiplyMatrix( parent, await this.relativeOf_( placementArgs, placement ) )
    const local = localFor( parent, absolute )
    const planar = await this.planarFor_( placement, relativeTo, local )
    const delta = multiplyMatrix( multiplyMatrix( parent, local ), invertRigid( absolute ) )
    const openings = [ ...this.openingsByElement_.get( productID ) ?? [] ]
    const moving = new Set( [ productID, ...openings ] )
    const reused = this.ownedBy_( placement, moving )

    // Every opening's move is worked out, and refused if it has to be,
    // before anything is written.
    const plans: FollowPlan[] = []

    for ( const opening of openings ) {
      plans.push( await this.planFollow_( opening, placement, reused, delta ) )
    }

    const next = await this.place_( productID, placement, relativeTo, local, planar, reused )

    for ( const plan of plans ) {
      await this.follow_( plan, next, moving )
    }

    return {
      kind: reused ? 'updated' : 'placed',
      placement: next,
      followers: plans.map( ( plan ) => plan.opening ),
    }
  }

  /**
   * How an opening follows its element.
   *
   * @param opening The opening.
   * @param placement The element's placement before the move.
   * @param reused True when that placement is rewritten in place.
   * @param delta The element's move, in the world frame.
   * @return {Promise<FollowPlan>} The plan.
   */
  private async planFollow_(
      opening: number,
      placement: number,
      reused: boolean,
      delta: Matrix4 ): Promise< FollowPlan > {

    const own = await this.placementOf_( opening )

    if ( own === placement ) {
      return reused ? { kind: 'follows', opening } : { kind: 'share', opening }
    }

    const ownArgs = await this.records_.argumentsOf( own )
    const layout = LAYOUT.localPlacement
    const relativeTo = ownArgs[ field( layout, 'PlacementRelTo' ) ]

    if ( reused && await this.chainIncludes_( own, placement ) ) {
      return { kind: 'follows', opening }
    }

    if ( !reused && referenceOf( relativeTo ) === placement ) {
      return {
        kind: 'repoint',
        opening,
        placement: own,
        relativePlacement: ownArgs[ field( layout, 'RelativePlacement' ) ],
      }
    }

    const parent = await this.parentOf_( own, relativeTo )
    const absolute = multiplyMatrix( parent, await this.relativeOf_( ownArgs, own ) )
    const local = multiplyMatrix( invertRigid( parent ), multiplyMatrix( delta, absolute ) )

    return {
      kind: 'place',
      opening,
      placement: own,
      relativeTo,
      local,
      planar: await this.planarFor_( own, relativeTo, local ),
    }
  }

  /**
   * Write an opening's plan, now that the element's new placement exists.
   *
   * @param plan The plan.
   * @param elementPlacement The element's placement after the move.
   * @param moving The products this move moves.
   */
  private async follow_(
      plan: FollowPlan,
      elementPlacement: number,
      moving: ReadonlySet< number > ): Promise< void > {

    switch ( plan.kind ) {

      case 'follows':
        return

      case 'share':
        await this.setObjectPlacement_( plan.opening, elementPlacement )
        return

      case 'repoint': {

        const args = [ encodeStepValue( stepRef( elementPlacement ) ), plan.relativePlacement ]

        if ( this.ownedBy_( plan.placement, moving ) ) {
          this.records_.write( plan.placement, args )
          return
        }

        const placement = this.records_.append( LOCAL_PLACEMENT_NAME, args )

        this.minted_.set( placement, { users: new Set() } )
        await this.setObjectPlacement_( plan.opening, placement )
        return
      }

      case 'place':
        await this.place_(
            plan.opening, plan.placement, plan.relativeTo, plan.local, plan.planar,
            this.ownedBy_( plan.placement, moving ) )
        return
    }
  }

  /**
   * Must a new local placement be written 2D? Yes when its parent's own
   * RelativePlacement is 2D (IFC's `IfcCorrectLocalPlacement`); then the
   * placement must stay in the parent's XY plane, or the move is refused.
   *
   * @param placement The placement being rewritten, for messages.
   * @param relativeTo Its PlacementRelTo.
   * @param local The new local placement.
   * @return {Promise<boolean>} True to write it 2D.
   * @throws {StepSpliceError} If it must be 2D and is not planar.
   */
  private async planarFor_(
      placement: number,
      relativeTo: StepArgumentText | undefined,
      local: Matrix4 ): Promise< boolean > {

    const parent = referenceOf( relativeTo )

    if ( parent === void 0 ) {
      return false
    }

    const parentAxis = referenceOf( ( await this.records_.argumentsOf( parent ) )[
        field( LAYOUT.localPlacement, 'RelativePlacement' ) ] )

    if ( parentAxis === void 0 || !isAxisPlacement2D( this.records_, this.types_.axes, parentAxis ) ) {
      return false
    }

    const near = ( value: number, expected: number ) =>
      Math.abs( value - expected ) <= RIGID_TOLERANCE

    if ( !near( local[ 8 ], 0 ) || !near( local[ 9 ], 0 ) || !near( local[ 10 ], 1 ) ||
         !near( local[ 14 ], 0 ) ) {
      throw new StepSpliceError(
          `#${placement} is relative to #${parent}, a 2D placement: ` +
          'it can only move within that plane' )
    }

    return true
  }

  /**
   * Is a placement one this editor made, used only by products moving now,
   * so that rewriting it in place moves nothing else?
   *
   * @param placement The placement.
   * @param moving The products this move moves.
   * @return {boolean} True if it may be rewritten in place.
   */
  private ownedBy_( placement: number, moving: ReadonlySet< number > ): boolean {

    const minted = this.minted_.get( placement )

    return minted !== void 0 && [ ...minted.users ].every( ( user ) => moving.has( user ) )
  }

  /**
   * Give a product a local placement: rewrite the one this editor made, or
   * mint one and point the product at it.
   *
   * @param productID The product.
   * @param placement Its placement now.
   * @param relativeTo The PlacementRelTo to keep, as text.
   * @param local The new local placement.
   * @param planar True to write it 2D ({@link planarFor_}).
   * @param inPlace True when `placement` may be rewritten in place
   * ({@link ownedBy_}).
   * @return {Promise<number>} The placement the product has after.
   */
  private async place_(
      productID: number,
      placement: number,
      relativeTo: StepArgumentText,
      local: Matrix4,
      planar: boolean,
      inPlace: boolean ): Promise< number > {

    const minted = inPlace ? this.minted_.get( placement ) : void 0
    const axes = this.types_.axes

    // An opening's minted placement can be re-related to its element's new
    // one (follow_'s 'repoint'), so its parent, and with it the dimension
    // its axis must have, can change: the axis records are reused only
    // while they have the dimension this write needs.
    if ( minted?.axis !== void 0 && ( minted.axis.z === void 0 ) === planar ) {

      rewriteAxisPlacement( this.records_, axes, minted.axis, local )

      return placement
    }

    const axisRecords = appendAxisPlacement( this.records_, axes, local, planar )
    const axis = axisRecords.axis
    const placementArgs = [ relativeTo, encodeStepValue( stepRef( axis ) ) ]

    if ( minted !== void 0 ) {
      // A placement minted to follow an element, sharing a source axis
      // placement until now, or one whose axis had the other dimension
      // (its old axis records are left unreferenced).
      this.records_.write( placement, placementArgs )
      minted.axis = axisRecords

      return placement
    }

    const next = this.records_.append( LOCAL_PLACEMENT_NAME, placementArgs )

    this.minted_.set( next, { axis: axisRecords, users: new Set() } )
    await this.setObjectPlacement_( productID, next )

    return next
  }

  /**
   * Point a product's ObjectPlacement at a placement.
   *
   * @param productID The product.
   * @param placement The placement.
   */
  private async setObjectPlacement_( productID: number, placement: number ): Promise< void > {

    const args = ( await this.records_.argumentsOf( productID ) ).slice()
    const offset = field( LAYOUT.product, 'ObjectPlacement' )
    const previous = referenceOf( args[ offset ] )

    if ( previous !== void 0 ) {
      this.minted_.get( previous )?.users.delete( productID )
    }

    args[ offset ] = encodeStepValue( stepRef( placement ) )
    this.records_.write( productID, args )
    this.minted_.get( placement )?.users.add( productID )
  }

  /**
   * A product's IfcLocalPlacement.
   *
   * @param productID The product.
   * @return {Promise<number>} Its placement.
   * @throws {StepSpliceError} If it is not a product placed by one.
   */
  private async placementOf_( productID: number ): Promise< number > {

    const type = this.records_.typeOf( productID )

    if ( type === void 0 || !this.types_.productQuery.includes( type ) ) {
      throw new StepSpliceError( `#${productID} is not an IfcProduct` )
    }

    const args = await this.records_.argumentsOf( productID )
    const placement = referenceOf( args[ field( LAYOUT.product, 'ObjectPlacement' ) ] )

    if ( placement === void 0 ) {
      throw new StepSpliceError( `#${productID} has no ObjectPlacement` )
    }

    this.assertLocal_( placement )

    return placement
  }

  /**
   * Refuse a placement that is not an IfcLocalPlacement.
   *
   * @param placement The placement.
   */
  private assertLocal_( placement: number ): void {

    if ( this.records_.typeOf( placement ) !== this.types_.localPlacement ) {
      throw new StepSpliceError(
          `#${placement} is not an IfcLocalPlacement; only those are read and edited` )
    }
  }

  /**
   * The absolute placement of what a placement is relative to.
   *
   * @param placement The placement, for messages and the cycle check.
   * @param relativeTo Its PlacementRelTo.
   * @param seen Placements already on this chain.
   * @return {Promise<Matrix4>} The parent's absolute placement.
   */
  private async parentOf_(
      placement: number,
      relativeTo: StepArgumentText | undefined,
      seen: Set< number > = new Set( [ placement ] ) ): Promise< Matrix4 > {

    const parent = referenceOf( relativeTo )

    if ( parent === void 0 ) {

      if ( !isNullArgument( relativeTo ) ) {
        throw new StepSpliceError( `#${placement}.PlacementRelTo is not a reference` )
      }

      return IDENTITY_MATRIX
    }

    return this.absoluteOf_( parent, seen )
  }

  /**
   * A placement's absolute transform, walking PlacementRelTo.
   *
   * @param placement The IfcLocalPlacement.
   * @param seen Placements already on this chain.
   * @return {Promise<Matrix4>} Its absolute placement.
   */
  private async absoluteOf_(
      placement: number,
      seen: Set< number > = new Set() ): Promise< Matrix4 > {

    if ( seen.has( placement ) ) {
      throw new StepSpliceError( `#${placement} is placed relative to itself` )
    }

    seen.add( placement )
    this.assertLocal_( placement )

    const args = await this.records_.argumentsOf( placement )
    const parent = await this.parentOf_(
        placement, args[ field( LAYOUT.localPlacement, 'PlacementRelTo' ) ], seen )

    return multiplyMatrix( parent, await this.relativeOf_( args, placement ) )
  }

  /**
   * Does a placement's PlacementRelTo chain run through another?
   *
   * @param placement The placement.
   * @param ancestor The other.
   * @return {Promise<boolean>} True if it does.
   */
  private async chainIncludes_( placement: number, ancestor: number ): Promise< boolean > {

    const seen = new Set< number >()
    let at: number | undefined = placement

    while ( at !== void 0 && !seen.has( at ) &&
            this.records_.typeOf( at ) === this.types_.localPlacement ) {

      if ( at === ancestor ) {
        return true
      }

      seen.add( at )
      at = referenceOf(
          ( await this.records_.argumentsOf( at ) )[ field( LAYOUT.localPlacement, 'PlacementRelTo' ) ] )
    }

    return false
  }

  /**
   * An IfcLocalPlacement's RelativePlacement as a transform.
   *
   * @param args The placement's arguments.
   * @param placement The placement, for messages.
   * @return {Promise<Matrix4>} The transform.
   */
  private async relativeOf_(
      args: readonly StepArgumentText[],
      placement: number ): Promise< Matrix4 > {

    const axis = referenceOf( args[ field( LAYOUT.localPlacement, 'RelativePlacement' ) ] )

    if ( axis === void 0 ) {
      throw new StepSpliceError( `#${placement}.RelativePlacement is not a reference` )
    }

    return readAxisPlacement( this.records_, this.types_.axes, axis )
  }

  /**
   * Read every IfcRelVoidsElement once.
   *
   * @return {Promise<void>}
   */
  private async index_(): Promise< void > {

    if ( this.indexed_ ) {
      return
    }

    const layout = LAYOUT.voids

    for ( const relation of this.records_.recordsOf( this.types_.voidsQuery ) ) {

      const args = await this.records_.argumentsOf( relation )
      const element = referenceOf( args[ field( layout, 'RelatingBuildingElement' ) ] )
      const opening = referenceOf( args[ field( layout, 'RelatedOpeningElement' ) ] )

      if ( element !== void 0 && opening !== void 0 ) {
        addTo( this.openingsByElement_, element, opening )
      }
    }

    this.indexed_ = true
  }
}
