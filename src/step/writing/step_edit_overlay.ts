import { StepEncodeError, StepValue, encodeStepValue } from './step_value_encoder'

/**
 * One argument of a replaced record: either new, or a range of the record's
 * own source bytes carried over untouched (`step_record_arguments.ts`).
 */
export type StepArgumentText = Uint8Array | string

/** A record appended by an overlay: `#expressID=TYPENAME(args);`. */
export interface StepAppendedRecord {
  readonly expressID: number
  /** The entity name as written, e.g. `IFCPROPERTYSET`. */
  readonly typeName: string
  readonly args: readonly StepArgumentText[]
}

/**
 * The edits a write applies over a model's immutable source: records
 * removed (tombstones), records whose argument list is replaced, and new
 * records appended. This is the overlay `design/new/streaming-federated-
 * loader.md` §"Toward editing" describes; the source bytes are never
 * touched, and the splice writer (`step_splice_writer.ts`) materialises
 * source ∘ overlay as a new file.
 *
 * Express IDs of appended records are allocated from `firstNewExpressID`,
 * normally `model.maxIndexedExpressID + 1`. They are a property of one
 * write, not an identity to persist: an edit log refers to elements by
 * GlobalId (Share `design/new/create-engine.md` §B3).
 *
 * The overlay knows nothing about schemas. Keeping a replaced record valid
 * (right arity, right attribute kinds) is the job of whoever builds it, e.g.
 * `setStepAttributes` (`step_record_arguments.ts`).
 */
export class StepEditOverlay {

  private readonly removed_ = new Set< number >()
  private readonly replaced_ = new Map< number, readonly StepArgumentText[] >()
  private readonly appended_: StepAppendedRecord[] = []
  private readonly appendedIndex_ = new Map< number, number >()
  private nextExpressID_: number

  /**
   * @param firstNewExpressID The express ID the first appended record gets.
   */
  constructor( public readonly firstNewExpressID: number ) {

    if ( !Number.isSafeInteger( firstNewExpressID ) || firstNewExpressID <= 0 ) {
      throw new RangeError( `firstNewExpressID must be a positive integer, got ${firstNewExpressID}` )
    }

    this.nextExpressID_ = firstNewExpressID
  }

  /**
   * Remove a source record. A removed record is not replaced; removing one
   * that was replaced drops the replacement.
   *
   * Nothing checks that no other record still references it: unlinking it
   * from relationships is the caller's job.
   *
   * @param expressID The source record.
   */
  public remove( expressID: number ): void {

    this.replaced_.delete( expressID )
    this.removed_.add( expressID )
  }

  /**
   * Replace a source record's arguments, keeping its express ID and entity
   * name. A string argument is written as is (an already encoded token or
   * untouched source text); see {@link replaceValues} to encode values.
   *
   * @param expressID The source record.
   * @param args Its new arguments, in declaration order.
   */
  public replaceArguments( expressID: number, args: readonly StepArgumentText[] ): void {

    if ( this.removed_.has( expressID ) ) {
      throw new Error( `#${expressID} was removed; it cannot also be replaced` )
    }

    this.replaced_.set( expressID, args.slice() )
  }

  /**
   * Replace a source record's arguments with encoded values.
   *
   * @param expressID The source record.
   * @param values Its new attribute values, in declaration order.
   */
  public replaceValues( expressID: number, values: readonly StepValue[] ): void {

    this.replaceArguments( expressID, values.map( encodeStepValue ) )
  }

  /**
   * Append a new simple record and allocate its express ID.
   *
   * @param typeName The entity name, e.g. `IFCPROPERTYSINGLEVALUE`.
   * @param values Its attribute values, in declaration order.
   * @return {number} The new record's express ID.
   */
  public append( typeName: string, values: readonly StepValue[] ): number {

    const expressID = this.allocateExpressID()

    this.appendArgumentsWithID( expressID, typeName, values.map( encodeStepValue ) )

    return expressID
  }

  /**
   * Allocate an express ID without appending yet, for records that refer to
   * each other (a pset and its rel). Pair it with {@link appendWithID}.
   *
   * @return {number} The allocated express ID.
   */
  public allocateExpressID(): number {
    return this.nextExpressID_++
  }

  /**
   * Append a record under an ID from {@link allocateExpressID}.
   *
   * @param expressID The allocated ID.
   * @param typeName The entity name.
   * @param values Its attribute values.
   */
  public appendWithID( expressID: number, typeName: string, values: readonly StepValue[] ): void {

    this.appendArgumentsWithID( expressID, typeName, values.map( encodeStepValue ) )
  }

  /**
   * Append a record under an ID from {@link allocateExpressID}, from argument
   * text: an encoded token, or source bytes carried over verbatim (copying a
   * pset's Description without decoding and re-encoding it).
   *
   * @param expressID The allocated ID.
   * @param typeName The entity name, e.g. `IFCPROPERTYSET`.
   * @param args Its arguments, in declaration order.
   */
  public appendArgumentsWithID(
      expressID: number,
      typeName: string,
      args: readonly StepArgumentText[] ): void {

    if ( expressID < this.firstNewExpressID || expressID >= this.nextExpressID_ ) {
      throw new RangeError( `#${expressID} was not allocated by this overlay` )
    }

    if ( this.appendedIndex_.has( expressID ) ) {
      throw new Error( `#${expressID} was already appended` )
    }

    if ( !/^[A-Za-z_][A-Za-z0-9_]*$/.test( typeName ) ) {
      throw new StepEncodeError( `Not an entity name: ${JSON.stringify( typeName )}` )
    }

    this.appendedIndex_.set( expressID, this.appended_.length )
    this.appended_.push( { expressID, typeName: typeName.toUpperCase(), args: args.slice() } )
  }

  /**
   * Replace the arguments of a record this overlay appended, keeping its
   * place in the append order. Edits that build on an earlier edit (a
   * second property set on a pset the first one created) go through this.
   *
   * @param expressID The appended record.
   * @param args Its new arguments.
   */
  public replaceAppendedArguments( expressID: number, args: readonly StepArgumentText[] ): void {

    const index = this.appendedIndex_.get( expressID )

    if ( index === void 0 ) {
      throw new Error( `#${expressID} was not appended by this overlay` )
    }

    this.appended_[ index ] = { ...this.appended_[ index ], args: args.slice() }
  }

  /**
   * An appended record, if this overlay appended one under the ID.
   *
   * @param expressID The ID.
   * @return {StepAppendedRecord | undefined} The record.
   */
  public appendedRecord( expressID: number ): StepAppendedRecord | undefined {

    const index = this.appendedIndex_.get( expressID )

    return index === void 0 ? void 0 : this.appended_[ index ]
  }

  /** @return {ReadonlySet<number>} The removed source records. */
  public get removed(): ReadonlySet< number > {
    return this.removed_
  }

  /** @return {ReadonlyMap} The replaced source records' new arguments. */
  public get replaced(): ReadonlyMap< number, readonly StepArgumentText[] > {
    return this.replaced_
  }

  /** @return {Array} The appended records, in append order. */
  public get appended(): readonly StepAppendedRecord[] {
    return this.appended_
  }

  /** @return {boolean} True when the overlay changes nothing. */
  public get isEmpty(): boolean {
    return this.removed_.size === 0 && this.replaced_.size === 0 && this.appended_.length === 0
  }
}
