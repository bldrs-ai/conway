/**
 * Trimming a sampled curve to a parameter range: the StartParam / EndParam of
 * an IfcSweptDiskSolid (and STEP's swept_disk_solid, which has the same pair).
 *
 * A swept disk's parameters run along the directrix's own parameterisation,
 * which is not arc length. ISO 10303-42 gives each kind of curve its own:
 * a polyline counts 1 per edge, a trimmed conic counts its trim span (in
 * whatever angle unit the trims are in), and a composite curve adds its
 * segments' spans end to end. web-ifc reads them the same way; its
 * `composite-curve-params` fixtures sweep 1..91 to keep only the 90°
 * arc between two unit-parameter lines (roadmap ifc-121).
 *
 * The directrix reaches us already sampled, so the parameterisation is
 * carried as one parameter per sample: knots (points whose parameter is
 * known exactly, like a polyline's vertices or a segment's ends) are matched
 * in order, and the samples between two knots are spread linearly by index.
 * Linear-by-index is exact for a uniformly sampled arc and for straight
 * edges, which is what the native tessellators produce.
 */

export interface TrimPoint {
  x: number
  y: number
  z: number
}

export interface ParameterKnot {
  point: TrimPoint
  parameter: number
}


/**
 * Assign each sample its parameter from knots matched in order.
 *
 * @param points The sampled curve.
 * @param knots Points of the curve whose parameter is known, in curve order.
 * The first and last samples must match a knot.
 * @param epsilon The distance under which a sample is the knot.
 * @return {number[] | undefined} One parameter per sample, or undefined when
 * the knots can't be found along the samples (the caller then sweeps the
 * whole curve, which is what it did before parameters were read).
 */
export function parametersFromKnots(
    points: readonly TrimPoint[],
    knots: readonly ParameterKnot[],
    epsilon: number): number[] | undefined {
  if (points.length < 2 || knots.length < 2) {
    return undefined
  }

  const parameters: (number | undefined)[] = new Array(points.length).fill(undefined)
  let knotIndex = 0

  for (let i = 0; i < points.length && knotIndex < knots.length; ++i) {
    const knot = knots[knotIndex]
    if (distance(points[i], knot.point) <= epsilon) {
      parameters[i] = knot.parameter
      ++knotIndex
      // Where two segments meet there are two knots at one point. A
      // composite curve that repeats the junction sample matches the second
      // knot on the next sample; one that doesn't has the second knot stand
      // for this same sample.
      while (knotIndex < knots.length &&
          distance(knots[knotIndex].point, knot.point) <= epsilon &&
          !(i + 1 < points.length && distance(points[i + 1], knot.point) <= epsilon)) {
        parameters[i] = knots[knotIndex].parameter
        ++knotIndex
      }
    }
  }

  if (knotIndex !== knots.length ||
      parameters[0] === undefined ||
      parameters[points.length - 1] === undefined) {
    return undefined
  }

  // Spread the samples between consecutive matched knots by index.
  let previous = 0
  for (let i = 1; i < points.length; ++i) {
    if (parameters[i] === undefined) {
      continue
    }
    const startParameter = parameters[previous]!
    const endParameter = parameters[i]!
    const steps = i - previous
    for (let j = previous + 1; j < i; ++j) {
      parameters[j] = startParameter + ((endParameter - startParameter) * (j - previous)) / steps
    }
    previous = i
  }

  return parameters as number[]
}


/**
 * Cut a sampled curve to [start, end] along its per-sample parameters.
 *
 * @param points The sampled curve.
 * @param parameters One non-decreasing parameter per sample.
 * @param start The first parameter to keep.
 * @param end The last parameter to keep.
 * @return {TrimPoint[] | undefined} The kept samples, with the cut ends
 * interpolated; undefined to keep the whole curve: when the range covers it,
 * or when the range is empty (sweeping nothing would drop the element).
 */
export function trimByParameter(
    points: readonly TrimPoint[],
    parameters: readonly number[],
    start: number,
    end: number): TrimPoint[] | undefined {
  if (points.length < 2 || parameters.length !== points.length) {
    return
  }

  const first = parameters[0]
  const last = parameters[parameters.length - 1]
  const low = Math.max(Math.min(start, end), first)
  const high = Math.min(Math.max(start, end), last)

  if (!(high > low) || (low <= first && high >= last)) {
    return
  }

  const result: TrimPoint[] = [pointAt(points, parameters, low)]

  for (let i = 0; i < points.length; ++i) {
    if (parameters[i] > low && parameters[i] < high) {
      const point = points[i]
      if (distance(point, result[result.length - 1]) > 0) {
        result.push({ ...point })
      }
    }
  }

  const endPoint = pointAt(points, parameters, high)
  if (distance(endPoint, result[result.length - 1]) > 0 || result.length < 2) {
    result.push(endPoint)
  }

  return result
}


/**
 * @param points The sampled curve.
 * @param parameters Its per-sample parameters.
 * @param parameter A parameter within the curve's range.
 * @return {TrimPoint} The point at that parameter, interpolated linearly.
 */
function pointAt(
    points: readonly TrimPoint[],
    parameters: readonly number[],
    parameter: number): TrimPoint {
  for (let i = 1; i < points.length; ++i) {
    if (parameters[i] >= parameter) {
      const span = parameters[i] - parameters[i - 1]
      const t = span > 0 ? (parameter - parameters[i - 1]) / span : 0
      const a = points[i - 1]
      const b = points[i]
      return {
        x: a.x + ((b.x - a.x) * t),
        y: a.y + ((b.y - a.y) * t),
        z: a.z + ((b.z - a.z) * t),
      }
    }
  }
  return { ...points[points.length - 1] }
}


/**
 * @param a A point.
 * @param b Another point.
 * @return {number} Their distance.
 */
function distance(a: TrimPoint, b: TrimPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}
