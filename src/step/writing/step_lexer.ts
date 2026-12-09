/**
 * A small Part 21 lexer for the splice writer's bounded scans: the gap
 * between two records (to find a record's `#id=NAME(` prefix), the tail
 * after the last record (to find `ENDSEC`), and a record's arguments.
 *
 * It knows exactly enough lexical context to never mistake the inside of a
 * string, a binary literal or a comment for structure: strings honour `''`
 * and every `\` directive, including `\S\` whose payload may be a quote.
 * It does not decode anything.
 */

const QUOTE = 0x27 // '
const DOUBLE_QUOTE = 0x22 // "
const BACKSLASH = 0x5C
const CAPITAL_S = 0x53
const SLASH = 0x2F
const STAR = 0x2A
const HASH = 0x23

/**
 * Thrown when the bytes are not well-formed Part 21 tokens (an unterminated
 * string or comment).
 */
export class StepLexError extends Error {
  /**
   * @param message What was wrong.
   */
  constructor( message: string ) {
    super( message )
    this.name = 'StepLexError'
  }
}

export type StepTokenKind =
  /** `'…'`. */
  'string' |
  /** `"…"`. */
  'binary' |
  /** `#123`. */
  'reference' |
  /** A keyword, entity name or number: letters, digits, `_`, `-`, `.`, `+`. */
  'word' |
  /** Any other single byte: `(`, `)`, `,`, `;`, `=`, `$`, `*`. */
  'punctuation'

export interface StepToken {
  readonly kind: StepTokenKind
  /** Offset of the first byte. */
  readonly start: number
  /** Offset just after the last byte. */
  readonly end: number
}

/**
 * Is this byte Part 21 whitespace (space, tab, CR, LF)?
 *
 * @param byte The byte.
 * @return {boolean} True for whitespace.
 */
export function isStepSpace( byte: number ): boolean {
  // eslint-disable-next-line no-magic-numbers
  return byte === 0x20 || byte === 0x09 || byte === 0x0A || byte === 0x0D
}

/**
 * Is this byte part of a word token?
 *
 * @param byte The byte.
 * @return {boolean} True for letters, digits, `_`, `-`, `.`, `+`.
 */
function isWordByte( byte: number ): boolean {
  /* eslint-disable no-magic-numbers */
  return ( byte >= 0x30 && byte <= 0x39 ) || ( byte >= 0x41 && byte <= 0x5A ) ||
    ( byte >= 0x61 && byte <= 0x7A ) || byte === 0x5F || byte === 0x2D ||
    byte === 0x2E || byte === 0x2B
  /* eslint-enable no-magic-numbers */
}

/**
 * Find the end of a comment.
 *
 * @param bytes The bytes.
 * @param from Just after the opening slash-star.
 * @return {number} Just after the closing star-slash.
 */
export function stepCommentEnd( bytes: Uint8Array, from: number ): number {

  for ( let at = from; at + 1 < bytes.length; ++at ) {

    if ( bytes[ at ] === STAR && bytes[ at + 1 ] === SLASH ) {
      return at + 2
    }
  }

  throw new StepLexError( 'Unterminated comment' )
}

/**
 * Find the end of a string or binary literal.
 *
 * In a string, `''` is a quote and a `\` starts a directive: `\\` is a
 * backslash and `\S\c` carries one payload byte `c`, which may itself be a
 * quote (the same boundaries `StepStringParser#match` finds). The `\X…\`
 * and `\P…\` directives hold no quotes, so they need no special case.
 *
 * @param bytes The bytes.
 * @param from The opening quote.
 * @return {number} Just after the closing quote.
 */
export function stepLiteralEnd( bytes: Uint8Array, from: number ): number {

  const quote = bytes[ from ]
  let at = from + 1

  while ( at < bytes.length ) {

    const byte = bytes[ at ]

    if ( quote === QUOTE && byte === BACKSLASH ) {

      if ( bytes[ at + 1 ] === BACKSLASH ) {
        at += 2
        continue
      }

      if ( bytes[ at + 1 ] === CAPITAL_S && bytes[ at + 2 ] === BACKSLASH ) {
        // eslint-disable-next-line no-magic-numbers
        at += 4
        continue
      }

      ++at
      continue
    }

    if ( byte === quote ) {

      if ( quote === QUOTE && bytes[ at + 1 ] === QUOTE ) {
        at += 2
        continue
      }

      return at + 1
    }

    ++at
  }

  throw new StepLexError( 'Unterminated literal' )
}

/**
 * Lex `bytes` into tokens, skipping whitespace and comments.
 *
 * @param bytes The bytes; must start outside any string or comment.
 * @return {StepToken[]} The tokens.
 * @throws {StepLexError} On an unterminated string or comment.
 */
export function lexStep( bytes: Uint8Array ): StepToken[] {

  const tokens: StepToken[] = []
  let at = 0

  while ( at < bytes.length ) {

    const byte = bytes[ at ]

    if ( isStepSpace( byte ) ) {
      ++at
      continue
    }

    if ( byte === SLASH && bytes[ at + 1 ] === STAR ) {
      at = stepCommentEnd( bytes, at + 2 )
      continue
    }

    const start = at

    if ( byte === QUOTE || byte === DOUBLE_QUOTE ) {
      at = stepLiteralEnd( bytes, at )
      tokens.push( { kind: byte === QUOTE ? 'string' : 'binary', start, end: at } )
      continue
    }

    if ( byte === HASH ) {

      ++at

      // eslint-disable-next-line no-magic-numbers
      while ( at < bytes.length && bytes[ at ] >= 0x30 && bytes[ at ] <= 0x39 ) {
        ++at
      }

      tokens.push( { kind: 'reference', start, end: at } )
      continue
    }

    if ( isWordByte( byte ) ) {

      while ( at < bytes.length && isWordByte( bytes[ at ] ) ) {
        ++at
      }

      tokens.push( { kind: 'word', start, end: at } )
      continue
    }

    ++at
    tokens.push( { kind: 'punctuation', start, end: at } )
  }

  return tokens
}

/**
 * A token's text (ASCII; tokens the writer inspects are never non-ASCII).
 *
 * @param bytes The lexed bytes.
 * @param token The token.
 * @return {string} Its text.
 */
export function tokenText( bytes: Uint8Array, token: StepToken ): string {
  return String.fromCharCode( ...bytes.subarray( token.start, token.end ) )
}
