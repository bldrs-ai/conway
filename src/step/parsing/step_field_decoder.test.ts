/* eslint-disable no-magic-numbers -- seeds, corpus sizes and hash constants */
// step_field_decoder.ts replaces per-byte primitives the generated getters
// and the vtable tokenizer run, and geometry digests depend on every value
// they produce. So each is checked here against the function it replaced,
// over hand-picked edge cases and a seeded random corpus: same value
// (Object.is, so -0 and NaN count) and same cursor.
import { describe, expect, test } from '@jest/globals'

import ParsingBuffer from '../../parsing/parsing_buffer'
import ParsingConstants from '../../parsing/parsing_constants'
import StepCommentParser from './step_comment_parser'
import {
  STEP_WHITESPACE,
  stepDecodedCursor,
  stepReadInteger,
  stepReadReal,
  stepSkipString,
  stepSkipWhitespaceAndComments,
} from './step_field_decoder'
import StepStringParser from './step_string_parser'


const encoder = new TextEncoder()

/**
 * A small seeded PRNG (mulberry32), so a failure reproduces.
 *
 * @param seed The seed.
 * @return {Function} A generator of floats in [0, 1).
 */
function rng( seed: number ): () => number {
  return () => {
    seed = ( seed + 0x6D2B79F5 ) | 0
    let t = Math.imul( seed ^ ( seed >>> 15 ), 1 | seed )
    t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t
    return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296
  }
}

const reference = new ParsingBuffer( new Uint8Array( 1 ), 0, 1 )

/**
 * Decode with ParsingBuffer#readReal, the reference.
 *
 * @param bytes The bytes.
 * @param cursor Start.
 * @param end End.
 * @return {[number | undefined, number]} The value and the cursor after.
 */
function referenceReal( bytes: Uint8Array, cursor: number, end: number ):
  [number | undefined, number] {
  reference.reinit( bytes, cursor, end )
  const value = reference.readReal()
  return [ value, reference.cursor ]
}

/**
 * Decode with ParsingBuffer#readInteger, the reference.
 *
 * @param bytes The bytes.
 * @param cursor Start.
 * @param end End.
 * @return {[number | undefined, number]} The value and the cursor after.
 */
function referenceInteger( bytes: Uint8Array, cursor: number, end: number ):
  [number | undefined, number] {
  reference.reinit( bytes, cursor, end )
  const value = reference.readInteger()
  return [ value, reference.cursor ]
}

/**
 * Check one token against the reference at every end bound, which is where
 * the `end - cursor < 2` style early returns live.
 *
 * @param text The token, plus whatever follows it.
 * @param cursor Where it starts.
 */
function expectRealMatches( text: string, cursor: number = 0 ): void {

  const bytes = encoder.encode( text )

  for ( let end = cursor; end <= bytes.length; ++end ) {

    const [ want, wantCursor ] = referenceReal( bytes, cursor, end )
    // A failed decode leaves the cursor where it was; reset it so a stale
    // value from the previous call can't make a mismatch look like a match.
    stepReadInteger( bytes, 0, 1 )
    const got = stepReadReal( bytes, cursor, end )

    expect( [ text, end, Object.is( got, want ) ? 'same' : got ] )
      .toEqual( [ text, end, Object.is( got, want ) ? 'same' : want ] )

    if ( want !== void 0 ) {
      expect( [ text, end, stepDecodedCursor() ] ).toEqual( [ text, end, wantCursor ] )
    }
  }
}

const REAL_EDGE_CASES = [
  '0', '-0', '+0', '0.', '-0.', '0.0', '0.000E+00', '-0.000E+00', '0.E0',
  '1', '-1', '+1', '1.', '1.5', '-1.5', '1.E5', '1.e5', '1.5E-3', '1.5e-3',
  '1.5E+3', '1.5E3,', '-12.75E-1)', '.5', 'E5', '-', '+', '-.', '1E', '1.E',
  '1.5E', '1.5E-', '1.5E+', '1.5Ex', '1.x', '12345678901234567890',
  '1.2345678901234567890123', '0.1234567890123456789', '9007199254740991.5',
  '1.0E-63', '1.0E-64', '1.5E308', '1.5E309', '1.0E-400', '123.456E-70',
  '6.123233995736766E-17', '-1.8369701987210297E-16', '3.14159265358979',
  '1.0000000000000002', '0.30000000000000004', '100000.', '1.0E+00',
  '2.5E-005', '7.', '-7.,', '$', '#12', '\'a\'', '.T.', '  1.5',
  // The mantissa reaches MAX_SAFE_FACTOR_INT (900719925474099) exactly
  // with fraction digits left, so the `>=` truncation check decides
  // whether the next digit is dropped; `>` would append it.
  '90071992547409.95', '0.9007199254740995E5', '-9007199254740.995E-3',
]

describe( 'stepReadReal', () => {

  test( 'matches ParsingBuffer#readReal on edge cases, at every end bound', () => {
    for ( const text of REAL_EDGE_CASES ) {
      expectRealMatches( text )
      expectRealMatches( `(${text},${text})`, 1 )
    }
  } )

  test( 'matches ParsingBuffer#readReal on a random corpus', () => {

    const random = rng( 805 )
    const pick = ( chars: string ) => chars[ Math.floor( random() * chars.length ) ]
    const digits = ( count: number ) => {
      let out = ''
      for ( let i = 0; i < count; ++i ) {
        out += pick( '0123456789' )
      }
      return out
    }
    for ( let i = 0; i < 20000; ++i ) {

      let text = random() < 0.3 ? pick( '-+' ) : ''
      text += digits( 1 + Math.floor( random() * 24 ) )

      if ( random() < 0.8 ) {
        text += '.' + digits( Math.floor( random() * 24 ) )
      }

      if ( random() < 0.5 ) {
        text += pick( 'Ee' ) + ( random() < 0.6 ? pick( '-+' ) : '' ) +
          digits( Math.floor( random() * 4 ) )
      }

      text += pick( ',)' )

      const bytes = encoder.encode( text )
      const [ want, wantCursor ] = referenceReal( bytes, 0, bytes.length )
      const got = stepReadReal( bytes, 0, bytes.length )

      if ( !Object.is( got, want ) ||
          ( want !== void 0 && stepDecodedCursor() !== wantCursor ) ) {
        expect( [ text, got, stepDecodedCursor() ] ).toEqual( [ text, want, wantCursor ] )
      }
    }
  } )
} )

describe( 'stepReadInteger', () => {

  test( 'matches ParsingBuffer#readInteger', () => {

    for ( const text of [ '0', '-0', '+5', '-', '+', '12a', '-12,', '007', 'x', '' ] ) {

      const bytes = encoder.encode( text )

      for ( let end = 0; end <= bytes.length; ++end ) {

        const [ want, wantCursor ] = referenceInteger( bytes, 0, end )
        const got = stepReadInteger( bytes, 0, end )

        expect( Object.is( got, want ) ).toBe( true )

        if ( want !== void 0 ) {
          expect( stepDecodedCursor() ).toBe( wantCursor )
        }
      }
    }
  } )
} )

describe( 'stepSkipString', () => {

  const parser = StepStringParser.Instance.match

  test( 'matches StepStringParser#match, escapes included', () => {

    const cases = [
      '\'\'', '\'a\'', '\'a\'\'b\'', '\'a\'\'\'', '\'\\S\\\'\'', '\'\\S\\\'',
      '\'\\\'', '\'\\\'\'', '\'\\X2\\00E9\\X0\\\'', '\'a', '\'', 'a\'b\'',
      '\'\\S\'', '\'\\S\\\\\'', '\'\\\\\'', '\'x\'y', '\'x\'\'',
    ]

    for ( const text of cases ) {

      const bytes = encoder.encode( text )

      for ( let end = 0; end <= bytes.length; ++end ) {
        expect( [ text, end, stepSkipString( bytes, 0, end ) ] )
          .toEqual( [ text, end, parser( bytes, 0, end ) ] )
      }
    }
  } )

  test( 'matches StepStringParser#match on a random corpus', () => {

    const random = rng( 815 )
    const alphabet = [ 0x27, 0x5C, 0x53, 0x61, 0x58, 0x32, 0x2C, 0xE9 ]
    for ( let i = 0; i < 20000; ++i ) {
      const length = 1 + Math.floor( random() * 12 )
      const bytes = new Uint8Array( length )

      bytes[ 0 ] = 0x27

      for ( let j = 1; j < length; ++j ) {
        bytes[ j ] = alphabet[ Math.floor( random() * alphabet.length ) ]
      }

      const end = Math.floor( random() * ( length + 1 ) )
      const got = stepSkipString( bytes, 0, end )
      const want = parser( bytes, 0, end )

      if ( got !== want ) {
        expect( [ Array.from( bytes ), end, got ] ).toEqual( [ Array.from( bytes ), end, want ] )
      }
    }
  } )
} )

describe( 'stepSkipWhitespaceAndComments', () => {

  const commentParser = StepCommentParser.Instance.match
  const WHITESPACE = ParsingConstants.WHITE_SPACE_SET

  test( 'STEP_WHITESPACE matches ParsingConstants.WHITE_SPACE_SET for every byte', () => {
    for ( let value = 0; value < 256; ++value ) {
      expect( [ value, STEP_WHITESPACE[ value ] === 1 ] )
          .toEqual( [ value, WHITESPACE.has( value ) ] )
    }
  } )

  /**
   * The loop this replaced, as it was in step_deserialization_functions.
   *
   * @param buffer The buffer.
   * @param cursor Start.
   * @param endCursor End.
   * @return {number} The cursor after.
   */
  function referenceSkip( buffer: Uint8Array, cursor: number, endCursor: number ): number {
    let previousCursor: number
    do {
      previousCursor = cursor
      while ( cursor < endCursor && WHITESPACE.has( buffer[ cursor ] ) ) {
        ++cursor
      }
      cursor = commentParser( buffer, cursor, endCursor ) ?? cursor
    }
    while ( previousCursor !== cursor )
    return cursor
  }

  test( 'matches the do/while loop it replaced', () => {

    const cases = [
      '', ' ', ' \t\r\n x', '/* c */x', ' /* a */ /* b */ x', '/*', '/* open',
      '/x', ' / x', '/**/x', '/***/x', '/* a **/ \n/*b*/,', 'x /* c */',
    ]

    for ( const text of cases ) {

      const bytes = encoder.encode( text )

      for ( let start = 0; start <= bytes.length; ++start ) {
        for ( let end = start; end <= bytes.length; ++end ) {
          expect( [ text, start, end, stepSkipWhitespaceAndComments( bytes, start, end ) ] )
            .toEqual( [ text, start, end, referenceSkip( bytes, start, end ) ] )
        }
      }
    }
  } )
} )
