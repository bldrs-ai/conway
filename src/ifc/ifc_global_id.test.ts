/* eslint-disable no-magic-numbers */
import { describe, expect, test } from '@jest/globals'

import {
  compressIfcGlobalId,
  expandIfcGlobalId,
  isIfcGlobalId,
  mintIfcGlobalId,
} from './ifc_global_id'


/**
 * Parse a canonical UUID string into bytes.
 *
 * @param uuid The UUID.
 * @return {Uint8Array} Its 16 bytes.
 */
function uuidBytes(uuid: string): Uint8Array {
  return Uint8Array.from(uuid.replace(/-/g, '').match(/../g)!.map((pair) => parseInt(pair, 16)))
}


describe('IFC GlobalId', () => {

  test('compresses the all-zero and all-one GUIDs to the alphabet\'s ends', () => {
    expect(compressIfcGlobalId(new Uint8Array(16))).toBe('0000000000000000000000')
    expect(compressIfcGlobalId(new Uint8Array(16).fill(0xFF))).toBe('3$$$$$$$$$$$$$$$$$$$$$')
  })

  test('matches the chunked algorithm other implementations use', () => {
    // Expected values from IfcOpenShell's `guid.compress` algorithm (byte 0
    // as 2 characters, then 4 characters per 3 bytes), run separately: a
    // different decomposition of the same big-endian base-64 number.
    expect(compressIfcGlobalId(uuidBytes('3a4fc7a6-0f8b-4e94-82d5-9fef2a5f4b6e')))
        .toBe('0wJyUc3ujEb8BLd_ygNqjk')
    expect(compressIfcGlobalId(uuidBytes('01020304-0506-0708-090a-0b0c0d0e0f10')))
        .toBe('010WC41GO720aA2mmD3WyG')
  })

  test('expands back to the same bytes', () => {
    const bytes = Uint8Array.from({ length: 16 }, (_, index) => index * 17)

    expect(expandIfcGlobalId(compressIfcGlobalId(bytes))).toEqual(bytes)
  })

  test('mints a well-formed version 4 GlobalId', () => {
    const globalId = mintIfcGlobalId()
    const bytes = expandIfcGlobalId(globalId)

    expect(isIfcGlobalId(globalId)).toBe(true)
    expect(bytes[6] >> 4).toBe(4)
    expect(bytes[8] >> 6).toBe(2)
    expect(mintIfcGlobalId()).not.toBe(globalId)
  })

  test('mints from the random source it is given', () => {
    const fixed = (bytes: Uint8Array) => bytes.fill(0xAB)

    expect(mintIfcGlobalId(fixed)).toBe(mintIfcGlobalId(fixed))
  })

  test('tells a GlobalId from what is not one', () => {
    expect(isIfcGlobalId('0000000000000000000001')).toBe(true)
    expect(isIfcGlobalId('4000000000000000000000')).toBe(false)
    expect(isIfcGlobalId('000000000000000000001')).toBe(false)
    expect(isIfcGlobalId('000000000000000000000-')).toBe(false)
    expect(() => expandIfcGlobalId('nope')).toThrow(RangeError)
  })
})
