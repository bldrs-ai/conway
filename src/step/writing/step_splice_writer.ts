import StepModelBase from '../step_model_base'
import { StepAppendedRecord, StepEditOverlay } from './step_edit_overlay'
import { StepLexError, StepToken, lexStep, tokenText } from './step_lexer'
import { StepRecordShapeError, joinStepArguments } from './step_record_arguments'

/**
 * The record-level splice writer (Share `design/new/create-engine.md` §B2):
 * writes a model's source with a {@link StepEditOverlay} applied, as a new
 * Part 21 file.
 *
 * Every byte the overlay does not touch is copied from the source as is, so
 * the header, comments, formatting and every untouched record round-trip
 * exactly. A replaced record keeps its `#id=NAME(` prefix and gets new
 * arguments in place of its indexed span; a removed record is cut from its
 * `#` through its `;` and the line break after it; appended records go
 * before the `ENDSEC;` that closes the last record's DATA section.
 *
 * The output goes to a sink chunk by chunk, read from the source through
 * `StepModelBase#readSourceSpan`, so a windowed (spilled) model is written
 * without a second full copy of it in memory.
 *
 * Schema-agnostic: it works on IFC and AP214 models alike. Complex
 * (multi-entity) source records can be copied or removed but not replaced;
 * an overlay can append new ones (`StepEditOverlay#appendComplexWithID`).
 */

/**
 * Any model the writer can write: it only reads record spans and source
 * bytes, so the schema's type parameters don't matter to it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyStepModel = StepModelBase< any, any >

/**
 * Receives the output, chunk by chunk, in order. A chunk may be a view of
 * the model's source and must not be written to.
 */
export type StepWriteSink = ( chunk: Uint8Array ) => void | Promise< void >

/**
 * Thrown when the overlay cannot be applied to this model: an edited
 * express ID that isn't in it, a complex record, or a source the writer
 * cannot find its way around.
 */
export class StepSpliceError extends Error {
  /**
   * @param message What was wrong.
   */
  constructor( message: string ) {
    super( message )
    this.name = 'StepSpliceError'
  }
}

/** How much of the source one copy reads at a time. */
// eslint-disable-next-line no-magic-numbers
export const SPLICE_COPY_CHUNK_BYTES = 4 * 1024 * 1024

/**
 * How much source may lie between a record and the one before it (or, for
 * the first record, from the start of the file). Real gaps are a line break
 * and maybe a comment, and the header is small; the bound only stops a
 * malformed source from making the writer read without limit.
 */
// eslint-disable-next-line no-magic-numbers
const MAX_GAP_BYTES = 1024 * 1024

const utf8 = new TextEncoder()
const LINE_FEED = 0x0A

interface Patch {
  /** Start of the bytes replaced. */
  readonly from: number
  /** End of the bytes replaced. */
  readonly to: number
  /** What goes in their place (empty for a removal). */
  readonly bytes: Uint8Array
}

/**
 * Write `model` with `overlay` applied.
 *
 * @param model The source model (resident or windowed).
 * @param overlay The edits.
 * @param sink Receives the output.
 * @return {Promise<number>} The number of bytes written.
 * @throws {StepSpliceError} If the overlay names a record the writer
 * cannot edit; nothing has been written to the sink in that case.
 */
export async function writeStepWithOverlay(
    model: AnyStepModel,
    overlay: StepEditOverlay,
    sink: StepWriteSink ): Promise< number > {

  const patches: Patch[] = []
  const recordEnd = lastRecordEnd( model )

  if ( overlay.firstNewExpressID <= model.maxIndexedExpressID && overlay.appended.length > 0 ) {
    throw new StepSpliceError(
        `Appended records start at #${overlay.firstNewExpressID}, ` +
        `but the model already uses ids up to #${model.maxIndexedExpressID}` )
  }

  for ( const expressID of overlay.removed ) {

    // A complex record can be removed whole; only replacing one is refused.
    const span = await recordSpan( model, expressID, true )
    const after = await lineBreakAfter( model, span.end )

    patches.push( { from: span.prefixStart, to: after, bytes: new Uint8Array( 0 ) } )
  }

  for ( const [expressID, args] of overlay.replaced ) {

    const span = await recordSpan( model, expressID )

    patches.push( { from: span.address, to: span.end, bytes: joinStepArguments( args ) } )
  }

  if ( overlay.appended.length > 0 ) {

    const at = await dataSectionEnd( model, recordEnd )
    patches.push( { from: at, to: at, bytes: appendedBytes( overlay.appended ) } )
  }

  patches.sort( ( a, b ) => a.from - b.from || a.to - b.to )

  for ( let index = 1; index < patches.length; ++index ) {
    if ( patches[ index ].from < patches[ index - 1 ].to ) {
      throw new StepSpliceError( 'Two edits overlap in the source' )
    }
  }

  let written = 0
  let cursor = 0
  const size = model.bufferBytesize

  const copy = async ( from: number, to: number ) => {

    for ( let at = from; at < to; at += SPLICE_COPY_CHUNK_BYTES ) {

      const chunk = await model.readSourceSpan( at, Math.min( SPLICE_COPY_CHUNK_BYTES, to - at ) )

      await sink( chunk )
      written += chunk.length
    }
  }

  for ( const patch of patches ) {

    await copy( cursor, patch.from )

    if ( patch.bytes.length > 0 ) {
      await sink( patch.bytes )
      written += patch.bytes.length
    }

    cursor = patch.to
  }

  await copy( cursor, size )

  return written
}

/**
 * The appended records as file text, one per line.
 *
 * @param records The records.
 * @return {Uint8Array} Their bytes.
 */
function appendedBytes( records: readonly StepAppendedRecord[] ): Uint8Array {

  const parts = records.map( ( record ) => {

    // `#id=NAME(args);`, or for a complex record `#id=(A(args)B(args));`:
    // each part is its arguments' `…);` less the `;`.
    const pieces = record.parts === void 0 ?
      [ utf8.encode( `#${record.expressID}=${record.typeName}(` ), joinStepArguments( record.args ) ] :
      [
        utf8.encode( `#${record.expressID}=(` ),
        ...record.parts.flatMap( ( part ) => [
          utf8.encode( `${part.typeName}(` ),
          joinStepArguments( part.args ).subarray( 0, -1 ),
        ] ),
        utf8.encode( ');' ),
      ]
    const line = new Uint8Array( pieces.reduce( ( sum, piece ) => sum + piece.length, 0 ) + 1 )
    let at = 0

    for ( const piece of pieces ) {
      line.set( piece, at )
      at += piece.length
    }

    line[ line.length - 1 ] = LINE_FEED

    return line
  } )

  const out = new Uint8Array( parts.reduce( ( sum, part ) => sum + part.length, 0 ) )
  let at = 0

  for ( const part of parts ) {
    out.set( part, at )
    at += part.length
  }

  return out
}

/**
 * Write `model` with `overlay` applied into one buffer. For tests and small
 * models; use {@link writeStepWithOverlay} with a streaming sink otherwise.
 *
 * @param model The source model.
 * @param overlay The edits.
 * @return {Promise<Uint8Array>} The new file.
 */
export async function writeStepWithOverlayToBuffer(
    model: AnyStepModel,
    overlay: StepEditOverlay ): Promise< Uint8Array > {

  const chunks: Uint8Array[] = []
  const length = await writeStepWithOverlay( model, overlay, ( chunk ) => {
    // Copied: a chunk may be a view of the source, which the caller owns.
    chunks.push( chunk.slice() )
  } )
  const out = new Uint8Array( length )
  let at = 0

  for ( const chunk of chunks ) {
    out.set( chunk, at )
    at += chunk.length
  }

  return out
}

/**
 * Where a simple record sits in the source.
 */
interface RecordSpan {
  /** The `#` of `#id=NAME(`. */
  readonly prefixStart: number
  /**
   * The indexed span's start: the first argument, after `NAME(`; for a
   * complex record its first part, after `#id=(`.
   */
  readonly address: number
  /** Just after the record's `;`. */
  readonly end: number
  /** The entity name as the source spells it; `''` for a complex record. */
  readonly typeName: string
}

/**
 * Find a record's span, checking that the source before its indexed span
 * really is `#<expressID>=NAME(`, or with `complexToo` also `#<expressID>=(`.
 *
 * @param model The model.
 * @param expressID The record.
 * @param complexToo True to accept a complex record (a removal: its span is
 * cut whole, so nothing reads its parts).
 * @return {Promise<RecordSpan>} Where it is.
 */
export async function recordSpan(
    model: AnyStepModel,
    expressID: number,
    complexToo: boolean = false ): Promise< RecordSpan > {

  const localID = model.resolveExpressID( expressID )
  const address = localID === void 0 ? void 0 : model.recordAddress( localID )
  const length = localID === void 0 ? void 0 : model.recordLength( localID )

  if ( localID === void 0 || address === void 0 || length === void 0 ) {
    throw new StepSpliceError( `#${expressID} is not a record in this model` )
  }

  // Lex from the end of the record before this one: a top-level record
  // boundary, so the lexer starts outside any string or comment and the
  // prefix it finds is real structure, never text inside a comment.
  const gapStart = previousRecordEnd( model, address )
  const tokens = await lexRange( model, gapStart, address )
  const count = tokens.tokens.length
  const prefix = tokens.tokens.slice( count - 4 )
  const before = count > 4 ? tokens.tokens[ count - 5 ] : void 0
  const isSimple =
    count >= 4 &&
    prefix[ 0 ].kind === 'reference' &&
    // By number: the parser indexes `#0001=` as express ID 1.
    Number( tokenText( tokens.bytes, prefix[ 0 ] ).slice( 1 ) ) === expressID &&
    tokenText( tokens.bytes, prefix[ 1 ] ) === '=' &&
    prefix[ 2 ].kind === 'word' && /^[A-Za-z_]/.test( tokenText( tokens.bytes, prefix[ 2 ] ) ) &&
    tokenText( tokens.bytes, prefix[ 3 ] ) === '(' &&
    // Nothing between the previous record and this one, or the `;` that
    // ends it (after a complex record's last part, `)` `;` remain) or the
    // header's `DATA;`.
    ( before === void 0 || tokenText( tokens.bytes, before ) === ';' )

  // A complex record (`#9=(A(…)B(…));`) has `(` after `=`, and its parts have
  // no `#id=` of their own; both fail the shape above. Its indexed span
  // starts at its first part, so `#9`, `=`, `(` come just before it.
  if ( !isSimple ) {

    const complexPrefix = tokens.tokens.slice( count - 3 )
    const beforeComplex = count > 3 ? tokens.tokens[ count - 4 ] : void 0
    const isComplex =
      complexToo &&
      count >= 3 &&
      complexPrefix[ 0 ].kind === 'reference' &&
      Number( tokenText( tokens.bytes, complexPrefix[ 0 ] ).slice( 1 ) ) === expressID &&
      tokenText( tokens.bytes, complexPrefix[ 1 ] ) === '=' &&
      tokenText( tokens.bytes, complexPrefix[ 2 ] ) === '(' &&
      ( beforeComplex === void 0 || tokenText( tokens.bytes, beforeComplex ) === ';' )

    if ( !isComplex ) {
      throw new StepSpliceError( `#${expressID} is not a simple record (e.g. a complex record)` )
    }

    return {
      prefixStart: gapStart + complexPrefix[ 0 ].start,
      address,
      end: address + length,
      typeName: '',
    }
  }

  return {
    prefixStart: gapStart + prefix[ 0 ].start,
    address,
    end: address + length,
    typeName: tokenText( tokens.bytes, prefix[ 2 ] ).toUpperCase(),
  }
}

/**
 * Lex a bounded range of the source.
 *
 * @param model The model.
 * @param from Start; must be outside any string or comment.
 * @param to End.
 * @return {Promise} The bytes and their tokens.
 */
async function lexRange(
    model: AnyStepModel,
    from: number,
    to: number ): Promise< { bytes: Uint8Array, tokens: StepToken[] } > {

  if ( to - from > MAX_GAP_BYTES ) {
    throw new StepSpliceError( `More than ${MAX_GAP_BYTES} bytes between records at ${from}` )
  }

  const bytes = await model.readSourceSpan( from, to - from )

  try {
    return { bytes, tokens: lexStep( bytes ) }
  } catch ( error ) {
    throw error instanceof StepLexError ?
      new StepSpliceError( `${error.message} between records at ${from}` ) : error
  }
}

/**
 * The end of the latest top-level record that ends at or before `address`,
 * or 0 if none does.
 *
 * @param model The model.
 * @param address A record's indexed span start.
 * @return {number} That end.
 */
function previousRecordEnd( model: AnyStepModel, address: number ): number {

  let end = 0

  for ( let localID = 0; model.getExpressIDByLocalID( localID ) !== void 0; ++localID ) {

    const recordEnd =
      ( model.recordAddress( localID ) as number ) + ( model.recordLength( localID ) as number )

    if ( recordEnd <= address && recordEnd > end ) {
      end = recordEnd
    }
  }

  return end
}

/**
 * Just after the line break that follows `at`, if one follows it directly
 * (after spaces or tabs); `at` otherwise. A removed record takes its line
 * with it.
 *
 * @param model The model.
 * @param at Just after a record's `;`.
 * @return {Promise<number>} The end of what a removal cuts.
 */
async function lineBreakAfter( model: AnyStepModel, at: number ): Promise< number > {

  const LOOKAHEAD = 256
  const bytes = await model.readSourceSpan( at, Math.min( LOOKAHEAD, model.bufferBytesize - at ) )

  for ( let index = 0; index < bytes.length; ++index ) {

    const byte = bytes[ index ]

    if ( byte === 0x0A ) {
      return at + index + 1
    }

    // eslint-disable-next-line no-magic-numbers
    if ( byte !== 0x20 && byte !== 0x09 && byte !== 0x0D ) {
      return at
    }
  }

  return at
}

/**
 * The end of the source's last top-level record.
 *
 * @param model The model.
 * @return {number} Just after its `;` (0 for a model with no records).
 */
function lastRecordEnd( model: AnyStepModel ): number {

  let end = 0

  for ( let localID = 0; model.getExpressIDByLocalID( localID ) !== void 0; ++localID ) {

    const address = model.recordAddress( localID ) as number
    const length = model.recordLength( localID ) as number

    end = Math.max( end, address + length )
  }

  return end
}

/**
 * Find the `ENDSEC` that closes the DATA section the appended records go in.
 *
 * After the last record only `)` and `;` (what a complex record leaves after
 * its last part) may come before it. A model with no records has no last
 * record: its section is the first `DATA` after the header's `ENDSEC`.
 *
 * @param model The model.
 * @param recordEnd Just after the last record, or 0 if there are none.
 * @return {Promise<number>} The `E` of that `ENDSEC`.
 */
async function dataSectionEnd(
    model: AnyStepModel,
    recordEnd: number ): Promise< number > {

  const to = Math.min( model.bufferBytesize, recordEnd + MAX_GAP_BYTES )
  const { bytes, tokens } = await lexRange( model, recordEnd, to ).catch( ( error ) => {
    // A bounded read can end inside a string or comment far past the
    // ENDSEC; only a clean lex of the whole tail is trusted below.
    if ( to < model.bufferBytesize ) {
      throw new StepSpliceError( 'No ENDSEC near the end of the data' )
    }
    throw error
  } )
  const text = ( index: number ) => tokenText( bytes, tokens[ index ] )
  let index = 0

  if ( recordEnd === 0 ) {

    let headerEnded = false

    for ( ; index < tokens.length; ++index ) {

      if ( !headerEnded ) {
        headerEnded = text( index ) === 'ENDSEC'
        continue
      }

      if ( text( index ) === 'DATA' ) {
        break
      }
    }

    // Past DATA and its optional `(name, (schemas))` to its `;`.
    while ( index < tokens.length && text( index ) !== ';' ) {
      ++index
    }

    ++index
  } else {

    while ( index < tokens.length && ( text( index ) === ')' || text( index ) === ';' ) ) {
      ++index
    }
  }

  if ( index >= tokens.length || text( index ) !== 'ENDSEC' ) {
    throw new StepSpliceError( 'No ENDSEC closing the DATA section' )
  }

  return recordEnd + tokens[ index ].start
}

export { StepRecordShapeError }
