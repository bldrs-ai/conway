import { ConwayGeometry, NativeTransform4x4 } from '../../dependencies/conway-geom'


/** Elements in a 4x4 matrix. */
const MATRIX_ELEMENTS = 16


/**
 * One native 4x4 matrix a caller reuses to hand plain transform values to a
 * binding that takes a `NativeTransform4x4` (conway#817).
 *
 * Scene walks yield a placement's absolute transform as 16 doubles, not as
 * a native: the scene builders no longer keep a native matrix per node. A
 * consumer that needs a native for a binding (`applyTransform`,
 * `addComponentWithTransform`) sets this one instead of allocating a native
 * per mesh. Both of those copy the matrix by value, so the scratch can be
 * overwritten by the next `set`.
 *
 * Values round-trip exactly: `setValues` reads each element as a double, the
 * same doubles the scene read out of the native it computed.
 *
 * The owner must call {@link delete} when done, or the native leaks.
 */
export class NativeTransformScratch {

  private native_?: NativeTransform4x4

  private readonly current_ = new Float64Array( MATRIX_ELEMENTS )

  private valid_ = false

  /**
   * @param conwayGeometry The geometry module the native is made in.
   */
  constructor( private readonly conwayGeometry: ConwayGeometry ) {}

  /**
   * Load `values` into the scratch native and return it.
   *
   * Consecutive meshes under one placement pass the same values, so they
   * are compared first and the binding call is skipped when they match.
   *
   * @param values 16 matrix elements, column-major (OpenGL convention).
   * @return {NativeTransform4x4} The scratch native, valid until the next
   * `set` or `delete` on this.
   */
  public set( values: ArrayLike< number > ): NativeTransform4x4 {

    let native = this.native_

    if ( native === void 0 ) {
      native = this.conwayGeometry.getIdentityTransform()
      this.native_ = native
    }

    const current = this.current_

    if ( this.valid_ ) {

      let same = true

      for ( let index = 0; index < MATRIX_ELEMENTS; ++index ) {
        // Object.is, so -0 and +0 differ, as they would on the native.
        if ( !Object.is( current[ index ], values[ index ] ) ) {
          same = false
          break
        }
      }

      if ( same ) {
        return native
      }
    }

    for ( let index = 0; index < MATRIX_ELEMENTS; ++index ) {
      current[ index ] = values[ index ]
    }

    native.setValues( current )
    this.valid_ = true

    return native
  }

  /**
   * Free the native. The scratch can be used again; it makes a new one.
   */
  public delete(): void {

    this.native_?.delete()
    this.native_ = void 0
    this.valid_ = false
  }
}
