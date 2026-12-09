import StepModelBase from '../step_model_base'
import { StepEditOverlay } from './step_edit_overlay'
import {
  StepRecordShapeError,
  isStepSpace,
  joinStepArguments,
} from './step_record_arguments'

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
 * (multi-entity) records can be copied but not replaced or removed.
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
 * How far before a record's indexed span its `#id=NAME(` prefix may start.
 * Generous for any real entity name and id, but bounded so a malformed
 * source cannot make the writer read without limit.
 */
const MAX_RECORD_PREFIX_BYTES = 4096

/** How much of the source after the last record may precede `ENDSEC;`. */
// eslint-disable-next-line no-magic-numbers
const MAX_DATA_TAIL_BYTES = 64 * 1024

const latin1 = new TextDecoder( 'latin1' )
const utf8 = new TextEncoder()

// `#id = NAME (` at the end of a prefix window, with Part 21 whitespace and
// comments allowed between the tokens (the parser's `whitespace()` skips
// both). The `#` must follow the previous record's `;`, whitespace, a
// comment or the window's start, which rules out a sub-entity of a complex
// record (`#1=(A(…)B(…));` puts `(` or `)` before the name).
const GAP = String.raw`(?:\s|/\*[\s\S]*?\*/)*`
const PREFIX_PATTERN = new RegExp(
    String.raw`#(\d+)${GAP}=${GAP}([A-Za-z_][A-Za-z0-9_]*)${GAP}\(${GAP}$` )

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

    const span = await recordSpan( model, expressID )
    const after = await lineBreakAfter( model, span.end )

    patches.push( { from: span.prefixStart, to: after, bytes: new Uint8Array( 0 ) } )
  }

  for ( const [expressID, args] of overlay.replaced ) {

    const span = await recordSpan( model, expressID )

    patches.push( { from: span.address, to: span.end, bytes: joinStepArguments( args ) } )
  }

  if ( overlay.appended.length > 0 ) {

    const at = await dataSectionEnd( model, recordEnd )
    const text = overlay.appended.map( ( record ) => `${record.text}\n` ).join( '' )

    patches.push( { from: at, to: at, bytes: utf8.encode( text ) } )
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
  /** The indexed span's start: the first argument, after `NAME(`. */
  readonly address: number
  /** Just after the record's `;`. */
  readonly end: number
  /** The entity name as the source spells it. */
  readonly typeName: string
}

/**
 * Find a simple record's span, checking that the source before its indexed
 * span really is `#<expressID>=NAME(`.
 *
 * @param model The model.
 * @param expressID The record.
 * @return {Promise<RecordSpan>} Where it is.
 */
export async function recordSpan(
    model: AnyStepModel,
    expressID: number ): Promise< RecordSpan > {

  const localID = model.resolveExpressID( expressID )
  const address = localID === void 0 ? void 0 : model.recordAddress( localID )
  const length = localID === void 0 ? void 0 : model.recordLength( localID )

  if ( localID === void 0 || address === void 0 || length === void 0 ) {
    throw new StepSpliceError( `#${expressID} is not a record in this model` )
  }

  const windowStart = Math.max( 0, address - MAX_RECORD_PREFIX_BYTES )
  const window = latin1.decode( await model.readSourceSpan( windowStart, address - windowStart ) )
  const match = PREFIX_PATTERN.exec( window )

  if ( match === null || Number( match[ 1 ] ) !== expressID ) {
    throw new StepSpliceError(
        `#${expressID} is not a simple record (a complex record, ` +
        'or a prefix the writer cannot read)' )
  }

  const before = match.index === 0 ? void 0 : window.charCodeAt( match.index - 1 )

  // `;` ends the previous record; whitespace or `/` (a comment's end) may
  // separate them. `(` or `)` means this is inside a complex record.
  // eslint-disable-next-line no-magic-numbers
  if ( before !== void 0 && before !== 0x3B && before !== 0x2F && !isStepSpace( before ) ) {
    throw new StepSpliceError( `#${expressID} is not a simple record` )
  }

  return {
    prefixStart: windowStart + match.index,
    address,
    end: address + length,
    typeName: match[ 2 ].toUpperCase(),
  }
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
 * Find the `ENDSEC` that closes the DATA section holding the last record:
 * the first token after it, past whitespace and comments.
 *
 * @param model The model.
 * @param recordEnd Just after the last record.
 * @return {Promise<number>} The `E` of that `ENDSEC`.
 */
async function dataSectionEnd(
    model: AnyStepModel,
    recordEnd: number ): Promise< number > {

  const length = Math.min( MAX_DATA_TAIL_BYTES, model.bufferBytesize - recordEnd )
  const tail = latin1.decode( await model.readSourceSpan( recordEnd, length ) )
  const match = new RegExp( `^${GAP}ENDSEC` ).exec( tail )

  if ( match === null ) {
    throw new StepSpliceError( 'No ENDSEC after the last record' )
  }

  // The match ends after "ENDSEC"; back up to its start.
  return recordEnd + match[ 0 ].length - 'ENDSEC'.length
}

export { StepRecordShapeError }
