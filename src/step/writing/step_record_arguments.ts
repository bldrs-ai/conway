import { StepArgumentText, StepRecordPart } from './step_edit_overlay'
import {
  StepLexError,
  isStepSpace,
  lexStep,
  stepCommentEnd,
  stepLiteralEnd,
  tokenText,
} from './step_lexer'

export { isStepSpace }

/**
 * Splitting a record's source argument list into top-level arguments, so an
 * edit re-encodes only the attributes it changes and copies the rest as their
 * own source bytes.
 *
 * This is a tokenizer over Part 21's argument syntax, not a parser: it tracks
 * string literals (`'…'`, with `''` and `\` directives inside, as
 * `step_lexer.ts` reads them), binary literals (`"…"`),
 * comments (`/* … *\/`) and paren depth, and splits on commas at depth zero.
 * Values are never decoded.
 */

const QUOTE = 0x27 // '
const DOUBLE_QUOTE = 0x22 // "
const OPEN_PAREN = 0x28
const CLOSE_PAREN = 0x29
const COMMA = 0x2C
const SLASH = 0x2F
const STAR = 0x2A
const SEMICOLON = 0x3B

/**
 * Thrown when a record's source text is not the simple argument list the
 * splice writer can edit.
 */
export class StepRecordShapeError extends Error {
  /**
   * @param message What was wrong.
   */
  constructor( message: string ) {
    super( message )
    this.name = 'StepRecordShapeError'
  }
}

/**
 * Split the source span the index records for a simple record (from just
 * after `NAME(` through the closing `);`, see `StepParser`'s `startElement`)
 * into its top-level arguments.
 *
 * Each argument is returned as a view of `span`, trimmed of surrounding
 * whitespace; comments between arguments are dropped, those inside one are
 * kept with it.
 *
 * @param span The record's indexed source span.
 * @return {Uint8Array[]} The arguments, in order.
 * @throws {StepRecordShapeError} If the span does not end in `);` or its
 * literals or parens are unbalanced.
 */
export function splitStepArguments( span: Uint8Array ): Uint8Array[] {

  const args: Uint8Array[] = []
  let depth = 0
  let start = 0
  let cursor = 0
  let closedAt = -1

  const push = ( end: number ) => {

    let from = start
    let to = end

    while ( from < to && isStepSpace( span[ from ] ) ) {
      ++from
    }

    while ( to > from && isStepSpace( span[ to - 1 ] ) ) {
      --to
    }

    args.push( span.subarray( from, to ) )
  }

  while ( cursor < span.length ) {

    const byte = span[ cursor ]

    if ( byte === QUOTE || byte === DOUBLE_QUOTE ) {
      cursor = literalEnd( span, cursor )
      continue
    }

    if ( byte === SLASH && span[ cursor + 1 ] === STAR ) {

      const close = commentEnd( span, cursor + 2 )

      // A comment at an argument's edge is not part of its value.
      if ( depth === 0 && isBlank( span, start, cursor ) ) {
        start = close
      }

      cursor = close
      continue
    }

    if ( byte === OPEN_PAREN ) {
      ++depth
    } else if ( byte === CLOSE_PAREN ) {

      if ( depth === 0 ) {
        closedAt = cursor
        push( cursor )
        break
      }

      --depth
    } else if ( byte === COMMA && depth === 0 ) {
      push( cursor )
      start = cursor + 1
    }

    ++cursor
  }

  if ( closedAt < 0 ) {
    throw new StepRecordShapeError( 'The argument list is not closed' )
  }

  // `NAME()`: one empty "argument" is no argument at all.
  if ( args.length === 1 && args[ 0 ].length === 0 ) {
    args.length = 0
  }

  if ( !endsWithSemicolon( span, closedAt + 1 ) ) {
    throw new StepRecordShapeError( 'The record does not end in `);`' )
  }

  return args
}

/**
 * {@link stepLiteralEnd}, with its error as this module's.
 *
 * @param span The bytes.
 * @param from The opening quote.
 * @return {number} Just after the closing quote.
 */
function literalEnd( span: Uint8Array, from: number ): number {
  try {
    return stepLiteralEnd( span, from )
  } catch ( error ) {
    throw error instanceof StepLexError ? new StepRecordShapeError( error.message ) : error
  }
}

/**
 * {@link stepCommentEnd}, with its error as this module's.
 *
 * @param span The bytes.
 * @param from Just after the opening slash-star.
 * @return {number} Just after the closing star-slash.
 */
function commentEnd( span: Uint8Array, from: number ): number {
  try {
    return stepCommentEnd( span, from )
  } catch ( error ) {
    throw error instanceof StepLexError ? new StepRecordShapeError( error.message ) : error
  }
}

/**
 * Is `span[from, to)` only whitespace?
 *
 * @param span The bytes.
 * @param from Start.
 * @param to End.
 * @return {boolean} True if blank.
 */
function isBlank( span: Uint8Array, from: number, to: number ): boolean {

  for ( let at = from; at < to; ++at ) {
    if ( !isStepSpace( span[ at ] ) ) {
      return false
    }
  }

  return true
}

/**
 * Is the rest of the span whitespace or comments, then `;`, then nothing
 * but whitespace or comments?
 *
 * @param span The bytes.
 * @param from Just after the closing paren.
 * @return {boolean} True if so.
 */
function endsWithSemicolon( span: Uint8Array, from: number ): boolean {

  let cursor = from
  let seen = false

  while ( cursor < span.length ) {

    const byte = span[ cursor ]

    if ( isStepSpace( byte ) ) {
      ++cursor
    } else if ( byte === SLASH && span[ cursor + 1 ] === STAR ) {
      cursor = commentEnd( span, cursor + 2 )
    } else if ( byte === SEMICOLON && !seen ) {
      seen = true
      ++cursor
    } else {
      return false
    }
  }

  return seen
}

/**
 * Join arguments back into the text the splice writer puts in place of a
 * record's indexed span: `a,b,c);`.
 *
 * @param args The arguments.
 * @return {Uint8Array} The bytes.
 */
export function joinStepArguments( args: readonly StepArgumentText[] ): Uint8Array {

  const encoder = new TextEncoder()
  const parts = args.map( ( arg ) => typeof arg === 'string' ? encoder.encode( arg ) : arg )
  const length = parts.reduce( ( sum, part ) => sum + part.length, 0 ) +
    Math.max( parts.length - 1, 0 ) + 2
  const out = new Uint8Array( length )
  let at = 0

  parts.forEach( ( part, index ) => {

    if ( index > 0 ) {
      out[ at++ ] = COMMA
    }

    out.set( part, at )
    at += part.length
  } )

  out[ at++ ] = CLOSE_PAREN
  out[ at++ ] = SEMICOLON

  return out
}


/**
 * Split the source span the index records for a complex record (from just
 * after `#id=(` through the closing `);`, so `A(…) B(…) );`) into its
 * entities, each with its top-level arguments as views of `span` (see
 * {@link splitStepArguments}).
 *
 * @param span The record's indexed source span.
 * @return {StepRecordPart[]} Its entities, in source order, names upper case.
 * @throws {StepRecordShapeError} If the span is not that shape.
 */
export function splitComplexRecordParts( span: Uint8Array ): StepRecordPart[] {

  let tokens

  try {
    tokens = lexStep( span )
  } catch ( error ) {
    throw error instanceof StepLexError ? new StepRecordShapeError( error.message ) : error
  }

  const parts: StepRecordPart[] = []
  const text = ( index: number ) => tokenText( span, tokens[ index ] )
  let at = 0

  while ( at < tokens.length && text( at ) !== ')' ) {

    if ( tokens[ at ].kind !== 'word' || !/^[A-Za-z_]/.test( text( at ) ) ||
         at + 1 >= tokens.length || text( at + 1 ) !== '(' ) {
      throw new StepRecordShapeError( 'A complex record\'s entity is not NAME(…)' )
    }

    const typeName = text( at ).toUpperCase()
    const open = at + 1
    let depth = 0
    let close = open

    for ( ; close < tokens.length; ++close ) {

      const token = text( close )

      if ( token === '(' ) {
        ++depth
      } else if ( token === ')' && --depth === 0 ) {
        break
      }
    }

    if ( close >= tokens.length ) {
      throw new StepRecordShapeError( `${typeName}( is not closed` )
    }

    // splitStepArguments reads `args);`: hand it this part's arguments
    // with that ending.
    const inner = span.subarray( tokens[ open ].end, tokens[ close ].start )
    const withEnd = new Uint8Array( inner.length + 2 )

    withEnd.set( inner, 0 )
    withEnd[ inner.length ] = CLOSE_PAREN
    withEnd[ inner.length + 1 ] = SEMICOLON
    parts.push( { typeName, args: splitStepArguments( withEnd ) } )
    at = close + 1
  }

  if ( parts.length < 2 || at + 1 >= tokens.length || text( at + 1 ) !== ';' ) {
    throw new StepRecordShapeError( 'Not a complex record: A(…) B(…) );' )
  }

  return parts
}
