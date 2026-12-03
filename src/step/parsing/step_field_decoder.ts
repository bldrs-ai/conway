import ParsingConstants from '../../parsing/parsing_constants'
import StepCommentParser from './step_comment_parser'


/**
 * Typed-array field decoding for STEP records (conway#805 option 3, the
 * speed half): the primitives the generated getters and the vtable
 * tokenizer run per byte, written as free functions over the source
 * `Uint8Array` with no per-call objects.
 *
 * Every function here is a drop-in for an existing one and must return the
 * same value at the same cursor for every input, because geometry digests
 * depend on the exact numbers decoded:
 *
 * - {@link stepReadReal} is `ParsingBuffer#readReal` (and its
 *   `readInteger`) line for line, with the buffer object's cursor replaced
 *   by {@link stepDecodedCursor}. Its mantissa truncation at
 *   `MAX_SAFE_FACTOR_INT`, its power-of-ten table, the division (not a
 *   multiply by the inverse) for negative exponents and the early return of
 *   a zero mantissa before its exponent are all kept.
 * - {@link stepSkipWhitespaceAndComments} is the `do { whitespace; comment }
 *   while ( moved )` loop repeated through step_deserialization_functions.
 * - {@link stepSkipString} is `StepStringParser#match`: the same DFA,
 *   including `\S\'` (an escaped quote inside a `\S\` code-page escape).
 *
 * step_field_decoder.test.ts checks each against the function it replaces.
 */

const QUOTE  = ParsingConstants.QUOTE
const BSLASH = ParsingConstants.BSLASH
const SLASH  = ParsingConstants.SLASH
const DOT    = ParsingConstants.DOT
const ZERO   = ParsingConstants.ZERO
const E      = ParsingConstants.E
const LOWER_E = ParsingConstants.LOWER_E
const MINUS  = ParsingConstants.SIGN
const CAPITAL_S = ParsingConstants.CAPITAL_S

const commentParser = StepCommentParser.Instance.match

/**
 * 1 for every STEP whitespace byte (ParsingConstants.WHITE_SPACE_SET:
 * space, tab, CR, LF), 0 otherwise — one indexed load per byte.
 */
export const STEP_WHITESPACE: Uint8Array = ( () => {

  // eslint-disable-next-line no-magic-numbers -- one entry per byte value
  const table = new Uint8Array( 256 )

  // eslint-disable-next-line no-magic-numbers -- one entry per byte value
  for ( let value = 0; value < 256; ++value ) {
    table[ value ] = ParsingConstants.WHITE_SPACE_SET.has( value ) ? 1 : 0
  }

  return table
} )()


/**
 * 1 for every byte `skipValue` steps over one at a time without acting on
 * it: everything but whitespace, `/` (a comment may start), a quote (a
 * string starts) and the three structural bytes `(`, `,` and `)`.
 */
export const STEP_VALUE_BYTE: Uint8Array = ( () => {

  // eslint-disable-next-line no-magic-numbers -- one entry per byte value
  const table = new Uint8Array( 256 )

  // eslint-disable-next-line no-magic-numbers -- one entry per byte value
  for ( let value = 0; value < 256; ++value ) {
    table[ value ] = STEP_WHITESPACE[ value ] === 1 ? 0 : 1
  }

  for ( const value of [ SLASH, QUOTE, ParsingConstants.OPEN_PAREN,
    ParsingConstants.COMMA, ParsingConstants.CLOSE_PAREN ] ) {
    table[ value ] = 0
  }

  return table
} )()

/**
 * 1 for every byte `StepParser#extractDataEntry` steps over without acting
 * on it: everything but a quote, `,`, `;`, `(` and `)`.
 */
export const STEP_RECORD_PLAIN_BYTE: Uint8Array = ( () => {

  // eslint-disable-next-line no-magic-numbers -- one entry per byte value
  const table = new Uint8Array( 256 ).fill( 1 )

  for ( const value of [ QUOTE, ParsingConstants.COMMA, ParsingConstants.SEMICOLON,
    ParsingConstants.OPEN_PAREN, ParsingConstants.CLOSE_PAREN ] ) {
    table[ value ] = 0
  }

  return table
} )()

/**
 * Skip whitespace and comments.
 *
 * @param buffer The buffer to read.
 * @param cursor The position to start at.
 * @param endCursor The read bound.
 * @return {number} The first position that is neither.
 */
export function stepSkipWhitespaceAndComments(
    buffer: Uint8Array,
    cursor: number,
    endCursor: number ): number {

  for ( ;; ) {

    while ( cursor < endCursor && STEP_WHITESPACE[ buffer[ cursor ] ] === 1 ) {
      ++cursor
    }

    // The comment parser matches only `/*`; anything else is not a comment.
    if ( cursor < endCursor && buffer[ cursor ] === SLASH ) {

      const commentEnd = commentParser( buffer, cursor, endCursor )

      if ( commentEnd !== void 0 && commentEnd !== cursor ) {
        cursor = commentEnd
        continue
      }
    }

    return cursor
  }
}


/**
 * Skip a STEP string starting at its opening quote: `StepStringParser#match`.
 *
 * The DFA's states, as there: REGULAR (inside the string), BSLASH (after
 * `\`), SPECIAL (after `\S`), SPECIAL_BSLASH (after `\S\`, which consumes
 * the next byte whatever it is, a quote included), and QUOTE (after a quote,
 * which ends the string unless another quote follows).
 *
 * @param input The buffer to read.
 * @param cursor The position of the opening quote.
 * @param endCursor The read bound.
 * @return {number | undefined} The position after the closing quote, or
 * undefined if there is no string here or it is not terminated.
 */
export function stepSkipString(
    input: Uint8Array,
    cursor: number,
    endCursor: number ): number | undefined {

  // eslint-disable-next-line no-magic-numbers -- the parser's minimum length
  if ( ( endCursor - cursor ) < 2 || input[ cursor ] !== QUOTE ) {
    return
  }

  ++cursor

  while ( cursor < endCursor ) {

    const value = input[ cursor++ ]

    if ( value === QUOTE ) {

      // QUOTE state: a second quote is an escaped quote, anything else ends
      // the string without consuming it.
      if ( cursor < endCursor && input[ cursor ] === QUOTE ) {
        ++cursor
        continue
      }

      return cursor
    }

    if ( value !== BSLASH ) {
      continue
    }

    // BSLASH state.
    if ( cursor >= endCursor ) {
      return
    }

    const afterSlash = input[ cursor++ ]

    if ( afterSlash === QUOTE ) {

      // `\'` goes to the QUOTE state, as a plain quote does.
      if ( cursor < endCursor && input[ cursor ] === QUOTE ) {
        ++cursor
        continue
      }

      return cursor
    }

    if ( afterSlash !== CAPITAL_S ) {
      continue
    }

    // SPECIAL state.
    if ( cursor >= endCursor ) {
      return
    }

    const afterS = input[ cursor++ ]

    if ( afterS === QUOTE ) {

      if ( cursor < endCursor && input[ cursor ] === QUOTE ) {
        ++cursor
        continue
      }

      return cursor
    }

    if ( afterS === BSLASH ) {

      // SPECIAL_BSLASH: the next byte is consumed as REGULAR, whatever it is.
      if ( cursor >= endCursor ) {
        return
      }

      ++cursor
    }
  }

  return
}


// The cursor after the last stepReadReal / stepReadInteger, the stand-in
// for ParsingBuffer's own cursor. Module state rather than a returned pair,
// so a decode allocates nothing; read it immediately after the call.
let decodedCursor = 0

/**
 * The cursor where the last {@link stepReadReal} or {@link stepReadInteger}
 * left off — what `ParsingBuffer#cursor` would read after the same call.
 *
 * @return {number} The cursor.
 */
export function stepDecodedCursor(): number {
  return decodedCursor
}


/**
 * `ParsingBuffer#readInteger` over a buffer and cursor.
 *
 * @param input The buffer to read.
 * @param cursor The position to start at.
 * @param end The read bound.
 * @return {number | undefined} The integer, or undefined with the decoded
 * cursor unchanged if there is none.
 */
export function stepReadInteger(
    input: Uint8Array,
    cursor: number,
    end: number ): number | undefined {

  if ( cursor >= end ) {
    return
  }

  let firstChar = input[ cursor ] - ZERO
  let sign      = 1

  if ( firstChar === ParsingConstants.SIGN_NUM || firstChar === ParsingConstants.PLUS_NUM ) {

    if ( firstChar === ParsingConstants.SIGN_NUM ) {
      sign = -1
    }

    ++cursor

    if ( cursor >= end ) {
      return
    }

    firstChar = input[ cursor ] - ZERO
  }

  // eslint-disable-next-line no-magic-numbers -- decimal digit range
  if ( firstChar < 0 || firstChar > 9 ) {
    return
  }

  let base = firstChar

  ++cursor

  while ( cursor < end ) {

    const currentChar = input[ cursor ] - ZERO

    // eslint-disable-next-line no-magic-numbers -- decimal digit range
    if ( currentChar < 0 || currentChar > 9 ) {

      decodedCursor = cursor

      return base * sign
    }

    // eslint-disable-next-line no-magic-numbers -- decimal
    base *= 10
    base += currentChar

    ++cursor
  }

  decodedCursor = cursor

  return base * sign
}


// eslint-disable-next-line no-magic-numbers -- as ParsingBuffer
const RADIX_LUT_SIZE = 64
const RADIX_LUT_MAX_INDEX = RADIX_LUT_SIZE - 1
const radixLUT = new Float64Array( RADIX_LUT_SIZE )

{
  let radixMultiplier = 1

  for ( let where = 0; where < RADIX_LUT_SIZE; ++where ) {

    radixLUT[ where ] = radixMultiplier

    // eslint-disable-next-line no-magic-numbers -- decimal
    radixMultiplier *= 10
  }
}

// eslint-disable-next-line no-magic-numbers -- as ParsingBuffer
const MAX_SAFE_FACTOR_INT = Math.trunc( Number.MAX_SAFE_INTEGER / 10 )


/**
 * `ParsingBuffer#readReal` over a buffer and cursor, line for line. See
 * the module comment for why it must stay exactly that.
 *
 * @param input The buffer to read.
 * @param cursor The position to start at.
 * @param end The read bound.
 * @return {number | undefined} The number, or undefined if there is none.
 * On a number, {@link stepDecodedCursor} is where the parse stopped.
 */
export function stepReadReal(
    input: Uint8Array,
    cursor: number,
    end: number ): number | undefined {

  if ( cursor >= end ) {
    return
  }

  let primarySign = 1

  if ( input[ cursor ] === MINUS ) {
    primarySign = -1
  }

  let primary = stepReadInteger( input, cursor, end )

  if ( primary === void 0 ) {
    return
  }

  // ParsingBuffer's `this.cursor` after readInteger.
  const integerEnd = decodedCursor

  cursor = integerEnd

  // eslint-disable-next-line no-magic-numbers -- as ParsingBuffer
  if ( end - cursor < 2 ) {
    return primary
  }

  let decimals = 0

  let absPrimary = Math.abs( primary )

  if ( input[ cursor ] === DOT ) {
    ++cursor

    const firstReadChar = input[ cursor ]

    if ( firstReadChar !== LOWER_E && firstReadChar !== E ) {

      const firstChar = firstReadChar - ZERO

      // eslint-disable-next-line no-magic-numbers -- decimal digit range
      if ( firstChar < 0 || firstChar > 9 ) {
        decodedCursor = cursor
        return primary
      }

      // eslint-disable-next-line no-magic-numbers -- decimal
      absPrimary = ( 10 * absPrimary ) + firstChar

      ++cursor

      while ( cursor < end ) {
        const currentChar = input[ cursor ] - ZERO

        // eslint-disable-next-line no-magic-numbers -- decimal digit range
        if ( currentChar < 0 || currentChar > 9 ) {
          break
        }

        if ( absPrimary >= MAX_SAFE_FACTOR_INT ) {
          break
        }

        // eslint-disable-next-line no-magic-numbers -- decimal
        absPrimary *= 10
        absPrimary += currentChar

        ++cursor
      }

      decimals -= ( cursor - integerEnd ) - 1

      while ( cursor < end ) {
        const currentChar = input[ cursor ] - ZERO

        // eslint-disable-next-line no-magic-numbers -- decimal digit range
        if ( currentChar < 0 || currentChar > 9 ) {
          break
        }

        ++cursor
      }
    }
  }

  if ( absPrimary === 0 ) {
    decodedCursor = cursor
    return absPrimary
  }

  if ( end - cursor > 1 ) {
    const readChar = input[ cursor ]

    if ( readChar === LOWER_E || readChar === E ) {

      const exponent = stepReadInteger( input, cursor + 1, end )

      if ( exponent !== void 0 ) {
        cursor = decodedCursor
        decimals += exponent
      }
    }
  }

  primary = primarySign * absPrimary

  decodedCursor = cursor

  if ( decimals === 0 || primary === 0 ) {
    return primary
  }

  while ( decimals < 0 ) {

    const radixLutEntry = Math.min( -decimals, RADIX_LUT_MAX_INDEX )

    decimals += radixLutEntry
    // Division, not a multiply by the inverse: ParsingBuffer's rounding.
    primary  /= radixLUT[ radixLutEntry ]
  }

  while ( decimals > 0 ) {

    const radixLutEntry = Math.min( decimals, RADIX_LUT_MAX_INDEX )

    decimals -= radixLutEntry
    primary  *= radixLUT[ radixLutEntry ]
  }

  return primary
}
