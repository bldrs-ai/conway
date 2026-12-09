/* eslint-disable no-magic-numbers */
import { describe, expect, test } from '@jest/globals'
import {
  PrimitiveMesh,
  coneMesh,
  cylinderMesh,
  frustumMesh,
  rectangularPyramidMesh,
  sphereMesh,
} from './csg_primitives'

/** Every undirected edge is shared by exactly two triangles, in opposite directions. */
function isClosedAndOriented(mesh: PrimitiveMesh): boolean {
  const directed = new Map<string, number>()
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const tri = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]]
    for (let k = 0; k < 3; ++k) {
      const key = `${tri[k]},${tri[(k + 1) % 3]}`
      directed.set(key, (directed.get(key) ?? 0) + 1)
    }
  }
  for (const [key, n] of directed) {
    const [a, b] = key.split(',')
    if (n !== 1 || directed.get(`${b},${a}`) !== 1) {
      return false
    }
  }
  return true
}

/** Signed volume by the divergence theorem; positive when normals point out. */
function signedVolume(mesh: PrimitiveMesh): number {
  const p = mesh.points
  let v = 0
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => (mesh.indices[t + k] - 1) * 3)
    v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
      p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
      p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6
  }
  return v
}

function bounds(mesh: PrimitiveMesh): number[] {
  const out = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (let i = 0; i < mesh.points.length; i += 3) {
    for (let k = 0; k < 3; ++k) {
      out[k] = Math.min(out[k], mesh.points[i + k])
      out[k + 3] = Math.max(out[k + 3], mesh.points[i + k])
    }
  }
  return out
}

describe('CSG primitive meshes', () => {
  test('sphere is closed, outward, centred, and near the exact volume', () => {
    const mesh = sphereMesh(2, 24)!
    expect(isClosedAndOriented(mesh)).toBe(true)
    const exact = (4 / 3) * Math.PI * 8
    expect(signedVolume(mesh)).toBeGreaterThan(0.9 * exact)
    expect(signedVolume(mesh)).toBeLessThan(exact)
    const [x0, , z0, x1, , z1] = bounds(mesh)
    expect(z0).toBeCloseTo(-2)
    expect(z1).toBeCloseTo(2)
    expect(x0).toBeCloseTo(-2)
    expect(x1).toBeCloseTo(2)
  })

  test('cylinder spans z 0..h with its base centred on the origin', () => {
    const mesh = cylinderMesh(1, 3, 12)!
    expect(isClosedAndOriented(mesh)).toBe(true)
    expect(signedVolume(mesh)).toBeGreaterThan(0)
    const b = bounds(mesh)
    expect(b[2]).toBeCloseTo(0)
    expect(b[5]).toBeCloseTo(3)
    expect(b[0]).toBeCloseTo(-1)
    expect(b[3]).toBeCloseTo(1)
  })

  test('cone apex is at +Z height and its volume is a third of the cylinder', () => {
    const cone = coneMesh(1, 3, 12)!
    const cylinder = cylinderMesh(1, 3, 12)!
    expect(isClosedAndOriented(cone)).toBe(true)
    expect(signedVolume(cone)).toBeCloseTo(signedVolume(cylinder) / 3)
    expect(bounds(cone)[5]).toBeCloseTo(3)
  })

  test('frustum with both radii is closed', () => {
    const mesh = frustumMesh(2, 1, 1, 8)!
    expect(isClosedAndOriented(mesh)).toBe(true)
    expect(signedVolume(mesh)).toBeGreaterThan(0)
  })

  test('pyramid has a corner at the origin and the exact volume', () => {
    const mesh = rectangularPyramidMesh(2, 3, 4)!
    expect(isClosedAndOriented(mesh)).toBe(true)
    expect(signedVolume(mesh)).toBeCloseTo((2 * 3 * 4) / 3)
    expect(bounds(mesh)).toEqual([0, 0, 0, 2, 3, 4])
  })

  test('degenerate dimensions give no mesh', () => {
    expect(sphereMesh(0, 12)).toBeUndefined()
    expect(cylinderMesh(1, 0, 12)).toBeUndefined()
    expect(coneMesh(-1, 2, 12)).toBeUndefined()
    expect(rectangularPyramidMesh(1, 1, Number.NaN)).toBeUndefined()
  })
})
