/**
 * STEP (ISO 10303-21) value encoder: the inverse of the field decoders, used
 * by the splice writer (`step_splice_writer.ts`) to write the records an edit
 * replaces or appends. Untouched records are never re-encoded; they are copied
 * as their source bytes.
 *
 * JS values are ambiguous where Part 21 is not (an INTEGER and a REAL are both
 * a `number`, a string and an enumeration are both a `string`), so anything
 * but a plain string, a plain number (always a REAL) or a boolean is built
 * with the constructors below.
 */

/** `$`, the unset value of an OPTIONAL attribute. */
export const STEP_NULL = Object.freeze( { stepKind: 'null' } as const )

/** `*`, an attribute a subtype redeclares as DERIVED. */
export const STEP_DERIVED = Object.freeze( { stepKind: 'derived' } as const )

/** `#n`, a reference to another record by its express ID. */
export interface StepReferenceValue {
  readonly stepKind: 'reference'
  readonly expressID: number
}

/** `.NAME.`, an enumeration (and `.T.` / `.F.` / `.U.` logicals). */
export interface StepEnumValue {
  readonly stepKind: 'enum'
  readonly name: string
}

/** An INTEGER, written without a decimal point. */
export interface StepIntegerValue {
  readonly stepKind: 'integer'
  readonly value: number
}

/** A typed value in a SELECT, e.g. `IFCLABEL('x')`. */
export interface StepTypedValue {
  readonly stepKind: 'typed'
  readonly typeName: string
  readonly value: StepValue
}

/**
 * Any value an attribute can hold. A plain `number` is a REAL, a plain
 * `boolean` a BOOLEAN, and an array a list (aggregate).
 */
export type StepValue =
  typeof STEP_NULL |
  typeof STEP_DERIVED |
  StepReferenceValue |
  StepEnumValue |
  StepIntegerValue |
  StepTypedValue |
  string |
  number |
  boolean |
  readonly StepValue[]

/**
 * Thrown when a value has no Part 21 encoding (a non-finite real, a
 * non-integral integer, a malformed enum or type name, a bad reference).
 */
export class StepEncodeError extends Error {
  /**
   * @param message What could not be encoded.
   */
  constructor( message: string ) {
    super( message )
    this.name = 'StepEncodeError'
  }
}

// Part 21 §6.3.5/§6.4: an enumeration or a simple entity/type name is an
// upper-case letter or `_`, then upper-case letters, digits and `_`.
const NAME_PATTERN = /^[A-Z_][A-Z0-9_]*$/

/**
 * Build a reference value.
 *
 * @param expressID The referenced record's express ID.
 * @return {StepReferenceValue} The value.
 */
export function stepRef( expressID: number ): StepReferenceValue {
  return { stepKind: 'reference', expressID }
}

/**
 * Build an enumeration value. Case is normalised to upper case, which is how
 * Part 21 spells enumerations.
 *
 * @param name The enumerator, without dots.
 * @return {StepEnumValue} The value.
 */
export function stepEnum( name: string ): StepEnumValue {
  return { stepKind: 'enum', name: name.toUpperCase() }
}

/**
 * Build an INTEGER value.
 *
 * @param value The integer.
 * @return {StepIntegerValue} The value.
 */
export function stepInteger( value: number ): StepIntegerValue {
  return { stepKind: 'integer', value }
}

/**
 * Build a typed SELECT value, e.g. `stepTyped('IFCLABEL', 'x')`.
 *
 * @param typeName The defined type's name (case is normalised to upper).
 * @param value Its underlying value.
 * @return {StepTypedValue} The value.
 */
export function stepTyped( typeName: string, value: StepValue ): StepTypedValue {
  return { stepKind: 'typed', typeName: typeName.toUpperCase(), value }
}

const PRINTABLE_MIN = 0x20
const PRINTABLE_MAX = 0x7E
const BMP_MAX = 0xFFFF
const HEX_RADIX = 16
const X2_DIGITS = 4
const X4_DIGITS = 8

/**
 * Encode a string as a Part 21 string literal, quotes included.
 *
 * Printable ASCII is written as itself, with `'` doubled and `\` doubled.
 * Everything else (controls, non-ASCII) is written as `\X2\hhhh\X0\` for a
 * BMP code point and `\X4\hhhhhhhh\X0\` above it, one character per
 * directive. Part 21 also allows a run of characters in one directive;
 * one per directive is the form every reader handles, and conway's own
 * read runs only from this change on (`step_string_parser.ts`,
 * `hexParserTil0`).
 *
 * @param value The string.
 * @return {string} The literal.
 */
export function encodeStepString( value: string ): string {

  let result = '\''

  for ( const character of value ) {

    const codePoint = character.codePointAt( 0 ) as number

    if ( codePoint >= PRINTABLE_MIN && codePoint <= PRINTABLE_MAX ) {

      if ( character === '\'' ) {
        result += '\'\''
      } else if ( character === '\\' ) {
        result += '\\\\'
      } else {
        result += character
      }

      continue
    }

    const isBmp = codePoint <= BMP_MAX
    const hex = codePoint.toString( HEX_RADIX ).toUpperCase()
      .padStart( isBmp ? X2_DIGITS : X4_DIGITS, '0' )

    result += `${isBmp ? '\\X2\\' : '\\X4\\'}${hex}\\X0\\`
  }

  return `${result}'`
}

/**
 * Encode a REAL. Part 21 requires the decimal point (`3.`, not `3`) and an
 * upper-case exponent marker. JS's shortest round-trip form is used, so the
 * reader gets back exactly this double.
 *
 * @param value The real.
 * @return {string} The token.
 */
export function encodeStepReal( value: number ): string {

  if ( !Number.isFinite( value ) ) {
    throw new StepEncodeError( `A REAL must be finite, got ${value}` )
  }

  // -0 prints as "0" in JS; keep its sign, it is a distinct double.
  const text = Object.is( value, -0 ) ? '-0' : String( value )
  const exponentAt = text.indexOf( 'e' )
  const mantissa = exponentAt < 0 ? text : text.slice( 0, exponentAt )
  const exponent = exponentAt < 0 ? '' : `E${text.slice( exponentAt + 1 ).replace( '+', '' )}`

  return `${mantissa.includes( '.' ) ? mantissa : `${mantissa}.`}${exponent}`
}

/**
 * Encode any value as its Part 21 token.
 *
 * @param value The value.
 * @return {string} The token.
 * @throws {StepEncodeError} If the value has no encoding.
 */
export function encodeStepValue( value: StepValue ): string {

  if ( typeof value === 'string' ) {
    return encodeStepString( value )
  }

  if ( typeof value === 'number' ) {
    return encodeStepReal( value )
  }

  if ( typeof value === 'boolean' ) {
    return value ? '.T.' : '.F.'
  }

  if ( Array.isArray( value ) ) {
    return `(${( value as readonly StepValue[] ).map( encodeStepValue ).join( ',' )})`
  }

  const tagged = value as Exclude< StepValue, string | number | boolean | readonly StepValue[] >

  switch ( tagged.stepKind ) {

    case 'null':

      return '$'

    case 'derived':

      return '*'

    case 'reference':

      if ( !Number.isSafeInteger( tagged.expressID ) || tagged.expressID <= 0 ) {
        throw new StepEncodeError(
            `A reference needs a positive integer express ID, got ${tagged.expressID}` )
      }

      return `#${tagged.expressID}`

    case 'enum':

      if ( !NAME_PATTERN.test( tagged.name ) ) {
        throw new StepEncodeError( `Not an enumeration name: ${JSON.stringify( tagged.name )}` )
      }

      return `.${tagged.name}.`

    case 'integer':

      if ( !Number.isSafeInteger( tagged.value ) ) {
        throw new StepEncodeError( `An INTEGER must be a safe integer, got ${tagged.value}` )
      }

      return String( tagged.value )

    case 'typed':

      if ( !NAME_PATTERN.test( tagged.typeName ) ) {
        throw new StepEncodeError( `Not a type name: ${JSON.stringify( tagged.typeName )}` )
      }

      return `${tagged.typeName}(${encodeStepValue( tagged.value )})`

    default:

      throw new StepEncodeError( `Unknown value: ${JSON.stringify( value )}` )
  }
}

/**
 * Encode a whole simple record, `#id=NAME(arg,…);`. Complex (multi-entity)
 * records are not written by this encoder.
 *
 * @param expressID The record's express ID.
 * @param typeName The entity name (case is normalised to upper).
 * @param args The attributes, in declaration order.
 * @return {string} The record, without a trailing line break.
 */
export function encodeStepRecord(
    expressID: number,
    typeName: string,
    args: readonly StepValue[] ): string {

  const name = typeName.toUpperCase()

  if ( !NAME_PATTERN.test( name ) ) {
    throw new StepEncodeError( `Not an entity name: ${JSON.stringify( typeName )}` )
  }

  return `${encodeStepValue( stepRef( expressID ) )}=${name}${encodeStepValue( args )};`
}
