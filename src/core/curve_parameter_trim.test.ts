/* eslint-disable no-magic-numbers */
import { describe, expect, test } from '@jest/globals'
import { parametersFromKnots, trimByParameter, TrimPoint } from './curve_parameter_trim'

const p = (x: number, y: number, z = 0): TrimPoint => ({ x, y, z })

describe('curve_parameter_trim', () => {
  test('a polyline is cut at fractional edge parameters', () => {
    // web-ifc fixture composite-curve-params/polyline-partial: 0.5..1.5.
    const points = [p(0, 0), p(1000, 0), p(1000, 500)]
    const kept = trimByParameter(points, [0, 1, 2], 0.5, 1.5)
    expect(kept).toEqual([p(500, 0), p(1000, 0), p(1000, 250)])
  })

  test('a range covering the curve, or an empty one, keeps the whole curve', () => {
    const points = [p(0, 0), p(1, 0), p(2, 0)]
    expect(trimByParameter(points, [0, 1, 2], 0, 2)).toBeUndefined()
    expect(trimByParameter(points, [0, 1, 2], -5, 9)).toBeUndefined()
    expect(trimByParameter(points, [0, 1, 2], 1, 1)).toBeUndefined()
  })

  test('a range within one edge keeps just that piece', () => {
    const kept = trimByParameter([p(0, 0), p(10, 0)], [0, 1], 0.2, 0.3)
    expect(kept).toHaveLength(2)
    expect(kept![0].x).toBeCloseTo(2)
    expect(kept![1].x).toBeCloseTo(3)
  })

  test('samples between knots get parameters spread by index', () => {
    // A composite of a unit line, an arc sampled in 4 steps spanning 90
    // (a trimmed circle in degrees), and another unit line. The junction
    // points are repeated, as extractCompositeCurve emits them.
    const points = [
      p(0, 0), p(1, 0),
      p(1, 0), p(2, 0.5), p(2.5, 1), p(2.8, 1.5), p(3, 2),
      p(3, 2), p(3, 3),
    ]
    const knots = [
      { point: p(0, 0), parameter: 0 }, { point: p(1, 0), parameter: 1 },
      { point: p(1, 0), parameter: 1 }, { point: p(3, 2), parameter: 91 },
      { point: p(3, 2), parameter: 91 }, { point: p(3, 3), parameter: 92 },
    ]
    const parameters = parametersFromKnots(points, knots, 1e-9)
    expect(parameters).toEqual([0, 1, 1, 23.5, 46, 68.5, 91, 91, 92])

    // web-ifc fixture composite-curve-params/arc-only: 1..91 keeps the arc.
    const kept = trimByParameter(points, parameters!, 1, 91)
    expect(kept).toEqual([p(1, 0), p(2, 0.5), p(2.5, 1), p(2.8, 1.5), p(3, 2)])
  })

  test('a junction knot pair matches a junction sample that is not repeated', () => {
    const points = [p(0, 0), p(1, 0), p(2, 0)]
    const parameters = parametersFromKnots(points, [
      { point: p(0, 0), parameter: 0 }, { point: p(1, 0), parameter: 1 },
      { point: p(1, 0), parameter: 1 }, { point: p(2, 0), parameter: 3 },
    ], 1e-9)
    expect(parameters).toEqual([0, 1, 3])
  })

  test('knots that are not on the samples give no parameters', () => {
    const points = [p(0, 0), p(1, 0), p(2, 0)]
    expect(parametersFromKnots(points, [
      { point: p(0, 0), parameter: 0 }, { point: p(5, 5), parameter: 1 },
    ], 1e-9)).toBeUndefined()
    // The last sample has to be a knot too.
    expect(parametersFromKnots(points, [
      { point: p(0, 0), parameter: 0 }, { point: p(1, 0), parameter: 1 },
    ], 1e-9)).toBeUndefined()
  })
})
