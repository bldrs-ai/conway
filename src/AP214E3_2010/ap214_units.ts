import { NamedUnitView, siBaseUnitsPerUnit } from '../core/named_units'
import {
  conversion_based_unit,
  global_unit_assigned_context,
  length_unit,
  plane_angle_unit,
  representation,
  si_prefix,
  si_unit,
} from './AP214E3_2010_gen'


/**
 * AP214 named units as core/named_units.ts reads them, for every reader of
 * an AP214 model: the geometry extraction scales by them, and the
 * occurrence editor (ap214_occurrence_edit.ts) refuses what they would
 * scale. One reading, so the two cannot disagree about a file's units.
 */


/**
 * A Part 41 named unit as core/named_units.ts reads it (the IFC path
 * adapts IfcSIUnit / IfcConversionBasedUnit to the same view).
 *
 * @param unit The unit (a length or plane angle unit, simple or complex).
 * @param quantity The unit class a conversion's base is looked up as.
 * @param depth Recursion guard for conversion chains.
 * @return {NamedUnitView | undefined} The view, or undefined for a unit
 * that is neither SI nor conversion based.
 */
export function ap214NamedUnitView(
    unit: length_unit | plane_angle_unit,
    quantity: typeof length_unit | typeof plane_angle_unit,
    depth: number = 0 ): NamedUnitView | undefined {

  const conversion = unit.findVariant( conversion_based_unit )

  if ( conversion !== void 0 ) {

    const factor =
      ( conversion.conversion_factor.value_component as unknown as { Value: unknown } ).Value
    const base = conversion.conversion_factor.unit_component.findVariant( quantity ) as
      length_unit | plane_angle_unit | undefined
    const maxDepth = 8

    return {
      kind: 'conversion',
      factor: typeof factor === 'number' ? factor : NaN,
      base: base !== void 0 && depth < maxDepth ?
        ap214NamedUnitView( base, quantity, depth + 1 ) : void 0,
    }
  }

  const si = unit.findVariant( si_unit )

  if ( si === void 0 ) {
    return
  }

  const prefix = si.prefix

  return { kind: 'si', prefix: prefix === null || prefix === void 0 ? null : si_prefix[ prefix ] }
}


/**
 * The length unit a representation's context assigns, as the geometry
 * extraction's `doTransforms` finds it.
 *
 * @param shape The representation.
 * @return {length_unit | undefined} Its context's length unit, if it
 * assigns one.
 */
export function ap214RepresentationLengthUnit( shape: representation ): length_unit | undefined {

  return shape.context_of_items.findVariant( global_unit_assigned_context )?.units?.
    find( ( unit ) => unit.findVariant( length_unit ) )?.findVariant( length_unit ) as
      length_unit | undefined
}


/**
 * @param unit A length unit.
 * @return {number | undefined} Metres per unit, or undefined when it is
 * neither SI nor conversion based.
 */
export function ap214MetresPerUnit( unit: length_unit ): number | undefined {

  const view = ap214NamedUnitView( unit, length_unit )

  return view === void 0 ? void 0 : siBaseUnitsPerUnit( view )
}
