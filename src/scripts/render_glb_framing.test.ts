import path from 'path'
import { describe, expect, test } from '@jest/globals'
import { createRequire } from 'module'

/* eslint-disable @typescript-eslint/no-explicit-any -- render_glb.cjs is an
   untyped CommonJS CLI script, loaded here through createRequire. */
/* eslint-disable no-magic-numbers */

/**
 * Outlier-robust framing in scripts/render_glb.cjs (conway#810).
 *
 * D3D224's pre-fix GLB carried one primitive spanning ±7.8e12 while the rest
 * of the model sat within ~2e5. Framed on raw min/max, the pair camera
 * shrank the model below a pixel and both sides rendered as background, so
 * the visual diff showed nothing at all. Framing now ignores only far
 * outliers, and must stay identical to min/max framing when there are
 * none, so every other model's renders keep their pixels.
 */
const require_ = createRequire(import.meta.url)

// From the repo root, as render_glb_paths.test.ts explains.
const { robustProjectedBounds, projectedBounds, countOutside, cameraBasis } =
  require_(path.resolve(process.cwd(), 'scripts/render_glb.cjs')) as {
    robustProjectedBounds: (tris: Float64Array, basis: any) => any
    projectedBounds: (tris: Float64Array, basis: any) => any
    countOutside: (tris: Float64Array, basis: any, bounds: any) => number
    cameraBasis: () => any
  }

/**
 * A grid of small triangles over [0, extent]^3, plus optional extra triangles.
 *
 * @param extent The grid's size.
 * @param extra Extra triangles, 9 numbers each.
 * @return The triangle soup.
 */
function soup(extent: number, extra: number[] = []): Float64Array {

  const values: number[] = []
  const steps = 20

  for (let i = 0; i <= steps; ++i) {
    for (let j = 0; j <= steps; ++j) {
      const x = (extent * i) / steps
      const z = (extent * j) / steps
      const y = (extent * ((i + j) % steps)) / steps

      values.push(x, y, z, x + 1, y, z, x, y + 1, z)
    }
  }

  return new Float64Array([ ...values, ...extra ])
}

describe('render_glb framing', () => {

  const basis = cameraBasis()

  test('without far outliers it is exactly min/max framing', () => {

    const tris = soup(1000)

    expect(robustProjectedBounds(tris, basis)).toEqual(projectedBounds(tris, basis))
    expect(countOutside(tris, basis, robustProjectedBounds(tris, basis))).toBe(0)
  })

  test('a far spike is left out of the frame and counted outside it', () => {

    const spike = [ 0, 0, 0, 40, 0, 0, 0, 7.8e12, 0 ]
    const tris = soup(1000, spike)
    const robust = robustProjectedBounds(tris, basis)
    const clean = projectedBounds(soup(1000), basis)

    // The frame is the clean model's, not the spike's.
    expect(robust.maxY - robust.minY).toBeCloseTo(clean.maxY - clean.minY, 6)
    expect(robust.maxX - robust.minX).toBeCloseTo(clean.maxX - clean.minX, 6)

    // And the spike's far vertex is reported, which is what borders the image.
    expect(countOutside(tris, basis, robust)).toBe(1)
  })

  test('geometry a few model spans away is kept, not cropped', () => {

    // A small part 2 model spans out: well inside the 3-span fence.
    const near = [ 3000, 0, 0, 3001, 0, 0, 3000, 1, 0 ]
    const tris = soup(1000, near)

    expect(robustProjectedBounds(tris, basis)).toEqual(projectedBounds(tris, basis))
  })
})

describe('render_glb framing, flat core', () => {

  test('a core flat on one projected axis does not crop the other side', () => {

    const basis = cameraBasis()
    // Many triangles along (1, 0, -1), the camera's right axis, so their
    // projected y span is zero; then a part one line-length off it:
    // fencing each axis by its own span would drop the part.
    const values: number[] = []

    for (let i = 0; i < 2000; ++i) {
      const x = i / 2
      values.push(x, 0, -x, x, 0, -x, x, 0, -x)
    }
    values.push(0, 0, 1000, 0, 0, 1000, 0, 0, 1000)

    const tris = new Float64Array(values)

    expect(robustProjectedBounds(tris, basis)).toEqual(projectedBounds(tris, basis))
  })
})
