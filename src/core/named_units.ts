/**
 * ISO 10303-41 named units, read the same way for IFC and STEP.
 *
 * Both formats take their units from Part 41: an SI unit with an optional
 * prefix, or a conversion-based unit (a DEGREE, a FOOT) whose factor is a
 * measure with a unit of its own. The generated classes differ
 * (IfcSIUnit / IfcConversionBasedUnit against si_unit /
 * conversion_based_unit), so each extractor adapts its unit to a
 * {@link NamedUnitView} and the arithmetic lives here once.
 *
 * Why it is shared: each format had half of it. The STEP path read
 * conversion-based length units (feet) and no plane angle unit at all, so
 * its conic trim parameters reached conway-geom, which reads them as
 * degrees, raw: a quarter arc in a radian file came out 1.57 degrees long.
 * The IFC path read the plane angle unit (ifc-121) and left
 * conversion-based length units as a TODO. Both now read both, here.
 * design/new/core-extractor.md §"Shared core modules" lists this beside the
 * other format-neutral pieces.
 */

/* eslint-disable no-magic-numbers */
const SI_PREFIX_FACTORS: Readonly<Record<string, number>> = {
  EXA: 1e18,
  PETA: 1e15,
  TERA: 1e12,
  GIGA: 1e9,
  MEGA: 1e6,
  KILO: 1e3,
  HECTO: 1e2,
  DECA: 1e1,
  DECI: 1e-1,
  CENTI: 1e-2,
  MILLI: 1e-3,
  MICRO: 1e-6,
  NANO: 1e-9,
  PICO: 1e-12,
  FEMTO: 1e-15,
  ATTO: 1e-18,
}
/* eslint-enable no-magic-numbers */

/**
 * A Part 41 named unit, reduced to what its size depends on.
 *
 * - An SI unit: `prefix` is the prefix's enum name (`'MILLI'`), or null
 *   for none. Both formats generate the same si_prefix enum, so
 *   `IfcSIPrefix[value]` and `si_prefix[value]` give these names.
 * - A conversion-based unit: `factor` is the value component of its
 *   conversion factor, and `base` the unit that value is in, itself a view
 *   (undefined when it could not be read: the factor is then taken as
 *   already in SI base units, which is how DEGREE is written in practice).
 */
export type NamedUnitView =
  | { readonly kind: 'si', readonly prefix: string | null }
  | {
      readonly kind: 'conversion',
      readonly factor: number,
      readonly base: NamedUnitView | undefined,
    }

/**
 * @param prefix An si_prefix enum name, or null for none.
 * @return {number | undefined} The prefix's factor, 1 for none, or
 * undefined for a name that is not an SI prefix.
 */
export function siPrefixFactor(prefix: string | null): number | undefined {
  return prefix === null ? 1 : SI_PREFIX_FACTORS[prefix]
}

// Deep enough for any real chain (a FOOT defined via an INCH defined via a
// MILLIMETRE); a cyclic one is a data defect, not a unit.
const MAX_CONVERSION_DEPTH = 8

/**
 * How many SI base units (metres for a length, radians for a plane angle)
 * one of this unit is.
 *
 * @param unit The unit.
 * @param depth Recursion guard; callers leave it out.
 * @return {number | undefined} The size, or undefined when it cannot be
 * read (an unknown prefix, a non-finite or non-positive factor, a cycle).
 */
export function siBaseUnitsPerUnit(unit: NamedUnitView, depth: number = 0): number | undefined {

  if (unit.kind === 'si') {
    return siPrefixFactor(unit.prefix)
  }

  if (!Number.isFinite(unit.factor) || !(unit.factor > 0) || depth >= MAX_CONVERSION_DEPTH) {
    return
  }

  if (unit.base === void 0) {
    return unit.factor
  }

  const base = siBaseUnitsPerUnit(unit.base, depth + 1)

  return base === void 0 ? void 0 : unit.factor * base
}

/**
 * A conic trim parameter in the degrees conway-geom's circle and ellipse
 * samplers read.
 *
 * @param value The parameter, in the model's plane angle unit.
 * @param radiansPerUnit The plane angle unit's size, or undefined when the
 * model declares none: the value is then passed as is, the reading both
 * extractors had before units were read.
 * @return {number} Degrees.
 */
export function conicParameterToDegrees(
    value: number, radiansPerUnit: number | undefined): number {
  // eslint-disable-next-line no-magic-numbers
  return radiansPerUnit === void 0 ? value : (value * radiansPerUnit * 180) / Math.PI
}

/**
 * @param value An angle in the model's plane angle unit.
 * @param radiansPerUnit The unit's size, or undefined when none is declared
 * (the value is then taken as radians).
 * @return {number} Radians.
 */
export function planeAngleToRadians(value: number, radiansPerUnit: number | undefined): number {
  return radiansPerUnit === void 0 ? value : value * radiansPerUnit
}
