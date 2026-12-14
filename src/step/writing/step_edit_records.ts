import { IIndexSetCursor } from '../../core/i_index_set_cursor'
import { extractOneHotLow } from '../../indexing/bit_operations'
import StepStringParser from '../parsing/step_string_parser'
import { recordBody } from './step_attribute_edit'
import { StepArgumentText, StepEditOverlay, StepRecordPart } from './step_edit_overlay'
import { StepToken, lexStep } from './step_lexer'
import {
  StepRecordShapeError,
  splitComplexRecordParts,
  splitStepArguments,
} from './step_record_arguments'
import { AnyStepModel, StepSpliceError } from './step_splice_writer'


/**
 * The explicit attributes of a record an editor reads and writes, by
 * position. Editors write these out rather than read them from the schema's
 * reflection, which lists inverse attributes as positional fields too (see
 * `reflectedFields`), so it would give an IfcPropertySet seven arguments.
 *
 * The layout is where two schemas' versions of one entity differ as data:
 * IFC's IfcCartesianPoint is `(Coordinates)`, AP214's cartesian_point is
 * `(name, coordinates)`, and code written against attribute names serves
 * both (`step_axis_placement.ts`).
 */
export interface Layout {
  readonly arity: number
  readonly offsets: Readonly< Record< string, number > >
  /**
   * What a new record holds in an attribute nothing set, as STEP text, by
   * attribute name; `$` for any not listed. AP214's names are mandatory
   * strings, so its layouts give `Name: "''"`.
   */
  readonly defaults?: Readonly< Record< string, string > >
}

/**
 * The type ID the parser gives every complex (external-mapping) record,
 * in every schema (`StepParser`, "external mapping special case"); `typeOf`
 * gives appended complex records the same.
 */
export const COMPLEX_TYPE_ID = 0

/** `$`, the null argument. */
const DOLLAR = 0x24

const utf8 = new TextEncoder()
const latin = new TextDecoder()

/**
 * Overlay-aware access to a STEP model's records, IFC or AP214, shared by
 * the editors built on the splice writer (`ifc_property_edit.ts`,
 * `ifc_placement_edit.ts`, `step_axis_placement.ts`): a record's arguments
 * as the overlay has them now (appended, replaced or the source's), writes
 * to source or appended records, entity types of appended records, and the
 * top-level records of some types.
 *
 * Reads are raw argument text, never materialised entities, so an edit
 * never pulls an entity graph into memory.
 */
export class StepEditRecords {

  /**
   * @param model The source model.
   * @param overlay The overlay edits are recorded in.
   * @param appendedTypes Type ID of each entity name the editor appends, so
   * an appended record has a type like a source one.
   */
  constructor(
      public readonly model: AnyStepModel,
      public readonly overlay: StepEditOverlay,
      private readonly appendedTypes: ReadonlyMap< string, number > ) {}

  /**
   * A record's arguments as the overlay has them now: appended, replaced,
   * or the source's.
   *
   * @param expressID The record.
   * @return {Promise<StepArgumentText[]>} Its arguments.
   * @throws {StepSpliceError} If it was removed or is not in the model.
   */
  public async argumentsOf( expressID: number ): Promise< readonly StepArgumentText[] > {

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

    if ( this.typeOf( expressID ) === void 0 ) {
      throw new StepSpliceError( `#${expressID} is not a record in this model` )
    }

    return splitStepArguments( await recordBody( this.model, expressID ) )
  }

  /**
   * A complex record's entities and their arguments, as the overlay has
   * them now (source complex records cannot be replaced, so appended or the
   * source's).
   *
   * @param expressID The record.
   * @return {Promise<StepRecordPart[]>} Its entities, in the order written.
   * @throws {StepSpliceError} If it was removed, is not in the model, or is
   * not a complex record.
   */
  public async partsOf( expressID: number ): Promise< readonly StepRecordPart[] > {

    if ( this.overlay.removed.has( expressID ) ) {
      throw new StepSpliceError( `#${expressID} was removed` )
    }

    const appended = this.overlay.appendedRecord( expressID )

    if ( appended !== void 0 ) {

      if ( appended.parts === void 0 ) {
        throw new StepSpliceError( `#${expressID} is not a complex record` )
      }

      return appended.parts
    }

    const localID = this.model.resolveExpressID( expressID )

    if ( localID === void 0 ) {
      throw new StepSpliceError( `#${expressID} is not a record in this model` )
    }

    if ( this.model.typeIDOf( localID ) !== COMPLEX_TYPE_ID ) {
      throw new StepSpliceError( `#${expressID} is not a complex record` )
    }

    const address = this.model.recordAddress( localID ) as number
    const length = this.model.recordLength( localID ) as number

    try {
      return splitComplexRecordParts( await this.model.readSourceSpan( address, length ) )
    } catch ( error ) {
      throw error instanceof StepRecordShapeError ?
        new StepSpliceError( `#${expressID}: ${error.message}` ) : error
    }
  }

  /**
   * Append a complex record, with a new express ID.
   *
   * @param parts Its entities, in the order to write them.
   * @return {number} Its express ID.
   */
  public appendComplex( parts: readonly StepRecordPart[] ): number {

    const expressID = this.overlay.allocateExpressID()

    this.overlay.appendComplexWithID( expressID, parts )

    return expressID
  }

  /**
   * Record new entities for an appended complex record.
   *
   * @param expressID The record.
   * @param parts Its entities.
   * @throws {StepSpliceError} For a source record: a source complex record
   * can be removed but not replaced.
   */
  public writeParts( expressID: number, parts: readonly StepRecordPart[] ): void {

    if ( this.overlay.appendedRecord( expressID )?.parts === void 0 ) {
      throw new StepSpliceError( `#${expressID} is not an appended complex record; it is not replaced` )
    }

    this.overlay.replaceAppendedParts( expressID, parts )
  }

  /**
   * Record new arguments for a source or appended record.
   *
   * @param expressID The record.
   * @param args Its arguments.
   */
  public write( expressID: number, args: readonly StepArgumentText[] ): void {

    if ( this.overlay.appendedRecord( expressID ) !== void 0 ) {
      this.overlay.replaceAppendedArguments( expressID, args )
    } else {
      this.overlay.replaceArguments( expressID, args )
    }
  }

  /**
   * Append a record, with a new express ID.
   *
   * @param typeName Its entity name, one of the editor's appended types.
   * @param args Its arguments.
   * @return {number} Its express ID.
   */
  public append( typeName: string, args: readonly StepArgumentText[] ): number {

    const expressID = this.overlay.allocateExpressID()

    this.overlay.appendArgumentsWithID( expressID, typeName, args )

    return expressID
  }

  /**
   * A record's entity type, appended records included; {@link COMPLEX_TYPE_ID}
   * for a complex record.
   *
   * @param expressID The record.
   * @return {number | undefined} Its type ID.
   */
  public typeOf( expressID: number ): number | undefined {

    const appended = this.overlay.appendedRecord( expressID )

    if ( appended !== void 0 ) {
      return appended.parts !== void 0 ?
        COMPLEX_TYPE_ID : this.appendedTypes.get( appended.typeName )
    }

    const localID = this.model.resolveExpressID( expressID )

    return localID === void 0 ? void 0 : this.model.typeIDOf( localID )
  }

  /**
   * Express IDs of the model's top-level records of some types, less those
   * the overlay removed.
   *
   * @param query The type IDs (a type's `query`, its subtypes included).
   * @return {number[]} The express IDs.
   */
  public recordsOf( query: readonly number[] ): number[] {

    const ids: number[] = []
    // Each schema's model indexes its own type enum; the query comes from
    // the model's own schema.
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
}

/**
 * An attribute's offset.
 *
 * @param layout The type's layout.
 * @param name The attribute.
 * @return {number} Its offset.
 */
export function field( layout: Layout, name: string ): number {

  const offset = layout.offsets[ name ]

  if ( offset === void 0 ) {
    throw new StepSpliceError( `No attribute ${name} here` )
  }

  return offset
}

/**
 * A new record's arguments: each attribute's default (`$` unless the layout
 * gives one).
 *
 * @param layout Its layout.
 * @return {StepArgumentText[]} The arguments.
 */
export function blank( layout: Layout ): StepArgumentText[] {

  const args = new Array< StepArgumentText >( layout.arity ).fill( '$' )

  for ( const [ name, text ] of Object.entries( layout.defaults ?? {} ) ) {
    args[ field( layout, name ) ] = text
  }

  return args
}

/**
 * A new record's arguments with some attributes set and the rest
 * defaulted ({@link blank}).
 *
 * @param layout Its layout.
 * @param values Attribute name → STEP text.
 * @return {StepArgumentText[]} The arguments.
 */
export function recordArguments(
    layout: Layout,
    values: Readonly< Record< string, StepArgumentText > > ): StepArgumentText[] {

  const args = blank( layout )

  for ( const [ name, text ] of Object.entries( values ) ) {
    args[ field( layout, name ) ] = text
  }

  return args
}

/**
 * Is an argument `$`?
 *
 * @param arg The argument.
 * @return {boolean} True for `$` (or a missing argument).
 */
export function isNullArgument( arg: StepArgumentText | undefined ): boolean {

  if ( arg === void 0 ) {
    return true
  }

  const lexed = tokensOf( arg )

  return lexed !== void 0 && lexed[ 1 ].length === 1 &&
    lexed[ 0 ][ lexed[ 1 ][ 0 ].start ] === DOLLAR
}

/**
 * Add to a set in a map, creating it.
 *
 * @param index The map.
 * @param key The key.
 * @param value The value.
 */
export function addTo( index: Map< number, Set< number > >, key: number, value: number ): void {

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
export function tokensOf( arg: StepArgumentText | undefined ):
  [ Uint8Array, StepToken[] ] | undefined {

  if ( arg === void 0 ) {
    return void 0
  }

  const bytes = typeof arg === 'string' ? utf8.encode( arg ) : arg

  try {
    return [ bytes, lexStep( bytes ) ]
  } catch {
    return void 0
  }
}

/**
 * A token's text.
 *
 * @param bytes The bytes it was lexed from.
 * @param token The token.
 * @return {string} Its text.
 */
export function tokenText( bytes: Uint8Array, token: StepToken ): string {
  return latin.decode( bytes.subarray( token.start, token.end ) )
}

/**
 * The express ID an argument references, if it is exactly `#n`.
 *
 * @param arg The argument.
 * @return {number | undefined} The ID.
 */
export function referenceOf( arg: StepArgumentText | undefined ): number | undefined {

  const lexed = tokensOf( arg )

  if ( lexed === void 0 || lexed[ 1 ].length !== 1 || lexed[ 1 ][ 0 ].kind !== 'reference' ) {
    return
  }

  const [ bytes, [ token ] ] = lexed

  return Number( tokenText( bytes, token ).slice( 1 ) )
}

/**
 * The items of a flat list argument, `(a,b,…)`, each as one token's text.
 *
 * @param arg The argument.
 * @param kind The kind every item must be.
 * @return {string[] | undefined} The items, or undefined for anything else.
 */
function listOf(
    arg: StepArgumentText | undefined,
    kind: StepToken[ 'kind' ] ): string[] | undefined {

  const lexed = tokensOf( arg )

  if ( lexed === void 0 ) {
    return
  }

  const [ bytes, tokens ] = lexed

  if ( tokens.length < 2 || tokenText( bytes, tokens[ 0 ] ) !== '(' ||
       tokenText( bytes, tokens[ tokens.length - 1 ] ) !== ')' ) {
    return
  }

  if ( tokens.length === 2 ) {
    return []
  }

  const items: string[] = []

  for ( let index = 1; index < tokens.length - 1; ++index ) {

    const token = tokens[ index ]
    const expectItem = ( index % 2 ) === 1

    if ( expectItem ) {
      if ( token.kind !== kind ) {
        return
      }

      items.push( tokenText( bytes, token ) )
    } else if ( tokenText( bytes, token ) !== ',' ) {
      return
    }
  }

  // `(#1,)` would end on a comma.
  return ( tokens.length % 2 ) === 1 ? items : void 0
}

/**
 * The express IDs a list argument holds, if it is exactly `(#a,#b,…)`.
 *
 * @param arg The argument.
 * @return {number[] | undefined} The IDs.
 */
export function referencesOf( arg: StepArgumentText | undefined ): number[] | undefined {
  return listOf( arg, 'reference' )?.map( ( text ) => Number( text.slice( 1 ) ) )
}

/**
 * The numbers a list argument holds, if it is exactly `(x,y,…)` of REALs
 * or INTEGERs (`0.`, `-1.5E-3`, `2`).
 *
 * @param arg The argument.
 * @return {number[] | undefined} The numbers.
 */
export function numbersOf( arg: StepArgumentText | undefined ): number[] | undefined {

  const items = listOf( arg, 'word' )

  if ( items === void 0 ) {
    return
  }

  const numbers = items.map( Number )

  return numbers.every( Number.isFinite ) ? numbers : void 0
}

/**
 * Decode a STEP string argument; undefined for `$` or anything else.
 *
 * @param arg The argument.
 * @return {string | undefined} The string.
 */
export function decodeString( arg: StepArgumentText | undefined ): string | undefined {

  const lexed = tokensOf( arg )

  if ( lexed === void 0 || lexed[ 1 ].length !== 1 || lexed[ 1 ][ 0 ].kind !== 'string' ) {
    return
  }

  const [ bytes, [ token ] ] = lexed

  return StepStringParser.Instance.extract( bytes, token.start, token.end )
}
