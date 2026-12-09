/**
 * IFC GlobalId (IfcGloballyUniqueId): a 128-bit GUID written as 22
 * characters of IFC's own base-64 alphabet, the number in big-endian order.
 * The first character carries the top 2 bits (so it is `0`–`3`), the other
 * 21 carry 6 bits each.
 *
 * Records a write appends (a copied property set, its relationship) need
 * fresh GlobalIds. Share mints an element's GlobalId when the edit is made
 * and stores it in the op, so that a replayed log names the same element
 * (Share `design/new/create-engine.md` §B3); {@link mintIfcGlobalId} is for
 * records the writer derives and nothing refers to by GlobalId.
 */

export const IFC_GLOBAL_ID_ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'

export const IFC_GLOBAL_ID_LENGTH = 22

const GUID_BYTES = 16
const BITS_PER_CHAR = 6n
const CHAR_MASK = 63n
const BYTE_BITS = 8n
const VERSION_BYTE = 6
const VARIANT_BYTE = 8

const GLOBAL_ID_PATTERN = /^[0-3][0-9A-Za-z_$]{21}$/

/**
 * Compress 16 GUID bytes into a GlobalId.
 *
 * @param bytes The GUID, most significant byte first.
 * @return {string} The 22-character GlobalId.
 */
export function compressIfcGlobalId( bytes: Uint8Array ): string {

  if ( bytes.length !== GUID_BYTES ) {
    throw new RangeError( `A GUID is ${GUID_BYTES} bytes, got ${bytes.length}` )
  }

  let value = 0n

  for ( const byte of bytes ) {
    value = ( value << BYTE_BITS ) | BigInt( byte )
  }

  let result = ''

  for ( let index = IFC_GLOBAL_ID_LENGTH - 1; index >= 0; --index ) {
    result += IFC_GLOBAL_ID_ALPHABET[ Number( ( value >> ( BigInt( index ) * BITS_PER_CHAR ) ) & CHAR_MASK ) ]
  }

  return result
}

/**
 * Expand a GlobalId back into its 16 GUID bytes.
 *
 * @param globalId The 22-character GlobalId.
 * @return {Uint8Array} The GUID, most significant byte first.
 */
export function expandIfcGlobalId( globalId: string ): Uint8Array {

  if ( !isIfcGlobalId( globalId ) ) {
    throw new RangeError( `Not a GlobalId: ${JSON.stringify( globalId )}` )
  }

  let value = 0n

  for ( const character of globalId ) {
    value = ( value << BITS_PER_CHAR ) | BigInt( IFC_GLOBAL_ID_ALPHABET.indexOf( character ) )
  }

  const bytes = new Uint8Array( GUID_BYTES )

  for ( let index = GUID_BYTES - 1; index >= 0; --index ) {
    // eslint-disable-next-line no-magic-numbers
    bytes[ index ] = Number( value & 0xFFn )
    value >>= BYTE_BITS
  }

  return bytes
}

/**
 * Is this a well-formed GlobalId?
 *
 * @param value The candidate.
 * @return {boolean} True if it is 22 characters of the alphabet with a
 * first character of `0`–`3`.
 */
export function isIfcGlobalId( value: string ): boolean {
  return GLOBAL_ID_PATTERN.test( value )
}

/**
 * Mint a GlobalId from a random (version 4) UUID.
 *
 * @param random Fills a buffer with random bytes; Web Crypto by default.
 * Tests pass a deterministic one.
 * @return {string} A new GlobalId.
 */
export function mintIfcGlobalId(
    random: ( bytes: Uint8Array ) => Uint8Array =
    ( bytes ) => globalThis.crypto.getRandomValues( bytes ) ): string {

  const bytes = random( new Uint8Array( GUID_BYTES ) )

  /* eslint-disable no-magic-numbers */
  bytes[ VERSION_BYTE ] = ( bytes[ VERSION_BYTE ] & 0x0F ) | 0x40
  bytes[ VARIANT_BYTE ] = ( bytes[ VARIANT_BYTE ] & 0x3F ) | 0x80
  /* eslint-enable no-magic-numbers */

  return compressIfcGlobalId( bytes )
}
