import {
  AxisPlacementRecords,
  IDENTITY_MATRIX,
  Matrix4,
  appendAxisPlacement,
  assertRigid,
  axisPlacementAppendedTypes,
  invertRigid,
  multiplyMatrix,
  readAxisPlacement,
  rewriteAxisPlacement,
} from '../step/writing/step_axis_placement'
import { StepArgumentText, StepEditOverlay, StepRecordPart } from '../step/writing/step_edit_overlay'
import {
  COMPLEX_TYPE_ID,
  Layout,
  StepEditRecords,
  addTo,
  field,
  referenceOf,
  referencesOf,
} from '../step/writing/step_edit_records'
import { StepSpliceError } from '../step/writing/step_splice_writer'
import { encodeStepValue, stepRef } from '../step/writing/step_value_encoder'
import EntityTypesAP214 from './AP214E3_2010_gen/entity_types_ap214.gen'
import {
  context_dependent_shape_representation,
  global_unit_assigned_context,
  item_defined_transformation,
  length_unit,
  next_assembly_usage_occurrence,
  product_definition,
  product_definition_shape,
  representation_map,
  representation_relationship,
  shape_definition_representation,
} from './AP214E3_2010_gen'
import { AP214_AXIS_PLACEMENT_SCHEMA } from './ap214_axis_placement_schema'
import AP214StepModel from './ap214_step_model'
import { ap214TypeName } from './ap214_tessellated_types'
import { ap214MetresPerUnit } from './ap214_units'


/**
 * What an occurrence edit did.
 *
 * - `placed`: the occurrence got a new placement record of its own.
 * - `updated`: its placement was one this editor made for it, and was
 *   rewritten in place.
 */
export interface AP214OccurrenceEditResult {
  readonly kind: 'placed' | 'updated'
  /**
   * The occurrence path after the edit, root to leaf. It differs from the
   * path given where an assembly on it was copied ({@link copies}): the
   * copied assembly's occurrences are new records.
   */
  readonly path: readonly number[]
  /**
   * Every occurrence (NAUO) this edit copied, source → copy. A sub-assembly
   * used in more than one place is copied for the path being edited, with
   * all of its occurrences, so the others keep their placements.
   */
  readonly copies: ReadonlyMap< number, number >
}

/**
 * The explicit attributes the editor reads and writes, by position (see
 * {@link Layout}). Copies of source records keep the source's own entity
 * name and every argument but the references they repoint, so a subtype
 * with more attributes copies whole.
 */
const LAYOUT = {
  occurrence: {
    arity: 6,
    offsets: { RelatingProductDefinition: 3, RelatedProductDefinition: 4 },
  },
  productDefinitionShape: { arity: 3, offsets: { Definition: 2 } },
  shapeDefinitionRepresentation: { arity: 2, offsets: { Definition: 0, UsedRepresentation: 1 } },
  contextDependentShapeRepresentation: {
    arity: 2,
    offsets: { RepresentationRelation: 0, RepresentedProductRelation: 1 },
  },
  representationRelationship: { arity: 4, offsets: { Rep1: 2, Rep2: 3 } },
  withTransformation: { arity: 1, offsets: { TransformationOperator: 0 } },
  itemDefinedTransformation: { arity: 4, offsets: { TransformItem1: 2, TransformItem2: 3 } },
  representation: { arity: 3, offsets: { Items: 1, ContextOfItems: 2 } },
  representationMap: { arity: 2, offsets: { MappedRepresentation: 1 } },
} as const satisfies Record< string, Layout >

const RELATIONSHIP_PART = 'REPRESENTATION_RELATIONSHIP'
const WITH_TRANSFORMATION_PART = 'REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION'

/** How a relationship record is held: a complex record's parts, or a simple record's arguments. */
type Relation =
  { readonly complex: true, readonly parts: readonly StepRecordPart[] } |
  { readonly complex: false, readonly args: readonly StepArgumentText[] }

type ComplexRelation = Relation & { readonly complex: true }

/**
 * Relationship arguments with representations swapped for their copies.
 *
 * @param args A representation_relationship's arguments.
 * @param representations Source representation → copy.
 * @return {StepArgumentText[]} The arguments, rep_1 and rep_2 swapped where copied.
 */
function swapRepresentations(
    args: readonly StepArgumentText[],
    representations: ReadonlyMap< number, number > ): StepArgumentText[] {

  return args.map( ( arg, index ) => {

    if ( index !== field( LAYOUT.representationRelationship, 'Rep1' ) &&
         index !== field( LAYOUT.representationRelationship, 'Rep2' ) ) {
      return arg
    }

    const copy = representations.get( referenceOf( arg ) ?? -1 )

    return copy === void 0 ? arg : encodeStepValue( stepRef( copy ) )
  } )
}

/** An occurrence's placement, read through its CDSR. */
interface OccurrencePlacement {
  readonly cdsr: number
  readonly relation: number
  readonly transformation: number
  /** True when the parent's representation is rep_1 (and so transform_item_1). */
  readonly parentFirst: boolean
  readonly parentRepresentation: number
  readonly childRepresentation: number | undefined
  readonly parentItem: number
  readonly childItem: number
}

/**
 * Move an occurrence in an AP214 assembly through a {@link StepEditOverlay},
 * keeping every other occurrence where it was. The STEP half of Share's
 * `transform` op (Share `design/new/create-engine.md` §B2, slice 3);
 * `ifc/ifc_placement_edit.ts` is the IFC half, and both stand on
 * `step/writing/step_axis_placement.ts`.
 *
 * An occurrence is a `next_assembly_usage_occurrence` (NAUO), named by its
 * occurrence path, root to leaf, the way the product structure and the
 * scene name it (`ap214_product_structure_extraction.ts`). It is placed in
 * its parent assembly by a `context_dependent_shape_representation` whose
 * relationship carries an `item_defined_transformation` from an axis
 * placement in the part's representation to one in the assembly's.
 *
 * What moves: the occurrence and everything under it, since the parts of a
 * sub-assembly are placed relative to it. Nothing else does.
 *
 * Copy-on-write, at two levels:
 *
 * - **Records.** The transformation and the relationship are rewritten in
 *   place only while this occurrence alone uses them; otherwise it gets its
 *   own. A relationship nothing holds any more is removed ({@link relate_}),
 *   since the reader would draw it. The new axis placement is always appended (axis placements are
 *   shared freely: AS1 places every part from one origin) and listed in the
 *   assembly representation's items, where AP214 says it belongs.
 * - **Assemblies.** A sub-assembly is one `product_definition` however many
 *   times it is used, so its parts' placements are shared by every use.
 *   Moving one nut in one of three nut-bolt assemblies therefore copies
 *   that nut-bolt assembly for the path being edited: a new
 *   `product_definition` (the same product and formation), its shape
 *   (`product_definition_shape`, `shape_definition_representation` and a
 *   copy of its representation holding the same items), and a copy of each
 *   of its occurrences with its placement. Every assembly on the path that
 *   is used more than once is copied, top down; later edits on that path
 *   resolve to the copies ({@link resolvePath}).
 *
 * Refused before anything is written: a path that is not a chain of
 * occurrences from a top-level product, a body of a multibody part (the
 * last segment of a solid node's path, which is not an occurrence), an
 * occurrence placed by anything but one CDSR with an
 * item_defined_transformation (a cartesian_transformation_operator, a
 * mapped item), a representation shared by two products, or one other
 * relationships or representation maps point at (copying the assembly
 * would leave them on the original only), a placement on the path between
 * representations in different length units (the reader scales such a
 * placement's axes, which no rigid placement reproduces), and a non-rigid
 * delta.
 *
 * Not carried to copies: records that point at a copied occurrence or
 * product definition other than its shape and placement (properties,
 * presentation layers, styled items on the occurrence). The copy is drawn
 * and placed; its metadata beyond the product's own is the original's
 * only.
 */
export class AP214OccurrenceEditor {

  private readonly records_: StepEditRecords
  private readonly axes_ = AP214_AXIS_PLACEMENT_SCHEMA

  private indexed_ = false
  /** NAUO → [relating, related]. */
  private readonly occurrences_ = new Map< number, [ number, number ] >()
  /** product_definition → NAUOs relating it (its parts). */
  private readonly partsOf_ = new Map< number, Set< number > >()
  /** product_definition → NAUOs relating to it (its uses). */
  private readonly usesOf_ = new Map< number, Set< number > >()
  /** definition (a product_definition or a NAUO) → its product_definition_shapes. */
  private readonly shapesOf_ = new Map< number, Set< number > >()
  /** product_definition_shape → its shape_definition_representations. */
  private readonly definitionsOf_ = new Map< number, Set< number > >()
  /** shape_definition_representation → its representation. */
  private readonly representationOf_ = new Map< number, number >()
  /** representation → shape_definition_representations using it. */
  private readonly representationUsers_ = new Map< number, Set< number > >()
  /** product_definition_shape → CDSRs placing it. */
  private readonly placementsOf_ = new Map< number, Set< number > >()
  /** CDSR → its relationship. */
  private readonly relationOf_ = new Map< number, number >()
  /** relationship → CDSRs using it. */
  private readonly relationUsers_ = new Map< number, Set< number > >()
  /** transformation → relationships using it. */
  private readonly transformationUsers_ = new Map< number, Set< number > >()
  /** Representations other relationships or representation maps point at. */
  private readonly otherwiseReferenced_ = new Set< number >()
  /** Resolved path prefix (joined) → source NAUO → its copy under that prefix. */
  private readonly copiesUnder_ = new Map< string, Map< number, number > >()
  /** Axis placements this editor appended, by the transformation that owns each. */
  private readonly minted_ = new Map< number, AxisPlacementRecords >()

  /**
   * @param model_ The source model.
   * @param overlay The overlay the edits are recorded in.
   */
  constructor( private readonly model_: AP214StepModel, overlay: StepEditOverlay ) {

    this.records_ = new StepEditRecords( model_, overlay, new Map( [
      ...axisPlacementAppendedTypes( this.axes_ ),
      [ 'ITEM_DEFINED_TRANSFORMATION', item_defined_transformation.expectedType ],
      [ 'NEXT_ASSEMBLY_USAGE_OCCURRENCE', next_assembly_usage_occurrence.expectedType ],
      [ 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION',
        context_dependent_shape_representation.expectedType ],
    ] ) )
  }

  /**
   * Move an occurrence by a rigid transform in the frame of the top-level
   * product: its new placement there is `delta × old`. This is Share's
   * `transform` op once the op's matrix is in the file's frame.
   *
   * @param path The occurrence path, root to leaf, as the source or an
   * earlier edit through this editor names it.
   * @param delta The transform, column-major, rigid.
   * @return {Promise<AP214OccurrenceEditResult>} What was done.
   * @throws {StepSpliceError} If the edit is refused.
   */
  public async transformOccurrence(
      path: readonly number[],
      delta: Matrix4 ): Promise< AP214OccurrenceEditResult > {

    assertRigid( delta )

    return this.move_( path, ( parent, local ) =>
      multiplyMatrix( invertRigid( parent ), multiplyMatrix( delta, multiplyMatrix( parent, local ) ) ) )
  }

  /**
   * Set an occurrence's placement in its parent assembly.
   *
   * @param path The occurrence path.
   * @param local The placement, column-major, rigid: the part's frame in the
   * assembly's.
   * @return {Promise<AP214OccurrenceEditResult>} What was done.
   * @throws {StepSpliceError} If the edit is refused.
   */
  public async setOccurrencePlacement(
      path: readonly number[],
      local: Matrix4 ): Promise< AP214OccurrenceEditResult > {

    assertRigid( local )

    return this.move_( path, () => local )
  }

  /**
   * An occurrence's placement in the top-level product's frame, as the
   * overlay has it now.
   *
   * @param path The occurrence path.
   * @return {Promise<Matrix4>} The placement, column-major.
   * @throws {StepSpliceError} If the path is not an occurrence path.
   */
  public async absolutePlacementOf( path: readonly number[] ): Promise< Matrix4 > {

    const resolved = await this.checkedPath_( path )
    let absolute = IDENTITY_MATRIX

    for ( const occurrence of resolved ) {
      absolute = multiplyMatrix( absolute, await this.localOf_( occurrence ) )
    }

    return absolute
  }

  /**
   * The path that names an occurrence now: the given one, with every
   * occurrence copied by an earlier edit on it replaced by its copy.
   *
   * @param path A path as the source names it.
   * @return {Promise<number[]>} The path now.
   */
  public async resolvePath( path: readonly number[] ): Promise< number[] > {

    await this.index_()

    const resolved: number[] = []

    for ( const occurrence of path ) {
      const copies = this.copiesUnder_.get( resolved.join( ',' ) )

      resolved.push( copies?.get( occurrence ) ?? occurrence )
    }

    return resolved
  }

  /**
   * Move an occurrence.
   *
   * @param path The occurrence path.
   * @param localFor Its new placement in its parent assembly, given the
   * parent's absolute placement and its own placement now.
   * @return {Promise<AP214OccurrenceEditResult>} What was done.
   */
  private async move_(
      path: readonly number[],
      localFor: ( parent: Matrix4, local: Matrix4 ) => Matrix4 ):
    Promise< AP214OccurrenceEditResult > {

    let resolved = await this.checkedPath_( path )
    const leaf = resolved[ resolved.length - 1 ]

    // Everything that can refuse is read before anything is written: the
    // leaf's placement, and every assembly the copies would duplicate.
    const placement = await this.placementOf_( leaf )

    for ( const occurrence of resolved ) {
      await this.checkUnits_( occurrence === leaf ? placement : await this.placementOf_( occurrence ) )
    }

    // Below a copied assembly every assembly on the path is copied too: the
    // copy's occurrences are new uses of it.
    let copying = false

    for ( let index = 0; index < resolved.length - 1; ++index ) {

      const assembly = this.occurrences_.get( resolved[ index ] )![ 1 ]

      copying ||= this.usesOf_.get( assembly )!.size > 1

      if ( copying ) {
        await this.checkCopyable_( assembly )
      }
    }

    let parent = IDENTITY_MATRIX

    for ( const occurrence of resolved.slice( 0, -1 ) ) {
      parent = multiplyMatrix( parent, await this.localOf_( occurrence ) )
    }

    const local = localFor( parent, await this.localOf_( leaf, placement ) )
    const copies = new Map< number, number >()

    resolved = await this.copyShared_( resolved, copies )

    const kind = await this.place_( resolved[ resolved.length - 1 ], local )

    return { kind, path: resolved, copies }
  }

  /**
   * Give each assembly on a path that is used more than once a copy of its
   * own for this path, top down.
   *
   * @param path The resolved path.
   * @param copies Filled with every occurrence copied, source → copy.
   * @return {Promise<number[]>} The path through the copies.
   */
  private async copyShared_(
      path: readonly number[],
      copies: Map< number, number > ): Promise< number[] > {

    const resolved = path.slice()

    for ( let index = 0; index < resolved.length - 1; ++index ) {

      const occurrence = resolved[ index ]
      const assembly = this.occurrences_.get( occurrence )![ 1 ]

      if ( this.usesOf_.get( assembly )!.size <= 1 ) {
        continue
      }

      const partCopies = await this.copyAssembly_( occurrence, assembly )
      const prefix = resolved.slice( 0, index + 1 ).join( ',' )

      this.copiesUnder_.set( prefix, partCopies )

      for ( const [ source, copy ] of partCopies ) {
        copies.set( source, copy )
      }

      resolved[ index + 1 ] = partCopies.get( resolved[ index + 1 ] )!
    }

    return resolved
  }

  /**
   * Copy an assembly for one of its uses, and point that use at the copy.
   *
   * @param use The NAUO that will use the copy.
   * @param assembly Its product_definition.
   * @return {Promise<Map<number, number>>} The assembly's occurrences, source → copy.
   */
  private async copyAssembly_( use: number, assembly: number ): Promise< Map< number, number > > {

    const copy = await this.copyRecord_( assembly, {} )
    const representations = new Map< number, number >()

    this.partsOf_.set( copy, new Set() )
    this.usesOf_.set( copy, new Set() )

    // Its shape: product_definition_shape → shape_definition_representation
    // → a copy of the representation, holding the same items.
    for ( const shape of this.shapesOf_.get( assembly ) ?? [] ) {

      const shapeCopy = await this.copyRecord_( shape, { Definition: copy },
          LAYOUT.productDefinitionShape )

      addTo( this.shapesOf_, copy, shapeCopy )

      for ( const definition of this.definitionsOf_.get( shape ) ?? [] ) {

        const representation = this.representationOf_.get( definition )!
        let representationCopy = representations.get( representation )

        if ( representationCopy === void 0 ) {
          representationCopy = await this.copyRecord_( representation, {} )
          representations.set( representation, representationCopy )
        }

        const definitionCopy = await this.copyRecord_( definition, {
          Definition: shapeCopy,
          UsedRepresentation: representationCopy,
        }, LAYOUT.shapeDefinitionRepresentation )

        addTo( this.definitionsOf_, shapeCopy, definitionCopy )
        this.representationOf_.set( definitionCopy, representationCopy )
        addTo( this.representationUsers_, representationCopy, definitionCopy )
      }
    }

    // Its parts, each placed in the copied representation instead of the
    // original's.
    const partCopies = new Map< number, number >()

    for ( const part of [ ...this.partsOf_.get( assembly ) ?? [] ] ) {

      const partCopy = await this.copyRecord_( part, { RelatingProductDefinition: copy },
          LAYOUT.occurrence )
      const related = this.occurrences_.get( part )![ 1 ]

      this.occurrences_.set( partCopy, [ copy, related ] )
      addTo( this.partsOf_, copy, partCopy )
      addTo( this.usesOf_, related, partCopy )
      partCopies.set( part, partCopy )

      for ( const shape of this.shapesOf_.get( part ) ?? [] ) {

        const shapeCopy = await this.copyRecord_( shape, { Definition: partCopy },
            LAYOUT.productDefinitionShape )

        addTo( this.shapesOf_, partCopy, shapeCopy )

        for ( const cdsr of this.placementsOf_.get( shape ) ?? [] ) {

          const relation = await this.copyRelation_( this.relationOf_.get( cdsr )!, representations )
          const cdsrCopy = this.records_.append( 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION', [
            encodeStepValue( stepRef( relation ) ),
            encodeStepValue( stepRef( shapeCopy ) ),
          ] )

          this.setRelation_( cdsrCopy, relation )
          addTo( this.placementsOf_, shapeCopy, cdsrCopy )
        }
      }
    }

    // Point the use at the copy, and its placement at the copied
    // representation.
    const [ relating ] = this.occurrences_.get( use )!
    const useArgs = ( await this.records_.argumentsOf( use ) ).slice()

    useArgs[ field( LAYOUT.occurrence, 'RelatedProductDefinition' ) ] =
      encodeStepValue( stepRef( copy ) )
    this.records_.write( use, useArgs )
    this.occurrences_.set( use, [ relating, copy ] )
    this.usesOf_.get( assembly )!.delete( use )
    this.usesOf_.get( copy )!.add( use )

    for ( const shape of this.shapesOf_.get( use ) ?? [] ) {
      for ( const cdsr of [ ...this.placementsOf_.get( shape ) ?? [] ] ) {

        // Complex: placementOf_ read every placement on the path before this.
        const held = await this.relationOfRecord_( this.relationOf_.get( cdsr )! ) as ComplexRelation

        await this.relate_( cdsr, held.parts.map( ( part ) =>
          part.typeName === RELATIONSHIP_PART ?
            { ...part, args: swapRepresentations( part.args, representations ) } : part ) )
      }
    }

    return partCopies
  }

  /**
   * Refuse to copy an assembly whose copy would not draw as the original
   * does.
   *
   * @param assembly The product_definition.
   */
  private async checkCopyable_( assembly: number ): Promise< void > {

    for ( const shape of this.shapesOf_.get( assembly ) ?? [] ) {
      for ( const definition of this.definitionsOf_.get( shape ) ?? [] ) {

        const representation = this.representationOf_.get( definition )!

        if ( this.records_.typeOf( representation ) === COMPLEX_TYPE_ID ) {
          throw new StepSpliceError( `#${representation} is a complex record; it is not copied` )
        }

        if ( this.otherwiseReferenced_.has( representation ) ) {
          throw new StepSpliceError(
              `#${assembly} is used more than once, and other relationships use its ` +
              `representation #${representation}: it is not copied, so its parts cannot be ` +
              'moved one use at a time' )
        }

        if ( this.representationUsers_.get( representation )!.size > 1 ) {
          throw new StepSpliceError(
              `#${representation} is the shape of more than one product; it is not copied` )
        }
      }
    }

    for ( const part of this.partsOf_.get( assembly ) ?? [] ) {
      for ( const shape of this.shapesOf_.get( part ) ?? [] ) {
        for ( const cdsr of this.placementsOf_.get( shape ) ?? [] ) {
          await this.relationOfRecord_( this.relationOf_.get( cdsr )! )
        }
      }
    }
  }

  /**
   * Copy a relationship with representations swapped for their copies.
   *
   * @param relation The relationship, complex or simple.
   * @param representations Source representation → copy.
   * @return {Promise<number>} The copy.
   */
  private async copyRelation_(
      relation: number,
      representations: ReadonlyMap< number, number > ): Promise< number > {

    const held = await this.relationOfRecord_( relation )
    const swap = ( args: readonly StepArgumentText[] ) => swapRepresentations( args, representations )

    const copy = held.complex ?
      this.records_.appendComplex( held.parts.map( ( part ) =>
        part.typeName === RELATIONSHIP_PART ? { ...part, args: swap( part.args ) } : part ) ) :
      this.records_.append( this.typeNameOf_( relation ), swap( held.args ) )

    const transformation = this.transformationOf_( held )

    if ( transformation !== void 0 ) {
      addTo( this.transformationUsers_, transformation, copy )
    }

    return copy
  }

  /**
   * Give an occurrence a new placement in its parent assembly.
   *
   * @param occurrence The NAUO, unique to its path by now.
   * @param local The part's frame in the assembly's.
   * @return {Promise<'placed' | 'updated'>} What was done.
   */
  private async place_( occurrence: number, local: Matrix4 ): Promise< 'placed' | 'updated' > {

    const placement = await this.placementOf_( occurrence )
    const childAxis = await readAxisPlacement( this.records_, this.axes_, placement.childItem )
    // The relationship maps the part's frame into the assembly's as
    // parent ∘ child⁻¹ (`AP214GeometryExtraction#doTransforms`): keep the
    // child's item, which its other uses share, and solve for the parent's.
    const parentAxis = multiplyMatrix( local, childAxis )
    const owned =
      this.transformationUsers_.get( placement.transformation )!.size === 1 &&
      this.relationUsers_.get( placement.relation )!.size === 1
    const minted = owned ? this.minted_.get( placement.transformation ) : void 0

    if ( minted !== void 0 && minted.axis === placement.parentItem ) {

      rewriteAxisPlacement( this.records_, this.axes_, minted, parentAxis )

      return 'updated'
    }

    const axis = appendAxisPlacement( this.records_, this.axes_, parentAxis, false )
    const layout = LAYOUT.itemDefinedTransformation
    const transformationArgs = ( await this.records_.argumentsOf( placement.transformation ) ).slice()

    transformationArgs[ field( layout, placement.parentFirst ? 'TransformItem1' : 'TransformItem2' ) ] =
      encodeStepValue( stepRef( axis.axis ) )

    await this.addItem_( placement.parentRepresentation, axis.axis )

    if ( owned ) {

      this.records_.write( placement.transformation, transformationArgs )
      this.minted_.set( placement.transformation, axis )

      return 'placed'
    }

    // Shared with another occurrence's placement: a transformation and a
    // relationship of this occurrence's own.
    const transformation = this.records_.append( 'ITEM_DEFINED_TRANSFORMATION', transformationArgs )
    // Complex: placementOf_ found its transformation in a part.
    const held = await this.relationOfRecord_( placement.relation ) as ComplexRelation

    await this.relate_( placement.cdsr, held.parts.map( ( part ) =>
      part.typeName !== WITH_TRANSFORMATION_PART ? part :
        { ...part, args: [ encodeStepValue( stepRef( transformation ) ) ] } ) )
    this.minted_.set( transformation, axis )

    return 'placed'
  }

  /**
   * Give a CDSR a relationship with these parts, leaving no relationship
   * behind that nothing uses: conway's reader takes a relationship no CDSR
   * holds for a plain binding of two representations
   * (`AP214GeometryExtraction`, conway#597), so a stray copy would draw its
   * part a second time. The CDSR's relationship, if it alone holds it, is
   * rewritten in place when this editor appended it, and removed when it is
   * the source's (a source complex record can be removed, not replaced).
   *
   * @param cdsr The CDSR.
   * @param parts The relationship's entities.
   * @return {Promise<number>} The relationship it holds now.
   */
  private async relate_( cdsr: number, parts: readonly StepRecordPart[] ): Promise< number > {

    const current = this.relationOf_.get( cdsr )!
    const sole = this.relationUsers_.get( current )!.size === 1
    const before = this.transformationOf_( await this.relationOfRecord_( current ) )
    const after = this.transformationOf_( { complex: true, parts } )

    if ( sole && this.records_.overlay.appendedRecord( current ) !== void 0 ) {

      this.records_.writeParts( current, parts )

      if ( before !== void 0 ) {
        this.transformationUsers_.get( before )?.delete( current )
      }

      if ( after !== void 0 ) {
        addTo( this.transformationUsers_, after, current )
      }

      return current
    }

    const relation = this.records_.appendComplex( parts )
    const cdsrArgs = ( await this.records_.argumentsOf( cdsr ) ).slice()

    cdsrArgs[ field( LAYOUT.contextDependentShapeRepresentation, 'RepresentationRelation' ) ] =
      encodeStepValue( stepRef( relation ) )
    this.records_.write( cdsr, cdsrArgs )
    this.setRelation_( cdsr, relation )

    if ( after !== void 0 ) {
      addTo( this.transformationUsers_, after, relation )
    }

    if ( sole ) {

      this.records_.overlay.remove( current )

      if ( before !== void 0 ) {
        this.transformationUsers_.get( before )?.delete( current )
      }
    }

    return relation
  }

  /**
   * List an axis placement in a representation's items, unless it is already.
   *
   * @param representation The representation.
   * @param item The axis placement.
   */
  private async addItem_( representation: number, item: number ): Promise< void > {

    const args = ( await this.records_.argumentsOf( representation ) ).slice()
    const offset = field( LAYOUT.representation, 'Items' )
    const items = referencesOf( args[ offset ] )

    if ( items === void 0 ) {
      throw new StepSpliceError( `#${representation}.items is not a list of references` )
    }

    if ( items.includes( item ) ) {
      return
    }

    args[ offset ] = encodeStepValue( [ ...items, item ].map( stepRef ) )
    this.records_.write( representation, args )
  }

  /**
   * An occurrence's placement in its parent assembly.
   *
   * @param occurrence The NAUO.
   * @param placement Its placement records, if already read.
   * @return {Promise<Matrix4>} The part's frame in the assembly's.
   */
  private async localOf_(
      occurrence: number,
      placement?: OccurrencePlacement ): Promise< Matrix4 > {

    const read = placement ?? await this.placementOf_( occurrence )
    const parent = await readAxisPlacement( this.records_, this.axes_, read.parentItem )
    const child = await readAxisPlacement( this.records_, this.axes_, read.childItem )

    return multiplyMatrix( parent, invertRigid( child ) )
  }

  /**
   * The records that place an occurrence in its parent assembly.
   *
   * @param occurrence The NAUO.
   * @return {Promise<OccurrencePlacement>} Its placement.
   * @throws {StepSpliceError} If it is not placed by one CDSR with an
   * item_defined_transformation.
   */
  private async placementOf_( occurrence: number ): Promise< OccurrencePlacement > {

    const cdsrs = [ ...this.shapesOf_.get( occurrence ) ?? [] ]
      .flatMap( ( shape ) => [ ...this.placementsOf_.get( shape ) ?? [] ] )

    if ( cdsrs.length !== 1 ) {
      throw new StepSpliceError( cdsrs.length === 0 ?
        `#${occurrence} is not placed by a context_dependent_shape_representation` :
        `#${occurrence} is placed by ${cdsrs.length} context_dependent_shape_representations` )
    }

    const cdsr = cdsrs[ 0 ]
    const relation = this.relationOf_.get( cdsr )!
    const held = await this.relationOfRecord_( relation )
    const transformation = this.transformationOf_( held )

    if ( transformation === void 0 ||
         this.records_.typeOf( transformation ) !== item_defined_transformation.expectedType ) {
      throw new StepSpliceError(
          `#${occurrence} is not placed by an item_defined_transformation; only that is edited` )
    }

    const relationship = held.complex ?
      held.parts.find( ( part ) => part.typeName === RELATIONSHIP_PART )!.args : held.args
    const rep1 = referenceOf( relationship[ field( LAYOUT.representationRelationship, 'Rep1' ) ] )
    const rep2 = referenceOf( relationship[ field( LAYOUT.representationRelationship, 'Rep2' ) ] )
    const [ relating ] = this.occurrences_.get( occurrence )!
    // Exporters disagree on the order (AS1 writes (part, assembly),
    // SolidWorks (assembly, part)); the reader takes rep_1 as the part's
    // unless rep_1 is the assembly's own (`AP214GeometryExtraction`, the
    // CDSR orientation check). The same rule here, so an edit moves what
    // the reader draws.
    const parentFirst = rep1 !== void 0 && this.isRepresentationOf_( rep1, relating ) &&
      rep2 !== void 0 && !this.isRepresentationOf_( rep2, relating )
    const parentRepresentation = parentFirst ? rep1 : rep2

    if ( parentRepresentation === void 0 ) {
      throw new StepSpliceError( `#${relation} does not name its representations` )
    }

    const args = await this.records_.argumentsOf( transformation )
    const layout = LAYOUT.itemDefinedTransformation
    const item1 = referenceOf( args[ field( layout, 'TransformItem1' ) ] )
    const item2 = referenceOf( args[ field( layout, 'TransformItem2' ) ] )

    if ( item1 === void 0 || item2 === void 0 ) {
      throw new StepSpliceError( `#${transformation}'s items are not references` )
    }

    return {
      cdsr,
      relation,
      transformation,
      parentFirst,
      parentRepresentation,
      childRepresentation: parentFirst ? rep2 : rep1,
      parentItem: parentFirst ? item1 : item2,
      childItem: parentFirst ? item2 : item1,
    }
  }

  /**
   * Refuse a placement whose two representations are in different length
   * units. The reader scales such a relationship's basis by the ratio of
   * the two (`AP214GeometryExtraction#doTransforms`, conway#308), so it
   * draws something no rigid placement written here would give: a move
   * through it would land somewhere else than asked (codex on conway#869).
   * A representation with no length unit is taken as agreeing, as the
   * reader takes it.
   *
   * @param placement The occurrence's placement.
   * @throws {StepSpliceError} When the units differ.
   */
  private async checkUnits_( placement: OccurrencePlacement ): Promise< void > {

    if ( placement.childRepresentation === void 0 ) {
      return
    }

    const parent = await this.metresPerUnitOf_( placement.parentRepresentation )
    const child = await this.metresPerUnitOf_( placement.childRepresentation )

    if ( parent !== void 0 && child !== void 0 && parent !== child ) {
      throw new StepSpliceError(
          `#${placement.relation} relates representations in different length units ` +
          `(${child} m and ${parent} m per unit); placements across them are not edited` )
    }
  }

  /**
   * The size of a representation's length unit. A copy made by this editor
   * keeps its source's context, so it is read through the record's own
   * reference and the context is always a source entity.
   *
   * @param representation The representation, source or appended.
   * @return {Promise<number | undefined>} Metres per unit, or undefined when
   * its context assigns none the reader would use.
   */
  private async metresPerUnitOf_( representation: number ): Promise< number | undefined > {

    const context = referenceOf(
        ( await this.records_.argumentsOf( representation ) )[
          field( LAYOUT.representation, 'ContextOfItems' ) ] )
    const entity = context === void 0 ? void 0 : this.model_.getElementByExpressID( context )
    const unit = entity?.findVariant( global_unit_assigned_context )?.units?.
      find( ( candidate ) => candidate.findVariant( length_unit ) )?.findVariant( length_unit ) as
        length_unit | undefined

    return unit === void 0 ? void 0 : ap214MetresPerUnit( unit )
  }

  /**
   * Is a representation the shape of a product definition?
   *
   * @param representation The representation.
   * @param definition The product_definition.
   * @return {boolean} True if one of its shapes uses it.
   */
  private isRepresentationOf_( representation: number, definition: number ): boolean {

    for ( const shape of this.shapesOf_.get( definition ) ?? [] ) {
      for ( const sdr of this.definitionsOf_.get( shape ) ?? [] ) {
        if ( this.representationOf_.get( sdr ) === representation ) {
          return true
        }
      }
    }

    return false
  }

  /**
   * Check and resolve an occurrence path.
   *
   * @param path The path.
   * @return {Promise<number[]>} The path now ({@link resolvePath}).
   * @throws {StepSpliceError} If it is not a chain of occurrences from a
   * top-level product.
   */
  private async checkedPath_( path: readonly number[] ): Promise< number[] > {

    if ( path.length === 0 ) {
      throw new StepSpliceError( 'A top-level product is not placed in an assembly; nothing to move' )
    }

    const resolved = await this.resolvePath( path )

    resolved.forEach( ( occurrence, index ) => {

      const ends = this.occurrences_.get( occurrence )

      if ( ends === void 0 ) {
        throw new StepSpliceError( index === resolved.length - 1 && index > 0 ?
          `#${path[ index ]} is not an occurrence (a body of a part is moved with its part)` :
          `#${path[ index ]} is not a next_assembly_usage_occurrence` )
      }

      if ( index === 0 ? ( this.usesOf_.get( ends[ 0 ] )?.size ?? 0 ) > 0 :
        this.occurrences_.get( resolved[ index - 1 ] )![ 1 ] !== ends[ 0 ] ) {
        throw new StepSpliceError( index === 0 ?
          `#${path[ 0 ]} is not in a top-level product` :
          `#${path[ index ]} is not a part of #${path[ index - 1 ]}'s product` )
      }
    } )

    return resolved
  }

  /**
   * A relationship record, complex or simple, as held now.
   *
   * @param relation The record.
   * @return {Promise<Relation>} Its parts or arguments.
   */
  private async relationOfRecord_( relation: number ): Promise< Relation > {

    return this.records_.typeOf( relation ) === COMPLEX_TYPE_ID ?
      { complex: true, parts: await this.records_.partsOf( relation ) } :
      { complex: false, args: await this.records_.argumentsOf( relation ) }
  }

  /**
   * The transformation a relationship carries, if it is one with a transformation.
   *
   * @param held The relationship.
   * @return {number | undefined} The transformation operator.
   */
  private transformationOf_( held: Relation ): number | undefined {

    if ( !held.complex ) {
      return
    }

    const part = held.parts.find( ( candidate ) => candidate.typeName === WITH_TRANSFORMATION_PART )

    return part === void 0 ? void 0 : referenceOf(
        part.args[ field( LAYOUT.withTransformation, 'TransformationOperator' ) ] )
  }

  /**
   * Record that a CDSR uses a relationship.
   *
   * @param cdsr The CDSR.
   * @param relation Its relationship.
   */
  private setRelation_( cdsr: number, relation: number ): void {

    const previous = this.relationOf_.get( cdsr )

    if ( previous !== void 0 ) {
      this.relationUsers_.get( previous )?.delete( cdsr )
    }

    this.relationOf_.set( cdsr, relation )
    addTo( this.relationUsers_, relation, cdsr )
  }

  /**
   * Append a copy of a simple record, some references replaced.
   *
   * @param source The record.
   * @param references Attribute name → the express ID to write there.
   * @param layout Where those attributes are.
   * @return {Promise<number>} The copy.
   */
  private async copyRecord_(
      source: number,
      references: Readonly< Record< string, number > >,
      layout?: Layout ): Promise< number > {

    const args = ( await this.records_.argumentsOf( source ) ).slice()

    for ( const [ name, reference ] of Object.entries( references ) ) {
      args[ field( layout!, name ) ] = encodeStepValue( stepRef( reference ) )
    }

    return this.records_.append( this.typeNameOf_( source ), args )
  }

  /**
   * A record's entity name, for a copy of it.
   *
   * @param expressID The record.
   * @return {string} Its name.
   */
  private typeNameOf_( expressID: number ): string {

    const appended = this.records_.overlay.appendedRecord( expressID )

    if ( appended !== void 0 ) {
      return appended.typeName
    }

    return ap214TypeName( this.records_.typeOf( expressID ) as EntityTypesAP214 )
  }

  /**
   * Read the assembly structure and its placements once.
   *
   * @return {Promise<void>}
   */
  private async index_(): Promise< void > {

    if ( this.indexed_ ) {
      return
    }

    const records = this.records_
    const reference = async ( id: number, layout: Layout, name: string ) =>
      referenceOf( ( await records.argumentsOf( id ) )[ field( layout, name ) ] )

    for ( const occurrence of records.recordsOf( next_assembly_usage_occurrence.query ) ) {

      const relating = await reference( occurrence, LAYOUT.occurrence, 'RelatingProductDefinition' )
      const related = await reference( occurrence, LAYOUT.occurrence, 'RelatedProductDefinition' )

      if ( relating !== void 0 && related !== void 0 ) {
        this.occurrences_.set( occurrence, [ relating, related ] )
        addTo( this.partsOf_, relating, occurrence )
        addTo( this.usesOf_, related, occurrence )
      }
    }

    for ( const definition of records.recordsOf( product_definition.query ) ) {
      this.partsOf_.set( definition, this.partsOf_.get( definition ) ?? new Set() )
      this.usesOf_.set( definition, this.usesOf_.get( definition ) ?? new Set() )
    }

    for ( const shape of records.recordsOf( product_definition_shape.query ) ) {

      const definition = await reference( shape, LAYOUT.productDefinitionShape, 'Definition' )

      if ( definition !== void 0 ) {
        addTo( this.shapesOf_, definition, shape )
      }
    }

    for ( const sdr of records.recordsOf( shape_definition_representation.query ) ) {

      const layout = LAYOUT.shapeDefinitionRepresentation
      const shape = await reference( sdr, layout, 'Definition' )
      const representation = await reference( sdr, layout, 'UsedRepresentation' )

      if ( shape !== void 0 && representation !== void 0 ) {
        addTo( this.definitionsOf_, shape, sdr )
        this.representationOf_.set( sdr, representation )
        addTo( this.representationUsers_, representation, sdr )
      }
    }

    const placingRelations = new Set< number >()

    for ( const cdsr of records.recordsOf( context_dependent_shape_representation.query ) ) {

      const layout = LAYOUT.contextDependentShapeRepresentation
      const relation = await reference( cdsr, layout, 'RepresentationRelation' )
      const shape = await reference( cdsr, layout, 'RepresentedProductRelation' )

      if ( relation === void 0 || shape === void 0 ) {
        continue
      }

      addTo( this.placementsOf_, shape, cdsr )
      this.setRelation_( cdsr, relation )
      placingRelations.add( relation )

      const transformation = this.transformationOf_( await this.relationOfRecord_( relation ) )

      if ( transformation !== void 0 ) {
        addTo( this.transformationUsers_, transformation, relation )
      }
    }

    // Representations something other than a CDSR or an SDR points at: a
    // plain shape_representation_relationship binding a multibody part's
    // bodies, a representation_map instancing it. A copied assembly would
    // leave those on the original.
    for ( const relation of records.recordsOf( representation_relationship.query ) ) {

      if ( placingRelations.has( relation ) ) {
        continue
      }

      // Complex as often as not (a multibody part's binding can carry a
      // transformation): read through its parts, as a placing one is.
      const held = await this.relationOfRecord_( relation )

      // A transformation it shares with a placement is not the placement's
      // own: the reader applies it here too (doTransforms), so a move must
      // copy it rather than rewrite it in place.
      const transformation = this.transformationOf_( held )

      if ( transformation !== void 0 ) {
        addTo( this.transformationUsers_, transformation, relation )
      }

      const args = held.complex ?
        held.parts.find( ( part ) => part.typeName === RELATIONSHIP_PART )?.args ?? [] : held.args

      for ( const name of [ 'Rep1', 'Rep2' ] ) {

        const representation = referenceOf( args[ field( LAYOUT.representationRelationship, name ) ] )

        if ( representation !== void 0 ) {
          this.otherwiseReferenced_.add( representation )
        }
      }
    }

    for ( const map of records.recordsOf( representation_map.query ) ) {

      const representation =
        await reference( map, LAYOUT.representationMap, 'MappedRepresentation' )

      if ( representation !== void 0 ) {
        this.otherwiseReferenced_.add( representation )
      }
    }

    this.indexed_ = true
  }
}
