import { EntityDescription } from '../../core/entity_description'
import {
  EntityFieldDescription,
  FieldDescriptionKind,
} from '../../core/entity_field_description'
import { StepArgumentText, StepEditOverlay } from './step_edit_overlay'
import { AnyStepModel, recordSpan, StepSpliceError } from './step_splice_writer'
import { splitStepArguments } from './step_record_arguments'
import { StepValue, encodeStepValue } from './step_value_encoder'

/**
 * Set named attributes of a source record, through the overlay.
 *
 * Only the attributes named are re-encoded; every other argument is carried
 * over as its own source bytes, so an edit of `Name` leaves a long list or a
 * value the encoder would spell differently exactly as it was. Setting
 * attributes on a record the overlay already replaced edits that
 * replacement.
 *
 * The values are checked against the schema's reflection only as far as
 * the reflection goes: the attribute must exist and not be DERIVED, `$` is
 * refused for a required attribute, and a value's kind must fit the
 * attribute's (a string for a STRING, a reference for an entity, …). A
 * SELECT takes any value; choosing the right typed value is the caller's.
 *
 * @param model The source model.
 * @param overlay The overlay to record the edit in.
 * @param expressID The record.
 * @param values Attribute name (as the schema spells it, e.g. `Name`) → value.
 * @return {Promise<void>}
 * @throws {StepSpliceError} If the record or an attribute cannot be set.
 */
export async function setStepAttributes(
    model: AnyStepModel,
    overlay: StepEditOverlay,
    expressID: number,
    values: Readonly< Record< string, StepValue > > ): Promise< void > {

  if ( overlay.removed.has( expressID ) ) {
    throw new StepSpliceError( `#${expressID} was removed` )
  }

  const localID = model.resolveExpressID( expressID )
  const typeID = localID === void 0 ? void 0 : model.typeIDOf( localID )

  if ( typeID === void 0 ) {
    throw new StepSpliceError( `#${expressID} is not a record in this model` )
  }

  const args: StepArgumentText[] = overlay.replaced.get( expressID )?.slice() ??
    splitStepArguments( await recordBody( model, expressID ) )
  const fields = reflectedFields( model, typeID, args.length )

  for ( const [name, value] of Object.entries( values ) ) {

    const field = fields.get( name )

    // An inverse attribute, or one past the record's arguments, is not in
    // `fields` (see reflectedFields).
    if ( field === void 0 || field.offset === void 0 || field.derived ) {
      throw new StepSpliceError( `#${expressID} has no attribute ${name} that can be set` )
    }

    const problem = kindMismatch( field.kind, field.rank, field.optional, value )

    if ( problem !== void 0 ) {
      throw new StepSpliceError( `#${expressID}.${name}: ${problem}` )
    }

    args[ field.offset ] = encodeStepValue( value )
  }

  overlay.replaceArguments( expressID, args )
}

/**
 * An entity type's EXPLICIT attributes, its supertypes' included, from the
 * schema's reflection (the same walk as `StepEntityBase#fields`, without
 * materialising the entity, which a windowed model would page in).
 *
 * The generated reflection lists INVERSE attributes as positional fields
 * too, with nothing that marks them (`ifc4x3_decode_compat_derive.ts` says
 * the same): IFC4 IfcProperty.PartOfPset carries `offset: 2`, the offset of
 * IfcPropertySingleValue.NominalValue. What does tell them apart is how the
 * generator numbers them: each type's own explicit attributes start where
 * its supertype's explicit ones end, and its own inverses follow, so they
 * reach into the offsets its subtypes' explicit attributes take. Walking up
 * from the record's type, an attribute is explicit only when its offset is
 * below every offset already taken lower down, the record's own argument
 * count bounding the type's own.
 *
 * @param model The model.
 * @param typeID The entity type.
 * @param arity The record's argument count.
 * @return {Map} Attribute name → description.
 */
export function reflectedFields(
    model: AnyStepModel,
    typeID: number,
    arity: number ): Map< string, EntityFieldDescription< number > > {

  const fields = new Map< string, EntityFieldDescription< number > >()
  let current: number | undefined = typeID
  let limit = arity

  while ( current !== void 0 ) {

    const description: EntityDescription< number > = model.schema.reflection[ current ]
    let levelStart = limit

    for ( const [name, field] of Object.entries( description.fields ) ) {

      const offset = ( field as EntityFieldDescription< number > ).offset

      if ( offset === void 0 ) {
        // A DERIVED redeclaration has no position of its own (IfcSIUnit
        // .Dimensions), but it still hides the supertype's attribute it
        // redeclares, which does have one.
        if ( ( field as EntityFieldDescription< number > ).derived && !fields.has( name ) ) {
          fields.set( name, field as EntityFieldDescription< number > )
        }

        continue
      }

      if ( offset >= limit ) {
        continue
      }

      levelStart = Math.min( levelStart, offset )

      // A subtype's redeclaration (e.g. one made DERIVED) wins over its
      // supertype's, as in `StepEntityBase#fields`.
      if ( !fields.has( name ) ) {
        fields.set( name, field as EntityFieldDescription< number > )
      }
    }

    limit = levelStart
    current = description.superType
  }

  return fields
}

/**
 * Read a record's indexed span: its arguments through `);`.
 *
 * @param model The model.
 * @param expressID The record.
 * @return {Promise<Uint8Array>} The span's bytes.
 */
export async function recordBody(
    model: AnyStepModel,
    expressID: number ): Promise< Uint8Array > {

  const span = await recordSpan( model, expressID )

  return model.readSourceSpan( span.address, span.end - span.address )
}

/**
 * Why a value does not fit an attribute, if it doesn't.
 *
 * @param kind The attribute's kind.
 * @param rank Its aggregate rank, if a list.
 * @param optional Whether it may be `$`.
 * @param value The value.
 * @return {string | undefined} The reason, or undefined if it fits.
 */
function kindMismatch(
    kind: FieldDescriptionKind,
    rank: number | undefined,
    optional: boolean,
    value: StepValue ): string | undefined {

  if ( typeof value === 'object' && !Array.isArray( value ) &&
       ( value as { stepKind: string } ).stepKind === 'null' ) {
    return optional ? void 0 : 'a required attribute cannot be $'
  }

  if ( rank !== void 0 && rank > 0 ) {
    return Array.isArray( value ) ? void 0 : 'a list attribute needs a list'
  }

  if ( Array.isArray( value ) ) {
    return 'a single-valued attribute cannot take a list'
  }

  const valueKind = typeof value === 'object' ?
    ( value as { stepKind: string } ).stepKind : typeof value

  switch ( kind ) {

    case FieldDescriptionKind.STRING:

      return valueKind === 'string' ? void 0 : 'needs a string'

    case FieldDescriptionKind.NUMBER:

      return valueKind === 'number' || valueKind === 'integer' ? void 0 : 'needs a number'

    case FieldDescriptionKind.BOOLEAN:

      return valueKind === 'boolean' || valueKind === 'enum' ? void 0 : 'needs a boolean or logical'

    case FieldDescriptionKind.ENUM:

      return valueKind === 'enum' ? void 0 : 'needs an enumeration'

    case FieldDescriptionKind.STEP_REFERENCE:

      return valueKind === 'reference' ? void 0 : 'needs a reference'

    default:

      // SELECT and BINARY_DATA: the reflection does not say enough to check.
      return void 0
  }
}
