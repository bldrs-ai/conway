/* eslint-disable no-magic-numbers */
// The placement editor, checked by where every product IS after a write:
// re-parse the written file and resolve each product's absolute placement.
// The moved element and its openings must be where the move put them, and
// every other product exactly where it was, whatever shared what.
import { describe, expect, test } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { StepEditOverlay } from '../step/writing/step_edit_overlay'
import { StepSpliceError, writeStepWithOverlayToBuffer } from '../step/writing/step_splice_writer'
import Ifc4x3StepParser from './ifc4x3_step_parser'
import { AnyIfcStepModel } from './ifc_edit_records'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import { IfcPlacementEditor, Matrix4 } from './ifc_placement_edit'
import IfcStepModel from './ifc_step_model'
import IfcStepParser from './ifc_step_parser'


// Who is placed relative to what (storey at z = 3):
//  - wall W (#100) at (5,0,0) from the storey, through #101, which wall W2
//    (#110) shares, and which the column (#400) is placed relative to;
//  - opening O1 (#200) voids W, placed relative to W's #101; the window
//    (#300) fills O1, placed relative to O1's #201;
//  - opening O2 (#210) voids W but is placed relative to the storey,
//    turned 90° about Z;
//  - wall W3 (#120) and its opening O4 (#230) share one placement, #121;
//  - the plate (#800) is placed in 2D, (2,0) from a 2D placement at (1,1);
//  - wall W4 (#820) has a root 2D placement at (2,0), and its opening O5
//    (#830) a 2D one, (1,1) from it;
//  - #13 is one origin placement every relative placement shares.
const fixture = (schema: string) => `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');
FILE_NAME('placements.ifc','2026-12-10T00:00:00',('a'),('b'),'p','s','');
FILE_SCHEMA(('${schema}'));
ENDSEC;
DATA;
#1=IFCPROJECT('0hF0kSTOX3ovkcpuOhkPrX',$,'Placements',$,$,$,$,(#902),#2);
#2=IFCUNITASSIGNMENT((#3));
#3=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#10=IFCCARTESIANPOINT((0.,0.,0.));
#11=IFCDIRECTION((0.,0.,1.));
#12=IFCDIRECTION((1.,0.,0.));
#13=IFCAXIS2PLACEMENT3D(#10,$,$);
#20=IFCLOCALPLACEMENT($,#21);
#21=IFCAXIS2PLACEMENT3D(#22,#11,#12);
#22=IFCCARTESIANPOINT((0.,0.,3.));
#100=IFCWALL('1hF0kSTOX3ovkcpuOhkPrW',$,'W',$,$,#101,#900,$,$);
#101=IFCLOCALPLACEMENT(#20,#102);
#102=IFCAXIS2PLACEMENT3D(#103,$,$);
#103=IFCCARTESIANPOINT((5.,0.,0.));
#110=IFCWALL('1hF0kSTOX3ovkcpuOhkPrV',$,'W2',$,$,#101,$,$,$);
#200=IFCOPENINGELEMENT('2hF0kSTOX3ovkcpuOhkPrA',$,'O1',$,$,#201,#910,$,$);
#201=IFCLOCALPLACEMENT(#101,#13);
#210=IFCOPENINGELEMENT('2hF0kSTOX3ovkcpuOhkPrB',$,'O2',$,$,#211,#910,$,$);
#211=IFCLOCALPLACEMENT(#20,#212);
#212=IFCAXIS2PLACEMENT3D(#213,$,#214);
#213=IFCCARTESIANPOINT((6.,0.,1.));
#214=IFCDIRECTION((0.,1.,0.));
#300=IFCBUILDINGELEMENTPROXY('3hF0kSTOX3ovkcpuOhkPrF',$,'Window',$,$,#301,#900,$,$);
#301=IFCLOCALPLACEMENT(#201,#13);
#400=IFCBUILDINGELEMENTPROXY('4hF0kSTOX3ovkcpuOhkPrC',$,'Column',$,$,#401,$,$,$);
#401=IFCLOCALPLACEMENT(#101,#13);
#500=IFCRELVOIDSELEMENT('5hF0kSTOX3ovkcpuOhkPrA',$,$,$,#100,#200);
#501=IFCRELVOIDSELEMENT('5hF0kSTOX3ovkcpuOhkPrB',$,$,$,#100,#210);
#502=IFCRELFILLSELEMENT('5hF0kSTOX3ovkcpuOhkPrC',$,$,$,#200,#300);
#600=IFCBUILDINGELEMENTPROXY('6hF0kSTOX3ovkcpuOhkPrN',$,'Unplaced',$,$,$,$,$,$);
#601=IFCBUILDINGELEMENTPROXY('6hF0kSTOX3ovkcpuOhkPrP',$,'Point',$,$,#10,$,$,$);
#602=IFCBUILDINGELEMENTPROXY('6hF0kSTOX3ovkcpuOhkPrL',$,'Loop',$,$,#603,$,$,$);
#603=IFCLOCALPLACEMENT(#604,#13);
#604=IFCLOCALPLACEMENT(#603,#13);
#120=IFCWALL('1hF0kSTOX3ovkcpuOhkPr3',$,'W3',$,$,#121,$,$,$);
#121=IFCLOCALPLACEMENT(#20,#102);
#230=IFCOPENINGELEMENT('2hF0kSTOX3ovkcpuOhkPrD',$,'O4',$,$,#121,$,$,$);
#503=IFCRELVOIDSELEMENT('5hF0kSTOX3ovkcpuOhkPrD',$,$,$,#120,#230);
#800=IFCPLATE('8hF0kSTOX3ovkcpuOhkPrP',$,'Plate',$,$,#801,$,$,$);
#801=IFCLOCALPLACEMENT(#802,#803);
#802=IFCLOCALPLACEMENT($,#804);
#803=IFCAXIS2PLACEMENT2D(#806,$);
#804=IFCAXIS2PLACEMENT2D(#805,$);
#805=IFCCARTESIANPOINT((1.,1.));
#806=IFCCARTESIANPOINT((2.,0.));
#820=IFCWALL('8hF0kSTOX3ovkcpuOhkPrW',$,'W4',$,$,#821,$,$,$);
#821=IFCLOCALPLACEMENT($,#803);
#830=IFCOPENINGELEMENT('8hF0kSTOX3ovkcpuOhkPrO',$,'O5',$,$,#831,$,$,$);
#831=IFCLOCALPLACEMENT(#821,#804);
#833=IFCRELVOIDSELEMENT('8hF0kSTOX3ovkcpuOhkPrR',$,$,$,#820,#830);
#700=IFCWALL('7hF0kSTOX3ovkcpuOhkPrW',$,'Bad opening',$,$,#101,$,$,$);
#701=IFCOPENINGELEMENT('7hF0kSTOX3ovkcpuOhkPrO',$,'Unplaced opening',$,$,$,$,$,$);
#702=IFCRELVOIDSELEMENT('7hF0kSTOX3ovkcpuOhkPrR',$,$,$,#700,#701);
#900=IFCPRODUCTDEFINITIONSHAPE($,$,(#901));
#901=IFCSHAPEREPRESENTATION(#902,'Body','SweptSolid',(#903));
#902=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#13,$);
#903=IFCEXTRUDEDAREASOLID(#904,#13,#11,1.);
#904=IFCRECTANGLEPROFILEDEF(.AREA.,$,#905,2.,2.);
#905=IFCAXIS2PLACEMENT2D(#906,$);
#906=IFCCARTESIANPOINT((0.,0.));
#910=IFCPRODUCTDEFINITIONSHAPE($,$,(#911));
#911=IFCSHAPEREPRESENTATION(#902,'Body','SweptSolid',(#912));
#912=IFCEXTRUDEDAREASOLID(#913,#13,#11,1.);
#913=IFCRECTANGLEPROFILEDEF(.AREA.,$,#905,0.5,0.5);
ENDSEC;
END-ISO-10303-21;
`

const W = 100
const W2 = 110
const O1 = 200
const O2 = 210
const WINDOW = 300
const COLUMN = 400
const W3 = 120
const O4 = 230
const PLATE = 800
const W4 = 820
const O5 = 830
const PRODUCTS = [W, W2, O1, O2, WINDOW, COLUMN, W3, O4, PLATE, W4, O5]

const encoder = new TextEncoder()
const decoder = new TextDecoder()


/**
 * A placement as a transform: axes and origin.
 *
 * @param x Local +X.
 * @param y Local +Y.
 * @param t The origin.
 * @return {Matrix4} Column-major.
 */
function axes(x: number[], y: number[], t: number[]): Matrix4 {

  const z = [
    (x[1] * y[2]) - (x[2] * y[1]),
    (x[2] * y[0]) - (x[0] * y[2]),
    (x[0] * y[1]) - (x[1] * y[0]),
  ]

  return [...x, 0, ...y, 0, ...z, 0, ...t, 1]
}

/**
 * A translation.
 *
 * @param t The offset.
 * @return {Matrix4} Column-major.
 */
function translation(t: number[]): Matrix4 {
  return axes([1, 0, 0], [0, 1, 0], t)
}

// Where everything is before an edit.
const BEFORE: Record<number, Matrix4> = {
  [W]: translation([5, 0, 3]),
  [W2]: translation([5, 0, 3]),
  [O1]: translation([5, 0, 3]),
  [O2]: axes([0, 1, 0], [-1, 0, 0], [6, 0, 4]),
  [WINDOW]: translation([5, 0, 3]),
  [COLUMN]: translation([5, 0, 3]),
  [W3]: translation([5, 0, 3]),
  [O4]: translation([5, 0, 3]),
  [PLATE]: translation([3, 1, 0]),
  [W4]: translation([2, 0, 0]),
  [O5]: translation([3, 1, 0]),
}


/**
 * Parse IFC text.
 *
 * @param text The file.
 * @return {AnyIfcStepModel} The model.
 */
function parse(text: string | Uint8Array): AnyIfcStepModel {

  const bytes = typeof text === 'string' ? encoder.encode(text) : text
  const is4x3 = decoder.decode(bytes.subarray(0, 400)).includes('IFC4X3')
  const parser = is4x3 ? Ifc4x3StepParser.Instance : IfcStepParser.Instance
  const input = new ParsingBuffer(bytes)

  expect(parser.parseHeader(input)[1]).toBe(ParseResult.COMPLETE)

  const [result, model] = parser.parseDataToModel(input)

  expect(result).toBe(ParseResult.COMPLETE)

  return model as AnyIfcStepModel
}


/**
 * Every product's absolute placement in a written file, read back.
 *
 * @param bytes The file.
 * @return {Promise<Record<number, Matrix4>>} Product → its placement.
 */
async function placements(bytes: Uint8Array): Promise<Record<number, Matrix4>> {

  const model = parse(bytes)
  const reader = new IfcPlacementEditor(model, new StepEditOverlay(model.maxIndexedExpressID + 1))
  const result: Record<number, Matrix4> = {}

  for (const product of PRODUCTS) {
    result[product] = await reader.absolutePlacementOf(product)
  }

  return result
}


/**
 * Expect two transforms equal to rounding.
 *
 * @param actual The transform found.
 * @param expected The one expected.
 * @param label What it is, for the message.
 */
function expectNear(actual: ArrayLike<number>, expected: Matrix4, label: string): void {

  const rounded = (m: ArrayLike<number>) =>
    Array.from(m, (value) => Math.round(value * 1e9) / 1e9 + 0)

  expect({label, m: rounded(actual)}).toEqual({label, m: rounded(expected)})
}


/**
 * A fresh source, editor and overlay.
 *
 * @param schema The FILE_SCHEMA.
 * @return {object} The parts.
 */
function setUp(schema = 'IFC4') {

  const source = parse(fixture(schema))
  const overlay = new StepEditOverlay(source.maxIndexedExpressID + 1)
  const editor = new IfcPlacementEditor(source, overlay)
  const write = () => writeStepWithOverlayToBuffer(source, overlay)

  return {source, overlay, editor, write}
}


describe('IfcPlacementEditor', () => {

  test('the fixture reads as its comment says', async () => {

    const {write} = setUp()
    const found = await placements(await write())

    for (const product of PRODUCTS) {
      expectNear(found[product], BEFORE[product], `#${product}`)
    }
  })

  test('setPlacement moves the element and its openings, and nothing else', async () => {

    const {overlay, editor, write} = setUp()
    // 90° about Z, at (1,2,0) from the storey.
    const result = await editor.setPlacement(W, {
      location: [1, 2, 0], axis: [0, 0, 1], refDirection: [0, 1, 0],
    })

    expect(result.kind).toBe('placed')
    expect(result.followers).toEqual([O1, O2])

    const found = await placements(await write())
    const moved = axes([0, 1, 0], [-1, 0, 0], [1, 2, 3])

    expectNear(found[W], moved, 'W')
    // O1 was placed relative to W: it is again, so it moves exactly.
    expectNear(found[O1], moved, 'O1')
    // O2 was placed relative to the storey: moved by W's delta,
    // (6,0,4) - (5,0,3) turned 90° and put at (1,2,3), its own turn
    // doubled.
    expectNear(found[O2], axes([-1, 0, 0], [0, -1, 0], [1, 3, 4]), 'O2')

    // The shared placement and everything relative to it stay.
    for (const product of [W2, WINDOW, COLUMN]) {
      expectNear(found[product], BEFORE[product], `#${product}`)
    }

    // No source placement record was edited; only the moved products.
    expect([...overlay.replaced.keys()].sort()).toEqual([W, O1, O2])
  })

  test('a second move rewrites the placement it made, and openings follow', async () => {

    const {overlay, editor, write} = setUp()
    const first = await editor.setPlacement(W, {
      location: [1, 2, 0], axis: [0, 0, 1], refDirection: [0, 1, 0],
    })
    const appended = overlay.appended.length
    const second = await editor.transformPlacement(W, translation([0, 0, 1]))

    expect(second).toEqual({kind: 'updated', placement: first.placement, followers: [O1, O2]})
    expect(overlay.appended.length).toBe(appended)

    const found = await placements(await write())

    expectNear(found[W], axes([0, 1, 0], [-1, 0, 0], [1, 2, 4]), 'W')
    expectNear(found[O1], axes([0, 1, 0], [-1, 0, 0], [1, 2, 4]), 'O1')
    expectNear(found[O2], axes([-1, 0, 0], [0, -1, 0], [1, 3, 5]), 'O2')

    for (const product of [W2, WINDOW, COLUMN]) {
      expectNear(found[product], BEFORE[product], `#${product}`)
    }
  })

  test('transformPlacement applies a world delta', async () => {

    const {editor, write} = setUp()
    // 90° about the world Z axis, through the origin.
    const turn = axes([0, 1, 0], [-1, 0, 0], [0, 0, 0])

    await editor.transformPlacement(W, turn)

    const found = await placements(await write())

    expectNear(found[W], axes([0, 1, 0], [-1, 0, 0], [0, 5, 3]), 'W')
    expectNear(found[O1], axes([0, 1, 0], [-1, 0, 0], [0, 5, 3]), 'O1')
    expectNear(found[O2], axes([-1, 0, 0], [0, -1, 0], [0, 6, 4]), 'O2')
    expectNear(found[W2], BEFORE[W2], 'W2')
  })

  test('an opening moved on its own, then its element: both moves hold', async () => {

    const {editor, write} = setUp()

    await editor.transformPlacement(O1, translation([0, 1, 0]))
    await editor.transformPlacement(W, translation([1, 0, 0]))

    const found = await placements(await write())

    expectNear(found[W], translation([6, 0, 3]), 'W')
    expectNear(found[O1], translation([6, 1, 3]), 'O1')
    expectNear(found[O2], axes([0, 1, 0], [-1, 0, 0], [7, 0, 4]), 'O2')
    // The window filled O1 relative to its old placement: it stays.
    expectNear(found[WINDOW], BEFORE[WINDOW], 'Window')
  })

  test('an opening that shared its element\'s placement moves on its own', async () => {

    const {editor, write} = setUp()
    const wall = await editor.transformPlacement(W3, translation([0, 5, 0]))

    expect(wall.followers).toEqual([O4])

    // The opening shares the wall's new placement; moving it alone must
    // detach it, not rewrite the shared one.
    const opening = await editor.transformPlacement(O4, translation([2, 0, 0]))

    expect(opening.kind).toBe('placed')
    expect(opening.placement).not.toBe(wall.placement)

    let found = await placements(await write())

    expectNear(found[W3], translation([5, 5, 3]), 'W3')
    expectNear(found[O4], translation([7, 5, 3]), 'O4')

    // The wall, moved again, still carries its opening.
    await editor.transformPlacement(W3, translation([0, 0, 1]))
    found = await placements(await write())

    expectNear(found[W3], translation([5, 5, 4]), 'W3')
    expectNear(found[O4], translation([7, 5, 4]), 'O4')
  })

  test('an axis along +X without a refDirection takes IFC\'s +Y', async () => {

    const {editor, write} = setUp()

    await editor.setPlacement(COLUMN, {location: [0, 0, 0], axis: [1, 0, 0]})

    const found = await placements(await write())

    // IfcFirstProjAxis: X = (0,1,0); Y = Z × X = (0,0,1).
    expectNear(found[COLUMN], axes([0, 1, 0], [0, 0, 1], [5, 0, 3]), 'Column')
  })

  test('under a 2D parent a placement stays 2D, and cannot leave the plane', async () => {

    const {overlay, editor, write} = setUp()

    // A quarter turn about Z, then a step along X: both in the plane.
    await editor.transformPlacement(PLATE, axes([0, 1, 0], [-1, 0, 0], [0, 0, 0]))
    await editor.transformPlacement(PLATE, translation([1, 0, 0]))

    const types = overlay.appended.map((record) => record.typeName)

    // IfcCorrectLocalPlacement: no 3D placement under a 2D one.
    expect(types).toContain('IFCAXIS2PLACEMENT2D')
    expect(types).not.toContain('IFCAXIS2PLACEMENT3D')

    const found = await placements(await write())

    // (3,1) turned a quarter about the origin is (-1,3); then +1 in X.
    expectNear(found[PLATE], axes([0, 1, 0], [-1, 0, 0], [0, 3, 0]), 'Plate')

    const lifted = setUp()

    await expect(lifted.editor.transformPlacement(PLATE, translation([0, 0, 1])))
        .rejects.toThrow(/2D placement: it can only move within that plane/)
    expect(lifted.overlay.isEmpty).toBe(true)
  })

  test('an opening re-related from a 2D parent to a 3D one gets a 3D axis', async () => {

    const {overlay, editor, write} = setUp()

    // In W4's plane: O5's own placement is minted 2D.
    await editor.transformPlacement(O5, translation([1, 0, 0]))
    // W4 is at the root, so it may leave the plane: its new placement is
    // 3D, and O5 is re-related to it.
    await editor.transformPlacement(W4, translation([0, 0, 1]))
    // O5's parent is 3D now, so its next move is 3D.
    await editor.transformPlacement(O5, translation([0, 0, 1]))

    const found = await placements(await write())

    expectNear(found[W4], translation([2, 0, 1]), 'W4')
    expectNear(found[O5], translation([4, 1, 2]), 'O5')

    // Every 2D axis still holds 2D values (LocationIs2D, RefDirIs2D).
    const appended = new Map(overlay.appended.map((record) => [record.expressID, record]))
    // The editor writes its own records' arguments as text: `#n`, `(x,y)`.
    const dimension = (arg: unknown) =>
      String(appended.get(Number(String(arg).slice(1)))?.args[0]).split(',').length

    for (const record of overlay.appended) {
      if (record.typeName === 'IFCAXIS2PLACEMENT2D') {
        expect(record.args.map(dimension)).toEqual([2, 2])
      }
    }
  })

  test('the written placements are where conway\'s extraction puts them', async () => {

    const {editor, write} = setUp()

    await editor.setPlacement(W, {
      location: [1, 2, 0], axis: [0, 0, 1], refDirection: [0, 1, 0],
    })

    const written = await write()
    const model = parse(written) as IfcStepModel
    const geometry = new ConwayGeometry()

    expect(await geometry.initialize()).toBe(true)

    const extraction = new IfcGeometryExtraction(geometry, model)

    extraction.extractIFCGeometryData()

    const reader = new IfcPlacementEditor(model, new StepEditOverlay(model.maxIndexedExpressID + 1))
    const extracted = async (product: number) => {

      const placement = (model.getElementByExpressID(product) as unknown as { ObjectPlacement: { localID: number } })
          .ObjectPlacement
      const transform = extraction.scene.getTransform(placement.localID)

      expect(transform).toBeDefined()

      return transform!.absoluteTransform
    }

    for (const product of [W, O1, O2, WINDOW]) {
      expectNear(await extracted(product), await reader.absolutePlacementOf(product), `#${product}`)
    }
  })

  test('IFC4X3 reads and writes the same way', async () => {

    const {editor, write} = setUp('IFC4X3')

    await editor.transformPlacement(W, translation([0, 0, 1]))

    const found = await placements(await write())

    expectNear(found[W], translation([5, 0, 4]), 'W')
    expectNear(found[O2], axes([0, 1, 0], [-1, 0, 0], [6, 0, 5]), 'O2')
    expectNear(found[W2], BEFORE[W2], 'W2')
  })

  test('refusals write nothing', async () => {

    const cases: [string, (editor: IfcPlacementEditor) => Promise<unknown>, RegExp][] = [
      ['not a product', (editor) => editor.setPlacement(20, {location: [0, 0, 0]}), /not an IfcProduct/],
      ['no placement', (editor) => editor.setPlacement(600, {location: [0, 0, 0]}), /no ObjectPlacement/],
      ['not a local placement',
        (editor) => editor.setPlacement(601, {location: [0, 0, 0]}), /not an IfcLocalPlacement/],
      ['a cycle', (editor) => editor.setPlacement(602, {location: [0, 0, 0]}), /relative to itself/],
      ['an opening that cannot follow',
        (editor) => editor.setPlacement(700, {location: [0, 0, 0]}), /#701 has no ObjectPlacement/],
      ['a scaled delta',
        (editor) => editor.transformPlacement(W, axes([2, 0, 0], [0, 2, 0], [0, 0, 0])), /rigidly/],
      ['a mirrored delta',
        (editor) => editor.transformPlacement(W, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
        /rigidly/],
      ['parallel axes',
        (editor) => editor.setPlacement(W, {location: [0, 0, 0], axis: [0, 0, 1], refDirection: [0, 0, 2]}),
        /parallel/],
      ['a zero axis',
        (editor) => editor.setPlacement(W, {location: [0, 0, 0], axis: [0, 0, 0]}), /zero-length/],
      ['a bad location',
        (editor) => editor.setPlacement(W, {location: [0, NaN, 0] as unknown as [number, number, number]}),
        /three finite numbers/],
    ]

    for (const [label, edit, message] of cases) {

      const {overlay, editor} = setUp()

      await expect(edit(editor)).rejects.toThrow(StepSpliceError)
      await expect(edit(editor)).rejects.toThrow(message)
      expect({label, empty: overlay.isEmpty}).toEqual({label, empty: true})
    }
  })
})
