import { ParseBuffer } from '../../dependencies/conway-geom/interface/parse_buffer'
import { Entity } from '../core/entity'
import { EntityDescription, EntityFieldsDescription } from '../core/entity_description'
import { EntityFieldDescription } from '../core/entity_field_description'
import { WasmModule } from '../core/native_types'
import { wasmHeapView } from '../core/wasm_heap'
import {
  skipValue,
  stepExtractArray,
  stepExtractArrayBegin,
  stepExtractArrayToken,
  stepExtractBinary,
  stepExtractBoolean,
  stepExtractInlineElemement,
  stepExtractLogical,
  stepExtractNumber,
  stepExtractOptional,
  stepExtractReference,
  stepExtractString,
} from './parsing/step_deserialization_functions'
import { Uint32Sink, extractIntegerArrayAt } from './parsing/uint32_sink'
import { stepBufferBase } from './step_buffer_provider'
import { StepEntityConstructorAbstract } from './step_entity_constructor'
import StepEntityInternalReference,
{ StepEntityInternalReferencePrivate } from './step_entity_internal_reference'
import { unresolvedReferenceError } from './dangling_reference_error'
import StepModelBase from './step_model_base'

 
enum IfcTokenType {
  UNKNOWN = 0,
  STRING,
  LABEL,
  ENUM,
  REAL,
  REF,
  EMPTY,
  SET_BEGIN,
  SET_END,
  LINE_END
}

/**
 * Extract an inline element's ABSOLUTE source address at a cursor.
 *
 * `stepExtractInlineElemement` returns a cursor relative to the view
 * it parses — with a windowed buffer provider that view may not start
 * at source address 0, while the model's inline-element index is
 * keyed by parse-time absolute address. Adding the view's base
 * (0 for the fully-resident buffer) restores the absolute key.
 *
 * @param buffer The view to parse.
 * @param cursor The view-relative cursor to parse at.
 * @param endCursor The view-relative end bound.
 * @return {number | undefined} The absolute inline-element address,
 * or undefined if there is no inline element at the cursor.
 */
function extractInlineElementAddress(
    buffer: Uint8Array,
    cursor: number,
    endCursor: number ): number | undefined {

  const relative = stepExtractInlineElemement( buffer, cursor, endCursor )

  return relative === void 0 ? void 0 : relative + stepBufferBase( buffer )
}

/**
 * What a masked field reads as: a standalone `$`. Its base address is 0,
 * so the inline-element fallback of a reference read can never resolve it
 * (every STEP file starts with `ISO-10303-21;`, so no record lives at 0).
 */
const MASKED_FIELD: [number, number, Uint8Array] =
  [ 0, 1, Uint8Array.of( '$'.charCodeAt( 0 ) ) ]

/**
 * Merge the entity field descriptions.
 *
 * Merging uses "hasOwnProperty" semantics to avoid overwriting
 * keys that have already been merged.
 *
 * @param to Merge to this fields object.
 * @param from Merge from this fields object.
 */
function merge<EntityTypeIDs extends number>(
    to: EntityFieldsDescription<EntityTypeIDs>,
    from: EntityFieldsDescription<EntityTypeIDs>): void {

  for (const key of Object.keys(from)) {

    // eslint-disable-next-line no-prototype-builtins
    if (!to.hasOwnProperty(key)) {

      to[key] = from[key]

    }
  }
}

/**
 * The base type for entities parsed from STEP.
 */
export default abstract class StepEntityBase<EntityTypeIDs extends number> implements Entity {
  /**
   * Get the final type of this STEP entity.
   */
  public abstract get type(): EntityTypeIDs

  /**
   * Get the reflecterd type info for this element/entity.
   *
   * @return {EntityDescription} The entity description for this.
   */
  public get typeInfo(): EntityDescription<EntityTypeIDs> {

    const localType = this.type

    return this.model.schema.reflection[localType]
  }

  /**
   * Get all the variants of this entity (including this) if it is an external
   * mapping with multiple variants. This allows the optional-mulitiple-inheritance
   * relationanships in STEP to be represented.
   * 
   * @return {StepEntityBase[]} The variants of this entity.
   */
  public get variants(): StepEntityBase<EntityTypeIDs>[] | undefined {

    const multiEntity = this.internalReference_.multiEntity

    if ( multiEntity !== void 0 && multiEntity.length > 1 ) {
      return multiEntity
    }

    return void 0
  }

  public findVariant<
    T extends StepEntityConstructorAbstract<EntityTypeIDs>,
    O extends InstanceType< T > & StepEntityBase< EntityTypeIDs >,
     >(
    instanceType: T ):
    O | undefined {
   
    if ( (this as unknown) instanceof instanceType ) {
      return ( this as unknown ) as O
    }

    const internalRef = this.internalReference_
    const variants = internalRef.multiEntity

    return variants?.find(
      ( item ) => item instanceof instanceType ) as O | undefined
  }

  /**
   * Get the reflected fields of this.
   *
   * @return {EntityFieldsDescription}
   */
  public get fields(): EntityFieldsDescription<EntityTypeIDs> {

    const fields = {} as EntityFieldsDescription<EntityTypeIDs>

    let typeID: EntityTypeIDs | undefined = this.type

    while (typeID !== void 0) {

      const localTypeInfo: EntityDescription<EntityTypeIDs> =
        this.model.schema.reflection[typeID]

      merge(fields, localTypeInfo.fields)

      typeID = localTypeInfo.superType
    }

    return fields
  }

  /**
   * Get the reflected fields of this.
   *
   * @return {EntityFieldsDescription}
   */
  public get orderedFields(): [string, EntityFieldDescription<EntityTypeIDs>][] {

    const fields = [] as [string, EntityFieldDescription<EntityTypeIDs>][]
    const internalFields = this.fields

    Object.keys(internalFields).reduce<[string, EntityFieldDescription<EntityTypeIDs>][]>(
        (previous, current) => {

          // eslint-disable-next-line no-prototype-builtins
          if (internalFields.hasOwnProperty(current)) {

            const field = internalFields[current]

            if (field.offset !== void 0) {
              previous.push([current, internalFields[current]])
            }
          }

          return previous
        }, fields)

    fields.sort((a, b) => (a[1].offset as number) - (b[1].offset as number))

    return fields
  }

  /**
   * Get the number of dimensions for this, some functions require every object to have this,
   *
   * The default value is 0.
   *
   * @return {number} The number of dimensions.
   */
  public get Dim(): number {
    return 0
  }

  /**
   * Get the express ID for this, note that if an element is inlined,
   * it will have not have an express ID.
   *
   * @return {number | undefined} The express ID of this or undefined if there isn't one.
   */
  public get expressID(): number | undefined {
    return this.internalReference_.expressID
  }

  /**
   * Is this an inline element or fully specified?
   *
   * @return {boolean} Is this inline?
   */
  public get isInline(): boolean {
    return this.expressID === void 0
  }

  /**
   * Convert this to a string (which is the equivalent to a reference or
   * '#inline' for inline elements).
   *
   * @return {string} Convert this to a string
   */
  public toString(): string {
    return `#${this.expressID ?? `inline(${this.localID})`}`
  }

  /**
   * Extract a number at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @param optional Whether this is a potentially optional field
   * @return {number | null | undefined} The extracted number.
   */
  public extractNumber(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: true): number | null
  public extractNumber(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: false): number
  public extractNumber(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: boolean): number | null {

    const [cursor, endCursor, buffer] = this.getOffsetAndEndCursor( offset, baseOffset, depth )

    const value = stepExtractNumber(buffer, cursor, endCursor)

    if (value === void 0) {

      if (!optional) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      if ( !this.model.nullOnErrors && stepExtractOptional(buffer, cursor, endCursor) !== null ) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      return null
    }

    return value
  }

  /**
   * Extract a string at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @param optional Is this an optional field?
   * @return {string | null} The extracted string, or null if optional
   * and this value isn't specified.
   */
  public extractString(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: true): string | null
  public extractString(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: false): string
  public extractString(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: boolean): string | null {

    const [cursor, endCursor, buffer] = this.getOffsetAndEndCursor( offset, baseOffset, depth )

    const value = stepExtractString(buffer, cursor, endCursor)

    if (value === void 0) {
      if (!optional) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      if ( !this.model.nullOnErrors && stepExtractOptional(buffer, cursor, endCursor) !== null) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      return null
    }

    return value
  }


  /**
   * Extract a number at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * Unlike the other extractors this has a single signature rather than an
   * optional/non-optional overload pair, because LOGICAL is three-valued:
   * `.U.` is a legitimate value that reads as null, so a non-optional LOGICAL
   * is null-valued too and `optional` only decides whether a *missing* value
   * throws. The old `optional: false` overload promised a bare `boolean` and
   * was a lie for exactly the `.U.` case this extractor exists to handle.
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @param optional Is this an optional field?
   * @return {boolean | null} The extracted logical, or null for `.U.` and for
   * an absent optional.
   */
  public extractLogical(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: boolean): boolean | null {

    const [cursor, endCursor, buffer] = this.getOffsetAndEndCursor( offset, baseOffset, depth )

    const value = stepExtractLogical(buffer, cursor, endCursor)

    if (value === void 0) {
      if (!optional) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      if ( !this.model.nullOnErrors && stepExtractOptional(buffer, cursor, endCursor) !== null) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      return null
    }

    return value
  }


  /**
   * Classify a reference field that failed to resolve, against this
   * entity's model. See {@link unresolvedReferenceError} for what the two
   * answers mean and why they must not be conflated.
   *
   * @param expressID The reference's target, or undefined when the field
   * did not hold a reference at all (an unresolved inline element).
   * @return {Error} The error to throw.
   */
  private unresolvedReferenceError_( expressID: number | undefined ): Error {

    return unresolvedReferenceError( this.model, expressID )
  }

  /**
   * Extract a reference from an offset, without type check.
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @param optional Is this an optional field?
   * @return {StepEntityBase | undefined} Extracted entity or undefined.
   */
  public extractReference(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: true ): StepEntityBase<EntityTypeIDs> | null
  public extractReference(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: false ): StepEntityBase<EntityTypeIDs>
  public extractReference(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: boolean): StepEntityBase<EntityTypeIDs> | null {

    // Use the tuple form so the buffer is the SAME view the cursor was
    // recorded against — with a windowed provider, `this.buffer` and a
    // multi-class reference's buffer can be different windows.
    const [cursor, endCursor, buffer] = this.getOffsetAndEndCursor( offset, baseOffset, depth )

    const expressID = stepExtractReference(buffer, cursor, endCursor)
    const value: StepEntityBase<EntityTypeIDs> | undefined =
      expressID !== void 0 ? this.model.getElementByExpressID(expressID) :
        (this.model.getInlineElementByAddress(
            extractInlineElementAddress(buffer, cursor, endCursor)))

    if (value === void 0) {
      if (!optional) {
        throw this.unresolvedReferenceError_( expressID )
      }

      if ( !this.model.nullOnErrors && stepExtractOptional(buffer, cursor, endCursor) !== null) {
        throw this.unresolvedReferenceError_( expressID )
      }

      return null
    }

    return value
  }

  /**
   * Resolve a single reference field to its local ID without
   * constructing the target entity. Prep maps that only store
   * `Item.localID` (IfcStyledItem → faceset) must not hydrate the
   * target: on a windowed source that would pin the faceset record
   * (often megabytes) for every styled item at once.
   *
   * @param offset The offset in the vtable to extract from.
   * @param baseOffset The base offset of the class in the vtable.
   * @param depth The depth in the inheritance hierarchy.
   * @param optional Is this an optional field?
   * @return {number | null} The referenced local ID, or null if the
   * field is unset/optional-null.
   */
  public extractReferenceLocalID(
      offset: number,
      baseOffset: number,
      depth: number,
      optional: boolean ): number | null {

    const [cursor, endCursor, buffer] = this.getOffsetAndEndCursor( offset, baseOffset, depth )
    const expressID = stepExtractReference( buffer, cursor, endCursor )

    if ( expressID !== void 0 ) {
      return this.model.resolveExpressID( expressID ) ?? null
    }

    const inline = this.model.getInlineElementByAddress(
        extractInlineElementAddress( buffer, cursor, endCursor ) )

    if ( inline !== void 0 ) {
      return inline.localID
    }

    if ( !optional ) {
      throw new Error( 'Value in STEP was incorrectly typed' )
    }

    if ( !this.model.nullOnErrors &&
        stepExtractOptional( buffer, cursor, endCursor ) !== null ) {
      throw new Error( 'Value in STEP was incorrectly typed' )
    }

    return null
  }

  /**
   *
   * @param buffer
   * @param cursor
   * @return {{ data: string, length: number }} string and length
   */
  readStringView(buffer: Uint8Array, cursor: number): { data: string, length: number } {
    const view = new DataView(buffer.buffer)
    const length = view.getUint16(cursor, true) // Little-endian
    cursor += 2 // 2 bytes for UInt16

    let data = ''
    for (let i = 0; i < length; i++) {
      data += String.fromCharCode(view.getUint8(cursor + i))
    }

    return { data, length }
  }

   
  /**
   *
   * @param buffer
   * @param cursor
   * @param t ifc token type
   * @return {any} ifc token
   */
  readValue(buffer: Uint8Array, cursor: number, t: IfcTokenType) {
    const view = new DataView(buffer.buffer)
    /* eslint-disable no-case-declarations */
    switch (t) {
      case IfcTokenType.STRING:
      case IfcTokenType.ENUM:
        const { data, length } = this.readStringView(buffer, cursor)
        return { value: data, length: 2 + length } // 2 bytes for length, plus the string itself

      case IfcTokenType.REAL:
        const realValue = view.getFloat64(cursor, true) // Little-endian
        return { value: realValue, length: 8 } // 8 bytes for double

      case IfcTokenType.REF:
        const refValue = view.getUint32(cursor, true) // Little-endian
        return { value: refValue, length: 4 } // 4 bytes for UInt32

      default:
        return { value: undefined, length: 0 }
    }
    /* eslint-enable no-case-declarations */
     
  }

  /**
   *
   * @return {Uint8Array} buffer containing line data up to the semicolon
   */
  extractLineArguments(): Uint8Array {

    this.guaranteeBuffer()
    const internalReference = this.internalReference_ as
    Required<StepEntityInternalReference<EntityTypeIDs>>

    const buffer = internalReference.buffer
    // `address` is absolute; the buffer view may be a window that
    // doesn't start at source address 0 — translate via its base.
    const cursor = internalReference.address - stepBufferBase(buffer)
    const endCursor = cursor + internalReference.length

    // include the Open parenthesis + ending semicolon
    const subArray = buffer.subarray(cursor, endCursor)
    return subArray
  }

  /**
   * Extract a reference from a buffer, without type check.
   *
   * One entry of a SELECT array, and — unlike its typed sibling
   * {@link extractBufferElement} — it deliberately still answers
   * `undefined` rather than classifying (conway#546).
   *
   * `undefined` here is **load-bearing signal, not a failure**. A select
   * whose members include a typed ENUM is generated as a nullish fallback
   * on this exact call:
   *
   * ```ts
   * this.extractBufferReference( buffer, cursor, endCursor ) ??
   *   IfcNullStyleDeserializeStep( buffer, stepEnterTypedValue( … ), … )
   * ```
   *
   * so `IFCNULLSTYLE(.NULL.)` reaches its deserialiser only because this
   * returns `undefined` for an entry that is not a reference at all. Two
   * such sites exist (`IfcPresentationStyleAssignment.Styles` and the
   * AP214 `presentation_style_assignment.styles`), both covered by
   * `ifc_typed_select_enum.test.ts` / `ap214_typed_select_enum.test.ts` —
   * throwing here breaks all four of those tests.
   *
   * Not classifying costs nothing for the defect this was written for: no
   * hop of any placement chain is a select array. `IfcGridPlacement` →
   * `IfcVirtualGridIntersection.IntersectingAxes` → `IfcGridAxis` →
   * `AxisCurve` → `IfcPolyline.Points` are typed reference fields
   * throughout, so they route through `extractElement` and
   * `extractBufferElement` and never through here.
   *
   * @param buffer The buffer to extract from.
   * @param cursor The position in the buffer to extract from.
   * @param endCursor The ending cursor.
   * @return {StepEntityBase | undefined} Extracted entity or undefined.
   */
  protected extractBufferReference(
      buffer: Uint8Array,
      cursor: number,
      endCursor: number): StepEntityBase<EntityTypeIDs> | undefined {

    const expressID = stepExtractReference(buffer, cursor, endCursor)
    const value: StepEntityBase<EntityTypeIDs> | undefined =
      expressID !== void 0 ? this.model.getElementByExpressID(expressID) :
        (this.model.getInlineElementByAddress(
            extractInlineElementAddress(buffer, cursor, endCursor)))

    return value
  }

  /**
   * Extract a flat array of references
   *
   * Tolerant by construction: an entry that does not resolve is pushed as
   * `undefined`, which is why the element type says so. Unchanged by
   * conway#546, and the second reason that change left
   * {@link extractBufferReference} alone — this is its one caller outside
   * the generated code, and making it throw would have altered what every
   * consumer of a reference array gets back.
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @return {Array<any>} array of values
   */
  public extractArray(
    offset: number,
    baseOffset: number,
    depth: number,): Array< StepEntityBase< EntityTypeIDs > | undefined > {

    const arrayObjects: Array< StepEntityBase< EntityTypeIDs > | undefined > =
      this.extractLambda(offset, baseOffset, depth, (buffer, cursor, endCursor) => {

      const value: Array< StepEntityBase< EntityTypeIDs > | undefined > = []

      for (const address of stepExtractArray(buffer, cursor, endCursor)) {

        const itemValue = this.extractBufferReference(buffer, address, endCursor)

        value.push( itemValue )
      }
      return value
    }, false)

    return arrayObjects
  }

  /**
   * Extract a number at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * ExtractionType Type to be extracted
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @param extractor The function to be used for extraction.
   * @param optional Is this an optional field? (true)
   * @return {ExtractionType | null} The extracted value or null for optionals.
   */
  public extractLambda<ExtractionType>(
    offset: number,
    baseOffset: number,
    depth: number,
    extractor: (buffer: Uint8Array, cursor: number, endCursor: number) =>
      ExtractionType | null | undefined,
    optional: true): ExtractionType | null
  /**
   * Extract a number at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * ExtractionType Type to be extracted
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @param extractor The function to be used for extraction.
   * @param optional Is this an optional field? (false)
   * @return {ExtractionType} The extracted value or null for optionals.
   */
  public extractLambda<ExtractionType>(
    offset: number,
    baseOffset: number,
    depth: number,
    extractor: (buffer: Uint8Array, cursor: number, endCursor: number) =>
      ExtractionType | undefined,
    optional: false): ExtractionType
  /**
   * Extract a number at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * ExtractionType Type to be extracted
   * 
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @param extractor The function to be used for extraction.
   * @param optional Is this an optional field?
   * @return {ExtractionType | null} The extracted value or null for optionals.
   */
  public extractLambda<ExtractionType>(
    offset: number,
    baseOffset: number,
    depth: number,
    extractor: (buffer: Uint8Array, cursor: number, endCursor: number) =>
    ExtractionType | null | undefined,
    optional: boolean): ExtractionType | null {

    const [cursor, endCursor, buffer] = this.getOffsetAndEndCursor( offset, baseOffset, depth )

    const value = extractor(buffer, cursor, endCursor)

    if (value === void 0) {
      if (!optional) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      if ( !this.model.nullOnErrors && stepExtractOptional(buffer, cursor, endCursor) !== null) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      return null
    }

    return value
  }


  /**
   * Extract a string at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @param optional Is this an optional field? (true)
   * @return {StepEntityBase | null} The extracted element, or null if optional
   * and this value isn't specified.
   */
  public extractElement<T extends StepEntityConstructorAbstract<EntityTypeIDs>>(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: true,
    entityConstructor: T):
    InstanceType<T> | null
  /**
   * Extract a string at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @param optional Is this an optional field? (false)
   * @return {StepEntityBase} The extracted element.
   */
  public extractElement<T extends StepEntityConstructorAbstract<EntityTypeIDs>>(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: false,
    entityConstructor: T):
    InstanceType<T>
  /**
   * Extract a string at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset in the vtable to extract from
   * @param depth The depth of the vtable to extract from
   * @param optional Is this an optional field?
   * @param entityConstructor
   * @return {StepEntityBase} The extracted element, or null if optional
   * and this value isn't specified.
   */
  public extractElement<T extends StepEntityConstructorAbstract<EntityTypeIDs>>(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: boolean,
    entityConstructor: T ):
    InstanceType<T> | null {

    const [cursor, endCursor, buffer] = this.getOffsetAndEndCursor( offset, baseOffset, depth )
    const model               = this.model

    const expressID = stepExtractReference(buffer, cursor, endCursor)
    const value =
      expressID !== void 0 ? model.getTypedElementByExpressID(expressID, entityConstructor) :
        model.getTypedInlineElementByAddress(
            extractInlineElementAddress( buffer, cursor, endCursor ), entityConstructor )

    if (value === void 0) {
      if (!optional) {
        throw this.unresolvedReferenceError_( expressID )
      }

      if ( !model.nullOnErrors && stepExtractOptional(buffer, cursor, endCursor) !== null) {
        throw this.unresolvedReferenceError_( expressID )
      }

      return null
    }

    return value as InstanceType<T>
  }


  /**
   * Extract a string at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * One entry of a typed reference array. Unresolved entries throw,
   * classified: `DanglingReferenceError` when the record is simply absent
   * from the index, an untagged `Error` when it is indexed but is the
   * wrong entity type (conway#546).
   *
   * It used to return `undefined` for both, and each of the 153 generated
   * call sites answered that with an identical bare
   * `Error( MISTYPED_VALUE_MESSAGE )` — so a reference-array hop of a
   * placement chain that had merely not been scanned yet was
   * indistinguishable from a malformed one. `extractPlacementStrict_` can
   * only re-tag a `DanglingReferenceError`, so the preview channels
   * counted such a product as deferred and never queued it for retry, and
   * their forward-only unit cursor meant it could not preview at all
   * (conway#543's classification narrowing, found by codex round 3).
   *
   * There is no `optional` arm and so no `nullOnErrors` interaction to
   * preserve: unlike {@link extractElement}, an array entry is never
   * absent-by-design. The generated `=== void 0` guards are unreachable
   * now rather than wrong, and the return type keeps its `| undefined` so
   * they stay valid TypeScript.
   *
   * @param buffer The buffer to extract from
   * @param cursor The cursor to extract from.
   * @param endCursor The end of the memory space to extract from.
   * @param entityConstructor The entity constructor to use for type checks.
   * @return {StepEntityBase | undefined } The extracted element. Never
   * undefined — see above.
   */
  protected extractBufferElement< T extends StepEntityConstructorAbstract< EntityTypeIDs > >(
      buffer: Uint8Array,
      cursor: number,
      endCursor: number,
      entityConstructor: T ):
      InstanceType< T > | undefined {

    const model     = this.model
    const expressID = stepExtractReference( buffer, cursor, endCursor )
    const value =
      expressID !== void 0 ? model.getTypedElementByExpressID( expressID, entityConstructor ) :
      model.getTypedInlineElementByAddress(
          extractInlineElementAddress( buffer, cursor, endCursor ), entityConstructor )

    if ( value === void 0 ) {
      throw this.unresolvedReferenceError_( expressID )
    }

    return value as InstanceType< T >
  }

  /**
   * Extract a number at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * @param offset The offset in the vtable to extract from
   * @param optional Is this an optional field?
   * @return {boolean | null} The extracted number.
   */
  public extractBinary(
      offset: number,
      baseOffset: number,
      depth: number,
      optional: true): [Uint8Array, number] | null
  public extractBinary(
      offset: number,
      baseOffset: number,
      depth: number,
      optional: false): [Uint8Array, number]
  public extractBinary(
      offset: number,
      baseOffset: number,
      depth: number,
      optional: boolean): [Uint8Array, number] | null {

    const [cursor, endCursor, buffer] = this.getOffsetAndEndCursor( offset, baseOffset, depth )

    const value = stepExtractBinary(buffer, cursor, endCursor)

    if (value === void 0) {
      if (!optional) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      if ( !this.model.nullOnErrors && stepExtractOptional(buffer, cursor, endCursor) !== null) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      return null
    }

    return value
  }

  /**
   * Make it so this particular object is not held in the cache.
   */
  public invalidate(): void {

    ( this.internalReference_ as
      StepEntityInternalReferencePrivate< EntityTypeIDs, StepEntityBase< EntityTypeIDs > >).entity =
       void 0
  }

  /**
   * Extract a parse buffer at a particular vtable offset.
   *
   * @param offset
   * @param baseOffset
   * @param depth
   * @param result
   * @param module
   * @param optional
   * @return {boolean} True if this extracts, false (usually because this is optional)
   */
  public extractParseBuffer(
      offset: number,
      baseOffset: number,
      depth: number,
      result: ParseBuffer,
      module: WasmModule,
      optional: boolean ): boolean {
    
    offset -= this.multiReference_ !== void 0 ? baseOffset : 0

    // releaseSourceViews keeps the vtable and drops `buffer`.
    this.guaranteeBuffer()

    const internalReference = this.guaranteeVTable( depth )

    if ( offset >= internalReference.vtableCount ) {
      throw new Error( 'Couldn\'t read field due to too few fields in record' )
    }

    // Read through the SAME reference the vtable cursors came from —
    // with a windowed provider, `this.buffer` and a multi-class
    // reference's buffer can be different windows.
    const buffer     = internalReference.buffer
    const vtableSlot = internalReference.vtableIndex + offset
    const cursor     = internalReference.vtable[ vtableSlot ]
    const nextSlot   = vtableSlot + 1
    const endCursor  =
      nextSlot < internalReference.vtableCount ?
        ( internalReference.vtable[ nextSlot ] - 1 ) :
        internalReference.endCursor

    if ( optional && stepExtractOptional( buffer, cursor, endCursor ) === null ) {

      return false
    }

    const length = endCursor - cursor

    // resize() can grow the wasm heap, which on the MT build can leave the
    // module's cached HEAPU8 bound to the pre-growth buffer - so the
    // destination view is taken through wasmHeapView, after the resize, rather
    // than off module.HEAPU8 (#485).
    const dataPtr = result.resize( length )

    wasmHeapView( module, Uint8Array, dataPtr, length )
        .set( buffer.subarray( cursor, endCursor ) )

    return true
  }


  /**
   * Append an unsigned-integer list field straight from the STEP buffer
   * into `sink`, without materialising an intermediate `Array< number >`.
   *
   * Semantically identical to the generated array getters (same
   * optional handling, same element extraction, same "incorrectly
   * typed" error), but it neither allocates nor caches a per-record
   * array — the caller owns one reusable sink for the whole batch. On
   * tessellated models this removes millions of short-lived arrays and
   * the retained heap that goes with them; see Uint32Sink.
   *
   * @param offset The offset in the vtable to extract from.
   * @param baseOffset The base offset of the class in the vtable.
   * @param depth The depth in the inheritance hierarchy.
   * @param sink Receives the appended values.
   * @return {number} How many values were appended (0 when the field is
   * unset/optional-null).
   */
  /**
   * Walk a reference-list field, handing each element's express ID to
   * `onReference` without resolving it to an entity.
   *
   * Lets hot loops decide per element how to read the referenced record
   * (see StepModelBase.extractIntegerArrayByExpressIDInto) instead of
   * paying for an entity per element the way the generated list getters
   * do. Inline (non-reference) elements yield `undefined`, and
   * `onReference` returning false aborts the walk — together those let
   * a caller bail out to the generated getter for anything it is not
   * prepared to handle.
   *
   * @param offset The offset in the vtable to extract from.
   * @param baseOffset The base offset of the class in the vtable.
   * @param depth The depth in the inheritance hierarchy.
   * @param onReference Receives each element's express ID, or undefined
   * for an inline element; return false to abort.
   * @return {boolean} False if the walk was aborted, true otherwise.
   */
  public forEachReferenceInField(
      offset: number,
      baseOffset: number,
      depth: number,
      onReference: ( expressID: number | undefined ) => boolean ): boolean {

    let   cursor    = this.getOffsetCursor( offset, baseOffset, depth )
    const buffer    = this.buffer
    const endCursor = buffer.length

    if ( stepExtractOptional( buffer, cursor, endCursor ) === null ) {
      return true
    }

    let signedCursor0 = stepExtractArrayBegin( buffer, cursor, endCursor )

    cursor = Math.abs( signedCursor0 )

    while ( signedCursor0 >= 0 ) {

      if ( !onReference( stepExtractReference( buffer, cursor, endCursor ) ) ) {
        return false
      }

      cursor        = skipValue( buffer, cursor, endCursor )
      signedCursor0 = stepExtractArrayToken( buffer, cursor, endCursor )
      cursor        = Math.abs( signedCursor0 )
    }

    return true
  }


  public extractIntegerArrayInto(
      offset: number,
      baseOffset: number,
      depth: number,
      sink: Uint32Sink ): number {

    const cursor = this.getOffsetCursor( offset, baseOffset, depth )
    const buffer = this.buffer

    return extractIntegerArrayAt( buffer, cursor, buffer.length, sink )
  }


  /**
   * Extract a number at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * @param offset The offset in the vtable to extract from
   * @param optional Is this an optional field? (true)
   * @return {boolean | null} The extracted number or null if it's
   * not supplied.
   */
  public extractBoolean(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: true): boolean | null
  /**
   * Extract a number at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * @param offset The offset in the vtable to extract from
   * @param optional Is this an optional field? (false).
   * @return {boolean} The extracted number.
   */
  public extractBoolean(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: false): boolean
  /**
   * Extract a number at the particular vtable offset (i.e. the position
   * in the matching step object).
   *
   * Used by other extraction methods with wrappers to perform
   * semantically correct extraction.
   *
   * @param offset The offset in the vtable to extract from
   * @param baseOffset The base offset of the class in the v-table.
   * @param depth The depth in the inheritence hierarchy.
   * @param optional Is this an optional field?
   * @return {boolean | null} The extracted number or null if it's
   * not supplied.
   */
  public extractBoolean(
    offset: number,
    baseOffset: number,
    depth: number,
    optional: boolean): boolean | null {

    const [cursor, endCursor, buffer] = this.getOffsetAndEndCursor( offset, baseOffset, depth )

    const value = stepExtractBoolean(buffer, cursor, endCursor)

    if (value === void 0) {
      if (!optional) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      if ( !this.model.nullOnErrors && stepExtractOptional(buffer, cursor, endCursor) !== null) {
        throw new Error('Value in STEP was incorrectly typed')
      }

      return null
    }

    return value
  }

  /**
   * Get the backing buffer for this. Note this is only for internal
   * code-gen purposes, and is unsafe otherwise.
   *
   * @return {Uint8Array} The buffer for this.
   */
  protected get buffer(): Uint8Array {

    this.guaranteeBuffer()

    return this.internalReference_.buffer as Uint8Array
  }

  /**
   * Get both the buffer offset and end cursor for
   * a particular vtable offset.
   *
   * @param offset The offset in the v-table to get the cursor for.
   * @param baseOffset The base offset of the class in the v-table.
   * @param depth The depth in the inheritence hierarchy.
   * @return {[number,number]} The cursor and end cursor in the read buffer.
   */
  protected getOffsetAndEndCursor(
    offset: number,
    baseOffset: number,
    depth: number ):[number, number, Uint8Array] {

    offset -= this.multiReference_ !== void 0 ? baseOffset : 0 
   
    const internalReference = this.guaranteeVTable( depth )

    if ( internalReference === void 0 || offset >= internalReference.vtableCount ) {

      // A masked record (StepModelBase.setFieldMasks) reads every field past
      // its mask as `$`, which each extractor already handles as absent:
      // null for an optional field, a throw for a required one.
      if ( internalReference?.maskedFieldCount !== void 0 ) {
        return MASKED_FIELD
      }

      throw new Error( 'Couldn\'t read field due to too few fields in record' )
    }

    // A single masked field (StepModelBase.setFieldMasks' `maskedFields`)
    // reads as `$` too; its neighbours are read as written.
    if ( internalReference.maskedFields?.includes( offset ) ) {
      return MASKED_FIELD
    }

    const vtableSlot = internalReference.vtableIndex + offset

    return [
      internalReference.vtable[ vtableSlot ],
      ( ( offset + 1 ) !== internalReference.vtableCount ) ?
        ( internalReference.vtable[ vtableSlot + 1 ] - 1 ) :
        internalReference.endCursor,
      internalReference.buffer
    ]
  }

  /**
   * Get the buffer cursor for a particular offset.
   *
   * @param offset The offset in the v-table to get the cursor for.
   * @param baseOffset The base offset of the class in the v-table.
   * @param depth The depth in the inheritence hierarchy.
   * @return {number} The cursor.
   */
  protected getOffsetCursor( offset: number, baseOffset: number, depth: number ): number {

    offset -= this.multiReference_ !== void 0 ? baseOffset : 0 
    const internalReference = this.guaranteeVTable( depth )

    if ( offset >= internalReference.vtableCount ) {
      throw new Error( 'Couldn\'t read field due to too few fields in record' )
    }

    const vtableSlot = internalReference.vtableIndex + offset

    return internalReference.vtable[ vtableSlot ]
  }

  /**
   * Get the buffer cursor for a particular offset.
   *
   * @param offset The offset in the v-table.
   * @param internalReference The internal reference to use for the vtable.
   * @return {number} The cursor.
   */
  protected getEndCursor(
    offset: number,
    internalReference: Required< StepEntityInternalReference< EntityTypeIDs > > ): number {

    ++offset

    if ( offset === internalReference.vtableCount ) {

      return internalReference.endCursor
    }

    if ( offset > internalReference.vtableCount ) {
      throw new Error( 'Couldn\'t read field due to too few fields in record' )
    }

    const vtableSlot = internalReference.vtableIndex + offset

    return internalReference.vtable[ vtableSlot ]
  }

  /**
   * Construct this with the local ID, internal reference and
   * the model.
   *
   * @param localID The local (dense) ID within the model, that acts as a reference.
   * @param internalReference_  The internal reference to model components etc.
   * @param model The model this came from.
   */
   
  /* Note that ES lint doesn't parse the typescript meaning of this constructor
   * correctly. */
  constructor(
    public readonly localID: number,
    private readonly internalReference_: StepEntityInternalReference<EntityTypeIDs>,
    public readonly model: StepModelBase<EntityTypeIDs>,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _multiReference?: StepEntityInternalReference<EntityTypeIDs>[]) { }

  protected multiReference_?: StepEntityInternalReference<EntityTypeIDs>[]

  /**
   * Guarantees the VTable of this has been parsed from the model so that values can be read out.
   * 
   * @param {number} depth The depth in the inheritence hierarchy.
   * @return {StepEntityInternalReference<EntityTypeIDs>} The internal reference for this.
   */
  protected guaranteeVTable( depth: number ):
    Required< StepEntityInternalReference<EntityTypeIDs> > {

    const multiReference = this.multiReference_

    if ( multiReference !== void 0 ) {

      const classReference = multiReference[depth]

      if ( classReference.vtableIndex === void 0 ) {

        const populated = this.model.populateVtableEntryRaw( classReference )

        if (!populated) {
          throw new Error('Entity does not have matching table entry to read from model')
        }
      }

      if ( classReference.buffer === void 0 ) {
        // Populates the model's CURRENT descriptor, where the neighbouring
        // paths populate the entity's own (the Raw variants). That is the
        // same object here: complex entries are reset in place and survive
        // invalidate(true). If complexEntries_ were ever rebuilt on
        // invalidate, this branch would need populateBufferEntryRaw too.
        this.model.populateBufferEntry( this.localID )
      }

      // Sync on EVERY access (not just first populate): generated
      // getters read `this.buffer` right after resolving a cursor for
      // this depth, and with a windowed provider each class reference
      // can hold a different window — `this.buffer` must always be the
      // view the depth's cursors were recorded against.
      this.internalReference_.buffer = classReference.buffer

      return classReference as Required< StepEntityInternalReference<EntityTypeIDs> >
    }

    const internalReference = this.internalReference_

    // Populate THIS entity's descriptor, not whatever the model now holds
    // for its local ID. They are one object until `invalidate(true)`, which
    // `spillSourceToExternalStore` calls; an entity built before a spill and
    // still held (an AP214 demand unit the pump has not reached yet) would
    // otherwise fill the model's fresh descriptor and then read its own
    // empty one (bldrs-ai/Share#2139). Its reads page through the current
    // provider either way.
    if (internalReference.vtableIndex === void 0) {
      // The local ID: see guaranteeBuffer.
      const populated = this.model.populateVtableEntryRaw(internalReference, this.localID)

      if (!populated) {
        throw new Error('Entity does not have matching table entry to read from model')
      }
    }

    if ( internalReference.buffer === void 0 ) {
      this.guaranteeBuffer()
    }

    return internalReference as Required< StepEntityInternalReference<EntityTypeIDs> >
  }

  /**
   * Guarantees the VTable of this has been parsed from the model so that values can be read out.
   */
  protected guaranteeBuffer(): void {
    // This entity's descriptor, for the reason in guaranteeVTable: after a
    // spill, a view released from it (releaseCapturedSourceViews) must be
    // re-acquired into it, not into the model's newer one.
    if (this.internalReference_.buffer === void 0) {
      // The local ID lets a view faulted into a released (detached)
      // descriptor still be dropped by the view releases.
      this.model.populateBufferEntryRaw(this.internalReference_, this.localID)
    }
  }
}
