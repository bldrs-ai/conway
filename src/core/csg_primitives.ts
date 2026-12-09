/**
 * Closed triangle meshes for the ISO 10303-42 CSG primitives, in the
 * primitive's own placement frame.
 *
 * Format-neutral on purpose (roadmap §5, "IFC and STEP convergence"): IFC's
 * IfcSphere, IfcRightCircularCone, IfcRightCircularCylinder and
 * IfcRectangularPyramid are the same Part 42 entities as STEP's sphere,
 * right_circular_cone, right_circular_cylinder and the pyramid of
 * AP203/AP214's csg shapes, with the same frame conventions. Each format's
 * extractor reads its own attributes, calls these, and applies its own
 * placement; neither has to keep a copy of the meshing.
 *
 * Frame conventions (ISO 10303-42 §6.4.x, IFC4 §8.8.3):
 * - sphere: centred on the origin;
 * - right circular cylinder: base centred on the origin, axis +Z, height
 *   along +Z;
 * - right circular cone: base centred on the origin, apex at +Z height. IFC
 *   gives only BottomRadius (the apex is a point); STEP's
 *   right_circular_cone gives a radius at the placement and a semi-angle,
 *   which a caller converts to a top radius (`topRadius`, frustum when > 0);
 * - rectangular pyramid: one base corner at the origin, base in XY along
 *   +X and +Y, apex above the base centre at +Z height.
 *
 * Output is double-precision points (x, y, z flattened) and 1-based
 * triangle indices, the layout `getTriangulatedFaceSetGeometry` takes.
 * Triangles wind counter-clockwise seen from outside, so normals point out.
 */

export interface PrimitiveMesh {
  /** x, y, z per vertex. */
  points: Float64Array
  /** Three 1-based vertex indices per triangle. */
  indices: Uint32Array
}

/** Smallest segment count around an axis; below this a circle is a triangle. */
export const MIN_SEGMENTS = 3

class MeshBuilder {
  private readonly points: number[] = []
  private readonly indices: number[] = []

  /** Add a vertex, returning its 1-based index. */
  vertex(x: number, y: number, z: number): number {
    this.points.push(x, y, z)
    return this.points.length / 3
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c)
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.triangle(a, b, c)
    this.triangle(a, c, d)
  }

  build(): PrimitiveMesh {
    return { points: Float64Array.from(this.points), indices: Uint32Array.from(this.indices) }
  }
}

function segmentCount(segments: number): number {
  return Math.max(MIN_SEGMENTS, Math.floor(segments))
}

/**
 * A ring of `segments` vertices of radius `radius` at height `z`, starting on
 * +X and going counter-clockwise seen from +Z.
 */
function ring(builder: MeshBuilder, radius: number, z: number, segments: number): number[] {
  const out: number[] = []
  for (let i = 0; i < segments; ++i) {
    const a = (2 * Math.PI * i) / segments
    out.push(builder.vertex(radius * Math.cos(a), radius * Math.sin(a), z))
  }
  return out
}

/**
 * Sphere of `radius` centred on the origin: `segments` around the Z axis and
 * `segments / 2` latitude bands, a single vertex at each pole.
 *
 * @param radius Sphere radius.
 * @param segments Segments around the Z axis.
 * @return {PrimitiveMesh | undefined} The mesh, or undefined for a radius <= 0.
 */
export function sphereMesh(radius: number, segments: number): PrimitiveMesh | undefined {
  if (!(radius > 0)) {
    return void 0
  }
  const around = segmentCount(segments)
  const bands = Math.max(2, Math.floor(around / 2))
  const builder = new MeshBuilder()
  const south = builder.vertex(0, 0, -radius)
  const rings: number[][] = []
  for (let j = 1; j < bands; ++j) {
    const phi = -Math.PI / 2 + (Math.PI * j) / bands
    rings.push(ring(builder, radius * Math.cos(phi), radius * Math.sin(phi), around))
  }
  const north = builder.vertex(0, 0, radius)
  const first = rings[0]
  const last = rings[rings.length - 1]
  for (let i = 0; i < around; ++i) {
    const n = (i + 1) % around
    builder.triangle(south, first[n], first[i])
    builder.triangle(north, last[i], last[n])
  }
  for (let j = 0; j + 1 < rings.length; ++j) {
    const lo = rings[j]
    const hi = rings[j + 1]
    for (let i = 0; i < around; ++i) {
      const n = (i + 1) % around
      builder.quad(lo[i], lo[n], hi[n], hi[i])
    }
  }
  return builder.build()
}

/**
 * A frustum (or cylinder, or cone) on the Z axis from z = 0 to `height`.
 * A radius of 0 at either end collapses that cap to one apex vertex.
 *
 * @param bottomRadius Radius at z = 0.
 * @param topRadius Radius at z = height.
 * @param height Height along +Z.
 * @param segments Segments around the axis.
 * @return {PrimitiveMesh | undefined} The mesh, or undefined when it has no volume.
 */
export function frustumMesh(
    bottomRadius: number,
    topRadius: number,
    height: number,
    segments: number): PrimitiveMesh | undefined {
  if (!(height > 0) || !(bottomRadius >= 0) || !(topRadius >= 0) ||
      !(bottomRadius > 0 || topRadius > 0)) {
    return void 0
  }
  const around = segmentCount(segments)
  const builder = new MeshBuilder()

  const bottom = bottomRadius > 0 ? ring(builder, bottomRadius, 0, around) : undefined
  const top = topRadius > 0 ? ring(builder, topRadius, height, around) : undefined
  const bottomApex = bottom === undefined ? builder.vertex(0, 0, 0) : undefined
  const topApex = top === undefined ? builder.vertex(0, 0, height) : undefined

  for (let i = 0; i < around; ++i) {
    const n = (i + 1) % around
    if (bottom !== undefined && top !== undefined) {
      builder.quad(bottom[i], bottom[n], top[n], top[i])
    } else if (bottom !== undefined) {
      builder.triangle(bottom[i], bottom[n], topApex!)
    } else {
      builder.triangle(bottomApex!, top![n], top![i])
    }
  }
  // Caps: a fan from a centre vertex, so a cap never needs a polygon
  // triangulator and stays watertight against the side.
  if (bottom !== undefined) {
    const centre = builder.vertex(0, 0, 0)
    for (let i = 0; i < around; ++i) {
      builder.triangle(centre, bottom[(i + 1) % around], bottom[i])
    }
  }
  if (top !== undefined) {
    const centre = builder.vertex(0, 0, height)
    for (let i = 0; i < around; ++i) {
      builder.triangle(centre, top[i], top[(i + 1) % around])
    }
  }
  return builder.build()
}

/**
 * Right circular cylinder: base centred on the origin, axis +Z.
 *
 * @param radius Radius.
 * @param height Height.
 * @param segments Segments around the axis.
 * @return {PrimitiveMesh | undefined} The mesh, or undefined when degenerate.
 */
export function cylinderMesh(radius: number, height: number, segments: number):
    PrimitiveMesh | undefined {
  return radius > 0 ? frustumMesh(radius, radius, height, segments) : void 0
}

/**
 * Right circular cone: base centred on the origin, apex at (0, 0, height).
 *
 * @param bottomRadius Base radius.
 * @param height Height.
 * @param segments Segments around the axis.
 * @return {PrimitiveMesh | undefined} The mesh, or undefined when degenerate.
 */
export function coneMesh(bottomRadius: number, height: number, segments: number):
    PrimitiveMesh | undefined {
  return bottomRadius > 0 ? frustumMesh(bottomRadius, 0, height, segments) : void 0
}

/**
 * Rectangular pyramid: base corner at the origin, base `xLength` by
 * `yLength` in XY, apex at (xLength / 2, yLength / 2, height).
 *
 * @param xLength Base length along X.
 * @param yLength Base length along Y.
 * @param height Height along +Z.
 * @return {PrimitiveMesh | undefined} The mesh, or undefined when degenerate.
 */
export function rectangularPyramidMesh(xLength: number, yLength: number, height: number):
    PrimitiveMesh | undefined {
  if (!(xLength > 0) || !(yLength > 0) || !(height > 0)) {
    return void 0
  }
  const builder = new MeshBuilder()
  const a = builder.vertex(0, 0, 0)
  const b = builder.vertex(xLength, 0, 0)
  const c = builder.vertex(xLength, yLength, 0)
  const d = builder.vertex(0, yLength, 0)
  const apex = builder.vertex(xLength / 2, yLength / 2, height)
  builder.quad(a, d, c, b)
  builder.triangle(a, b, apex)
  builder.triangle(b, c, apex)
  builder.triangle(c, d, apex)
  builder.triangle(d, a, apex)
  return builder.build()
}
