/* eslint-disable no-magic-numbers */
// The property editor's copy-on-write, checked by what each object READS:
// after an edit, re-parse the written file and resolve every object's
// psets and values through its IfcRelDefinesByProperties. The edited object
// must read the new value and every other object exactly what it read
// before, whoever shared what with whom.
import * as fs from 'fs'

import { describe, expect, test } from '@jest/globals'

import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { recordBody } from '../step/writing/step_attribute_edit'
import { StepEditOverlay } from '../step/writing/step_edit_overlay'
import { splitStepArguments } from '../step/writing/step_record_arguments'
import { StepSpliceError, writeStepWithOverlayToBuffer } from '../step/writing/step_splice_writer'
import { STEP_NULL, stepEnum, stepTyped } from '../step/writing/step_value_encoder'
import { IfcPropertySet, IfcRelDefinesByProperties } from './ifc4_gen'
import {
  IfcPropertySet as Ifc4x3PropertySet,
  IfcRelDefinesByProperties as Ifc4x3RelDefinesByProperties,
} from './ifc4x3_gen'
import Ifc4x3StepModel from './ifc4x3_step_model'
import Ifc4x3StepParser from './ifc4x3_step_parser'
import { AnyIfcStepModel, IfcPropertyEditor } from './ifc_property_edit'
import IfcStepModel from './ifc_step_model'
import IfcStepParser from './ifc_step_parser'


// Who shares what:
//  - pset #5 is read by walls A (#2) and B (#3) through one rel, #6;
//  - pset #9 is wall C's (#7) alone, but its property #8 is also in #11;
//  - pset #11 is read by B through rel #12 and by wall D (#14) through #15.
const FIXTURE = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('psets.ifc','2026-12-09T00:00:00',('a'),('b'),'p','s','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1= IFCOWNERHISTORY($,$,$,.ADDED.,$,$,$,0);
#2= IFCWALL('2O2Fr$t4X7Zf8NOew3FLOA',#1,'Wall A',$,$,$,$,$,$);
#3= IFCWALL('2O2Fr$t4X7Zf8NOew3FLOB',#1,'Wall B',$,$,$,$,$,$);
#4= IFCPROPERTYSINGLEVALUE('Width','kept, (with commas)',IFCLENGTHMEASURE(0.25),$);
#5= IFCPROPERTYSET('3O2Fr$t4X7Zf8NOew3FLOA',#1,'Pset_WallCommon','Gr\\X2\\00F6\\X0\\\\X2\\00DF\\X0\\e',(#4));
#6= IFCRELDEFINESBYPROPERTIES('1O2Fr$t4X7Zf8NOew3FLOA',#1,'shared',$,(#2,#3),#5);
#7= IFCWALL('2O2Fr$t4X7Zf8NOew3FLOC',#1,'Wall C',$,$,$,$,$,$);
#8= IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);
#9= IFCPROPERTYSET('3O2Fr$t4X7Zf8NOew3FLOC',#1,'Pset_WallCommon',$,(#8,#13,#16));
#10= IFCRELDEFINESBYPROPERTIES('1O2Fr$t4X7Zf8NOew3FLOC',#1,$,$,(#7),#9);
#11= IFCPROPERTYSET('3O2Fr$t4X7Zf8NOew3FLOX',#1,'Pset_Extra',$,(#8));
#12= IFCRELDEFINESBYPROPERTIES('1O2Fr$t4X7Zf8NOew3FLOB',#1,$,$,(#3),#11);
#13= IFCPROPERTYSINGLEVALUE('Status',$,IFCLABEL('New'),$);
#14= IFCWALL('2O2Fr$t4X7Zf8NOew3FLOD',$,'Wall D',$,$,$,$,$,$);
#15= IFCRELDEFINESBYPROPERTIES('1O2Fr$t4X7Zf8NOew3FLOD',#1,$,$,(#14),#11);
#16= IFCPROPERTYENUMERATEDVALUE('Kind',$,(IFCLABEL('x')),$);
ENDSEC;
END-ISO-10303-21;
`

const WALLS = [2, 3, 7, 14]

const encoder = new TextEncoder()
const decoder = new TextDecoder()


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
 * What each object reads: pset name → property name → NominalValue as
 * written, resolved through the parsed rels.
 *
 * @param model The model.
 * @return {Promise<Map>} Object express ID → its psets.
 */
async function reads(
    model: AnyIfcStepModel): Promise<Map<number, Record<string, Record<string, string>>>> {

  const result = new Map<number, Record<string, Record<string, string>>>()
  const rels = model instanceof Ifc4x3StepModel ?
    [...model.types(Ifc4x3RelDefinesByProperties)] :
    [...(model as IfcStepModel).types(IfcRelDefinesByProperties)]

  for (const rel of rels) {

    const definition = rel.RelatingPropertyDefinition as unknown
    // IFC4's IFCPROPERTYSETDEFINITIONSET((…)) reads as a wrapper whose
    // Value is the member list.
    const members = (definition as { Value?: unknown[] }).Value ?? [definition]

    for (const pset of members) {
      if (pset instanceof IfcPropertySet || pset instanceof Ifc4x3PropertySet) {
        await readSet(pset, rel.RelatedObjects as { expressID?: number }[])
      }
    }
  }

  return result

  /**
   * Record what a pset's objects read through it.
   *
   * @param pset The pset.
   * @param objects The rel's objects.
   */
  async function readSet(
      pset: IfcPropertySet | Ifc4x3PropertySet,
      objects: { expressID?: number }[]): Promise<void> {

    const values: Record<string, string> = {}

    for (const property of pset.HasProperties) {

      const args = splitStepArguments(await recordBody(model, property.expressID as number))

      values[property.Name] = decoder.decode(args[2] as Uint8Array)
    }

    // A list may name an object twice; it reads the set once.
    for (const id of new Set(objects.map((object) => object.expressID as number))) {

      const psets = result.get(id) ?? {}

      expect(psets[pset.Name as string]).toBeUndefined()
      psets[pset.Name as string] = values
      result.set(id, psets)
    }
  }
}


/**
 * Apply edits with a fresh editor, write, re-parse.
 *
 * @param edit The edits.
 * @param text The source file.
 * @return {Promise<object>} The written text, its model, and the editor's results.
 */
async function edited<T>(
    edit: (editor: IfcPropertyEditor) => Promise<T>,
    text: string = FIXTURE): Promise<{ text: string, model: AnyIfcStepModel, result: T }> {

  const source = parse(text)
  const overlay = new StepEditOverlay(source.maxIndexedExpressID + 1)
  let counter = 0
  const editor = new IfcPropertyEditor(source, overlay, {
    // Deterministic GlobalIds: 16 bytes of one counter value each.
    // (ifc_global_id.test.ts checks the encoding against IfcOpenShell's.)
    random: (bytes) => bytes.fill(++counter),
  })
  const result = await edit(editor)
  const written = decoder.decode(await writeStepWithOverlayToBuffer(source, overlay))

  return { text: written, model: parse(written), result }
}


/**
 * Expect only `objectID` to read differently, and only in `change`.
 *
 * @param before Reads before.
 * @param after Reads after.
 * @param objectID The edited object.
 * @param change What it should read now, merged over what it read.
 */
function expectOnly(
    before: Map<number, Record<string, Record<string, string>>>,
    after: Map<number, Record<string, Record<string, string>>>,
    objectID: number,
    change: Record<string, Record<string, string>>): void {

  for (const wall of WALLS) {

    if (wall !== objectID) {
      expect(after.get(wall)).toEqual(before.get(wall))
      continue
    }

    const expected = structuredClone(before.get(wall) ?? {})

    for (const [pset, values] of Object.entries(change)) {
      expected[pset] = { ...(expected[pset] ?? {}), ...values }
    }

    expect(after.get(wall)).toEqual(expected)
  }
}


describe('IfcPropertyEditor', () => {

  test('a property nothing else reads is set in place', async () => {

    const before = await reads(parse(FIXTURE))
    const { text, model, result } = await edited((editor) =>
      editor.setProperty(7, 'Pset_WallCommon', 'Status', stepTyped('IFCLABEL', 'Old')))

    expect(result).toEqual({ kind: 'updated', property: 13, propertySet: 9, relation: 10 })
    expect(text).toBe(FIXTURE.replace(`IFCLABEL('New')`, `IFCLABEL('Old')`))
    expectOnly(before, await reads(model), 7, { Pset_WallCommon: { Status: `IFCLABEL('Old')` } })
  })

  test('a property another pset also holds is replaced, not changed', async () => {

    const before = await reads(parse(FIXTURE))
    const { text, model, result } = await edited((editor) =>
      editor.setProperty(7, 'Pset_WallCommon', 'IsExternal', stepTyped('IFCBOOLEAN', stepEnum('F'))))

    expect(result).toEqual({ kind: 'replaced', property: 17, propertySet: 9, relation: 10 })
    expect(text).toContain(`#8= IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$);`)
    expect(text).toContain(`#9= IFCPROPERTYSET('3O2Fr$t4X7Zf8NOew3FLOC',#1,'Pset_WallCommon',$,(#17,#13,#16));`)
    expect(text).toContain(`#17=IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.F.),$);`)
    expectOnly(before, await reads(model), 7,
        { Pset_WallCommon: { IsExternal: 'IFCBOOLEAN(.F.)' } })
  })

  test('a property the pset lacks is added to it', async () => {

    const before = await reads(parse(FIXTURE))
    const { text, model, result } = await edited((editor) =>
      editor.setProperty(7, 'Pset_WallCommon', 'FireRating', stepTyped('IFCLABEL', 'REI 60')))

    expect(result).toEqual({ kind: 'added', property: 17, propertySet: 9, relation: 10 })
    expect(text).toContain(`(#8,#13,#16,#17));`)
    expectOnly(before, await reads(model), 7,
        { Pset_WallCommon: { FireRating: `IFCLABEL('REI 60')` } })
  })

  test('a pset other objects share through its rel is copied for the edited one', async () => {

    const before = await reads(parse(FIXTURE))
    const { text, model, result } = await edited((editor) =>
      editor.setProperty(2, 'Pset_WallCommon', 'Width', stepTyped('IFCLENGTHMEASURE', 0.3)))

    expect(result).toEqual({ kind: 'copied', property: 17, propertySet: 18, relation: 19 })
    // Wall A leaves the shared rel; the copy keeps the pset's own
    // OwnerHistory, Name and (escaped, untouched) Description, the new rel
    // the shared rel's Name. The property keeps its Description.
    expect(text).toContain(`#6= IFCRELDEFINESBYPROPERTIES('1O2Fr$t4X7Zf8NOew3FLOA',#1,'shared',$,(#3),#5);`)
    expect(text).toContain(
        `#17=IFCPROPERTYSINGLEVALUE('Width','kept, (with commas)',IFCLENGTHMEASURE(0.3),$);\n` +
        `#18=IFCPROPERTYSET('010G410G510O410G410G41',#1,'Pset_WallCommon',` +
        `'Gr\\X2\\00F6\\X0\\\\X2\\00DF\\X0\\e',(#17));\n` +
        `#19=IFCRELDEFINESBYPROPERTIES('020W820W920e820W820W82',#1,'shared',$,(#2),#18);\n`)
    expectOnly(before, await reads(model), 2,
        { Pset_WallCommon: { Width: 'IFCLENGTHMEASURE(0.3)' } })
  })

  test('a pset shared through other rels is copied and the object\'s rel repointed', async () => {

    const before = await reads(parse(FIXTURE))
    const { text, model, result } = await edited((editor) =>
      editor.setProperty(3, 'Pset_Extra', 'IsExternal', stepTyped('IFCBOOLEAN', stepEnum('F'))))

    expect(result).toEqual({ kind: 'copied', property: 17, propertySet: 18, relation: 12 })
    expect(text).toContain(`#12= IFCRELDEFINESBYPROPERTIES('1O2Fr$t4X7Zf8NOew3FLOB',#1,$,$,(#3),#18);`)
    expect(text).toContain(`#15= IFCRELDEFINESBYPROPERTIES('1O2Fr$t4X7Zf8NOew3FLOD',#1,$,$,(#14),#11);`)
    expectOnly(before, await reads(model), 3,
        { Pset_Extra: { IsExternal: 'IFCBOOLEAN(.F.)' } })
  })

  test('a pset the object lacks is created, with the object\'s OwnerHistory', async () => {

    const before = await reads(parse(FIXTURE))
    const { text, model, result } = await edited(async (editor) => [
      await editor.setProperty(2, 'Pset_New', 'Note', stepTyped('IFCTEXT', 'hi')),
      // Wall D has no OwnerHistory; IFC4 lets the new records go without.
      await editor.setProperty(14, 'Pset_New', 'Note', STEP_NULL),
    ])

    expect(result).toEqual([
      { kind: 'created', property: 17, propertySet: 18, relation: 19 },
      { kind: 'created', property: 20, propertySet: 21, relation: 22 },
    ])
    expect(text).toContain(
        `#17=IFCPROPERTYSINGLEVALUE('Note',$,IFCTEXT('hi'),$);\n` +
        `#18=IFCPROPERTYSET('010G410G510O410G410G41',#1,'Pset_New',$,(#17));\n` +
        `#19=IFCRELDEFINESBYPROPERTIES('020W820W920e820W820W82',#1,$,$,(#2),#18);\n`)
    expect(text).toContain(`#21=IFCPROPERTYSET('030mC30mD30uC30mC30mC3',$,'Pset_New',$,(#20));`)

    const after = await reads(model)

    expect(after.get(2)?.Pset_New).toEqual({ Note: `IFCTEXT('hi')` })
    expect(after.get(14)?.Pset_New).toEqual({ Note: '$' })

    for (const wall of [3, 7]) {
      expect(after.get(wall)).toEqual(before.get(wall))
    }
  })

  test('later edits build on earlier ones', async () => {

    const before = await reads(parse(FIXTURE))
    const { model, result } = await edited(async (editor) => [
      await editor.setProperty(2, 'Pset_WallCommon', 'Width', stepTyped('IFCLENGTHMEASURE', 0.3)),
      // Now wall A's own copy and property: in place, on appended records.
      await editor.setProperty(2, 'Pset_WallCommon', 'Width', stepTyped('IFCLENGTHMEASURE', 0.4)),
      await editor.setProperty(2, 'Pset_WallCommon', 'Status', stepTyped('IFCLABEL', 'A')),
      // Wall B is now the shared rel's only object: its pset is its own.
      await editor.setProperty(3, 'Pset_WallCommon', 'Width', stepTyped('IFCLENGTHMEASURE', 0.5)),
    ])

    expect(result.map((edit) => edit.kind)).toEqual(['copied', 'updated', 'added', 'updated'])
    expect(result[1].property).toBe(result[0].property)

    const after = await reads(model)

    expect(after.get(2)?.Pset_WallCommon).toEqual({
      Width: 'IFCLENGTHMEASURE(0.4)', Status: `IFCLABEL('A')`,
    })
    expect(after.get(3)?.Pset_WallCommon).toEqual({ Width: 'IFCLENGTHMEASURE(0.5)' })

    for (const wall of [7, 14]) {
      expect(after.get(wall)).toEqual(before.get(wall))
    }
  })

  test.each([
    ['an IfcComplexProperty', `#17= IFCCOMPLEXPROPERTY('Group',$,'Usage',(#13));`],
    ['an IfcExtendedProperties', `#17= IFCMATERIALPROPERTIES('Pset_Steel',$,(#13),#18);\n` +
      `#18= IFCMATERIAL('Steel',$,$);`],
  ])('a property %s also holds is replaced, not changed', async (_holder, records) => {

    const text = FIXTURE.replace('ENDSEC;\nEND-ISO', `${records}\nENDSEC;\nEND-ISO`)
    const { text: out, result } = await edited((editor) =>
      editor.setProperty(7, 'Pset_WallCommon', 'Status', stepTyped('IFCLABEL', 'Old')), text)

    expect(result.kind).toBe('replaced')
    expect(out).toContain(`#13= IFCPROPERTYSINGLEVALUE('Status',$,IFCLABEL('New'),$);`)
    expect(out).toContain(`(#8,#${result.property},#16));`)
  })

  test('a pset a type object also holds is copied for the occurrence', async () => {

    const text = FIXTURE.replace('ENDSEC;\nEND-ISO',
        `#17= IFCWALLTYPE('2O2Fr$t4X7Zf8NOew3FLOT',#1,'Type',$,$,(#9),$,$,$,.STANDARD.);\n` +
        'ENDSEC;\nEND-ISO')
    const { text: out, model, result } = await edited((editor) =>
      editor.setProperty(7, 'Pset_WallCommon', 'Status', stepTyped('IFCLABEL', 'Old')), text)

    // Wall C's rel is its own, so it is repointed; the type keeps #9 as is.
    expect(result).toEqual({ kind: 'copied', property: 18, propertySet: 19, relation: 10 })
    expect(out).toContain(`#9= IFCPROPERTYSET('3O2Fr$t4X7Zf8NOew3FLOC',#1,'Pset_WallCommon',$,(#8,#13,#16));`)
    expect(out).toContain(`#13= IFCPROPERTYSINGLEVALUE('Status',$,IFCLABEL('New'),$);`)
    expect(out).toContain(`(#7),#19);`)
    expect((await reads(model)).get(7)?.Pset_WallCommon.Status).toBe(`IFCLABEL('Old')`)
  })

  describe('IFCPROPERTYSETDEFINITIONSET', () => {

    // data/property_definition_set.ifc: rel #10 relates walls #1, #2 to the
    // set (#20,#21); #11 relates #1 to #22; #12 relates #3 (listed twice) to
    // the set (#23,#22,#20).
    const DEFINITION_SETS = fs.readFileSync('data/property_definition_set.ifc', 'utf8')
    const DEF_WALLS = [1, 2, 3]

    /**
     * Expect only `objectID` to read differently, as `change` says.
     *
     * @param before Reads before.
     * @param after Reads after.
     * @param objectID The edited wall.
     * @param change Its changed psets.
     */
    function expectOnlyWall(
        before: Map<number, Record<string, Record<string, string>>>,
        after: Map<number, Record<string, Record<string, string>>>,
        objectID: number,
        change: Record<string, Record<string, string>>): void {

      for (const wall of DEF_WALLS) {
        if (wall !== objectID) {
          expect(after.get(wall)).toEqual(before.get(wall))
        }
      }

      const expected = structuredClone(before.get(objectID) ?? {})

      for (const [pset, values] of Object.entries(change)) {
        expected[pset] = { ...(expected[pset] ?? {}), ...values }
      }

      expect(after.get(objectID)).toEqual(expected)
    }

    test('a pset another object reads through a definition set is copied', async () => {

      const before = await reads(parse(DEFINITION_SETS))
      const { text, model, result } = await edited((editor) =>
        editor.setProperty(1, 'Third', 'New', stepTyped('IFCLABEL', 'x')), DEFINITION_SETS)

      // Wall 3 reads #22 through #12's set, so #22 is not wall 1's alone.
      expect(result).toMatchObject({ kind: 'copied', relation: 11 })
      expect(text).toContain(`IFCPROPERTYSET('0DefSetFixtureSet00022',$,'Third',$,(#33,#34));`)
      expectOnlyWall(before, await reads(model), 1, { Third: { New: `IFCLABEL('x')` } })
    })

    test('a member of a shared definition set is copied with its siblings', async () => {

      const before = await reads(parse(DEFINITION_SETS))
      const { text, model, result } = await edited((editor) =>
        editor.setProperty(1, 'First', 'A', stepTyped('IFCLENGTHMEASURE', 2.)), DEFINITION_SETS)

      // Wall 1 leaves #10 and gets its own rel to (copy, #21): it still
      // reads Second.
      expect(result.kind).toBe('copied')
      expect(text).toContain(
          `#10= IFCRELDEFINESBYPROPERTIES('0DefSetFixtureRel00010',$,$,$,(#2),` +
          'IFCPROPERTYSETDEFINITIONSET((#20,#21)));')
      expect(text).toContain(
          `$,$,$,(#1),IFCPROPERTYSETDEFINITIONSET((#${result.propertySet},#21)));`)
      expectOnlyWall(before, await reads(model), 1, { First: { A: 'IFCLENGTHMEASURE(2.)' } })
    })

    test('an object listed twice is one object, and its set member is swapped in place', async () => {

      const before = await reads(parse(DEFINITION_SETS))
      const { text, model, result } = await edited((editor) =>
        editor.setProperty(3, 'Third', 'New', stepTyped('IFCLABEL', 'y')), DEFINITION_SETS)

      // #22 is shared with wall 1 (#11); #12's only object is wall 3, so #12
      // is repointed, keeping its list as written and its other members.
      expect(result).toMatchObject({ kind: 'copied', relation: 12 })
      expect(text).toContain(
          `#12= IFCRELDEFINESBYPROPERTIES('0DefSetFixtureRel00012',$,$,$,(#3,#3),` +
          `IFCPROPERTYSETDEFINITIONSET((#23,#${result.propertySet},#20)));`)
      expectOnlyWall(before, await reads(model), 3, { Third: { New: `IFCLABEL('y')` } })
    })
  })

  test('edits it cannot make safely are refused, and change nothing', async () => {

    const source = parse(FIXTURE)
    const overlay = new StepEditOverlay(source.maxIndexedExpressID + 1)
    const editor = new IfcPropertyEditor(source, overlay)

    await expect(editor.setProperty(7, 'Pset_WallCommon', 'Kind', stepTyped('IFCLABEL', 'y')))
        .rejects.toThrow(/not an IfcPropertySingleValue/)
    await expect(editor.setProperty(7, 'Pset_WallCommon', 'Status', 'bare string'))
        .rejects.toThrow(StepSpliceError)
    await expect(editor.setProperty(99, 'Pset_WallCommon', 'Status', STEP_NULL))
        .rejects.toThrow(/not a record/)
    await expect(editor.setProperty(4, 'Pset_WallCommon', 'Status', STEP_NULL))
        .rejects.toThrow(/not an IfcObjectDefinition/)
    expect(overlay.isEmpty).toBe(true)

    // An object reading two psets of one name is ambiguous.
    const doubled = FIXTURE.replace('ENDSEC;\nEND-ISO',
        `#17= IFCRELDEFINESBYPROPERTIES('1O2Fr$t4X7Zf8NOew3FLOE',#1,$,$,(#7),#5);\nENDSEC;\nEND-ISO`)
    const doubledModel = parse(doubled)

    await expect(new IfcPropertyEditor(doubledModel,
        new StepEditOverlay(doubledModel.maxIndexedExpressID + 1))
        .setProperty(7, 'Pset_WallCommon', 'Status', STEP_NULL))
        .rejects.toThrow(/2 property sets named/)

    // One pset through two rels: wall A also reads #5 through a rel of its
    // own. Refused before anything is written.
    const twice = FIXTURE.replace('ENDSEC;\nEND-ISO',
        `#17= IFCRELDEFINESBYPROPERTIES('1O2Fr$t4X7Zf8NOew3FLOF',#1,$,$,(#2),#5);\nENDSEC;\nEND-ISO`)
    const twiceModel = parse(twice)
    const twiceOverlay = new StepEditOverlay(twiceModel.maxIndexedExpressID + 1)

    await expect(new IfcPropertyEditor(twiceModel, twiceOverlay)
        .setProperty(2, 'Pset_WallCommon', 'Width', stepTyped('IFCLENGTHMEASURE', 0.3)))
        .rejects.toThrow(/reads #5 through 2 relationships/)
    expect(twiceOverlay.isEmpty).toBe(true)
  })

  test('an IFC4X3 model is edited through its own schema', async () => {

    const fixture4x3 = FIXTURE
        .replace(`FILE_SCHEMA(('IFC4'));`, `FILE_SCHEMA(('IFC4X3_ADD2'));`)
    const before = await reads(parse(fixture4x3))
    const { model, result } = await edited(async (editor) => [
      await editor.setProperty(2, 'Pset_WallCommon', 'Width', stepTyped('IFCLENGTHMEASURE', 0.3)),
      await editor.setProperty(14, 'Pset_New', 'Note', stepTyped('IFCTEXT', 'hi')),
    ], fixture4x3)

    expect(model).toBeInstanceOf(Ifc4x3StepModel)
    expect(result.map((edit) => edit.kind)).toEqual(['copied', 'created'])

    const after = await reads(model)

    expect(after.get(2)?.Pset_WallCommon).toEqual({ Width: 'IFCLENGTHMEASURE(0.3)' })
    expect(after.get(14)?.Pset_New).toEqual({ Note: `IFCTEXT('hi')` })

    for (const wall of [3, 7]) {
      expect(after.get(wall)).toEqual(before.get(wall))
    }
  })
})
