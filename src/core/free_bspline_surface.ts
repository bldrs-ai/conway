import { BSplineSurface } from '../../dependencies/conway-geom'


/**
 * Free the native vectors a B-spline surface value was built from.
 *
 * Both front ends build a {@link BSplineSurface} out of freshly constructed
 * native vectors and assign it to `IfcSurface.bspline`. That is an embind
 * value property: assignment copies every field into the surface, so the
 * vectors' own handles are left owning objects nothing else references, and
 * without this they outlive the load (conway#816).
 *
 * Call it only once the surface has been assigned, and not on a value read
 * back through the property — that read builds its own fresh copies.
 *
 * @param surface The surface value whose vectors this frees.
 */
export function freeBSplineSurfaceVectors( surface: BSplineSurface ): void {

  surface.controlPoints.delete()
  surface.uMultiplicity.delete()
  surface.vMultiplicity.delete()
  surface.uKnots.delete()
  surface.vKnots.delete()
  surface.weightPoints.delete()
}
