/* eslint-disable no-magic-numbers */
import { describe, expect, test } from '@jest/globals'

import {
  conicParameterToDegrees,
  planeAngleToRadians,
  siBaseUnitsPerUnit,
  siPrefixFactor,
} from './named_units'


describe('named units', () => {

  test('SI prefixes', () => {
    expect(siPrefixFactor(null)).toBe(1)
    expect(siPrefixFactor('MILLI')).toBe(1e-3)
    expect(siPrefixFactor('KILO')).toBe(1e3)
    expect(siPrefixFactor('BOGUS')).toBeUndefined()
  })

  test('a millimetre and a foot in metres', () => {
    expect(siBaseUnitsPerUnit({ kind: 'si', prefix: 'MILLI' })).toBe(1e-3)
    expect(siBaseUnitsPerUnit({
      kind: 'conversion', factor: 0.3048, base: { kind: 'si', prefix: null },
    })).toBeCloseTo(0.3048, 12)
  })

  test('a foot written as 304.8 millimetres', () => {
    expect(siBaseUnitsPerUnit({
      kind: 'conversion', factor: 304.8, base: { kind: 'si', prefix: 'MILLI' },
    })).toBeCloseTo(0.3048, 12)
  })

  test('a degree, with and without a readable base', () => {
    const degree = Math.PI / 180
    expect(siBaseUnitsPerUnit({
      kind: 'conversion', factor: degree, base: { kind: 'si', prefix: null },
    })).toBeCloseTo(degree, 15)
    expect(siBaseUnitsPerUnit({ kind: 'conversion', factor: degree, base: void 0 }))
        .toBeCloseTo(degree, 15)
  })

  test('unreadable factors give no size', () => {
    expect(siBaseUnitsPerUnit({ kind: 'conversion', factor: 0, base: void 0 })).toBeUndefined()
    expect(siBaseUnitsPerUnit({ kind: 'conversion', factor: NaN, base: void 0 })).toBeUndefined()
    expect(siBaseUnitsPerUnit({
      kind: 'conversion', factor: 2, base: { kind: 'si', prefix: 'BOGUS' },
    })).toBeUndefined()
  })

  test('conic trims become degrees; no unit keeps the legacy reading', () => {
    expect(conicParameterToDegrees(Math.PI / 2, 1)).toBeCloseTo(90, 12)
    expect(conicParameterToDegrees(90, Math.PI / 180)).toBeCloseTo(90, 12)
    expect(conicParameterToDegrees(1.5, void 0)).toBe(1.5)
    expect(planeAngleToRadians(90, Math.PI / 180)).toBeCloseTo(Math.PI / 2, 12)
    expect(planeAngleToRadians(2, void 0)).toBe(2)
  })
})
