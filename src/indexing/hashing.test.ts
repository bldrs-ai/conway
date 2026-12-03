/* eslint-disable no-magic-numbers -- seeds, corpus sizes and hash constants */
// fnv1a / fnv1a24 key every MinimalPerfectHash table (the parse's
// type-keyword lookup and every generated enum), which code-gen built with
// the original shift-and-add multiply. The Math.imul form must give the
// same 32-bit value for every input and seed, or a lookup lands in the
// wrong slot and its key check fails.
import { describe, expect, test } from '@jest/globals'

import { fnv1a, fnv1a24 } from './hashing'


/**
 * The original shift-and-add FNV-1a, as hashing.ts had it.
 *
 * @param data The bytes.
 * @param offset Start.
 * @param end End (exclusive).
 * @param hash The seed.
 * @return {number} The unsigned hash.
 */
function referenceFnv1a( data: Uint8Array, offset: number, end: number, hash: number ): number {
  for ( ; offset < end; ++offset ) {
    hash ^= data[ offset ]
    hash += ( hash << 1 ) + ( hash << 4 ) + ( hash << 7 ) + ( hash << 8 ) + ( hash << 24 )
  }
  return hash >>> 0
}


describe( 'fnv1a', () => {

  test( 'matches the shift-and-add form for random data and seeds', () => {

    let state = 0x2545F491

    const next = () => {
      state ^= state << 13
      state ^= state >>> 17
      state ^= state << 5
      return state >>> 0
    }

    const SEEDS = [ 0x811C9DC5, 0, 1, 0x7FFFFFFF, 0x80000000, 0xFFFFFFFF, -5, 12345 ]
    for ( let i = 0; i < 5000; ++i ) {
      const data = new Uint8Array( next() % 41 )

      for ( let j = 0; j < data.length; ++j ) {
        data[ j ] = next() & 0xFF
      }

      const seed = i < SEEDS.length ? SEEDS[ i ] : next()
      const offset = data.length > 0 ? next() % data.length : 0
      const want = referenceFnv1a( data, offset, data.length, seed )

      expect( fnv1a( data, offset, data.length, seed ) ).toBe( want )

      // fnv1a24 folds the same 32-bit value.
      expect( fnv1a24( data, offset, data.length, seed ) ).toBe( ( want ^ ( want >>> 8 ) ) & 0xFFFFFF )
    }
  } )

  test( 'the default seed hashes a keyword as before', () => {

    const keyword = new TextEncoder().encode( 'IFCCARTESIANPOINT' )

    expect( fnv1a( keyword, 0, keyword.length ) )
      .toBe( referenceFnv1a( keyword, 0, keyword.length, 0x811C9DC5 ) )
  } )
} )
