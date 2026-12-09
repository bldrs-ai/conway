import { IIndexSetCursor } from '../core/i_index_set_cursor'
import { extractOneHotLow } from '../indexing/bit_operations'
import StepStringParser from '../step/parsing/step_string_parser'
import { recordBody } from '../step/writing/step_attribute_edit'
import { StepArgumentText, StepEditOverlay } from '../step/writing/step_edit_overlay'
import { StepToken, lexStep } from '../step/writing/step_lexer'
import { splitStepArguments } from '../step/writing/step_record_arguments'
import { StepSpliceError } from '../step/writing/step_splice_writer'
import {
  STEP_NULL,
  StepValue,
  encodeStepString,
  encodeStepValue,
  stepRef,
  stepTyped,
} from '../step/writing/step_value_encoder'
import {
  IfcComplexProperty as Ifc4ComplexProperty,
  IfcExtendedProperties as Ifc4ExtendedProperties,
  IfcObjectDefinition as Ifc4ObjectDefinition,
  IfcPropertySet as Ifc4PropertySet,
  IfcPropertySingleValue as Ifc4PropertySingleValue,
  IfcRelDefinesByProperties as Ifc4RelDefinesByProperties,
  IfcTypeObject as Ifc4TypeObject,
} from './ifc4_gen'
import {
  IfcComplexProperty as Ifc4x3ComplexProperty,
  IfcExtendedProperties as Ifc4x3ExtendedProperties,
  IfcObjectDefinition as Ifc4x3ObjectDefinition,
  IfcPropertySet as Ifc4x3PropertySet,
  IfcPropertySingleValue as Ifc4x3PropertySingleValue,
  IfcRelDefinesByProperties as Ifc4x3RelDefinesByProperties,
  IfcTypeObject as Ifc4x3TypeObject,
} from './ifc4x3_gen'
import Ifc4x3StepModel from './ifc4x3_step_model'
import { mintIfcGlobalId } from './ifc_global_id'
import IfcStepModel from './ifc_step_model'


/** A model the property editor works on. */
export type AnyIfcStepModel = IfcStepModel | Ifc4x3StepModel

/**
 * What {@link IfcPropertyEditor#setProperty} did, for a caller (an edit log,
 * the assistant) that reports it.
 *
 * - `updated`: the property's value was set in place; nothing else shares it.
 * - `replaced`: the property was shared with another pset, so a new one
 *   took its place in this pset.
 * - `added`: the pset had no property of that name; one was added to it.
 * - `copied`: the pset was shared with other objects, so the object got its
 *   own copy (a new pset, and a new relationship unless the object's own
 *   relationship could be repointed), and the others kept the original.
 * - `created`: the object had no pset of that name; one was created.
 */
export type IfcPropertyEditKind = 'updated' | 'replaced' | 'added' | 'copied' | 'created'

export interface IfcPropertyEditResult {
  readonly kind: IfcPropertyEditKind
  /** The IfcPropertySingleValue that now holds the value. */
  readonly property: number
  /** The IfcPropertySet the object now reads it through. */
  readonly propertySet: number
  /** The IfcRelDefinesByProperties relating them. */
  readonly relation: number
}

export interface IfcPropertyEditorOptions {
  /** Fills a GlobalId's bytes; tests pass a deterministic one. */
  readonly random?: ( bytes: Uint8Array ) => Uint8Array
}

/** The entity types the editor reads, from the model's own schema. */
interface PropertyTypes {
  readonly objectQuery: readonly number[]
  readonly relationQuery: readonly number[]
  readonly relation: number
  readonly propertySetQuery: readonly number[]
  readonly propertySet: number
  readonly singleValue: number
  readonly complexQuery: readonly number[]
  readonly extendedQuery: readonly number[]
  readonly typeObjectQuery: readonly number[]
}

const IFC4_TYPES: PropertyTypes = {
  objectQuery: Ifc4ObjectDefinition.query,
  relationQuery: Ifc4RelDefinesByProperties.query,
  relation: Ifc4RelDefinesByProperties.expectedType,
  propertySetQuery: Ifc4PropertySet.query,
  propertySet: Ifc4PropertySet.expectedType,
  singleValue: Ifc4PropertySingleValue.expectedType,
  complexQuery: Ifc4ComplexProperty.query,
  extendedQuery: Ifc4ExtendedProperties.query,
  typeObjectQuery: Ifc4TypeObject.query,
}

const IFC4X3_TYPES: PropertyTypes = {
  objectQuery: Ifc4x3ObjectDefinition.query,
  relationQuery: Ifc4x3RelDefinesByProperties.query,
  relation: Ifc4x3RelDefinesByProperties.expectedType,
  propertySetQuery: Ifc4x3PropertySet.query,
  propertySet: Ifc4x3PropertySet.expectedType,
  singleValue: Ifc4x3PropertySingleValue.expectedType,
  complexQuery: Ifc4x3ComplexProperty.query,
  extendedQuery: Ifc4x3ExtendedProperties.query,
  typeObjectQuery: Ifc4x3TypeObject.query,
}

const TYPE_NAME = {
  relation: 'IFCRELDEFINESBYPROPERTIES',
  propertySet: 'IFCPROPERTYSET',
  singleValue: 'IFCPROPERTYSINGLEVALUE',
} as const

const utf8 = new TextEncoder()

/** IFC4's list form of RelatingPropertyDefinition. */
const DEFINITION_SET = 'IFCPROPERTYSETDEFINITIONSET'

/** What a rel's RelatingPropertyDefinition names. */
interface Definition {
  readonly members: readonly number[]
  /** Written as `IFCPROPERTYSETDEFINITIONSET((…))` rather than `#n`. */
  readonly isSet: boolean
}

/**
 * The explicit attributes of the records the editor reads and writes, by
 * position. They are the same in IFC2X3, IFC4 and IFC4X3 (4X3 renames
 * IfcProperty.Description to Specification, at the same place). Written out
 * rather than read from the schema's reflection, which lists inverse
 * attributes as positional fields too (see `reflectedFields`), so it would
 * give an IfcPropertySet seven arguments.
 */
interface Layout {
  readonly arity: number
  readonly offsets: Readonly< Record< string, number > >
}

const ROOT = { GlobalId: 0, OwnerHistory: 1, Name: 2, Description: 3 }

const LAYOUT = {
  relation: {
    arity: 6,
    offsets: { ...ROOT, RelatedObjects: 4, RelatingPropertyDefinition: 5 },
  },
  propertySet: {
    arity: 5,
    offsets: { ...ROOT, HasProperties: 4 },
  },
  singleValue: {
    arity: 4,
    offsets: { Name: 0, NominalValue: 2 },
  },
} as const satisfies Record< string, Layout >

/**
 * Where the other holders keep their lists, by position (the generated
 * getters' offsets; the same in IFC4 and IFC4X3).
 */
const COMPLEX_HAS_PROPERTIES = 3
const EXTENDED_PROPERTIES = 2
const TYPE_HAS_PROPERTY_SETS = 5

/** Which pset an object reads a name through, and which rel says so. */
interface Binding {
  readonly relation: number
  readonly propertySet: number
}

/**
 * Set IFC property values through a {@link StepEditOverlay}, keeping every
 * object that shares a property set as it was.
 *
 * In IFC one IfcPropertySet, and one IfcPropertySingleValue, are commonly
 * shared: an exporter writes `Pset_WallCommon` once and relates it to every
 * wall with the same values through one IfcRelDefinesByProperties. Setting
 * a value on one wall must not change the others, so the editor copies on
 * write: whatever the edit would change and something else also reads gets
 * a copy, with a fresh GlobalId, and only the edited object is pointed at
 * the copy. Records nothing else reads are edited in place.
 *
 * It finds who reads what by reading every IfcRelDefinesByProperties,
 * IfcPropertySet, IfcTypeObject, IfcComplexProperty and IfcExtendedProperties
 * once, at the first edit — raw argument text, never
 * materialised entities — and keeps that index current through its own
 * edits. Edits made to the same overlay by anything else are not seen;
 * route a model's property edits through one editor.
 *
 * Only IfcPropertySingleValue is written. A pset whose property of that
 * name is of another kind (enumerated, bounded, …) is refused rather than
 * having the property's kind changed under it; so is an object that reads
 * two psets of the same name, or one pset through two relationships.
 *
 * Share `design/new/create-engine.md` §B2 places this in the splice-writer
 * plan; `design/new/streaming-federated-loader.md` §"Toward editing" is the
 * overlay it writes into.
 */
export class IfcPropertyEditor {

  private readonly types_: PropertyTypes
  private readonly random_?: ( bytes: Uint8Array ) => Uint8Array

  private indexed_ = false
  /** object → rels whose RelatedObjects hold it. */
  private readonly relationsByObject_ = new Map< number, Set< number > >()
  /** pset → rels whose RelatingPropertyDefinition it is. */
  private readonly relationsBySet_ = new Map< number, Set< number > >()
  /**
   * property → records that hold it: psets' HasProperties, and the other
   * holders a property set's edit would leak into (IfcComplexProperty
   * .HasProperties, IfcExtendedProperties.Properties).
   */
  private readonly holdersByProperty_ = new Map< number, Set< number > >()
  /** pset → type objects whose HasPropertySets hold it. */
  private readonly typesBySet_ = new Map< number, Set< number > >()

  /**
   * @param model The source model (IFC2X3, IFC4 or IFC4X3).
   * @param overlay The overlay the edits are recorded in.
   * @param options Options.
   */
  constructor(
      private readonly model: AnyIfcStepModel,
      private readonly overlay: StepEditOverlay,
      options: IfcPropertyEditorOptions = {} ) {

    this.types_ = model instanceof Ifc4x3StepModel ? IFC4X3_TYPES : IFC4_TYPES
    this.random_ = options.random
  }

  /**
   * Set one object's property, as the object reads it: `propertySetName`
   * names the pset among those related to the object, `propertyName` the
   * IfcPropertySingleValue in it.
   *
   * @param objectID The object (an IfcObjectDefinition, e.g. a wall).
   * @param propertySetName The pset's Name, e.g. `Pset_WallCommon`.
   * @param propertyName The property's Name, e.g. `FireRating`.
   * @param value The NominalValue: a typed value such as
   * `stepTyped('IFCLABEL', 'REI 60')`, or `STEP_NULL` for none.
   * @return {Promise<IfcPropertyEditResult>} What was done.
   * @throws {StepSpliceError} If the edit is refused.
   */
  public async setProperty(
      objectID: number,
      propertySetName: string,
      propertyName: string,
      value: StepValue ): Promise< IfcPropertyEditResult > {

    const kind = typeof value === 'object' && !Array.isArray( value ) ?
      ( value as { stepKind: string } ).stepKind : void 0

    if ( kind !== 'typed' && kind !== 'null' ) {
      throw new StepSpliceError(
          'A NominalValue is an IfcValue SELECT: pass a typed value, e.g. IFCLABEL(…), or $' )
    }

    await this.index_()

    const objectArgs = await this.argumentsOf_( objectID )
    const objectType = this.typeOf_( objectID )

    if ( objectType === void 0 || !this.types_.objectQuery.includes( objectType ) ) {
      throw new StepSpliceError( `#${objectID} is not an IfcObjectDefinition` )
    }
    const binding = await this.bindingFor_( objectID, propertySetName )
    const encodedValue = encodeStepValue( value )

    if ( binding === void 0 ) {
      return this.createSet_( objectID, objectArgs, propertySetName, propertyName, encodedValue )
    }

    const setLayout = LAYOUT.propertySet
    const setArgs = await this.argumentsOf_( binding.propertySet )
    const properties = referencesOf( setArgs[ field( setLayout, 'HasProperties' ) ] )

    if ( properties === void 0 ) {
      throw new StepSpliceError( `#${binding.propertySet}.HasProperties is not a list of references` )
    }

    const existing = await this.findProperty_( properties, propertyName, binding.propertySet )
    const valueLayout = LAYOUT.singleValue
    const valueOffset = field( valueLayout, 'NominalValue' )
    const setShared = await this.isSetShared_( binding )

    if ( existing !== void 0 && !setShared &&
         ( this.holdersByProperty_.get( existing )?.size ?? 0 ) <= 1 ) {

      const args = ( await this.argumentsOf_( existing ) ).slice()

      args[ valueOffset ] = encodedValue
      this.write_( existing, args )

      return { kind: 'updated', property: existing, ...binding }
    }

    // A new property: a copy of the existing one (its Description / Unit
    // kept) with the new value, or a fresh one.
    const property = this.overlay.allocateExpressID()
    let propertyArgs: StepArgumentText[]

    if ( existing !== void 0 ) {
      propertyArgs = ( await this.argumentsOf_( existing ) ).slice()
      propertyArgs[ valueOffset ] = encodedValue
    } else {
      propertyArgs = this.newSingleValue_( propertyName, encodedValue )
    }

    this.overlay.appendArgumentsWithID( property, TYPE_NAME.singleValue, propertyArgs )

    const nextProperties = existing !== void 0 ?
      properties.map( ( id ) => id === existing ? property : id ) :
      [ ...properties, property ]

    if ( !setShared ) {

      const args = setArgs.slice()

      args[ field( setLayout, 'HasProperties' ) ] = encodeStepValue( nextProperties.map( stepRef ) )
      this.write_( binding.propertySet, args )
      this.relink_( this.holdersByProperty_, binding.propertySet, properties, nextProperties )

      return { kind: existing !== void 0 ? 'replaced' : 'added', property, ...binding }
    }

    return this.copySet_( objectID, binding, setArgs, nextProperties, property )
  }

  /**
   * The object's own copy of a shared pset, and the rel that relates it.
   *
   * @param objectID The object.
   * @param binding The shared pset and the rel the object reads it through.
   * @param setArgs The shared pset's arguments.
   * @param nextProperties The copy's HasProperties.
   * @param property The property that holds the new value.
   * @return {Promise<IfcPropertyEditResult>} What was done.
   */
  private async copySet_(
      objectID: number,
      binding: Binding,
      setArgs: readonly StepArgumentText[],
      nextProperties: readonly number[],
      property: number ): Promise< IfcPropertyEditResult > {

    const setLayout = LAYOUT.propertySet
    const relationLayout = LAYOUT.relation
    const relatedOffset = field( relationLayout, 'RelatedObjects' )
    const definitionOffset = field( relationLayout, 'RelatingPropertyDefinition' )

    const copy = this.overlay.allocateExpressID()
    const copyArgs = setArgs.slice()

    copyArgs[ field( setLayout, 'GlobalId' ) ] = this.globalId_()
    copyArgs[ field( setLayout, 'HasProperties' ) ] = encodeStepValue( nextProperties.map( stepRef ) )
    this.overlay.appendArgumentsWithID( copy, TYPE_NAME.propertySet, copyArgs )
    this.relink_( this.holdersByProperty_, copy, [], nextProperties )

    const relationArgs = ( await this.argumentsOf_( binding.relation ) ).slice()
    const related = referencesOf( relationArgs[ relatedOffset ] ) as number[]
    const definition = definitionOf( relationArgs[ definitionOffset ] ) as Definition
    // The rel's definition with the copy in the shared set's place. An
    // IFCPROPERTYSETDEFINITIONSET keeps its other members, which the object
    // still reads.
    const nextMembers = definition.members.map( ( id ) => id === binding.propertySet ? copy : id )
    const nextDefinition = definition.isSet ?
      encodeStepValue( stepTyped( DEFINITION_SET, nextMembers.map( stepRef ) ) ) :
      encodeStepValue( stepRef( copy ) )

    // A list may name an object twice (`(#3,#3)`); it is still one object.
    if ( new Set( related ).size === 1 ) {
      // The object is the rel's only one; the pset is shared through other
      // rels or a type. Point this rel at the copy.
      relationArgs[ definitionOffset ] = nextDefinition
      this.write_( binding.relation, relationArgs )
      this.relationsBySet_.get( binding.propertySet )?.delete( binding.relation )
      addTo( this.relationsBySet_, copy, binding.relation )

      return { kind: 'copied', property, propertySet: copy, relation: binding.relation }
    }

    // Take the object out of the shared rel, and relate the copy (and any
    // other members of its definition set) to it in a new one, keeping the
    // shared rel's OwnerHistory, Name and Description.
    relationArgs[ relatedOffset ] =
      encodeStepValue( related.filter( ( id ) => id !== objectID ).map( stepRef ) )
    this.write_( binding.relation, relationArgs )
    this.relationsByObject_.get( objectID )?.delete( binding.relation )

    const relation = this.overlay.allocateExpressID()
    const newRelationArgs = ( await this.argumentsOf_( binding.relation ) ).slice()

    newRelationArgs[ field( relationLayout, 'GlobalId' ) ] = this.globalId_()
    newRelationArgs[ relatedOffset ] = encodeStepValue( [ stepRef( objectID ) ] )
    newRelationArgs[ definitionOffset ] = nextDefinition
    this.overlay.appendArgumentsWithID( relation, TYPE_NAME.relation, newRelationArgs )
    addTo( this.relationsByObject_, objectID, relation )

    for ( const member of nextMembers ) {
      addTo( this.relationsBySet_, member, relation )
    }

    return { kind: 'copied', property, propertySet: copy, relation }
  }

  /**
   * A new pset holding one property, and a rel relating it to the object.
   *
   * @param objectID The object.
   * @param objectArgs The object's arguments (its OwnerHistory is reused).
   * @param propertySetName The pset's Name.
   * @param propertyName The property's Name.
   * @param encodedValue The NominalValue's text.
   * @return {IfcPropertyEditResult} What was done.
   */
  private createSet_(
      objectID: number,
      objectArgs: readonly StepArgumentText[],
      propertySetName: string,
      propertyName: string,
      encodedValue: string ): IfcPropertyEditResult {

    const ownerHistory = this.ownerHistoryOf_( objectArgs )
    const property = this.overlay.allocateExpressID()
    const propertySet = this.overlay.allocateExpressID()
    const relation = this.overlay.allocateExpressID()

    this.overlay.appendArgumentsWithID(
        property, TYPE_NAME.singleValue, this.newSingleValue_( propertyName, encodedValue ) )

    const setArgs = blank( LAYOUT.propertySet )
    const setLayout = LAYOUT.propertySet

    setArgs[ field( setLayout, 'GlobalId' ) ] = this.globalId_()
    setArgs[ field( setLayout, 'OwnerHistory' ) ] = ownerHistory
    setArgs[ field( setLayout, 'Name' ) ] = encodeStepString( propertySetName )
    setArgs[ field( setLayout, 'HasProperties' ) ] = encodeStepValue( [ stepRef( property ) ] )
    this.overlay.appendArgumentsWithID( propertySet, TYPE_NAME.propertySet, setArgs )

    const relationArgs = blank( LAYOUT.relation )
    const relationLayout = LAYOUT.relation

    relationArgs[ field( relationLayout, 'GlobalId' ) ] = this.globalId_()
    relationArgs[ field( relationLayout, 'OwnerHistory' ) ] = ownerHistory
    relationArgs[ field( relationLayout, 'RelatedObjects' ) ] =
      encodeStepValue( [ stepRef( objectID ) ] )
    relationArgs[ field( relationLayout, 'RelatingPropertyDefinition' ) ] =
      encodeStepValue( stepRef( propertySet ) )
    this.overlay.appendArgumentsWithID( relation, TYPE_NAME.relation, relationArgs )

    addTo( this.holdersByProperty_, property, propertySet )
    addTo( this.relationsBySet_, propertySet, relation )
    addTo( this.relationsByObject_, objectID, relation )

    return { kind: 'created', property, propertySet, relation }
  }

  /**
   * The pset of that name the object reads, and the rel it reads it through.
   *
   * @param objectID The object.
   * @param name The pset's Name.
   * @return {Promise<Binding | undefined>} The binding, if any.
   */
  private async bindingFor_( objectID: number, name: string ): Promise< Binding | undefined > {

    const relationLayout = LAYOUT.relation
    const setLayout = LAYOUT.propertySet
    const found: Binding[] = []

    for ( const relation of this.relationsByObject_.get( objectID ) ?? [] ) {

      const definition = definitionOf(
          ( await this.argumentsOf_( relation ) )[ field( relationLayout, 'RelatingPropertyDefinition' ) ] )

      for ( const member of definition?.members ?? [] ) {

        if ( this.typeOf_( member ) !== this.types_.propertySet ) {
          continue
        }

        const setName = decodeString(
            ( await this.argumentsOf_( member ) )[ field( setLayout, 'Name' ) ] )

        if ( setName === name ) {
          found.push( { relation, propertySet: member } )
        }
      }
    }

    if ( new Set( found.map( ( binding ) => binding.propertySet ) ).size > 1 ) {
      throw new StepSpliceError(
          `#${objectID} reads ${found.length} property sets named ${JSON.stringify( name )}` )
    }

    // One set through two rels: a copy would have to rewrite both, and
    // repointing one alone would leave the object reading the original and
    // the copy. Refused, like the other ambiguous shapes, before any edit.
    if ( new Set( found.map( ( binding ) => binding.relation ) ).size > 1 ) {
      throw new StepSpliceError(
          `#${objectID} reads #${found[ 0 ].propertySet} through ${found.length} relationships ` +
          `(${found.map( ( binding ) => `#${binding.relation}` ).join( ', ' )})` )
    }

    return found[ 0 ]
  }

  /**
   * Is a pset read by anything but one object through one rel?
   *
   * @param binding The pset and the rel.
   * @return {Promise<boolean>} True when an edit must copy it.
   */
  private async isSetShared_( binding: Binding ): Promise< boolean > {

    // Another rel, or a type object (an occurrence's edit must not change
    // its type's set).
    if ( ( this.relationsBySet_.get( binding.propertySet )?.size ?? 0 ) > 1 ||
         ( this.typesBySet_.get( binding.propertySet )?.size ?? 0 ) > 0 ) {
      return true
    }

    const relationLayout = LAYOUT.relation
    const related = referencesOf(
        ( await this.argumentsOf_( binding.relation ) )[ field( relationLayout, 'RelatedObjects' ) ] )

    return related === void 0 || new Set( related ).size > 1
  }

  /**
   * The property of that name in a pset, if any.
   *
   * @param properties The pset's HasProperties.
   * @param name The property's Name.
   * @param propertySet The pset, for messages.
   * @return {Promise<number | undefined>} The IfcPropertySingleValue.
   */
  private async findProperty_(
      properties: readonly number[],
      name: string,
      propertySet: number ): Promise< number | undefined > {

    // Every IfcProperty's Name is its first attribute, whatever its kind.
    let found: number | undefined

    for ( const property of properties ) {

      if ( decodeString( ( await this.argumentsOf_( property ) )[ 0 ] ) !== name ) {
        continue
      }

      if ( this.typeOf_( property ) !== this.types_.singleValue ) {
        throw new StepSpliceError(
            `#${propertySet}'s ${JSON.stringify( name )} (#${property}) ` +
            'is not an IfcPropertySingleValue; its kind is not changed' )
      }

      if ( found !== void 0 ) {
        throw new StepSpliceError(
            `#${propertySet} holds two properties named ${JSON.stringify( name )}` )
      }

      found = property
    }

    return found
  }

  /**
   * Read every rel and pset once and index who reads what.
   *
   * @return {Promise<void>}
   */
  private async index_(): Promise< void > {

    if ( this.indexed_ ) {
      return
    }

    const relationLayout = LAYOUT.relation
    const setLayout = LAYOUT.propertySet

    for ( const relation of this.recordsOf_( this.types_.relationQuery ) ) {

      const args = await this.argumentsOf_( relation )
      for ( const member of definitionOf(
          args[ field( relationLayout, 'RelatingPropertyDefinition' ) ] )?.members ?? [] ) {
        addTo( this.relationsBySet_, member, relation )
      }

      for ( const object of referencesOf( args[ field( relationLayout, 'RelatedObjects' ) ] ) ?? [] ) {
        addTo( this.relationsByObject_, object, relation )
      }
    }

    for ( const propertySet of this.recordsOf_( this.types_.propertySetQuery ) ) {

      const args = await this.argumentsOf_( propertySet )

      for ( const property of referencesOf( args[ field( setLayout, 'HasProperties' ) ] ) ?? [] ) {
        addTo( this.holdersByProperty_, property, propertySet )
      }
    }

    const others: [ readonly number[], number, Map< number, Set< number > > ][] = [
      [ this.types_.complexQuery, COMPLEX_HAS_PROPERTIES, this.holdersByProperty_ ],
      [ this.types_.extendedQuery, EXTENDED_PROPERTIES, this.holdersByProperty_ ],
      [ this.types_.typeObjectQuery, TYPE_HAS_PROPERTY_SETS, this.typesBySet_ ],
    ]

    for ( const [query, offset, index] of others ) {
      for ( const holder of this.recordsOf_( query ) ) {
        for ( const target of referencesOf( ( await this.argumentsOf_( holder ) )[ offset ] ) ?? [] ) {
          addTo( index, target, holder )
        }
      }
    }

    this.indexed_ = true
  }

  /**
   * Express IDs of the model's top-level records of some types, less those
   * the overlay removed.
   *
   * @param query The type IDs (a type's `query`, its subtypes included).
   * @return {number[]} The express IDs.
   */
  private recordsOf_( query: readonly number[] ): number[] {

    const ids: number[] = []
    // The two schemas' models index different type enums; the query came from
    // the model's own schema (see the constructor).
    const typeIndex = this.model.typeIndex as { cursor( ...types: number[] ): IIndexSetCursor }
    const cursor = typeIndex.cursor( ...query )

    try {
      while ( cursor.step() ) {

        const high = cursor.high
        let low = cursor.low

        while ( low !== 0 ) {

          const bit = extractOneHotLow( low )

          low ^= ( 1 << bit )

          const expressID = this.model.getExpressIDByLocalID( high | bit )

          if ( expressID !== void 0 && !this.overlay.removed.has( expressID ) ) {
            ids.push( expressID )
          }
        }
      }
    } finally {
      cursor.free()
    }

    return ids
  }

  /**
   * A record's arguments as the overlay has them now: appended, replaced,
   * or the source's.
   *
   * @param expressID The record.
   * @return {Promise<StepArgumentText[]>} Its arguments.
   */
  private async argumentsOf_( expressID: number ): Promise< readonly StepArgumentText[] > {

    if ( this.overlay.removed.has( expressID ) ) {
      throw new StepSpliceError( `#${expressID} was removed` )
    }

    const appended = this.overlay.appendedRecord( expressID )

    if ( appended !== void 0 ) {
      return appended.args
    }

    const replaced = this.overlay.replaced.get( expressID )

    if ( replaced !== void 0 ) {
      return replaced
    }

    if ( this.typeOf_( expressID ) === void 0 ) {
      throw new StepSpliceError( `#${expressID} is not a record in this model` )
    }

    return splitStepArguments( await recordBody( this.model, expressID ) )
  }

  /**
   * Record new arguments for a source or appended record.
   *
   * @param expressID The record.
   * @param args Its arguments.
   */
  private write_( expressID: number, args: readonly StepArgumentText[] ): void {

    if ( this.overlay.appendedRecord( expressID ) !== void 0 ) {
      this.overlay.replaceAppendedArguments( expressID, args )
    } else {
      this.overlay.replaceArguments( expressID, args )
    }
  }

  /**
   * A record's entity type, appended records included.
   *
   * @param expressID The record.
   * @return {number | undefined} Its type ID.
   */
  private typeOf_( expressID: number ): number | undefined {

    const appended = this.overlay.appendedRecord( expressID )

    if ( appended !== void 0 ) {
      const name = appended.typeName

      return name === TYPE_NAME.singleValue ? this.types_.singleValue :
        name === TYPE_NAME.propertySet ? this.types_.propertySet :
        name === TYPE_NAME.relation ? this.types_.relation : void 0
    }

    const localID = this.model.resolveExpressID( expressID )

    return localID === void 0 ? void 0 : this.model.typeIDOf( localID )
  }

  /**
   * The OwnerHistory a new pset and rel take: the object's own (IfcRoot's
   * second attribute), as text. IFC2X3 requires one; IFC4 makes it optional,
   * and `$` is written when the object has none.
   *
   * @param objectArgs The object's arguments.
   * @return {StepArgumentText} The OwnerHistory argument.
   */
  private ownerHistoryOf_( objectArgs: readonly StepArgumentText[] ): StepArgumentText {
    return objectArgs[ ROOT.OwnerHistory ] ?? encodeStepValue( STEP_NULL )
  }

  /**
   * A new IfcPropertySingleValue's arguments.
   *
   * @param name Its Name.
   * @param encodedValue Its NominalValue's text.
   * @return {StepArgumentText[]} The arguments.
   */
  private newSingleValue_( name: string, encodedValue: string ): StepArgumentText[] {

    const args = blank( LAYOUT.singleValue )
    const layout = LAYOUT.singleValue

    args[ field( layout, 'Name' ) ] = encodeStepString( name )
    args[ field( layout, 'NominalValue' ) ] = encodedValue

    return args
  }

  /**
   * A fresh GlobalId, as a STEP string.
   *
   * @return {string} The argument text.
   */
  private globalId_(): string {
    return encodeStepString( mintIfcGlobalId( this.random_ ) )
  }

  /**
   * Move a record's entries in a reverse index from one list to another.
   *
   * @param index The index (target → holders).
   * @param holder The record whose list changed.
   * @param before Its old list.
   * @param after Its new list.
   */
  private relink_(
      index: Map< number, Set< number > >,
      holder: number,
      before: readonly number[],
      after: readonly number[] ): void {

    for ( const target of before ) {
      index.get( target )?.delete( holder )
    }

    for ( const target of after ) {
      addTo( index, target, holder )
    }
  }
}

/**
 * An attribute's offset.
 *
 * @param layout The type's layout.
 * @param name The attribute.
 * @return {number} Its offset.
 */
function field( layout: Layout, name: string ): number {

  const offset = layout.offsets[ name ]

  if ( offset === void 0 ) {
    throw new StepSpliceError( `No attribute ${name} here` )
  }

  return offset
}

/**
 * A record with every argument `$`.
 *
 * @param layout Its layout.
 * @return {StepArgumentText[]} The arguments.
 */
function blank( layout: Layout ): StepArgumentText[] {
  return new Array< StepArgumentText >( layout.arity ).fill( '$' )
}

/**
 * Add to a set in a map, creating it.
 *
 * @param index The map.
 * @param key The key.
 * @param value The value.
 */
function addTo( index: Map< number, Set< number > >, key: number, value: number ): void {

  let set = index.get( key )

  if ( set === void 0 ) {
    set = new Set()
    index.set( key, set )
  }

  set.add( value )
}

/**
 * An argument's bytes and tokens.
 *
 * @param arg The argument.
 * @return {Array} Bytes and tokens, or undefined if it does not lex.
 */
function tokensOf( arg: StepArgumentText | undefined ):
  [ Uint8Array, StepToken[] ] | undefined {

  if ( arg === void 0 ) {
    return
  }

  const bytes = typeof arg === 'string' ? utf8.encode( arg ) : arg

  try {
    return [ bytes, lexStep( bytes ) ]
  } catch {
    return
  }
}

/**
 * The express ID an argument references, if it is exactly `#n`.
 *
 * @param arg The argument.
 * @return {number | undefined} The ID.
 */
function referenceOf( arg: StepArgumentText | undefined ): number | undefined {

  const lexed = tokensOf( arg )

  if ( lexed === void 0 || lexed[ 1 ].length !== 1 || lexed[ 1 ][ 0 ].kind !== 'reference' ) {
    return
  }

  const [ bytes, [ token ] ] = lexed

  return Number( new TextDecoder().decode( bytes.subarray( token.start + 1, token.end ) ) )
}

/**
 * The psets a rel's RelatingPropertyDefinition names: `#n`, or IFC4's
 * `IFCPROPERTYSETDEFINITIONSET((#a,#b,…))`.
 *
 * @param arg The argument.
 * @return {Definition | undefined} The members, or undefined for anything else.
 */
function definitionOf( arg: StepArgumentText | undefined ): Definition | undefined {

  const single = referenceOf( arg )

  if ( single !== void 0 ) {
    return { members: [ single ], isSet: false }
  }

  const lexed = tokensOf( arg )

  if ( lexed === void 0 ) {
    return
  }

  const [ bytes, tokens ] = lexed
  const text = ( token: StepToken ) =>
    new TextDecoder().decode( bytes.subarray( token.start, token.end ) )

  if ( tokens.length < 4 || tokens[ 0 ].kind !== 'word' ||
       text( tokens[ 0 ] ).toUpperCase() !== DEFINITION_SET ||
       text( tokens[ 1 ] ) !== '(' || text( tokens[ tokens.length - 1 ] ) !== ')' ) {
    return
  }

  // The list between the typed value's own parentheses.
  const inner = bytes.subarray( tokens[ 2 ].start, tokens[ tokens.length - 2 ].end )
  const members = referencesOf( inner )

  return members === void 0 ? void 0 : { members, isSet: true }
}

/**
 * The express IDs a list argument holds, if it is exactly `(#a,#b,…)`.
 *
 * @param arg The argument.
 * @return {number[] | undefined} The IDs.
 */
function referencesOf( arg: StepArgumentText | undefined ): number[] | undefined {

  const lexed = tokensOf( arg )

  if ( lexed === void 0 ) {
    return
  }

  const [ bytes, tokens ] = lexed
  const text = ( token: StepToken ) =>
    new TextDecoder().decode( bytes.subarray( token.start, token.end ) )

  if ( tokens.length < 2 || text( tokens[ 0 ] ) !== '(' ||
       text( tokens[ tokens.length - 1 ] ) !== ')' ) {
    return
  }

  if ( tokens.length === 2 ) {
    return []
  }

  const ids: number[] = []

  for ( let index = 1; index < tokens.length - 1; ++index ) {

    const token = tokens[ index ]
    const expectReference = ( index % 2 ) === 1

    if ( expectReference ) {
      if ( token.kind !== 'reference' ) {
        return
      }

      ids.push( Number( text( token ).slice( 1 ) ) )
    } else if ( text( token ) !== ',' ) {
      return
    }
  }

  // `(#1,)` would end on a comma.
  return ( tokens.length % 2 ) === 1 ? ids : void 0
}

/**
 * Decode a STEP string argument; undefined for `$` or anything else.
 *
 * @param arg The argument.
 * @return {string | undefined} The string.
 */
function decodeString( arg: StepArgumentText | undefined ): string | undefined {

  const lexed = tokensOf( arg )

  if ( lexed === void 0 || lexed[ 1 ].length !== 1 || lexed[ 1 ][ 0 ].kind !== 'string' ) {
    return
  }

  const [ bytes, [ token ] ] = lexed

  return StepStringParser.Instance.extract( bytes, token.start, token.end )
}
