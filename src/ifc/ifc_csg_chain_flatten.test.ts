/* eslint-disable no-magic-numbers */
// Long chains of DIFFERENCE booleans are one subtraction, not one per link
// (conway#800).
//
// Exporters write a cut wall layer as a left-deep chain,
//
//   ((((extrusion - cut1) - cut2) - cut3) - ...) - cutN
//
// with hundreds of links on real files (712 on one private model). Evaluated
// link by link, each link was a kernel pass over the whole accumulated
// result, and the CSG depth budget (csgDepthLimit, default 20) passed every
// link past it through as its first operand: a chain longer than the budget
// silently lost its innermost cuts. The chain is now flattened into its base
// and its cutters and evaluated in one call, and conway-geom batches the
// cutters that are mutually disjoint into one kernel pass each.
//
// Every product here has a closed-form volume. The host is a 10 x 1 x 3 m
// box; each notch is 0.2 m wide along X, runs through the box's 1 m depth,
// and cuts 0.2 m into its bottom, so a lone notch removes 0.04 m^3.
//
// The fixture is inline rather than a data/*.ifc file because the Tier-A
// quick-check in build.yml globs data/*.ifc and would demand a committed
// golden for it.
import { describe, expect, test, beforeAll } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import { ExtractResult } from '../core/shared_constants'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import IfcStepParser from './ifc_step_parser'


const HOST_VOLUME = 10 * 1 * 3

/** Width of a notch along X. */
const NOTCH_WIDTH = 0.2

/** How far a notch cuts up into the host's bottom face. */
const NOTCH_HEIGHT = 0.2

/** Volume one notch removes from the host. */
const NOTCH_VOLUME = NOTCH_WIDTH * 1 * NOTCH_HEIGHT

/** Twice the default CSG depth budget of 20. */
const DEEP_COUNT = 40

/** Under the budget: both evaluations apply every cut. */
const SHORT_COUNT = 10

const TOUCHING_COUNT = 30
const OVERLAPPING_COUNT = 30
const CLIPPED_CUT_COUNT = 25

/** Cuts in the chain whose base alone is styled. */
const STYLED_COUNT = 3

/** Open faceted-brep cutters in one chain, past the depth budget of 20. */
const OPEN_COUNT = 25

/** Where the 6 degree clip plane leaves the top of the 10 m long box. */
const CLIP_SLOPE = Math.tan(6 * Math.PI / 180)
const CLIPPED_TOP = 1 + (10 * CLIP_SLOPE)

/** The host trimmed below the plane z = 1 + x tan 6. */
const CLIPPED_VOLUME = 10 + (50 * CLIP_SLOPE)

/**
 * Build the fixture: the 10 x 1 x 3 m host under these products, each a
 * left-deep chain of notch cuts along the bottom edge:
 *
 *   DeepChain         DEEP_COUNT notches 0.04 m apart (all disjoint)
 *   ShortChain        SHORT_COUNT notches 0.04 m apart
 *   TouchingChain     notches exactly a notch apart: each shares a face with
 *                     the next, so they cannot share a kernel pass
 *   OverlappingChain  notches half a notch apart: each overlaps the next
 *   ClippedChain      the host clipped to a 6 degree plane, the same clip
 *                     repeated as a plain boolean, then notches
 *   OpenCutterChain   OPEN_COUNT notches as open faceted breps
 *   OpposedSheetsChain two open sheets either side of the host, clear of it
 *   StyledChain       STYLED_COUNT notches under a red-styled copy of the host
 *
 * @return {string} The IFC text.
 */
function buildFixture(): string {

  const lines: string[] = []
  let next = 1000

  const add = (text: string): string => {

    const id = `#${++next}`

    lines.push(`${id}= ${text};`)

    return id
  }

  const clip = (): string => {

    // Normal pointing down with AgreementFlag .T.: the half-space's material
    // is above the plane, so the difference trims the box to below it.
    const plane = add(`IFCPLANE(${add(`IFCAXIS2PLACEMENT3D(${
      add('IFCCARTESIANPOINT((0.,0.,1.))')},${
      add('IFCDIRECTION((0.104528463268,0.,-0.994521895368))')},${
      add('IFCDIRECTION((0.,1.,0.))')})`)})`)
    const points = [ '-1.,-1.', '11.,-1.', '11.,2.', '-1.,2.' ].map(
        (point) => add(`IFCCARTESIANPOINT((${point}))`))
    const boundary = add(`IFCPOLYLINE((${[ ...points, points[0] ].join(',')}))`)

    return add(`IFCPOLYGONALBOUNDEDHALFSPACE(${plane},.T.,#6,${boundary})`)
  }

  const product = (name: string, item: string): void => {

    const representation = add(`IFCSHAPEREPRESENTATION(#7,'Body','CSG',(${item}))`)
    const shape = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${representation}))`)

    add(`IFCBUILDINGELEMENTPROXY('${name.padEnd(22, '0')}',$,'${name}',$,$,#9,${shape},$,$)`)
  }

  // `count` notches, the first centred at x = 0.3, each `pitch` further on.
  // The profile is 2 m deep (Y) so it runs through the 1 m host; the
  // extrusion starts 0.5 m below the host and is 0.7 m tall, so it reaches
  // NOTCH_HEIGHT into it.
  const notchCuts = (under: string, count: number, pitch: number): string => {

    let chain = under

    for (let cut = 0; cut < count; ++cut) {

      const centre = add(`IFCCARTESIANPOINT((${(0.3 + (pitch * cut)).toFixed(4)},0.5))`)
      const profile = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${
        add(`IFCAXIS2PLACEMENT2D(${centre},$)`)},${NOTCH_WIDTH},2.)`)
      const position =
        add(`IFCAXIS2PLACEMENT3D(${add('IFCCARTESIANPOINT((0.,0.,-0.5))')},$,$)`)
      const cutter = add(`IFCEXTRUDEDAREASOLID(${profile},${position},#4,0.7)`)

      chain = add(`IFCBOOLEANRESULT(.DIFFERENCE.,${chain},${cutter})`)
    }

    return chain
  }

  product('DeepChain', notchCuts('#13', DEEP_COUNT, 0.24))
  product('ShortChain', notchCuts('#13', SHORT_COUNT, 0.24))
  product('TouchingChain', notchCuts('#13', TOUCHING_COUNT, NOTCH_WIDTH))
  product('OverlappingChain', notchCuts('#13', OVERLAPPING_COUNT, NOTCH_WIDTH / 2))

  // OPEN_COUNT notches as faceted breps with no bottom face: open shells.
  let openChain = '#13'

  for (let cut = 0; cut < OPEN_COUNT; ++cut) {

    const x0 = 0.2 + (0.3 * cut)
    const x1 = x0 + NOTCH_WIDTH
    const corner = (x: number, y: number, z: number) =>
      add(`IFCCARTESIANPOINT((${x.toFixed(4)},${y.toFixed(1)},${z.toFixed(1)}))`)
    const p = [
      corner(x0, -0.5, -0.5), corner(x1, -0.5, -0.5), corner(x1, 1.5, -0.5), corner(x0, 1.5, -0.5),
      corner(x0, -0.5, 0.2), corner(x1, -0.5, 0.2), corner(x1, 1.5, 0.2), corner(x0, 1.5, 0.2),
    ]
    const face = (indices: number[]) => add(`IFCFACE((${add(`IFCFACEOUTERBOUND(${
      add(`IFCPOLYLOOP((${indices.map((index) => p[index]).join(',')}))`)},.T.)`)}))`)
    // Top and four sides; the bottom (0,3,2,1) is missing.
    const faces = [
      face([4, 5, 6, 7]), face([0, 1, 5, 4]), face([1, 2, 6, 5]),
      face([2, 3, 7, 6]), face([3, 0, 4, 7]),
    ]
    const cutter = add(`IFCFACETEDBREP(${add(`IFCCLOSEDSHELL((${faces.join(',')}))`)})`)

    openChain = add(`IFCBOOLEANRESULT(.DIFFERENCE.,${openChain},${cutter})`)
  }

  product('OpenCutterChain', openChain)

  // Two single-face sheets either side of the host, far wider than it, the
  // lower facing down and the upper facing up, as a box's bottom and top
  // would. Neither one's bounds meet the host, so one at a time neither
  // cuts it; but their winding numbers add to about 0.9 over the host, so
  // the two in one mesh would read as a solid enclosing it.
  const sheet = (z: number, up: boolean): string => {

    const corners = [ [-20, -20], [30, -20], [30, 21], [-20, 21] ].map(
        ([x, y]) => add(`IFCCARTESIANPOINT((${x}.,${y}.,${z.toFixed(1)}))`))
    const loop = up ? corners : [ ...corners ].reverse()
    const face = add(`IFCFACE((${add(`IFCFACEOUTERBOUND(${
      add(`IFCPOLYLOOP((${loop.join(',')}))`)},.T.)`)}))`)

    return add(`IFCFACETEDBREP(${add(`IFCCLOSEDSHELL((${face}))`)})`)
  }

  // A chain whose base alone carries a style (red): the product inherits it
  // through the chain, as it did link by link.
  const styledBase = add('IFCEXTRUDEDAREASOLID(#12,#6,#4,3.)')
  const red = add(`IFCSURFACESTYLE('Red',.BOTH.,(${
    add(`IFCSURFACESTYLESHADING(${add('IFCCOLOURRGB($,1.,0.,0.)')},$)`)}))`)

  add(`IFCSTYLEDITEM(${styledBase},(${red}),$)`)
  product('StyledChain', notchCuts(styledBase, STYLED_COUNT, 0.24))

  product('OpposedSheetsChain', add(`IFCBOOLEANRESULT(.DIFFERENCE.,${
    add(`IFCBOOLEANRESULT(.DIFFERENCE.,#13,${sheet(-1, false)})`)},${sheet(4, true)})`))

  const clipped = add(`IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#13,${clip()})`)
  const repeat = add(`IFCBOOLEANRESULT(.DIFFERENCE.,${clipped},${clip()})`)

  product('ClippedChain', notchCuts(repeat, CLIPPED_CUT_COUNT, 0.3))

  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('csg-chain-flatten.ifc','2026-12-16T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1= IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#2= IFCUNITASSIGNMENT((#1));
#3= IFCCARTESIANPOINT((0.,0.,0.));
#4= IFCDIRECTION((0.,0.,1.));
#5= IFCDIRECTION((1.,0.,0.));
#6= IFCAXIS2PLACEMENT3D(#3,#4,#5);
#7= IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#6,$);
#8= IFCPROJECT('0000000000000000000001',$,'P',$,$,$,$,(#7),#2);
#9= IFCLOCALPLACEMENT($,#6);
#10= IFCCARTESIANPOINT((5.,0.5));
#11= IFCAXIS2PLACEMENT2D(#10,$);
#12= IFCRECTANGLEPROFILEDEF(.AREA.,$,#11,10.,1.);
#13= IFCEXTRUDEDAREASOLID(#12,#6,#4,3.);
${lines.join('\n')}
ENDSEC;
END-ISO-10303-21;
`
}

interface ProductMesh {
  color: number[] | undefined
  volume: number
  min: number[]
  max: number[]
}

interface Extracted {
  result: ExtractResult
  products: Map<string, ProductMesh>
  extraction: IfcGeometryExtraction
  batching: { subtractions: number, cutters: number, passes: number } | undefined
}

let conwayGeometry: ConwayGeometry

/**
 * Parse the fixture, extract it, and measure each product's placed mesh.
 *
 * @param flatten Whether to flatten chains (the default) or evaluate them
 * link by link under the depth budget, as before.
 * @return {Promise<Extracted>} The products by name and the extraction.
 */
async function extractFixture(flatten: boolean): Promise<Extracted> {

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer(Buffer.from(buildFixture(), 'utf8'))

  expect(parser.parseHeader(input)[1]).toBe(ParseResult.COMPLETE)

  const [, model] = parser.parseDataToModel(input)

  expect(model).toBeDefined()

  // Drain counts a previous extraction left.
  conwayGeometry.takeCutterBatchingCounts()

  // The defaults otherwise: CSG depth limited, budget 20.
  const extraction = new IfcGeometryExtraction(conwayGeometry, model!)

  extraction.flattenCsgChains = flatten

  const [result, scene] = extraction.extractIFCGeometryData()
  const batching = conwayGeometry.takeCutterBatchingCounts()
  const products = new Map<string, ProductMesh>()

  for (const [transform, geometry, material, entity] of scene.walk()) {

    const placed = geometry.geometry.clone()

    if (transform !== void 0) {
      // Walks yield values, not a native (conway#817).
      const native = conwayGeometry.getIdentityTransform()

      native.setValues(transform)
      placed.applyTransform(native)
      native.delete()
    }

    const vertices =
      conwayGeometry.floatHeapSlice(placed.GetVertexData(), placed.GetVertexDataSize())
    const indices =
      conwayGeometry.uint32HeapSlice(placed.GetIndexData(), placed.GetIndexDataSize())
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]

    // Interleaved position + normal.
    for (let offset = 0; offset < vertices.length; offset += 6) {
      for (let axis = 0; axis < 3; ++axis) {
        min[axis] = Math.min(min[axis], vertices[offset + axis])
        max[axis] = Math.max(max[axis], vertices[offset + axis])
      }
    }

    // Signed volume by the divergence theorem: the sum of the tetrahedra
    // each triangle makes with the origin.
    let volume = 0

    for (let triangle = 0; triangle < indices.length; triangle += 3) {

      const a = indices[triangle] * 6
      const b = indices[triangle + 1] * 6
      const c = indices[triangle + 2] * 6

      volume += (
        (vertices[a] * ((vertices[b + 1] * vertices[c + 2]) - (vertices[b + 2] * vertices[c + 1]))) -
        (vertices[a + 1] * ((vertices[b] * vertices[c + 2]) - (vertices[b + 2] * vertices[c]))) +
        (vertices[a + 2] * ((vertices[b] * vertices[c + 1]) - (vertices[b + 1] * vertices[c])))
      ) / 6
    }

    placed.delete()

    const name = (entity as unknown as { Name: string | null } | undefined)?.Name ?? ''

    products.set(name, { color: material?.baseColor.slice(0, 3), volume, min, max })
  }

  return { result, products, extraction, batching }
}

let flattened: Extracted
let linkByLink: Extracted

beforeAll(async () => {

  conwayGeometry = new ConwayGeometry()

  expect(await conwayGeometry.initialize()).toBe(true)

  flattened = await extractFixture(true)
  linkByLink = await extractFixture(false)

  expect(flattened.result).toBe(ExtractResult.COMPLETE)
  expect(linkByLink.result).toBe(ExtractResult.COMPLETE)
})

/**
 * A product's volume, failing the test if the product is missing.
 *
 * @param from The extraction.
 * @param name The product's name.
 * @return {number} Its volume in m^3.
 */
function volumeOf(from: Extracted, name: string): number {

  const product = from.products.get(name)

  expect(product).toBeDefined()

  return product!.volume
}

describe('flattened DIFFERENCE chains (conway#800)', () => {

  test('a chain twice the depth budget applies every cut', () => {

    expect(volumeOf(flattened, 'DeepChain'))
        .toBeCloseTo(HOST_VOLUME - (DEEP_COUNT * NOTCH_VOLUME), 3)
  })

  test('link by link, the depth budget drops the innermost cuts', () => {

    // The failure the flattening fixes, kept as the A/B so this file fails
    // if the default ever stops flattening: about half the 40 cuts are lost.
    const missing =
      (volumeOf(linkByLink, 'DeepChain') - (HOST_VOLUME - (DEEP_COUNT * NOTCH_VOLUME))) /
      NOTCH_VOLUME

    expect(missing).toBeGreaterThan(10)
    expect(linkByLink.extraction.csgDepthLimitSkipCount).toBeGreaterThan(0)
  })

  test('only open cutters past the depth budget are left out of a flattened chain', () => {

    // The open chain (25 links) is longer than the budget left at its
    // outermost link (19), so its open cutters are all left out. Every
    // closed cutter, in every other chain, is applied.
    expect(flattened.extraction.csgDepthLimitSkipCount).toBe(OPEN_COUNT)
  })

  test('a chain under the budget gives the same volume either way', () => {

    const expected = HOST_VOLUME - (SHORT_COUNT * NOTCH_VOLUME)

    expect(volumeOf(flattened, 'ShortChain')).toBeCloseTo(expected, 3)
    expect(volumeOf(linkByLink, 'ShortChain')).toBeCloseTo(expected, 3)
  })

  test('touching cutters cut one continuous slot', () => {

    const slot = (((TOUCHING_COUNT - 1) * NOTCH_WIDTH) + NOTCH_WIDTH) * 1 * NOTCH_HEIGHT

    expect(volumeOf(flattened, 'TouchingChain')).toBeCloseTo(HOST_VOLUME - slot, 3)
  })

  test('overlapping cutters remove their union, not their sum', () => {

    const slot =
      (((OVERLAPPING_COUNT - 1) * (NOTCH_WIDTH / 2)) + NOTCH_WIDTH) * 1 * NOTCH_HEIGHT

    expect(volumeOf(flattened, 'OverlappingChain')).toBeCloseTo(HOST_VOLUME - slot, 3)
  })

  test('a half-space repeated in the chain is cut once, and the trim holds', () => {

    const product = flattened.products.get('ClippedChain')

    expect(product).toBeDefined()

    // Re-cutting the clip's own face left stray triangles outside the solid.
    expect(product!.max[2]).toBeCloseTo(CLIPPED_TOP, 3)
    expect(product!.min[2]).toBeCloseTo(0, 3)
    expect(product!.volume)
        .toBeCloseTo(CLIPPED_VOLUME - (CLIPPED_CUT_COUNT * NOTCH_VOLUME), 3)
  })

  test('open cutters never share a kernel pass', () => {

    // Batched, the two sheets' summed winding number classified the whole
    // host as inside them, and the difference removed it.
    expect(volumeOf(flattened, 'OpposedSheetsChain')).toBeCloseTo(HOST_VOLUME, 3)
  })

  test('a flattened chain inherits its base\'s style', () => {

    const product = flattened.products.get('StyledChain')

    expect(product).toBeDefined()
    expect(product!.color).toEqual([1, 0, 0])
    expect(product!.volume).toBeCloseTo(HOST_VOLUME - (STYLED_COUNT * NOTCH_VOLUME), 3)
    expect(linkByLink.products.get('StyledChain')?.color).toEqual([1, 0, 0])
  })

  test('the chains were flattened, and disjoint cutters shared kernel passes', () => {

    // DeepChain, ShortChain, TouchingChain, OverlappingChain, ClippedChain,
    // OpenCutterChain, StyledChain, OpposedSheetsChain.
    expect(flattened.extraction.flattenedCsgChainCount).toBe(8)
    // The ClippedChain's repeated half-space was dropped from its cutters.
    expect(flattened.extraction.flattenedCsgCutterCount).toBe(
        DEEP_COUNT + SHORT_COUNT + TOUCHING_COUNT + OVERLAPPING_COUNT + CLIPPED_CUT_COUNT +
        OPEN_COUNT + STYLED_COUNT + 2)

    const batching = flattened.batching

    expect(batching).toBeDefined()
    // OpposedSheetsChain's subtraction is counted, but its open sheets are
    // not: they take a pass each, outside any batch.
    expect(batching!.subtractions).toBe(7)
    // The open chain's left-out cutters never reach the kernel.
    expect(batching!.cutters).toBe(
        DEEP_COUNT + SHORT_COUNT + TOUCHING_COUNT + OVERLAPPING_COUNT + CLIPPED_CUT_COUNT +
        STYLED_COUNT)

    // Disjoint chains take one pass each; touching ones alternate between
    // two; half-overlapping ones need three (each notch meets the next two).
    expect(batching!.passes).toBe(1 + 1 + 2 + 3 + 1 + 1)

    expect(linkByLink.extraction.flattenedCsgChainCount).toBe(0)
  })
})
