/** The 32-bit FNV prime, 2^24 + 2^8 + 0x93. */
// eslint-disable-next-line no-magic-numbers
const FNV1A_PRIME = 0x01000193

/**
 * FNV1A hash function, used for minimal perfect hashing algorithm.
 *
 * @param data The buffer to read data to hash from
 * @param offset The offset into the buffer to start reading data to hash
 * @param end The end offset (non-inclusive) of the data to hash.
 * @param hash The initial hash seed.
 * @return {number} The hash value.
 */
export function fnv1a( data: Uint8Array, offset: number, end: number, hash: number = 0x811C9DC5 ) {
  for ( ; offset < end; ++offset ) {
    // The FNV-1a prime multiply, modulo 2^32. Math.imul keeps `hash` an
    // int32; the shift-and-add form this replaces (hash + (hash << 1) +
    // (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24)) left it a
    // double between iterations and cost ~3x per key in the parse's
    // type-keyword lookup. Both are the same value mod 2^32, which is all
    // the `>>> 0` below keeps (hashing.test.ts checks the two agree).
    hash = Math.imul( hash ^ data[ offset ], FNV1A_PRIME )
  }

  // this is needed to handle the fact that javascript has no proper unsigned concept.
  return hash >>> 0
}

/**
 * FNV1A hash function, used for minimal perfect hashing algorithm, with a 24 bit mixing step
 * at the end to avoid problems from pathological cases.
 *
 * @param data The buffer to read data to hash from
 * @param offset The offset into the buffer to start reading data to hash
 * @param end The end offset (non-inclusive) of the data to hash.
 * @param hash The initial hash seed.
 * @return {number} The hash value.
 */
export function fnv1a24(
    data: Uint8Array,
    offset: number,
    end: number,
    hash: number = 0x811C9DC5 ) {
  for ( ; offset < end; ++offset ) {
    // The FNV-1a prime multiply, modulo 2^32. Math.imul keeps `hash` an
    // int32; the shift-and-add form this replaces (hash + (hash << 1) +
    // (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24)) left it a
    // double between iterations and cost ~3x per key in the parse's
    // type-keyword lookup. Both are the same value mod 2^32, which is all
    // the `>>> 0` below keeps (hashing.test.ts checks the two agree).
    hash = Math.imul( hash ^ data[ offset ], FNV1A_PRIME )
  }

  // this is needed to handle the fact that javascript has no proper unsigned concept.
  const hashPreFold = hash >>> 0

  // eslint-disable-next-line no-magic-numbers
  return ( hashPreFold ^ ( hashPreFold >>> 8 ) ) & 0xFFFFFF
}

/**
 * Test if two blobs in byte array spans are equal.
 *
 * @param a The first blob to test.
 * @param offseta Offset into the first blob.
 * @param enda End of the first blob.
 * @param b The second blob to test.
 * @param offsetb Offset into the second blob,
 * @param endb The end of the second blob.
 * @return {boolean} True if the blobs are equal.
 */
export function blobEquals(
    a: Uint8Array,
    offseta: number,
    enda: number,
    b: Uint8Array,
    offsetb: number,
    endb: number ): boolean {
  const lengtha = enda - offseta
  const lengthb = endb - offsetb

  if ( lengtha !== lengthb ) {
    return false
  }

  for ( ; offseta < enda; ++offseta, ++offsetb ) {
    if ( a[ offseta ] !== b[ offsetb ] ) {
      return false
    }
  }

  return true
}
