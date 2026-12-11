import { StepArgumentText } from './step_edit_overlay'
import {
  Layout,
  StepEditRecords,
  field,
  isNullArgument,
  numbersOf,
  recordArguments,
  referenceOf,
} from './step_edit_records'
import { StepSpliceError } from './step_splice_writer'
import { encodeStepValue, stepRef } from './step_value_encoder'


/**
 * Axis placements as both IFC and AP214 write them, for the editors built
 * on the splice writer.
 *
 * Both schemas take the entity from ISO 10303-42: IFC's
 * IfcAxis2Placement3D is AP214's axis2_placement_3d with the name dropped,
 * IfcFirstProjAxis is Part 42's first_proj_axis, and the cartesian points
 * and directions under them are the same records. So the meaning of a
 * placement, and of an edit to one, is shared: how the axes are built from
 * the stored values, what a default reference direction is, what a rigid
 * move is. What differs is data: the type IDs, the entity names, and where
 * the attributes sit in a record ({@link AxisPlacementSchema}).
 *
 * The placement *structure* above an axis placement is not shared and is
 * not here: IFC places a product through an IfcLocalPlacement chain
 * (`ifc/ifc_placement_edit.ts`), AP214 places a part's occurrence through
 * an item_defined_transformation between two axis placements. Share
 * `design/new/create-engine.md` §B2 lays out how the two meet.
 */


/** A 3-vector. */
export type Vector3 = readonly [ number, number, number ]

/** A 4×4 rigid transform, column-major, like three's `Matrix4#elements`. */
export type Matrix4 = readonly number[]

/**
 * An axis placement's values: a 3D one relative to whatever it is placed
 * relative to, in the model's length unit.
 */
export interface AxisPlacementValues {
  /** The origin. */
  readonly location: Vector3
  /** Local +Z; (0,0,1) when left out. */
  readonly axis?: Vector3
  /**
   * Local +X, made normal to `axis`; Part 42's first_proj_axis default when
   * left out ((1,0,0), or (0,1,0) when `axis` is +X).
   */
  readonly refDirection?: Vector3
}

/**
 * Where one schema keeps its axis placements: the types an editor reads,
 * the names it writes, and each record's layout by attribute name.
 *
 * Attribute names are fixed here, whatever the schema calls them:
 * `Location`, `Axis`, `RefDirection` on the axis placements, `Coordinates`
 * on a point and `DirectionRatios` on a direction. A schema without a 2D
 * axis placement leaves `axis2D` out, and nothing under it is written 2D.
 */
export interface AxisPlacementSchema {
  readonly types: {
    readonly axis3D: number
    readonly axis2D?: number
    readonly point: number
    readonly direction: number
  }
  readonly typeNames: {
    readonly axis3D: string
    readonly axis2D?: string
    readonly point: string
    readonly direction: string
  }
  readonly layouts: {
    readonly axis3D: Layout
    readonly axis2D?: Layout
    readonly point: Layout
    readonly direction: Layout
  }
}

/**
 * The records of an axis placement an editor appended: the placement and
 * the point and directions only it uses, so they may be rewritten in place.
 * 2D when `z` is absent.
 */
export interface AxisPlacementRecords {
  readonly axis: number
  readonly point: number
  readonly z?: number
  readonly x: number
}

export const IDENTITY_MATRIX: Matrix4 = [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ]

/** How far from rigid a delta may be: float noise from a caller's math. */
export const RIGID_TOLERANCE = 1e-6

/** A 4×4 transform's element count. */
const MATRIX_SIZE = 16

/** Below this a direction component is written as 0, not float noise. */
const DIRECTION_NOISE = 1e-12


/**
 * Every record type an axis placement edit may append, by entity name, for
 * {@link StepEditRecords}'s `appendedTypes`.
 *
 * @param schema The schema.
 * @return {Array} Entity name → type ID pairs.
 */
export function axisPlacementAppendedTypes(
    schema: AxisPlacementSchema ): Array< [ string, number ] > {

  const pairs: Array< [ string, number ] > = [
    [ schema.typeNames.axis3D, schema.types.axis3D ],
    [ schema.typeNames.point, schema.types.point ],
    [ schema.typeNames.direction, schema.types.direction ],
  ]

  if ( schema.typeNames.axis2D !== void 0 && schema.types.axis2D !== void 0 ) {
    pairs.push( [ schema.typeNames.axis2D, schema.types.axis2D ] )
  }

  return pairs
}

/**
 * Is a record a 2D axis placement?
 *
 * @param records The records.
 * @param schema The schema.
 * @param expressID The record.
 * @return {boolean} True if it is the schema's 2D axis placement.
 */
export function isAxisPlacement2D(
    records: StepEditRecords,
    schema: AxisPlacementSchema,
    expressID: number ): boolean {

  return schema.types.axis2D !== void 0 && records.typeOf( expressID ) === schema.types.axis2D
}

/**
 * An axis placement record as a transform: 3D, or 2D in its XY plane.
 *
 * @param records The records, as the overlay has them.
 * @param schema The schema.
 * @param axisID The axis placement.
 * @return {Promise<Matrix4>} The transform.
 * @throws {StepSpliceError} If it is not an axis placement, or one of its
 * values is not a point or direction.
 */
export async function readAxisPlacement(
    records: StepEditRecords,
    schema: AxisPlacementSchema,
    axisID: number ): Promise< Matrix4 > {

  const type = records.typeOf( axisID )
  const args = await records.argumentsOf( axisID )
  const vector = ( arg: StepArgumentText | undefined, vectorType: number ) =>
    readVector( records, schema, arg, vectorType, axisID )

  if ( type === schema.types.axis3D ) {

    const layout = schema.layouts.axis3D

    return axisPlacementMatrix(
        await vector( args[ field( layout, 'Location' ) ], schema.types.point ),
        await vector( args[ field( layout, 'Axis' ) ], schema.types.direction ),
        await vector( args[ field( layout, 'RefDirection' ) ], schema.types.direction ),
        axisID )
  }

  if ( schema.layouts.axis2D !== void 0 && isAxisPlacement2D( records, schema, axisID ) ) {

    const layout = schema.layouts.axis2D

    return axisPlacementMatrix(
        await vector( args[ field( layout, 'Location' ) ], schema.types.point ),
        void 0,
        await vector( args[ field( layout, 'RefDirection' ) ], schema.types.direction ),
        axisID )
  }

  throw new StepSpliceError( `#${axisID} is not an axis placement` )
}

/**
 * The coordinates or ratios of a point or direction an argument references,
 * padded to 3D; undefined for `$`.
 *
 * @param records The records.
 * @param schema The schema.
 * @param arg The argument.
 * @param type The type it must be (the schema's point or direction).
 * @param holder The record holding it, for messages.
 * @return {Promise<Vector3 | undefined>} The vector.
 */
async function readVector(
    records: StepEditRecords,
    schema: AxisPlacementSchema,
    arg: StepArgumentText | undefined,
    type: number,
    holder: number ): Promise< Vector3 | undefined > {

  if ( isNullArgument( arg ) ) {
    return
  }

  const id = referenceOf( arg )

  if ( id === void 0 || records.typeOf( id ) !== type ) {
    throw new StepSpliceError( `#${holder} references something that is not a point or direction` )
  }

  const offset = type === schema.types.point ?
    field( schema.layouts.point, 'Coordinates' ) :
    field( schema.layouts.direction, 'DirectionRatios' )
  const values = numbersOf( ( await records.argumentsOf( id ) )[ offset ] )

  if ( values === void 0 || values.length < 2 || values.length > 3 ) {
    throw new StepSpliceError( `#${id} is not a 2D or 3D list of numbers` )
  }

  return [ values[ 0 ], values[ 1 ], values[ 2 ] ?? 0 ]
}

/**
 * The values a transform is written as: location, and the X and Z
 * directions (Z left out for a 2D placement, which keeps X and Y's first
 * two components).
 *
 * @param local The transform.
 * @param planar True to write it 2D.
 * @return {object} The encoded values.
 */
function encodedValues( local: Matrix4, planar: boolean ):
  { location: string, x: string, z?: string } {

  const xRatios = writtenDirection( local, 0 )

  return {
    location: encodeStepValue( planar ?
      [ local[ 12 ], local[ 13 ] ] : [ local[ 12 ], local[ 13 ], local[ 14 ] ] ),
    x: encodeStepValue( planar ? xRatios.slice( 0, 2 ) : xRatios ),
    z: planar ? void 0 : encodeStepValue( writtenDirection( local, 8 ) ),
  }
}

/**
 * Append a new axis placement, and the point and directions it uses, for a
 * transform. Nothing is shared with another record, so an editor may
 * rewrite them in place later ({@link rewriteAxisPlacement}).
 *
 * @param records The records.
 * @param schema The schema.
 * @param local The transform; rigid, and in the XY plane when `planar`.
 * @param planar True to write a 2D axis placement.
 * @return {AxisPlacementRecords} What was appended.
 * @throws {StepSpliceError} If `planar` and the schema has no 2D placement.
 */
export function appendAxisPlacement(
    records: StepEditRecords,
    schema: AxisPlacementSchema,
    local: Matrix4,
    planar: boolean ): AxisPlacementRecords {

  const { layouts, typeNames } = schema

  if ( planar && ( layouts.axis2D === void 0 || typeNames.axis2D === void 0 ) ) {
    throw new StepSpliceError( 'This schema has no 2D axis placement' )
  }

  const values = encodedValues( local, planar )
  const point = records.append( typeNames.point,
      recordArguments( layouts.point, { Coordinates: values.location } ) )
  const z = values.z === void 0 ? void 0 : records.append( typeNames.direction,
      recordArguments( layouts.direction, { DirectionRatios: values.z } ) )
  const x = records.append( typeNames.direction,
      recordArguments( layouts.direction, { DirectionRatios: values.x } ) )
  const reference = ( id: number ) => encodeStepValue( stepRef( id ) )
  const axis = z === void 0 ?
    records.append( typeNames.axis2D!, recordArguments( layouts.axis2D!, {
      Location: reference( point ),
      RefDirection: reference( x ),
    } ) ) :
    records.append( typeNames.axis3D, recordArguments( layouts.axis3D, {
      Location: reference( point ),
      Axis: reference( z ),
      RefDirection: reference( x ),
    } ) )

  return { axis, point, z, x }
}

/**
 * Rewrite an appended axis placement's point and directions in place for a
 * new transform of the same dimension.
 *
 * @param records The records.
 * @param schema The schema.
 * @param appended The records {@link appendAxisPlacement} made.
 * @param local The transform; in the XY plane when they are 2D.
 */
export function rewriteAxisPlacement(
    records: StepEditRecords,
    schema: AxisPlacementSchema,
    appended: AxisPlacementRecords,
    local: Matrix4 ): void {

  const values = encodedValues( local, appended.z === void 0 )

  records.write( appended.point,
      recordArguments( schema.layouts.point, { Coordinates: values.location } ) )
  records.write( appended.x,
      recordArguments( schema.layouts.direction, { DirectionRatios: values.x } ) )

  if ( appended.z !== void 0 && values.z !== void 0 ) {
    records.write( appended.z,
        recordArguments( schema.layouts.direction, { DirectionRatios: values.z } ) )
  }
}

/**
 * A 3D axis placement as a transform, the way Part 42 builds its axes: Z
 * normalised, X the reference direction made normal to Z, Y = Z × X.
 *
 * @param location The origin.
 * @param axis Z, or undefined for +Z.
 * @param refDirection The reference direction, or undefined for
 * first_proj_axis's default.
 * @param holder The record, for messages.
 * @return {Matrix4} The transform.
 */
export function axisPlacementMatrix(
    location: Vector3 | undefined,
    axis: Vector3 | undefined,
    refDirection: Vector3 | undefined,
    holder: number | string ): Matrix4 {

  if ( location === void 0 ) {
    throw new StepSpliceError( `#${holder} has no Location` )
  }

  const z = normalize( axis ?? [ 0, 0, 1 ], holder )
  // first_proj_axis (IFC's IfcFirstProjAxis): (1,0,0) unless Z is +X, then
  // (0,1,0).
  const reference = refDirection ?? ( z[ 0 ] === 1 ? [ 0, 1, 0 ] : [ 1, 0, 0 ] )
  const along = dot( reference, z )
  const x = normalize( [
    reference[ 0 ] - ( along * z[ 0 ] ),
    reference[ 1 ] - ( along * z[ 1 ] ),
    reference[ 2 ] - ( along * z[ 2 ] ),
  ], holder )
  const y = cross( z, x )

  return [
    x[ 0 ], x[ 1 ], x[ 2 ], 0,
    y[ 0 ], y[ 1 ], y[ 2 ], 0,
    z[ 0 ], z[ 1 ], z[ 2 ], 0,
    location[ 0 ], location[ 1 ], location[ 2 ], 1,
  ]
}

/**
 * A caller's placement values as a transform, checked.
 *
 * @param values The values.
 * @return {Matrix4} The transform.
 * @throws {StepSpliceError} If a vector is not three finite numbers, or
 * axis and refDirection are parallel.
 */
export function axisPlacementMatrixOfValues( values: AxisPlacementValues ): Matrix4 {

  const checked = ( vector: Vector3 | undefined, name: string ) => {

    if ( vector !== void 0 &&
         ( vector.length !== 3 || !vector.every( Number.isFinite ) ) ) {
      throw new StepSpliceError( `${name} must be three finite numbers` )
    }

    return vector
  }

  const location = checked( values.location, 'location' )
  const axis = checked( values.axis, 'axis' )
  const refDirection = checked( values.refDirection, 'refDirection' )

  if ( location === void 0 ) {
    throw new StepSpliceError( 'location must be three finite numbers' )
  }

  if ( axis !== void 0 && refDirection !== void 0 ) {

    const sine = length( cross( axis, refDirection ) ) / ( length( axis ) * length( refDirection ) )

    // A zero-length vector makes this NaN; normalize() refuses those below.
    if ( sine < RIGID_TOLERANCE ) {
      throw new StepSpliceError( 'axis and refDirection are parallel' )
    }
  }

  return axisPlacementMatrix( location, axis, refDirection, 'the placement' )
}

/**
 * Refuse a transform that is not rigid: a rotation and a translation.
 *
 * @param matrix The transform.
 * @throws {StepSpliceError} If it is not.
 */
export function assertRigid( matrix: Matrix4 ): void {

  if ( matrix.length !== MATRIX_SIZE || !matrix.every( Number.isFinite ) ) {
    throw new StepSpliceError( 'A transform is 16 finite numbers, column-major' )
  }

  const columns = [ 0, 4, 8 ].map(
      ( at ): Vector3 => [ matrix[ at ], matrix[ at + 1 ], matrix[ at + 2 ] ] )
  const near = ( value: number, expected: number ) => Math.abs( value - expected ) <= RIGID_TOLERANCE
  const orthonormal = columns.every( ( column, i ) =>
    columns.every( ( other, j ) => near( dot( column, other ), i === j ? 1 : 0 ) ) )

  if ( !near( matrix[ 3 ], 0 ) || !near( matrix[ 7 ], 0 ) || !near( matrix[ 11 ], 0 ) ||
       !near( matrix[ 15 ], 1 ) || !orthonormal ||
       dot( cross( columns[ 0 ], columns[ 1 ] ), columns[ 2 ] ) <= 0 ) {
    throw new StepSpliceError(
        'A placement moves rigidly: the transform must be a rotation and a translation' )
  }
}

/**
 * a × b.
 *
 * @param a A column-major transform.
 * @param b Another.
 * @return {Matrix4} The product.
 */
export function multiplyMatrix( a: Matrix4, b: Matrix4 ): Matrix4 {

  const out = new Array< number >( MATRIX_SIZE )

  for ( let column = 0; column < 4; ++column ) {
    for ( let row = 0; row < 4; ++row ) {

      let sum = 0

      for ( let k = 0; k < 4; ++k ) {
        sum += a[ ( k * 4 ) + row ] * b[ ( column * 4 ) + k ]
      }

      out[ ( column * 4 ) + row ] = sum
    }
  }

  return out
}

/**
 * The inverse of a rigid transform: transpose the rotation, and undo the
 * translation.
 *
 * @param m The transform.
 * @return {Matrix4} Its inverse.
 */
export function invertRigid( m: Matrix4 ): Matrix4 {

  const t: Vector3 = [ m[ 12 ], m[ 13 ], m[ 14 ] ]
  const column = ( at: number ): Vector3 => [ m[ at ], m[ at + 1 ], m[ at + 2 ] ]
  const x = column( 0 )
  const y = column( 4 )
  const z = column( 8 )

  return [
    x[ 0 ], y[ 0 ], z[ 0 ], 0,
    x[ 1 ], y[ 1 ], z[ 1 ], 0,
    x[ 2 ], y[ 2 ], z[ 2 ], 0,
    -dot( x, t ), -dot( y, t ), -dot( z, t ), 1,
  ]
}

/**
 * A transform's column as a direction to write, unit length, with float
 * noise written as 0.
 *
 * @param m The transform.
 * @param at The column's first index.
 * @return {number[]} The ratios.
 */
export function writtenDirection( m: Matrix4, at: number ): number[] {

  const unit = normalize( [ m[ at ], m[ at + 1 ], m[ at + 2 ] ], 'a transform' )

  return unit.map( ( value ) => Math.abs( value ) < DIRECTION_NOISE ? 0 : value )
}

/**
 * a · b.
 *
 * @param a A vector.
 * @param b Another.
 * @return {number} The dot product.
 */
export function dot( a: Vector3, b: Vector3 ): number {
  return ( a[ 0 ] * b[ 0 ] ) + ( a[ 1 ] * b[ 1 ] ) + ( a[ 2 ] * b[ 2 ] )
}

/**
 * a × b.
 *
 * @param a A vector.
 * @param b Another.
 * @return {Vector3} The cross product.
 */
export function cross( a: Vector3, b: Vector3 ): Vector3 {
  return [
    ( a[ 1 ] * b[ 2 ] ) - ( a[ 2 ] * b[ 1 ] ),
    ( a[ 2 ] * b[ 0 ] ) - ( a[ 0 ] * b[ 2 ] ),
    ( a[ 0 ] * b[ 1 ] ) - ( a[ 1 ] * b[ 0 ] ),
  ]
}

/**
 * A vector's length.
 *
 * @param a The vector.
 * @return {number} Its length.
 */
export function length( a: Vector3 ): number {
  return Math.sqrt( dot( a, a ) )
}

/**
 * A vector scaled to unit length.
 *
 * @param a The vector.
 * @param holder What it came from, for messages.
 * @return {Vector3} The unit vector.
 * @throws {StepSpliceError} If it has no direction.
 */
export function normalize( a: Vector3, holder: number | string ): Vector3 {

  const size = length( a )

  if ( !( size > 0 ) || !Number.isFinite( size ) ) {
    throw new StepSpliceError(
        `${typeof holder === 'number' ? `#${holder}` : holder} has a zero-length direction` )
  }

  return [ a[ 0 ] / size, a[ 1 ] / size, a[ 2 ] / size ]
}
