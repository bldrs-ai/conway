import { yieldToEventLoop } from '../../core/progress'
import TypeIndex from '../../indexing/type_index'
import HexParser from '../../parsing/hex_parser'
import ParsingBuffer from '../../parsing/parsing_buffer'
import ParsingConstants from '../../parsing/parsing_constants'
import {
  EncodedToken,
  EncodedUnicodeCharacter as EncodedAsciiCharacter,
  encodeToken,
} from '../../parsing/token_parsing'
import { ColumnarIndexSink, StepIndexColumns } from './columnar_index'
import { RecordEventHandler } from './record_event'
import StepAttributeMap, { ATTRIBUTE_PARSE_TYPE } from './step_attribute_map'
import StepCommentParser from './step_comment_parser'
import { decodeUtf8 } from './decode_utf8'
import { stepExtractString } from './step_deserialization_functions'
import StepEntityIdentifierParser from './step_entity_identifier_parser'
import StepEnumParser from './step_enum_parser'
import StepStringParser from './step_string_parser'
import StepVtableBuilder, { IndexMark } from './step_vtable_builder'
import {
  STEP_RECORD_PLAIN_BYTE,
  STEP_WHITESPACE,
  stepSkipString,
} from './step_field_decoder'

export interface StepIndexEntryBase<TypeIDType> {

  address: number
  length: number
  typeID?: TypeIDType
  expressID?: number
  multiMapping?: StepIndexEntryBase<TypeIDType>[]

  inlineEntities?: StepInlineIndexEntry<TypeIDType>[]
}

export interface StepInlineIndexEntry<TypeIDType> extends StepIndexEntryBase<TypeIDType> {

  expressID?: undefined
}

export interface StepIndexEntry<TypeIDType> extends StepIndexEntryBase<TypeIDType> {

  expressID: number
}

export interface StepIndex<TypeIDType> {

  elements: StepIndexEntry<TypeIDType>[]

}

/**
 * A consumer of completed top-level index entries, used to divert the parse
 * away from accumulating the object-form `StepIndex` — the columnar sink
 * (columnar_index.ts) encodes each entry into typed-array columns and drops
 * the object unless it carries children. When a sink is supplied, the parse's
 * returned `StepIndex.elements` stays empty; the sink holds the index.
 */
export interface StepIndexSink<TypeIDType> {

  /**
   * Consume one completed top-level entry (its inlineEntities / multiMapping,
   * when present, are attached and complete).
   *
   * @param entry The completed entry. Ownership transfers to the sink.
   */
  pushTopLevel( entry: StepIndexEntry<TypeIDType> ): void

  /**
   * Rewind to empty — the streaming builder's grow-and-restart re-parses from
   * the start and re-pushes every record.
   */
  reset(): void
}

export interface Argument {
  type: number
  value: any
}

// https://github.com/stepcode/stepcode/blob/develop/src/cleditor/STEPfile.cc (REFERENCE)

/**
 *
 */
 
// -- eslint doesn't understand enums properly.
export enum ParseResult {

  COMPLETE = 0,
  INCOMPLETE = 1,
  SYNTAX_ERROR = 2,
  MISSING_TYPE = 3,
  INVALID_STEP = 4,
}
 

const BYTE_ORDER_MARK = encodeToken(decodeURIComponent('%EF%BB%BF'))
const ISO_10303_21 = encodeToken('ISO-10303-21')
const HEADER = encodeToken('HEADER')
const DATA = encodeToken('DATA')
const END_SECTION = encodeToken('ENDSEC')
const INF = encodeToken( 'INF' )
const HASH = ParsingConstants.HASH
const EQUALS = ParsingConstants.EQUALS
const COMMA = ParsingConstants.COMMA
const OPEN_PAREN = ParsingConstants.OPEN_PAREN
const CLOSE_PAREN = ParsingConstants.CLOSE_PAREN
const SEMICOLON = ParsingConstants.SEMICOLON
const WHITESPACE = ParsingConstants.WHITE_SPACE_SET
const QUOTE = ParsingConstants.QUOTE

const enumParser = StepEnumParser.Instance.match
const identifierParser = StepEntityIdentifierParser.Instance.match
const binaryParser = HexParser.Instance.step
const attributeMap = StepAttributeMap.Instance.get
const commentParser = StepCommentParser.Instance.match
const stringParser = StepStringParser.Instance.match

export type BlockParseResult<TypeIDType> = [StepIndex<TypeIDType>, ParseResult]
export type LineArgumentParseResult<TypeIDType> = [StepIndex<TypeIDType>, ParseResult]

/**
 * Byte-cursor progress callback for the data-parse loop — the parse phase is
 * determinate in bytes (cursor position / buffer size). Kept primitive so the
 * parser stays decoupled from the higher-level progress event contract in
 * core/progress.ts (ProgressTracker maps this into a ProgressEvent).
 */
export type ParseProgressCallback =
  ( cursorBytes: number ) => unknown

// One generator suspension per (mask + 1) parsed elements keeps progress
// overhead unmeasurable in the hot data-parse loop (a 9M-entity model yields
// ~2200 times) while still ticking several times a second on large models.
const PARSE_PROGRESS_ELEMENT_MASK = 4095

// Await cadence for the *Async drivers: long enough that yielding doesn't
// dominate, short enough that browser paint + watchdog timers stay live.
const DEFAULT_PARSE_YIELD_INTERVAL_MS = 50

export interface StepHeader {
  headers: Map<string, string>
}

export type HeaderParseResult = [StepHeader, ParseResult]


/**
 * Parser base for header parsing.
 */
export class StepHeaderParser {

  private static instance_?: StepHeaderParser

  /**
   * Get the singleton static instance of this.
   *
   * @return {StepHeaderParser} The singleton instance of this.
   */
  public static get instance(): StepHeaderParser {

    if ( this.instance_ === void 0 ) {

      this.instance_ = new StepHeaderParser()
    }

    return this.instance_
  }

  /**
   * Will parse the input up to data block (including the DATA token).
   *
   * @param input The input buffer to parse the header from.
   * @return {HeaderParseResult} The parse result for the header, plus the header values.
   */
  public parseHeader(input: ParsingBuffer): HeaderParseResult {
    const match = input.match
    const comment = () => match(commentParser)
    const whitespace = () => {
      do {
        input.whitespace()
      } while (comment())
    }
    const char = input.char
    const charws = (encoded: EncodedAsciiCharacter) => {
      whitespace(); return char(encoded)
    }
    const token = input.token
    const tokenws = (encoded: EncodedToken) => {
      whitespace(); return token(encoded)
    }

    const stringMatch = () => match(stringParser)
    const binaryHex = () => match(binaryParser)
    const real = input.real
    const unsigned = input.unsigned
    const unsignedws = () => {
      whitespace(); return unsigned()
    }
    const enumeration = () => match(enumParser)
    const identifier = () => match(identifierParser)

    const headers: StepHeader = { headers: new Map<string, string>() }

    const parseResult = (value: ParseResult): HeaderParseResult => [headers, value]
    const syntaxError = (): HeaderParseResult => [headers, ParseResult.SYNTAX_ERROR]

    token( BYTE_ORDER_MARK )

    if (!tokenws(ISO_10303_21)) {
      return parseResult(ParseResult.INVALID_STEP)
    }

    if (!charws(SEMICOLON)) {
      return parseResult(ParseResult.SYNTAX_ERROR)
    }

    if (!tokenws(HEADER)) {
      return parseResult(ParseResult.INVALID_STEP)
    }

    if (!charws(SEMICOLON)) {
      return parseResult(ParseResult.SYNTAX_ERROR)
    }

    while (input.unfinished && !tokenws(END_SECTION)) {
      const startIdentifier = input.cursor

      whitespace()

      if (!identifier()) {
        return syntaxError()
      }

      const headerID = decodeUtf8(input.buffer.subarray(startIdentifier, input.cursor))

      let firstAttribute = true

      whitespace()

      const startBlock = input.cursor

      if (!char(OPEN_PAREN)) {
        return syntaxError()
      }

      let stackDepth = 1

      while (stackDepth > 0) {
        if (charws(CLOSE_PAREN)) {
          firstAttribute = false
          --stackDepth
          continue
        }

        if (!firstAttribute) {
          if (!char(COMMA)) {
            return syntaxError()
          }
        }

        firstAttribute = false

        whitespace()

        const nextChar = input.peek()

        if (nextChar === (void 0)) {
          return syntaxError()
        }

        switch (attributeMap(nextChar)) {
          case ATTRIBUTE_PARSE_TYPE.INVALID:

            return syntaxError()

          case ATTRIBUTE_PARSE_TYPE.NUMBER:

            if (!real()) {
              return syntaxError()
            }
            break

          case ATTRIBUTE_PARSE_TYPE.ENUM:

            if (!enumeration()) {
              return syntaxError()
            }
            break

          case ATTRIBUTE_PARSE_TYPE.STRING:

            if (!stringMatch()) {
              return syntaxError()
            }
            break

          case ATTRIBUTE_PARSE_TYPE.REFERENCE:

            input.step()

            if (!unsignedws()) {
              return syntaxError()
            }
            break

          case ATTRIBUTE_PARSE_TYPE.CONTAINER:

            firstAttribute = true
            input.step()
            ++stackDepth
            break

          case ATTRIBUTE_PARSE_TYPE.HEXBITS:

            if (!binaryHex()) {
              return syntaxError()
            }
            break

          case ATTRIBUTE_PARSE_TYPE.NULL:

            input.step()
            break

          case ATTRIBUTE_PARSE_TYPE.DERIVED:

            input.step()
            break

          default:

        }
      }

      whitespace()

      const headerBlock = decodeUtf8(input.buffer.subarray(startBlock, input.cursor))

      headers.headers.set(headerID, headerBlock)

      if (!charws(SEMICOLON)) {
        return syntaxError()
      }
    }

    if (!charws(SEMICOLON)) {
      return syntaxError()
    }

    if (!tokenws(DATA)) {
      return syntaxError()
    }

    if (!charws(SEMICOLON)) {
      return syntaxError()
    }

    return parseResult(ParseResult.COMPLETE)
  }

}
/**
 * Parses out STEP files to allow indexing and deserialization.
 */
export default class StepParser<TypeIDType> extends StepHeaderParser {

  /**
   * Construct this with the type-index that will be used to map element types
   * to tokens.
   *
   * @param index_ The index.
   */
  constructor(private readonly index_: Readonly<TypeIndex<TypeIDType>>) {
    super()
  }


  /**
   * This uses a much lighter non correctness verifying parse to extract the locations of
   * the fields for an entry, using the v-table builder to
   * append the top level entries.
   *
   * In this case, the cursor should represent the start of the
   *
   * @param input
   * @param cursor
   * @param endCursor
   * @param vtableBuilder
   * @return {[IndexMark, number] | undefined} The vtable slice or undefined if it's not
   * defined due to an error.
   */
  public extractDataEntry(
      input: Uint8Array,
      cursor: number,
      endCursor: number,
      vtableBuilder: StepVtableBuilder): [IndexMark, number, number] | undefined {
    let stackDepth = 1

    while (cursor < endCursor && stackDepth > 0) {
      // skip whitespace.
      while (cursor < endCursor && STEP_WHITESPACE[input[cursor]] === 1) {
        ++cursor
      }

      if (cursor === endCursor) {
        if (stackDepth === 1) {
          return vtableBuilder.complete( cursor )
        } else {
          return
        }
      }

      if (stackDepth === 1) {
        vtableBuilder.push(cursor)
      }

      // Eat characters until we get to a comma or close paren.
      while (cursor < endCursor) {

        // Most of a record is bytes none of the cases below acts on, so step
        // over a run of them first (STEP_RECORD_PLAIN_BYTE).
        while (cursor < endCursor && STEP_RECORD_PLAIN_BYTE[input[cursor]] === 1) {
          ++cursor
        }

        if (cursor === endCursor) {
          break
        }

        const readChar = input[cursor]

        // String is a special case because it might contain control characters,
        // we will run the string parsing DFA to skip over it.
        if (readChar === QUOTE) {
          const parsedStringOffset = stepSkipString(input, cursor, endCursor)

          // Couldn't parse a string, something's wrong.
          if (parsedStringOffset === void 0) {
            return
          }

          cursor = parsedStringOffset
          continue
        }

        ++cursor

        // Comma starts a new param entry
        if (readChar === COMMA) {
          break
        } else if (readChar === SEMICOLON) {
          return vtableBuilder.complete( cursor - 1 )

          // Will effectively terminate if this is the end of the entity,
          // or simply end the inline entity/container case otherwise.
        } else if (readChar === CLOSE_PAREN) {
          --stackDepth

          // Handles inline entity case and container cases.
        } else if (readChar === OPEN_PAREN) {
          ++stackDepth
          break
        }
      }
    }

    return vtableBuilder.complete( cursor )
  }

  /**
   * Parse the data block of a step file, indexing it.
   *
   * Synchronous driver over parseDataBlockIncremental — see
   * parseDataBlockAsync for the cooperative (repaint-friendly) variant.
   *
   * @param input The input parsing buffer, in the data section.
   * @param onProgress Optional byte-cursor progress callback, invoked
   * roughly every PARSE_PROGRESS_ELEMENT_MASK + 1 elements.
   * @param sink Optional index sink. With one, top-level entries go to the
   * sink and the returned `StepIndex.elements` stays empty — the resident
   * `parseDataToModel` paths pass a `ColumnarIndexSink` so no per-record
   * object array is held for the length of the parse (conway#814).
   * @return {BlockParseResult} The parsing result, including the index and result enum.
   */
  public parseDataBlock(
      input: ParsingBuffer,
      onProgress?: ParseProgressCallback,
      sink?: StepIndexSink<TypeIDType> ): BlockParseResult<TypeIDType> {

    const parser = this.parseDataBlockIncremental( input, void 0, void 0, sink )

    while ( true ) {

      const next = parser.next()

      if ( next.done === true ) {
        return next.value
      }

      if ( typeof next.value === 'number' ) {
        onProgress?.( next.value )
      }
    }
  }

  /**
   * Streaming driver over parseDataBlockIncremental: identical parse (same
   * generator body) but invokes `onRecordBoundary` at every top-level record
   * boundary so a caller feeding the parser from a moving window can slide
   * that window forward while the rewind stack is empty. See
   * streaming_index_builder.ts for the coordinator that owns the window.
   *
   * @param input The input parsing buffer, positioned at the data section.
   * @param onRecordBoundary Called at each top-level record boundary with the
   * buffer; the callback may rebase the buffer's window in place. Must be
   * synchronous on this driver — a returned Promise is a caller bug.
   * @param onRecordIndexed Called as each top-level record is indexed, with
   * its localID, expressID, typeID (0 for external-mapping records) and the
   * record's bytes as an un-materialised `(buffer, byteOffset, byteLength)`
   * window view — the seam for incremental semantic consumers (type index,
   * roots registry, names skeleton). See {@link RecordEventHandler} for the
   * window-lifetime rule. Must be synchronous and cheap; expensive work
   * belongs on a demand queue, not the parse path.
   * @param onProgress Optional byte-cursor progress callback.
   * @return {BlockParseResult} The parsing result, including the index and result enum.
   */
  public parseDataBlockStreamed(
      input: ParsingBuffer,
      onRecordBoundary: ( input: ParsingBuffer ) => void | Promise<void>,
      onRecordIndexed?: RecordEventHandler<TypeIDType>,
      onProgress?: ParseProgressCallback,
      sink?: StepIndexSink<TypeIDType> ): BlockParseResult<TypeIDType> {

    const parser =
      this.parseDataBlockIncremental( input, onRecordBoundary, onRecordIndexed, sink )

    while ( true ) {

      const next = parser.next()

      if ( next.done === true ) {
        return next.value
      }

      if ( typeof next.value !== 'number' ) {
        throw new Error(
            'parseDataBlockStreamed: async window slide requires parseDataBlockStreamedAsync' )
      }

      onProgress?.( next.value )
    }
  }

  /**
   * Cooperative variant of parseDataBlockStreamed: identical parse and
   * window-slide behaviour (same generator body, same boundary callback),
   * but periodically awaits a macrotask so the event loop can run —
   * browsers repaint progress UI during a large streamed parse instead of
   * flagging the tab as stalled. Issue #301 §2 for the streamed path.
   *
   * @param input The input parsing buffer, positioned at the data section.
   * @param onRecordBoundary Called at each top-level record boundary with the
   * buffer; the callback may rebase the buffer's window in place. May return
   * a Promise when the slide itself is I/O (an async ByteSource); this
   * driver awaits it before the next record is lexed.
   * @param onRecordIndexed Called as each top-level record is indexed — see
   * parseDataBlockStreamed.
   * @param onProgress Optional byte-cursor progress callback.
   * @param sink Optional index sink (columnar builds).
   * @param yieldIntervalMs Minimum ms between event-loop yields.
   * @return {Promise<BlockParseResult>} The parsing result, including the
   * index and result enum.
   */
  public async parseDataBlockStreamedAsync(
      input: ParsingBuffer,
      onRecordBoundary: ( input: ParsingBuffer ) => void | Promise<void>,
      onRecordIndexed?: RecordEventHandler<TypeIDType>,
      onProgress?: ParseProgressCallback,
      sink?: StepIndexSink<TypeIDType>,
      yieldIntervalMs: number = DEFAULT_PARSE_YIELD_INTERVAL_MS ):
      Promise<BlockParseResult<TypeIDType>> {

    const parser =
      this.parseDataBlockIncremental( input, onRecordBoundary, onRecordIndexed, sink )

    let lastYield = Date.now()

    while ( true ) {

      const next = parser.next()

      if ( next.done === true ) {
        return next.value
      }

      if ( typeof next.value !== 'number' ) {
        await next.value
        continue
      }

      const progressed = onProgress?.( next.value )

      if ( progressed !== void 0 &&
          typeof ( progressed as Promise< void > ).then === 'function' ) {
        await ( progressed as Promise< void > )
      }

      if ( Date.now() - lastYield >= yieldIntervalMs ) {
        await yieldToEventLoop()
        lastYield = Date.now()
      }
    }
  }

  /**
   * Cooperative variant of parseDataBlock: identical parse (same generator
   * body), but periodically awaits a macrotask so the event loop can run —
   * browsers repaint progress UI, watchdog timers fire, and the tab is not
   * flagged as stalled during a large parse. Issue #301 §2.
   *
   * @param input The input parsing buffer, in the data section.
   * @param onProgress Optional byte-cursor progress callback.
   * @param yieldIntervalMs Minimum ms between event-loop yields.
   * @param sink Optional index sink, as for {@link parseDataBlock}.
   * @return {Promise<BlockParseResult>} The parsing result, including the
   * index and result enum.
   */
  public async parseDataBlockAsync(
      input: ParsingBuffer,
      onProgress?: ParseProgressCallback,
      yieldIntervalMs: number = DEFAULT_PARSE_YIELD_INTERVAL_MS,
      sink?: StepIndexSink<TypeIDType> ):
      Promise<BlockParseResult<TypeIDType>> {

    const parser = this.parseDataBlockIncremental( input, void 0, void 0, sink )

    let lastYield = Date.now()

    while ( true ) {

      const next = parser.next()

      if ( next.done === true ) {
        return next.value
      }

      if ( typeof next.value === 'number' ) {
        onProgress?.( next.value )
      }

      if ( Date.now() - lastYield >= yieldIntervalMs ) {
        await yieldToEventLoop()
        lastYield = Date.now()
      }
    }
  }

  /**
   * Parse a resident data block straight into the columnar index — what
   * every resident `parseDataToModel` builds its model from (conway#814).
   *
   * The object form (`parseDataBlock` with no sink) keeps one
   * `StepIndexEntry` per top-level record in `StepIndex.elements` until the
   * parse ends, and the model constructor only then packs them into its
   * columns. On a 900 MB IFC that is ~800 MB of short-lived objects, and a
   * resident load goes from the parse straight into geometry without a
   * major GC in between, so V8 keeps those pages committed through the
   * geometry peak (PSB900 peaked 3354 MB with the object form, 2745 MB
   * through the sink; conway#820 has the per-model numbers). Through
   * the sink each entry dies young unless it carries inline entities or a
   * multi-mapping, exactly as on the streamed and windowed opens.
   *
   * The columns are the ones the object path would have packed —
   * `ColumnarIndexSink` unfolds inline entities in `StepModelBase`'s order
   * and keeps the same complex entries — so local IDs, and with them every
   * geometry digest, are unchanged. On a syntax error the index holds the
   * records parsed before it, as the object path's `elements` did.
   *
   * @param input The input parsing buffer, in the data section.
   * @param onProgress Optional byte-cursor progress callback.
   * @return {[StepIndexColumns, ParseResult]} The columnar index and the
   * parse result.
   */
  public parseDataBlockToColumns(
      input: ParsingBuffer,
      onProgress?: ParseProgressCallback ): [StepIndexColumns<TypeIDType & number>, ParseResult] {

    const sink = new ColumnarIndexSink<TypeIDType & number>()
    const [, result] = this.parseDataBlock( input, onProgress, sink )

    return [sink.finalize(), result]
  }

  /**
   * Cooperative twin of {@link parseDataBlockToColumns}, over
   * {@link parseDataBlockAsync}.
   *
   * @param input The input parsing buffer, in the data section.
   * @param onProgress Optional byte-cursor progress callback.
   * @return {Promise<[StepIndexColumns, ParseResult]>} The columnar index
   * and the parse result.
   */
  public async parseDataBlockToColumnsAsync(
      input: ParsingBuffer,
      onProgress?: ParseProgressCallback ):
      Promise<[StepIndexColumns<TypeIDType & number>, ParseResult]> {

    const sink = new ColumnarIndexSink<TypeIDType & number>()
    const [, result] = await this.parseDataBlockAsync(
        input, onProgress, DEFAULT_PARSE_YIELD_INTERVAL_MS, sink )

    return [sink.finalize(), result]
  }

  /**
   * Parse the data block of a step file, indexing it, suspending with the
   * current byte cursor every PARSE_PROGRESS_ELEMENT_MASK + 1 elements so
   * drivers can report progress (and optionally yield to the event loop)
   * without the loop body diverging between sync and async paths.
   *
   * @param input The input parsing buffer, in the data section.
   * @yields {number} The current byte cursor within the input buffer.
   * @return {BlockParseResult} The parsing result, including the index and result enum.
   */
  private* parseDataBlockIncremental(
      input: ParsingBuffer,
      onRecordBoundary?: ( input: ParsingBuffer ) => void | Promise<void>,
      onRecordIndexed?: RecordEventHandler<TypeIDType>,
      sink?: StepIndexSink<TypeIDType> ):
      Generator<number | Promise<void>, BlockParseResult<TypeIDType>, undefined> {

    const indexResult: StepIndex<TypeIDType> = { elements: [] }

    // With a sink, completed top-level entries are diverted instead of
    // accumulated — the object index never materialises (columnar path).
    let topLevelCount = 0

    const pushEntry = sink !== void 0 ?
      ( entry: StepIndexEntry<TypeIDType> ) => {
        sink.pushTopLevel( entry )
      } :
      ( entry: StepIndexEntry<TypeIDType> ) => {
        indexResult.elements.push( entry )
      }

    const match = input.match
    const comment = () => match(commentParser)
    const whitespace = () => {
      do {
        input.whitespace()
      } while (comment())
    }
    const char = input.char
    const charws = (encoded: EncodedAsciiCharacter) => {
      whitespace(); return char(encoded)
    }
    const token = input.token
    const tokenws = (encoded: EncodedToken) => {
      whitespace(); return token(encoded)
    }

    const stringMatch = () => match(stringParser)
    const whileNotCommaBracket = () => input.whileNot( ParsingConstants.COMMA_END_SET )
    const readUnsigned = input.readUnsigned
    const readUnsignedws = () => {
      whitespace(); return readUnsigned()
    }
    const identifier = () => match(identifierParser)
    const parseResult = (value: ParseResult): BlockParseResult<TypeIDType> => {
      /* console.trace();*/ return [indexResult, value]
    }
    const syntaxError = (): BlockParseResult<TypeIDType> => {
      /* console.trace();*/ return [indexResult, ParseResult.SYNTAX_ERROR]
    }

    let inlineElements: StepInlineIndexEntry<TypeIDType>[] | undefined
    let multiElements: StepIndexEntry<TypeIDType>[] | undefined

    const parseInlineElement = ( expressID?: number ): BlockParseResult<TypeIDType> | undefined => {

      whitespace()

      const startIdentifier = input.cursor

      if (!identifier()) {
        return syntaxError()
      }

      const foundItem = this.index_.get(input.buffer, startIdentifier, input.cursor)

      let firstAttribute = true

      if (!charws(OPEN_PAREN)) {
        return syntaxError()
      }

      whitespace()

      // File-absolute (== input.cursor when initialOffset is 0, i.e. every
      // resident parse; file-absolute under a streaming moving window so the
      // recorded address/length stay stable as the window slides).
      const startElement = input.address
      let stackDepth = 1

      const savedInlineElements = inlineElements

      inlineElements = void 0

      while (stackDepth > 0) {
        if (charws(CLOSE_PAREN)) {
          firstAttribute = false
          --stackDepth
          continue
        }

        if (!firstAttribute) {
          if (!char(COMMA)) {
            return syntaxError()
          }
        }

        firstAttribute = false

        whitespace()

        const nextChar = input.peek()

        if (nextChar === (void 0)) {
          return syntaxError()
        }

        switch (attributeMap(nextChar)) {
          case ATTRIBUTE_PARSE_TYPE.INVALID:

            return syntaxError()

          case ATTRIBUTE_PARSE_TYPE.INLINE_INSTANCE: {

            // The semi-colon above is needed for an unambiguous
            // typescript parse.

            input.begin()
            const elementResult = parseInlineElement()

            if (elementResult !== (void 0)) {

              input.rollback()

              if ( tokenws( INF ) ) {
                break
              }

              return elementResult
            }

            input.commit()
            break
          }

          case ATTRIBUTE_PARSE_TYPE.NUMBER:
            whileNotCommaBracket()
            break

          case ATTRIBUTE_PARSE_TYPE.ENUM:
            whileNotCommaBracket()
            break

          case ATTRIBUTE_PARSE_TYPE.STRING:

            if (!stringMatch()) {
              return syntaxError()
            }
            break

          case ATTRIBUTE_PARSE_TYPE.REFERENCE:

            whileNotCommaBracket()
            break

          case ATTRIBUTE_PARSE_TYPE.CONTAINER:

            firstAttribute = true
            input.step()
            ++stackDepth
            break

          case ATTRIBUTE_PARSE_TYPE.HEXBITS:

            whileNotCommaBracket()
            break

          case ATTRIBUTE_PARSE_TYPE.NULL:

            input.step()
            break

          case ATTRIBUTE_PARSE_TYPE.DERIVED:

            input.step()
            break

          default:

        }
      }

      const nestedInlineElements = inlineElements

      inlineElements = savedInlineElements

      if ( expressID === void 0 ) {
        inlineElements ??= []

        inlineElements.push(
            {
              address: startElement,
              length: input.address - startElement,
              typeID: foundItem,
              inlineEntities: nestedInlineElements,
            })
      } else {

        multiElements ??= []
                
        multiElements.push(
            {
              address: startElement,
              length: input.address - startElement,
              typeID: foundItem,
              inlineEntities: nestedInlineElements,
              expressID: expressID,
            })
      }
    }

    let parsedElementCount = 0

    while (input.unfinished) {

      // Cheap power-of-two cadence check for the progress yield.
      if ( ( ++parsedElementCount & PARSE_PROGRESS_ELEMENT_MASK ) === 0 ) {
        yield input.cursor
      }

      // Top-level record boundary: the rewind stack is empty and the cursor
      // sits at the next record's leading whitespace/`#`. A streaming driver
      // uses this to slide its moving window forward (see
      // streaming_index_builder.ts). No-op on the resident path. An async
      // slide (OPFS File.slice / HTTP range) is yielded so the async
      // driver can await it before the next record is lexed.
      const slide = onRecordBoundary?.( input )

      if ( slide !== void 0 && typeof ( slide as Promise<void> ).then === 'function' ) {
        yield slide as Promise<void>
      }

      if (!charws(HASH)) {
        if (tokenws(END_SECTION)) {
          return parseResult(ParseResult.COMPLETE)

        } else {
          return parseResult(ParseResult.INCOMPLETE)
        }
      }

      // TODO! work out range check - CS
      const expressID = readUnsignedws()

      if (expressID === undefined) {
        return syntaxError()
      }

      if (!charws(EQUALS)) {
        return syntaxError()
      }

      whitespace()

      const startIdentifier = input.cursor

      if (!identifier()) {

        if ( !char( OPEN_PAREN ) ) {
          return syntaxError()
        }

        whitespace()

        inlineElements = void 0

        // File-absolute (== input.cursor when initialOffset is 0, i.e. every
      // resident parse; file-absolute under a streaming moving window so the
      // recorded address/length stay stable as the window slides).
      const startElement = input.address

        // todo, loop and read inline then add them to a special "External Mapping" node.
        while ( !charws( CLOSE_PAREN ) ) {

          input.begin()

          const elementResult = parseInlineElement( expressID )

          if (elementResult !== (void 0)) {

            input.rollback()

            return elementResult
          }

          input.commit()
        }

        if (!charws(SEMICOLON)) {
          return syntaxError()
        }

        pushEntry(
            {
              address: startElement,
              length: input.address - startElement,
              typeID: 0 as TypeIDType, // external mapping special case.
              expressID: expressID,
              inlineEntities: inlineElements,
              multiMapping: multiElements
            })

        // AFTER the entry is indexed, so a consumer that queries the index
        // from this event sees the record the event is about — the columns
        // are the source of truth a prefix-derived consumer reads. Still
        // before the window can slide, so the record bytes stay valid.
        {
          const recordLen = input.address - startElement
          onRecordIndexed?.(
              topLevelCount,
              expressID,
              0 as TypeIDType,
              input.buffer,
              input.cursor - recordLen,
              recordLen )
        }
        ++topLevelCount

        multiElements = void 0
        continue
      }

      const foundItem = this.index_.get(input.buffer, startIdentifier, input.cursor)

      let firstAttribute = true

      if (!charws(OPEN_PAREN)) {
        return syntaxError()
      }

      whitespace()

      // File-absolute (== input.cursor when initialOffset is 0, i.e. every
      // resident parse; file-absolute under a streaming moving window so the
      // recorded address/length stay stable as the window slides).
      const startElement = input.address
      let stackDepth = 1

      inlineElements = void 0

      while (stackDepth > 0) {
        if (charws(CLOSE_PAREN)) {
          firstAttribute = false
          --stackDepth
          continue
        }

        if (!firstAttribute) {
          if (!char(COMMA)) {
            return syntaxError()
          }
        }

        firstAttribute = false

        whitespace()

        const nextChar = input.peek()

        if (nextChar === (void 0)) {
          return syntaxError()
        }

        switch (attributeMap(nextChar)) {
          case ATTRIBUTE_PARSE_TYPE.INVALID:

            return syntaxError()

          case ATTRIBUTE_PARSE_TYPE.INLINE_INSTANCE: {

            input.begin()
            const elementResult = parseInlineElement()

            if (elementResult !== (void 0)) {

              // No stamping here. This used to run
              //
              //   for ( const element of elementResult[0].elements ) {
              //     element.expressID = expressID
              //   }
              //
              // and elementResult[0] is `indexResult` - syntaxError() returns
              // it wholesale - so that wrote THIS record's express ID over
              // every top-level entry indexed so far in the block.
              //
              // It cannot have been doing anything useful. Both pushEntry
              // sites already set `expressID` at construction, so every entry
              // arrives correct and the loop could only overwrite correct
              // values with one wrong one. The same recovery inside the nested
              // parseInlineElement - begin, parse, rollback, tokenws(INF) - has
              // never had the loop and works.
              //
              // Note it ran BEFORE the rollback and the INF check, so it was
              // never specific to INF: any top-level inline-instance parse
              // failure poisoned the index the same way. And the index is not
              // discarded on a syntax error - parseDataToModel builds the
              // model from itemIndex.elements whatever the ParseResult, and
              // the loaders only log and continue - so a poisoned index does
              // reach consumers.
              //
              // What kept it hidden is narrower than that: no public corpus
              // model reaches this recovery at all. A private one does, via an
              // exporter writing `IFCQUANTITYLENGTH(...,INF,$)` for an
              // unbounded quantity - not valid ISO 10303-21, but what the tool
              // emits - where it cost 3,116 entities and produced 630
              // relationship failures all naming the same record.
              // See #412, #481, #482.
              input.rollback()

              if ( tokenws( INF ) ) {
                break
              }

              return elementResult
            }

            input.commit()
            break
          }

          case ATTRIBUTE_PARSE_TYPE.NUMBER:

            whileNotCommaBracket()

            break

          case ATTRIBUTE_PARSE_TYPE.ENUM:

            whileNotCommaBracket()
            break

          case ATTRIBUTE_PARSE_TYPE.STRING:

            if (!stringMatch()) {
              return syntaxError()
            }
            break

          case ATTRIBUTE_PARSE_TYPE.REFERENCE:


            whileNotCommaBracket()
            break

          case ATTRIBUTE_PARSE_TYPE.CONTAINER:

            firstAttribute = true
            input.step()
            ++stackDepth
            break

          case ATTRIBUTE_PARSE_TYPE.HEXBITS:

            whileNotCommaBracket()
            break

          case ATTRIBUTE_PARSE_TYPE.NULL:

            input.step()
            break

          case ATTRIBUTE_PARSE_TYPE.DERIVED:

            input.step()
            break

          default:

        }
      }

      if (!charws(SEMICOLON)) {
        return syntaxError()
      }

      pushEntry(
          {
            address: startElement,
            length: input.address - startElement,
            typeID: foundItem,
            expressID: expressID,
            inlineEntities: inlineElements,
          })

      // See the external-mapping site above: indexed first, then announced.
      {
        const recordLen = input.address - startElement
        onRecordIndexed?.(
            topLevelCount,
            expressID,
            foundItem,
            input.buffer,
            input.cursor - recordLen,
            recordLen )
      }
      ++topLevelCount
    }

    // Got here without finding an end of the section.
    return parseResult(ParseResult.INCOMPLETE)
  }

  /**
   * Parse arguments from a single line from a step file, indexing it.,
   *
   * @param input The input parsing buffer, in the data section.
   * @param expressID
   * @return {LineArgumentParseResult} The parsing result, including the
   * arguments array and result enum.
   */
  public extractArguments(input: ParsingBuffer, expressID: number): [any, ParseResult] {

    const indexResult: any[] = []

    const match = input.match
    const comment = () => match(commentParser)
    const whitespace = () => {
      do {
        input.whitespace()
      } while (comment())
    }
    const char = input.char
    const charws = (encoded: EncodedAsciiCharacter) => {
      whitespace(); return char(encoded)
    }

    const stringMatch = () => match(stringParser)
    const binaryHex = () => match(binaryParser)
    const enumeration = () => match(enumParser)
    const identifier = () => match(identifierParser)
    const parseResult = (value: ParseResult): [Argument[], ParseResult] => {
      /* console.trace();*/ return [indexResult, value]
    }
    const syntaxError = (): [Argument[], ParseResult] => {
      /* console.trace();*/ return [indexResult, ParseResult.SYNTAX_ERROR]
    }

    // Lists open at record level, innermost last. Each closes into the
    // record's arguments, a nested one too rather than into its parent
    // (the CLOSE_PAREN arm of the record loop; conway#764).
    const containerStack: any[][] = []

    // An inline element is a typed value written in place, e.g.
    // `IFCLABEL('a')` or `IFCPROPERTYSETDEFINITIONSET((#20,#21))`; the raw
    // line keeps only its value, not its type. That value goes where the
    // inline element itself sits (`enclosing`): an open list, or the
    // record's arguments. A list written inside the element is built as a
    // list and lands there whole. `enclosing` is resolved by the caller:
    // nothing can open or close a list around the element while it parses.
    //
    // This used to push every value to the record's top-level arguments,
    // ignoring both, and to open the element's own lists on the record-level
    // stack without ever closing them. So a typed list in a select kept only
    // its first member in the attribute and spilled the rest into the
    // following attributes, and typed values inside a list (an enumerated
    // value's `(IFCLABEL('a'),IFCLABEL('b'))`) left their list empty, with
    // the same spill (conway#763).
    const parseInlineElement = (enclosing: any[]): [Argument[], ParseResult] | undefined => {

      // Lists open inside this inline element, innermost last.
      const inlineContainerStack: any[][] = []
      const target = (): any[] =>
        inlineContainerStack.length > 0 ?
          inlineContainerStack[inlineContainerStack.length - 1] : enclosing

      whitespace()

      if (!identifier()) {
        return syntaxError()
      }

      let firstAttribute = true

      if (!charws(OPEN_PAREN)) {
        return syntaxError()
      }

      whitespace()

      let stackDepth = 1

      let arg_: Argument

      while (stackDepth > 0) {
        if (charws(CLOSE_PAREN)) {
          firstAttribute = false
          --stackDepth
          // Every paren past the element's own opened a list here, so a
          // close at depth > 0 ends one: pop it into its parent.
          if (inlineContainerStack.length > 0) {
            const closed = inlineContainerStack.pop()!
            target().push(closed)
          }
          continue
        }

        if (!firstAttribute) {
          if (!char(COMMA)) {
            return syntaxError()
          }
        }

        firstAttribute = false

        whitespace()

        const nextChar = input.peek()

        if (nextChar === (void 0)) {
          return syntaxError()
        }

        /* eslint-disable no-case-declarations */
        switch (attributeMap(nextChar)) {
          case ATTRIBUTE_PARSE_TYPE.INVALID:

            return syntaxError()

          case ATTRIBUTE_PARSE_TYPE.INLINE_INSTANCE: {

            const elementResult = parseInlineElement(target())

            // A failure inside the element leaves the cursor part-way
            // through it, so the parse cannot continue.
            if (elementResult?.[1] === ParseResult.SYNTAX_ERROR) {
              return syntaxError()
            }
            break
          }

          case ATTRIBUTE_PARSE_TYPE.NUMBER:

            const extractReal = input.readReal()
            if (extractReal !== void 0) {
              arg_ = {
                type: 4,
                value: extractReal,
              }

              target().push(arg_)
            } else {
              return syntaxError()
            }

            break

          case ATTRIBUTE_PARSE_TYPE.ENUM:

            const startEnum_ = input.cursor

            if (!enumeration()) {
              return syntaxError()
            }

            // do not include the trailing period delimiter
            const subArray = input.buffer.subarray(startEnum_ + 1, input.cursor - 1)
            const enumString = decodeUtf8(subArray)

            arg_ = {
              type: 3,
              value: enumString,
            }

            target().push(arg_)

            break

          case ATTRIBUTE_PARSE_TYPE.STRING:

            const startString_ = input.cursor

            if (!stringMatch()) {
              return syntaxError()
            }

            const extractString = stepExtractString(input.buffer, startString_, input.cursor)

            if (extractString === void 0) {
              return syntaxError()
            }

            arg_ = {
              type: 1,
              value: extractString,
            }

            target().push(arg_)
            break


          case ATTRIBUTE_PARSE_TYPE.REFERENCE:

            input.step()

            const expressID_ = input.readUnsigned()

            if (expressID_ !== void 0) {
              arg_ = {
                type: 5,
                value: expressID_,
              }

              target().push(arg_)

            } else {
              return syntaxError()
            }
            break

          case ATTRIBUTE_PARSE_TYPE.CONTAINER:

            firstAttribute = true
            input.step()
            ++stackDepth

            // A list inside the inline element, e.g. the set in
            // IFCPROPERTYSETDEFINITIONSET((#20,#21)).
            inlineContainerStack.push([])
            break

          case ATTRIBUTE_PARSE_TYPE.HEXBITS:

            if (!binaryHex()) {
              return syntaxError()
            }
            break

          case ATTRIBUTE_PARSE_TYPE.NULL:
            target().push(null)

            input.step()
            break

          case ATTRIBUTE_PARSE_TYPE.DERIVED:

            // A slot like any other; see the record-level arm below.
            target().push({ type: 0 })

            input.step()
            break

          default:
        }
        /* eslint-enable no-case-declarations */
      }

      return [indexResult, ParseResult.COMPLETE]

    }


    whitespace()

    let firstAttribute = true

    // const startElement = input.cursor
    let stackDepth = 1

    while (stackDepth > 0) {
      if (charws(CLOSE_PAREN)) {
        firstAttribute = false
        --stackDepth
        if (containerStack.length > 0) {
          indexResult.push(containerStack.pop())
        }
        continue
      }

      if (!firstAttribute) {
        if (!char(COMMA)) {
          return syntaxError()
        }
      }

      firstAttribute = false

      whitespace()

      const nextChar = input.peek()

      if (nextChar === (void 0)) {
        return syntaxError()
      }


      let arg: Argument
      /* eslint-disable no-case-declarations */
      switch (attributeMap(nextChar)) {
        case ATTRIBUTE_PARSE_TYPE.INVALID:

          return syntaxError()

        case ATTRIBUTE_PARSE_TYPE.INLINE_INSTANCE: {

          const elementResult = parseInlineElement(
              containerStack.length > 0 ? containerStack[containerStack.length - 1] : indexResult)

          // As in the nested arm above: a failure inside the element used to
          // be ignored, and the record could come back COMPLETE with its
          // arguments shifted.
          if (elementResult?.[1] === ParseResult.SYNTAX_ERROR) {
            return syntaxError()
          }
          break
        }

        case ATTRIBUTE_PARSE_TYPE.NUMBER:

          const extractReal = input.readReal()
          if (extractReal !== void 0) {
            arg = {
              type: 4,
              value: extractReal,
            }

            if (containerStack.length > 0) {
              containerStack[containerStack.length - 1].push(arg)
            } else {
              indexResult.push(arg)
            }
          } else {
            return syntaxError()
          }

          break

        case ATTRIBUTE_PARSE_TYPE.ENUM:

          const startEnum_ = input.cursor

          if (!enumeration()) {
            return syntaxError()
          }

          // do not include the trailing period delimiter
          const subArray = input.buffer.subarray(startEnum_ + 1, input.cursor - 1)
          const enumString = decodeUtf8(subArray)

          arg = {
            type: 3,
            value: enumString,
          }

          if (containerStack.length > 0) {
            containerStack[containerStack.length - 1].push(arg)
          } else {
            indexResult.push(arg)
          }

          break

        case ATTRIBUTE_PARSE_TYPE.STRING:

          const startString_ = input.cursor

          if (!stringMatch()) {
            return syntaxError()
          }

          const extractString = stepExtractString(input.buffer, startString_, input.cursor)

          if (extractString === void 0) {
            return syntaxError()
          }

          arg = {
            type: 1,
            value: extractString,
          }

          if (containerStack.length > 0) {
            containerStack[containerStack.length - 1].push(arg)
          } else {
            indexResult.push(arg)
          }
          break


        case ATTRIBUTE_PARSE_TYPE.REFERENCE:

          input.step()

          const expressID_ = input.readUnsigned()

          if (expressID_ !== void 0) {
            arg = {
              type: 5,
              value: expressID_,
            }

            if (containerStack.length > 0) {
              containerStack[containerStack.length - 1].push(arg)
            } else {
              indexResult.push(arg)
            }

          } else {
            return syntaxError()
          }
          break

        case ATTRIBUTE_PARSE_TYPE.CONTAINER:

          firstAttribute = true
          input.step()
          ++stackDepth

          // Start a new container: push a new empty array onto the stack.
          containerStack.push([])
          break

        case ATTRIBUTE_PARSE_TYPE.HEXBITS:

          if (!binaryHex()) {
            return syntaxError()
          }
          break

        case ATTRIBUTE_PARSE_TYPE.NULL:
          if (containerStack.length > 0) {
            containerStack[containerStack.length - 1].push(null)
          } else {
            indexResult.push(null)
          }

          input.step()
          break

        case ATTRIBUTE_PARSE_TYPE.DERIVED: {

          // `*` is a redeclared-derived attribute (IfcSIUnit's Dimensions,
          // a sub-context's four inherited context attributes, an oriented
          // edge's EdgeStart / EdgeEnd, AP214's oriented_* and
          // mechanism_base_placement; AP214's si_unit only appears inside
          // complex records, which this parse never sees). It
          // still occupies its slot, and the line converters
          // (ifc2x4_helper.ts FromTape) read arguments by position, so it
          // must yield a value. Stepping over it silently used to shift
          // every later attribute one slot early and drop the last
          // (conway#788).
          //
          // `{ type: 0 }` is what web-ifc's own raw line gives `*` (checked
          // against the pinned web-ifc devDependency, package 0.0.35, whose
          // engine reports 0.0.34), keeping it distinct from `$` (null).
          const derived = { type: 0 }

          if (containerStack.length > 0) {
            containerStack[containerStack.length - 1].push(derived)
          } else {
            indexResult.push(derived)
          }

          input.step()
          break
        }

        default:
      }
      /* eslint-enable no-case-declarations */
    }

    if (!charws(SEMICOLON)) {
      return syntaxError()
    }

    return parseResult(ParseResult.COMPLETE)
  }

}
