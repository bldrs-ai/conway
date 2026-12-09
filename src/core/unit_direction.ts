/**
 * The unit vector a Part 42 direction stands for.
 *
 * ISO 10303-42 and IFC define a direction (IfcDirection, STEP's direction)
 * by its normalized ratios: (0, 0, 2) means +Z. Anything that uses the ratios
 * as a vector, rather than only as an orientation, has to normalize first,
 * or a non-unit direction scales the result: an extrusion of Depth 3 along
 * (0, 0, 2) came out 6 deep, and a line parameter was doubled with it
 * (roadmap ifc-121, web-ifc fixture `direction-normalization`).
 *
 * @param ratios The direction ratios, two or three of them.
 * @param fallback What to return for a zero or non-finite direction.
 * @return {{x: number, y: number, z: number}} The unit vector.
 */
export function unitDirection(
    ratios: readonly number[],
    fallback: { x: number, y: number, z: number }): { x: number, y: number, z: number } {
  const x = ratios[0] ?? 0
  const y = ratios[1] ?? 0
  const z = ratios.length > 2 ? ratios[2] : 0
  const length = Math.hypot(x, y, z)

  if (!(length > 0) || !Number.isFinite(length)) {
    return { ...fallback }
  }

  return { x: x / length, y: y / length, z: z / length }
}
