/* eslint-disable no-magic-numbers */
import { describe, expect, test } from '@jest/globals'

import {
  STEP_DERIVED,
  STEP_NULL,
  StepEncodeError,
  encodeStepReal,
  encodeStepRecord,
  encodeStepString,
  encodeStepValue,
  stepEnum,
  stepInteger,
  stepRef,
  stepTyped,
} from './step_value_encoder'


describe('encodeStepString', () => {

  test('writes printable ASCII as itself, doubling quotes and backslashes', () => {
    expect(encodeStepString('Wall 1')).toBe('\'Wall 1\'')
    expect(encodeStepString('O\'Brien')).toBe('\'O\'\'Brien\'')
    expect(encodeStepString('a\\b')).toBe('\'a\\\\b\'')
    expect(encodeStepString('')).toBe('\'\'')
  })

  test('writes one \\X2\\ directive per BMP character outside printable ASCII', () => {
    expect(encodeStepString('Café')).toBe('\'Caf\\X2\\00E9\\X0\\\'')
    expect(encodeStepString('Ø€')).toBe('\'\\X2\\00D8\\X0\\\\X2\\20AC\\X0\\\'')
    expect(encodeStepString('a\nb')).toBe('\'a\\X2\\000A\\X0\\b\'')
  })

  test('writes a character above the BMP as one \\X4\\ directive, not two surrogates', () => {
    expect(encodeStepString('😀')).toBe('\'\\X4\\0001F600\\X0\\\'')
  })
})


describe('encodeStepReal', () => {

  test('always writes a decimal point', () => {
    expect(encodeStepReal(3)).toBe('3.')
    expect(encodeStepReal(0)).toBe('0.')
    expect(encodeStepReal(-12)).toBe('-12.')
    expect(encodeStepReal(0.5)).toBe('0.5')
  })

  test('keeps the sign of -0', () => {
    expect(encodeStepReal(-0)).toBe('-0.')
  })

  test('writes an exponent with E and no plus sign, and a point in the mantissa', () => {
    expect(encodeStepReal(1e-7)).toBe('1.E-7')
    expect(encodeStepReal(1.5e21)).toBe('1.5E21')
    expect(encodeStepReal(-2.5e-7)).toBe('-2.5E-7')
  })

  test('writes the shortest text that reads back as the same double', () => {
    for (const value of [0.1, 1 / 3, Math.PI, 123456.789, 5e-324, Number.MAX_VALUE]) {
      expect(Number.parseFloat(encodeStepReal(value))).toBe(value)
    }
  })

  test('refuses NaN and infinities', () => {
    expect(() => encodeStepReal(NaN)).toThrow(StepEncodeError)
    expect(() => encodeStepReal(Infinity)).toThrow(StepEncodeError)
  })
})


describe('encodeStepValue', () => {

  test('encodes every kind', () => {
    expect(encodeStepValue(STEP_NULL)).toBe('$')
    expect(encodeStepValue(STEP_DERIVED)).toBe('*')
    expect(encodeStepValue(stepRef(42))).toBe('#42')
    expect(encodeStepValue(stepEnum('notdefined'))).toBe('.NOTDEFINED.')
    expect(encodeStepValue(stepInteger(7))).toBe('7')
    expect(encodeStepValue(true)).toBe('.T.')
    expect(encodeStepValue(false)).toBe('.F.')
    expect(encodeStepValue(stepTyped('IfcLabel', 'x'))).toBe('IFCLABEL(\'x\')')
    expect(encodeStepValue(stepTyped('IFCLENGTHMEASURE', 2))).toBe('IFCLENGTHMEASURE(2.)')
  })

  test('encodes nested lists', () => {
    expect(encodeStepValue([])).toBe('()')
    expect(encodeStepValue([stepRef(1), stepRef(2)])).toBe('(#1,#2)')
    expect(encodeStepValue([[0, 1], [2.5, stepInteger(3)]])).toBe('((0.,1.),(2.5,3))')
  })

  test('refuses what has no Part 21 spelling', () => {
    expect(() => encodeStepValue(stepRef(0))).toThrow(StepEncodeError)
    expect(() => encodeStepValue(stepRef(1.5))).toThrow(StepEncodeError)
    expect(() => encodeStepValue(stepInteger(1.5))).toThrow(StepEncodeError)
    expect(() => encodeStepValue(stepEnum('A.B'))).toThrow(StepEncodeError)
    expect(() => encodeStepValue(stepTyped('IFC LABEL', 'x'))).toThrow(StepEncodeError)
    expect(() => encodeStepValue([NaN])).toThrow(StepEncodeError)
  })
})


describe('encodeStepRecord', () => {

  test('writes #id=NAME(args);', () => {
    expect(encodeStepRecord(12, 'IfcPropertySingleValue',
        ['Width', STEP_NULL, stepTyped('IFCLENGTHMEASURE', 0.25), STEP_NULL]))
        .toBe('#12=IFCPROPERTYSINGLEVALUE(\'Width\',$,IFCLENGTHMEASURE(0.25),$);')
  })

  test('refuses a name that is not an entity name', () => {
    expect(() => encodeStepRecord(1, 'IFC-WALL', [])).toThrow(StepEncodeError)
  })
})
