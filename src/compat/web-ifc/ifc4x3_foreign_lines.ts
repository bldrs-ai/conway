import { Ifc4x3ForeignLayout } from '../../ifc/ifc4x3_decode_compat_derive'
import DECODE_COMPAT from '../../ifc/ifc4x3_ifc4_compat_gen/decode_compat.gen'
import EntityTypesIfc4x3 from '../../ifc/ifc4x3_gen/entity_types_ifc4x3.gen'


/**
 * The web-ifc compat API's view of FOREIGN records: the IFC4X3-only
 * alignment family an eligible IFC4X3 file carries on the IFC4-compatible
 * route (ifc4x3_ifc4_compat.ts, IFC4X3_FOREIGN_KEYWORDS). They sit in the
 * IFC4 index with no IFC4 type, so the IFC4 line lists, which walk IFC4
 * types, never reach them, and `shimIfcEntityReverseMap` has no code for
 * them. This module gives them web-ifc's type codes and ADD2 attribute
 * names, both from the generated table (DECODE_COMPAT.foreignLayouts),
 * which ifc4x3_decode_compat_derive.test.ts keeps equal to the EXPRESS.
 *
 * Why not ifc2x4_helper's converters: web-ifc's IFC4 helper carries a few
 * of these keywords (IFCALIGNMENT, IFCLINEARPLACEMENT, IFCREFERENT, …) with
 * pre-ADD2 layouts. Its IfcAlignment has an `Axis` at index 7, where ADD2
 * has PredefinedType, so a positional `FromTape` would misname fields. A
 * foreign line is therefore built from the ADD2 layout here, the way
 * web-ifc's own IFC4X3 `FromTape` would build it.
 */


/** A foreign record's layout, with its keyword. */
export interface ForeignLineLayout extends Ifc4x3ForeignLayout {
  keyword: string
}


const BY_TYPE = new Map< EntityTypesIfc4x3, ForeignLineLayout >()
const BY_CODE = new Map< number, EntityTypesIfc4x3 >()

for ( const [ keyword, layout ] of Object.entries( DECODE_COMPAT.foreignLayouts ) ) {

  const type = EntityTypesIfc4x3[ keyword as keyof typeof EntityTypesIfc4x3 ]

  if ( type === void 0 ) {
    throw new Error( `Foreign keyword ${keyword} is not an IFC4X3 type` )
  }

  BY_TYPE.set( type, { keyword, ...layout } )
  BY_CODE.set( layout.typeCode, type )
}


/**
 * @param type A foreign record's IFC4X3 type.
 * @return {ForeignLineLayout | undefined} Its layout, if it is a foreign keyword.
 */
export function foreignLineLayout( type: EntityTypesIfc4x3 ): ForeignLineLayout | undefined {
  return BY_TYPE.get( type )
}


/**
 * @param typeCode A web-ifc type code.
 * @return {EntityTypesIfc4x3 | undefined} The foreign IFC4X3 type it names,
 * if any.
 */
export function foreignTypeOfCode( typeCode: number ): EntityTypesIfc4x3 | undefined {
  return BY_CODE.get( typeCode )
}


/**
 * @param typeCode A web-ifc type code.
 * @return {string | undefined} The foreign keyword it names, if any (for
 * `getIfcType`, whose web-ifc 0.0.35 map lacks most ADD2 keywords).
 */
export function foreignTypeName( typeCode: number ): string | undefined {

  const type = BY_CODE.get( typeCode )

  return type !== void 0 ? BY_TYPE.get( type )!.keyword : void 0
}


/**
 * A foreign record as `getLine` returns a line: `expressID`, `type`, then
 * each raw argument under its ADD2 attribute name, as web-ifc's IFC4X3
 * `FromTape` builds it. Arguments past the layout (a malformed record) are
 * dropped; a missing one reads as `null`, as `$` does.
 *
 * @param expressID The record's express ID.
 * @param layout Its layout.
 * @param args Its raw (tape) arguments.
 * @return {object} The line.
 */
export function foreignLine(
    expressID: number,
    layout: ForeignLineLayout,
    args: readonly unknown[] ): Record< string, unknown > {

  const line: Record< string, unknown > = { expressID, type: layout.typeCode }

  layout.attributes.forEach( ( name, where ) => {
    line[ name ] = args[ where ] ?? null
  } )

  return line
}
