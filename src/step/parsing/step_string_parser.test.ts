import {describe, expect, test} from '@jest/globals'
import StepStringParser from './step_string_parser'


const parserInstance = StepStringParser.Instance


/**
 * Test that a STEP string parses as a correct value.
 *
 * @return {boolean} True if the test passes.
 */
function testParseCorrectValue() {
  const data = new TextEncoder().encode( '\'Test String\'' )

  const result = parserInstance.match( data, 0, data.length )

  return result === data.length
}


/**
 * Test that a STEP string escape sequence parses correctly.
 *
 * @return {boolean} True if the test passes.
 */
function testParseEscape() {
  const data = new TextEncoder().encode( '\'Test Escape \'\' \\S\\\' \\X\\ \\ \'' )

  const result = parserInstance.match( data, 0, data.length )

  return result === data.length
}


/**
 * Test that a STEP string with a missing discriminator fails  to parse correctly.
 *
 * @return {boolean} True if the test passes.
 */
function testParseMissingDiscriminator() {
  const data = new TextEncoder().encode( 'Test String\'' )

  const result = parserInstance.match( data, 0, data.length )

  return result === void 0
}


/**
 * Test that a STEP string with a missing terminator fails  to parse correctly.
 *
 * @return {boolean} True if the test passes.
 */
function testParseMissingTerminator() {
  const data = new TextEncoder().encode( '\'Test String' )

  const result = parserInstance.match( data, 0, data.length )

  return result === void 0
}

/**
 * Test that a STEP string with a bunch of escapes parses correctly.
 *
 * @return {boolean} True if the test passes.
 */
function extractCorrectValue() {
  const data = new TextEncoder().encode( '\'Test String\\X2\\1E53\\X0\\\'' )

  const result = parserInstance.extract( data, 0, data.length )

  return result === 'Test Stringṓ'
}

describe( 'Step String Parsing Test', () => {
  test( 'testParseCorrectValue()', () => {

    expect( testParseCorrectValue() ).toBe( true )

  } )
  test( 'testParseEscape()', () => {

    expect( testParseEscape() ).toBe( true )

  } )
  test( 'testParseMissingDiscriminator()', () => {

    expect( testParseMissingDiscriminator() ).toBe( true )

  } )
  test( 'testParseMissingTerminator()', () => {

    expect( testParseMissingTerminator() ).toBe( true )

  } )
  test( 'extractCorrectValue()', () => {

    expect( extractCorrectValue() ).toBe( true )

  } )
})


describe( 'StepStringParser#extract escapes', () => {

  const extract = ( text: string ) => {
    const data = new TextEncoder().encode( text )
    return parserInstance.extract( data, 0, data.length )
  }

  test( 'a doubled quote keeps the text before it', () => {
    expect( extract( '\'O\'\'Brien\'' ) ).toBe( 'O\'Brien' )
    expect( extract( '\'a\'\'\'\'b\'' ) ).toBe( 'a\'\'b' )
    expect( extract( '\'\'\'\'' ) ).toBe( '\'' )
  } )

  test( 'a doubled backslash keeps the text before it', () => {
    expect( extract( '\'C:\\\\models\\\\a.ifc\'' ) ).toBe( 'C:\\models\\a.ifc' )
  } )

  test( 'a \\X2\\ run holds as many characters as it has 4-digit groups', () => {
    expect( extract( '\'K\\X2\\00F6006C006E\\X0\\ Dom\'' ) ).toBe( 'Köln Dom' )
    expect( extract( '\'\\X2\\00E9\\X0\\\\X2\\00E8\\X0\\\'' ) ).toBe( 'éè' )
  } )

  test( 'a surrogate pair in one \\X2\\ run, and \\X4\\, read as one character', () => {
    expect( extract( '\'\\X2\\D83DDE00\\X0\\\'' ) ).toBe( '😀' )
    expect( extract( '\'\\X4\\0001F6000001F601\\X0\\\'' ) ).toBe( '😀😁' )
  } )

  test( 'a run cut short of a whole character is not decoded', () => {
    expect( extract( '\'\\X2\\00E\\X0\\\'' ) ).toBe( '<invalid unicode>' )
    expect( extract( '\'\\X2\\\\X0\\\'' ) ).toBe( '<invalid unicode>' )
  } )
} )
