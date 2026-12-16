import { describe, expect, test } from '@jest/globals'
import {
  MemoizationCapture,
  REGRESSION_CAPTURE_ENV,
  memoizationCaptureName,
  parseMemoizationCapture,
} from './regression_capture_state'

describe('parseMemoizationCapture (conway#874)', () => {

  test('unset or blank gives the fallback', () => {
    expect(parseMemoizationCapture(void 0, MemoizationCapture.OPTIMAL))
        .toBe(MemoizationCapture.OPTIMAL)
    expect(parseMemoizationCapture('  ', MemoizationCapture.FULL))
        .toBe(MemoizationCapture.FULL)
  })

  test('reads both modes, ignoring case and surrounding space', () => {
    expect(parseMemoizationCapture(' Full ', MemoizationCapture.OPTIMAL))
        .toBe(MemoizationCapture.FULL)
    expect(parseMemoizationCapture('OPTIMAL', MemoizationCapture.FULL))
        .toBe(MemoizationCapture.OPTIMAL)
  })

  test('refuses anything else rather than falling back', () => {
    // A typo that fell back would bless a pass in the mode nobody asked for.
    expect(() => parseMemoizationCapture('ful', MemoizationCapture.OPTIMAL))
        .toThrow(REGRESSION_CAPTURE_ENV)
  })

  test('names round-trip through the parser', () => {
    for (const mode of [MemoizationCapture.OPTIMAL, MemoizationCapture.FULL]) {
      const other = mode === MemoizationCapture.FULL ?
        MemoizationCapture.OPTIMAL : MemoizationCapture.FULL

      expect(parseMemoizationCapture(memoizationCaptureName(mode), other))
          .toBe(mode)
    }
  })
})
