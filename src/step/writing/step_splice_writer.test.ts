/* eslint-disable no-magic-numbers */
// The splice writer's round trip: write a model with an overlay, parse what
// it wrote, and check both what changed and that nothing else did. Inline
// rather than data/*.ifc so each test can read the bytes it expects.
import * as fs from 'fs'

import { describe, expect, test } from '@jest/globals'

import AP214StepParser from '../../AP214E3_2010/ap214_step_parser'
import { product } from '../../AP214E3_2010/AP214E3_2010_gen'
import { IfcBuildingStorey } from '../../ifc/ifc4_gen'

import ParsingBuffer from '../../parsing/parsing_buffer'
import IfcStepParser from '../../ifc/ifc_step_parser'
import IfcStepModel from '../../ifc/ifc_step_model'
import { IfcPropertySingleValue, IfcWall } from '../../ifc/ifc4_gen'
import { ParseResult } from '../parsing/step_parser'
import { InMemoryStepByteStore } from '../step_buffer_provider'
import { setStepAttributes } from './step_attribute_edit'
import { StepEditOverlay } from './step_edit_overlay'
import { COMPLEX_TYPE_ID, StepEditRecords } from './step_edit_records'
import {
  StepRecordShapeError,
  splitComplexRecordParts,
  splitStepArguments,
} from './step_record_arguments'
import {
  AnyStepModel,
  StepSpliceError,
  writeStepWithOverlay,
  writeStepWithOverlayToBuffer,
} from './step_splice_writer'
import { STEP_NULL, stepRef, stepTyped } from './step_value_encoder'


const FIXTURE = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('splice.ifc','2026-12-09T00:00:00',('a'),('b'),'p','s','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
/* a comment the writer must keep */
#1= IFCPERSON($,'Doe','Jane',$,$,$,$,$);
#2= IFCWALL('2O2Fr$t4X7Zf8NOew3FLOH',$,'Wall A','first, (with commas)','Type',$,$,'T1',.STANDARD.);
#3 =  /* spaced */ IFCWALL ( '2O2Fr$t4X7Zf8NOew3FLOI',$,'Wall B',$,$,$,$,$,$);
#4= IFCPROPERTYSINGLEVALUE('Width',$,IFCLENGTHMEASURE(0.25),$);
#5= IFCPROPERTYSET('3O2Fr$t4X7Zf8NOew3FLOH',$,'Pset_WallCommon',$,(#4));
#6= IFCRELDEFINESBYPROPERTIES('1O2Fr$t4X7Zf8NOew3FLOH',$,$,$,(#2,#3),#5);
ENDSEC;
END-ISO-10303-21;
`

const encoder = new TextEncoder()
const decoder = new TextDecoder()


/**
 * Parse IFC text into a model.
 *
 * @param text The file.
 * @return {IfcStepModel} The model.
 */
function parse(text: string | Uint8Array): IfcStepModel {

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer(typeof text === 'string' ? encoder.encode(text) : text)

  expect(parser.parseHeader(input)[1]).toBe(ParseResult.COMPLETE)

  const [result, model] = parser.parseDataToModel(input)

  expect(result).toBe(ParseResult.COMPLETE)

  return model as IfcStepModel
}


/**
 * Parse an AP214 file.
 *
 * @param text The file.
 * @return {StepModelBase} The model.
 */
function parseAP214(text: string): AnyStepModel {
  const parser = AP214StepParser.Instance
  const input = new ParsingBuffer(encoder.encode(text))

  expect(parser.parseHeader(input)[1]).toBe(ParseResult.COMPLETE)

  const [result, model] = parser.parseDataToModel(input)

  expect(result).toBe(ParseResult.COMPLETE)

  return model as AnyStepModel
}


/**
 * Write a model with an overlay and return the text.
 *
 * @param model The model.
 * @param overlay The edits.
 * @return {Promise<string>} The new file.
 */
async function write(
    model: AnyStepModel, overlay: StepEditOverlay): Promise<string> {
  return decoder.decode(await writeStepWithOverlayToBuffer(model, overlay))
}


/**
 * A fresh overlay for a model.
 *
 * @param model The model.
 * @return {StepEditOverlay} The overlay.
 */
function overlayFor(model: AnyStepModel): StepEditOverlay {
  return new StepEditOverlay(model.maxIndexedExpressID + 1)
}


describe('writeStepWithOverlay', () => {

  test('an empty overlay writes the source byte for byte', async () => {
    const model = parse(FIXTURE)

    expect(await write(model, overlayFor(model))).toBe(FIXTURE)
  })

  test('setting Name changes that argument only, and reads back', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)

    await setStepAttributes(model, overlay, 2, { Name: 'Wall A2' })

    const text = await write(model, overlay)

    // Every other argument, the commas-and-parens string included, is the
    // source's own bytes; so is every other line.
    expect(text).toBe(FIXTURE.replace('\'Wall A\'', '\'Wall A2\''))
    expect((parse(text).getElementByExpressID(2) as IfcWall).Name).toBe('Wall A2')
  })

  test('keeps a record\'s own spacing and comments before its arguments', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)

    await setStepAttributes(model, overlay, 3, { Description: 'now described' })

    const text = await write(model, overlay)

    expect(text).toContain(
        '#3 =  /* spaced */ IFCWALL ( \'2O2Fr$t4X7Zf8NOew3FLOI\',$,\'Wall B\',\'now described\',$,$,$,$,$);')
    expect((parse(text).getElementByExpressID(3) as IfcWall).Description).toBe('now described')
  })

  test('a string the encoder has to escape reads back as the same string', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)
    const name = 'O\'Brien \\ Café Ø€ 😀\nline 2'

    await setStepAttributes(model, overlay, 2, { Name: name })

    expect((parse(await write(model, overlay)).getElementByExpressID(2) as IfcWall).Name)
        .toBe(name)
  })

  test('a \\S\\ quote in another argument does not end its string', async () => {
    // codex on conway#861: `\S\'` carries a quote as its payload.
    const source = FIXTURE.replace('\'Wall B\'', '\'\\S\\\',B\'')
    const model = parse(source)
    const overlay = overlayFor(model)

    await setStepAttributes(model, overlay, 3, { Tag: 'T3' })

    expect(await write(model, overlay)).toBe(
        source.replace('\',B\',$,$,$,$,$,$);', '\',B\',$,$,$,$,\'T3\',$);'))
  })

  test('a record written with leading zeros in its id can be edited', async () => {
    // codex on conway#861: the parser indexes `#0001=` as express ID 1.
    const source = FIXTURE.replace('#1= IFCPERSON', '#0001= IFCPERSON')
    const model = parse(source)
    const overlay = overlayFor(model)

    await setStepAttributes(model, overlay, 1, { FamilyName: 'Roe' })

    expect(await write(model, overlay)).toBe(source.replace('\'Doe\'', '\'Roe\''))
  })

  test('two edits of one record compose', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)

    await setStepAttributes(model, overlay, 2, { Name: 'first' })
    await setStepAttributes(model, overlay, 2, { Tag: 'T2', Description: STEP_NULL })

    const wall = parse(await write(model, overlay)).getElementByExpressID(2) as IfcWall

    expect(wall.Name).toBe('first')
    expect(wall.Tag).toBe('T2')
    expect(wall.Description).toBe(null)
  })

  test('a typed value replaces a property\'s NominalValue', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)

    await setStepAttributes(model, overlay, 4, {
      NominalValue: stepTyped('IFCLENGTHMEASURE', 0.3),
    })

    const text = await write(model, overlay)

    expect(text).toContain('#4= IFCPROPERTYSINGLEVALUE(\'Width\',$,IFCLENGTHMEASURE(0.3),$);')

    const property = parse(text).getElementByExpressID(4) as IfcPropertySingleValue

    expect((property.NominalValue as unknown as { Value: number }).Value).toBe(0.3)
  })

  test('a removed record leaves with its line', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)

    overlay.remove(1)

    const text = await write(model, overlay)

    expect(text).toBe(FIXTURE.replace('#1= IFCPERSON($,\'Doe\',\'Jane\',$,$,$,$,$);\n', ''))
    expect(parse(text).getElementByExpressID(1)).toBe(undefined)
  })

  test('appended records go before the DATA section\'s ENDSEC, numbered after the model\'s', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)

    const id = overlay.append('IfcPropertySingleValue',
        ['Height', STEP_NULL, stepTyped('IFCLENGTHMEASURE', 3), STEP_NULL])
    const setID = overlay.append('IfcPropertySet',
        ['0000000000000000000001', STEP_NULL, 'Extra', STEP_NULL, [stepRef(id)]])

    expect([id, setID]).toEqual([7, 8])

    const text = await write(model, overlay)

    expect(text).toContain(
        '#6= IFCRELDEFINESBYPROPERTIES(\'1O2Fr$t4X7Zf8NOew3FLOH\',$,$,$,(#2,#3),#5);\n' +
        '#7=IFCPROPERTYSINGLEVALUE(\'Height\',$,IFCLENGTHMEASURE(3.),$);\n' +
        '#8=IFCPROPERTYSET(\'0000000000000000000001\',$,\'Extra\',$,(#7));\n' +
        'ENDSEC;\nEND-ISO-10303-21;\n')

    const reread = parse(text)

    expect((reread.getElementByExpressID(7) as IfcPropertySingleValue).Name).toBe('Height')
    expect(reread.maxIndexedExpressID).toBe(8)
  })

  test('a windowed model writes the same bytes as a resident one', async () => {
    const resident = parse(FIXTURE)
    const windowed = parse(FIXTURE)
    const source = encoder.encode(FIXTURE)

    // Windows far smaller than a record, so every read straddles them.
    windowed.spillSourceToExternalStore(new InMemoryStepByteStore(source), 16, 2)

    expect(windowed.isSourceExternal).toBe(true)

    const edit = async (model: IfcStepModel) => {
      const overlay = overlayFor(model)

      await setStepAttributes(model, overlay, 3, { Name: 'windowed' })
      overlay.remove(1)
      overlay.append('IfcPerson', [STEP_NULL, 'Roe', STEP_NULL, STEP_NULL,
        STEP_NULL, STEP_NULL, STEP_NULL, STEP_NULL])

      return write(model, overlay)
    }

    expect(await edit(windowed)).toBe(await edit(resident))
  })

  test('streams in order to the sink, never more than a copy chunk at a time', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)
    const chunks: Uint8Array[] = []

    await setStepAttributes(model, overlay, 2, { Name: 'streamed' })

    const length = await writeStepWithOverlay(model, overlay, (chunk) => {
      chunks.push(chunk.slice())
    })

    expect(chunks.length).toBe(3)
    expect(chunks.reduce((sum, chunk) => sum + chunk.length, 0)).toBe(length)
    expect(decoder.decode(chunks[1])).toBe('\'2O2Fr$t4X7Zf8NOew3FLOH\',$,\'streamed\',' +
      '\'first, (with commas)\',\'Type\',$,$,\'T1\',.STANDARD.);')
  })
})


describe('refusals', () => {

  test('an id the model does not have', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)

    overlay.remove(99)

    await expect(write(model, overlay)).rejects.toThrow(StepSpliceError)
    await expect(setStepAttributes(model, overlayFor(model), 99, { Name: 'x' }))
        .rejects.toThrow(StepSpliceError)
  })

  test('appended ids that collide with the model\'s', async () => {
    const model = parse(FIXTURE)
    const overlay = new StepEditOverlay(6)

    overlay.append('IfcPerson', [])

    await expect(write(model, overlay)).rejects.toThrow(/already uses ids up to #6/)
  })

  test('nothing reaches the sink when an edit is refused', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)
    let calls = 0

    overlay.remove(99)

    await expect(writeStepWithOverlay(model, overlay, () => {
      ++calls
    })).rejects.toThrow(StepSpliceError)
    expect(calls).toBe(0)
  })

  test('attributes that cannot be set as asked', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)

    await expect(setStepAttributes(model, overlay, 2, { Colour: 'red' }))
        .rejects.toThrow(/no attribute Colour/)
    await expect(setStepAttributes(model, overlay, 2, { GlobalId: STEP_NULL }))
        .rejects.toThrow(/required attribute cannot be \$/)
    await expect(setStepAttributes(model, overlay, 2, { Name: 3 }))
        .rejects.toThrow(/needs a string/)
    await expect(setStepAttributes(model, overlay, 6, { RelatedObjects: stepRef(2) }))
        .rejects.toThrow(/needs a list/)
    // Inverse attributes are not arguments, though the reflection gives them
    // offsets: IfcProperty.PartOfPset's is NominalValue's, IfcObjectDefinition
    // .IsDecomposedBy's an IfcWall argument's.
    await expect(setStepAttributes(model, overlay, 4, { PartOfPset: [stepRef(5)] }))
        .rejects.toThrow(/no attribute PartOfPset/)
    await expect(setStepAttributes(model, overlay, 2, { IsDecomposedBy: [stepRef(6)] }))
        .rejects.toThrow(/no attribute IsDecomposedBy/)
    // A DERIVED redeclaration has no offset but still hides the supertype's
    // attribute: IfcSIUnit.Dimensions is `*`, not IfcNamedUnit's argument 0.
    const unitModel = parse(FIXTURE.replace('ENDSEC;\nEND-ISO',
        '#7= IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);\nENDSEC;\nEND-ISO'))

    await expect(setStepAttributes(unitModel, overlayFor(unitModel), 7, { Dimensions: stepRef(1) }))
        .rejects.toThrow(/no attribute Dimensions/)

    // None of the refused calls left an edit behind.
    expect(overlay.isEmpty).toBe(true)

    overlay.remove(2)

    await expect(setStepAttributes(model, overlay, 2, { Name: 'x' }))
        .rejects.toThrow(/was removed/)
  })
})


describe('files from the corpus', () => {

  test('an IFC file round-trips untouched, and a storey rename reads back', async () => {
    const source = fs.readFileSync('data/index.ifc', 'utf8')
    const model = parse(source)

    expect(await write(model, overlayFor(model))).toBe(source)

    const overlay = overlayFor(model)

    await setStepAttributes(model, overlay, 154, { Name: 'Level 1', LongName: 'Ground' })

    const text = await write(model, overlay)
    const storey = parse(text).getElementByExpressID(154) as IfcBuildingStorey

    expect(storey.Name).toBe('Level 1')
    expect(storey.LongName).toBe('Ground')
    expect(text.split('\n').filter((line, index) => line !== source.split('\n')[index]))
        .toEqual(['#154= IFCBUILDINGSTOREY(\'3eYt9TfVT42ezAX4OpSOsQ\',#28,\'Level 1\',$,$,' +
          '#152,$,\'Ground\',.ELEMENT.,0.);'])
  })

  test('the same writer edits an AP214 file, and leaves its complex records alone', async () => {
    const source = fs.readFileSync('data/ap214-two-root-parts.step', 'utf8')
    const model = parseAP214(source)

    expect(await write(model, overlayFor(model))).toBe(source)

    const overlay = overlayFor(model)

    await setStepAttributes(model, overlay, 4, { name: 'Hulls' })

    const text = await write(model, overlay)

    expect(text).toBe(source.replace('#4 = PRODUCT(\'Shells\',\'Shells\'', '#4 = PRODUCT(\'Shells\',\'Hulls\''))
    expect((parseAP214(text).getElementByExpressID(4) as product).name).toBe('Hulls')

    // #9 is `( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )`: it
    // can be removed whole, but not replaced.
    const complex = overlayFor(model)

    complex.remove(9)

    expect(await write(model, complex)).toBe(
        source.replace(/#9 = \( LENGTH_UNIT\(\)[^\n]*\n/, ''))
    await expect(setStepAttributes(model, overlayFor(model), 9, { prefix: STEP_NULL }))
        .rejects.toThrow(StepSpliceError)

    const replaced = overlayFor(model)

    replaced.replaceArguments(9, ['$'])
    await expect(write(model, replaced)).rejects.toThrow(/not a simple record/)
  })

  test('a prefix-shaped comment inside a complex record does not pass for its prefix', async () => {
    // codex on conway#861: the indexed span of #9 starts at LENGTH_UNIT, and
    // a text search back from it found the commented `#9=A(`.
    const source = fs.readFileSync('data/ap214-two-root-parts.step', 'utf8').replace(
        '#9 = ( LENGTH_UNIT()', '#9 = ( /* #9=A( /* */ LENGTH_UNIT()')
    const model = parseAP214(source)
    const overlay = overlayFor(model)

    overlay.replaceArguments(9, ['$'])

    await expect(write(model, overlay)).rejects.toThrow(/not a simple record/)
  })

  test('appends after a complex last record, and into an empty DATA section', async () => {
    const header = fs.readFileSync('data/ap214-two-root-parts.step', 'utf8').split('DATA;')[0]
    const complexLast =
      `${header}DATA;\n#1 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );\nENDSEC;\nEND-ISO-10303-21;\n`
    const empty = `${header}DATA;\nENDSEC;\nEND-ISO-10303-21;\n`

    for (const source of [complexLast, empty]) {
      const model = parseAP214(source)
      const overlay = overlayFor(model)
      const id = overlay.append('APPLICATION_CONTEXT', ['added'])
      const text = await write(model, overlay)

      expect(text).toBe(source.replace('ENDSEC;\nEND-ISO', `#${id}=APPLICATION_CONTEXT('added');\nENDSEC;\nEND-ISO`))
      expect(parseAP214(text).getElementByExpressID(id)).not.toBe(undefined)
    }
  })
})


describe('StepEditOverlay appends', () => {

  test('an appended record carries source bytes and can be replaced in place', async () => {
    const model = parse(FIXTURE)
    const overlay = overlayFor(model)
    const first = overlay.allocateExpressID()
    const second = overlay.append('IfcPropertySingleValue',
        ['Depth', STEP_NULL, stepTyped('IFCLENGTHMEASURE', 1), STEP_NULL])

    // A string argument copied as the source's bytes, escapes and all.
    const source = splitStepArguments(encoder.encode(`'Gr\\X2\\00F6\\X0\\e',$);`))

    overlay.appendArgumentsWithID(first, 'ifcPropertySingleValue', [source[0], '$', '$', '$'])
    overlay.replaceAppendedArguments(second, [`'Depth'`, '$', 'IFCLENGTHMEASURE(2.)', '$'])

    const text = await write(model, overlay)

    expect(text).toContain(
        // Append order, not id order: #7 was allocated first, appended last.
        `#8=IFCPROPERTYSINGLEVALUE('Depth',$,IFCLENGTHMEASURE(2.),$);\n` +
        `#7=IFCPROPERTYSINGLEVALUE('Gr\\X2\\00F6\\X0\\e',$,$,$);\n` +
        'ENDSEC;')
    expect((parse(text).getElementByExpressID(7) as IfcPropertySingleValue).Name).toBe('Gr\u00F6e')
    expect(overlay.appendedRecord(second)?.args[2]).toBe('IFCLENGTHMEASURE(2.)')
  })

  test('appends a complex record, and reads source and appended ones as parts', async () => {
    const source = fs.readFileSync('data/ap214-two-root-parts.step', 'utf8')
    const model = parseAP214(source)
    const overlay = overlayFor(model)
    const records = new StepEditRecords(model, overlay, new Map())
    const text = (parts: Awaited<ReturnType<StepEditRecords['partsOf']>>) => parts.map((part) =>
      [part.typeName, ...part.args.map((arg) => typeof arg === 'string' ? arg : decoder.decode(arg))])

    // #9 is `( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )`.
    const unit = await records.partsOf(9)

    expect(records.typeOf(9)).toBe(COMPLEX_TYPE_ID)
    expect(text(unit)).toEqual(
        [['LENGTH_UNIT'], ['NAMED_UNIT', '*'], ['SI_UNIT', '.MILLI.', '.METRE.']])

    const copy = records.appendComplex(unit.map((part) =>
      part.typeName === 'SI_UNIT' ? {...part, args: ['$', '.METRE.']} : part))

    expect(records.typeOf(copy)).toBe(COMPLEX_TYPE_ID)
    expect(text(await records.partsOf(copy))[2]).toEqual(['SI_UNIT', '$', '.METRE.'])
    await expect(records.partsOf(4)).rejects.toThrow(/not a complex record/)
    expect(() => overlay.replaceAppendedArguments(copy, [])).toThrow(/complex record/)
    expect(() => overlay.replaceAppendedParts(4, unit)).toThrow(/not a complex record/)

    const written = await write(model, overlay)

    expect(written).toBe(source.replace('ENDSEC;\nEND-ISO',
        `#${copy}=(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT($,.METRE.));\nENDSEC;\nEND-ISO`))

    const reread = parseAP214(written)

    expect(reread.typeIDOf(reread.resolveExpressID(copy)!)).toBe(COMPLEX_TYPE_ID)
    expect(text(await new StepEditRecords(reread, overlayFor(reread), new Map()).partsOf(copy)))
        .toEqual(text(await records.partsOf(copy)))
  })

  test('appends it did not allocate, or under a bad name, are refused', () => {
    const overlay = overlayFor(parse(FIXTURE))
    const id = overlay.allocateExpressID()

    expect(() => overlay.appendComplexWithID(id, [{typeName: 'A', args: []}]))
        .toThrow(/at least two/)
    expect(() => overlay.appendComplexWithID(id, [{typeName: 'A', args: []}, {typeName: 'B-', args: []}]))
        .toThrow(/Not an entity name/)

    expect(() => overlay.appendArgumentsWithID(id + 1, 'IFCWALL', [])).toThrow(RangeError)
    expect(() => overlay.appendArgumentsWithID(id, 'IFC-WALL', [])).toThrow(/Not an entity name/)
    overlay.appendArgumentsWithID(id, 'IFCWALL', [])
    expect(() => overlay.appendArgumentsWithID(id, 'IFCWALL', [])).toThrow(/already appended/)
    expect(() => overlay.replaceAppendedArguments(2, [])).toThrow(/not appended/)
  })
})


describe('splitStepArguments', () => {

  const split = (text: string) =>
    splitStepArguments(encoder.encode(text)).map((arg) => decoder.decode(arg))

  test('splits at top-level commas only', () => {
    expect(split('\'a,b\',(1,(2,3)),"0FF",$, #4 );')).toEqual(
        ['\'a,b\'', '(1,(2,3))', '"0FF"', '$', '#4'])
  })

  test('reads a \\S\\ quote payload as part of the string', () => {
    expect(split('\'\\S\\\',x\',2);')).toEqual(['\'\\S\\\',x\'', '2'])
    expect(split('\'a\\\\\',2);')).toEqual(['\'a\\\\\'', '2'])
  })

  test('reads a doubled quote as part of the string', () => {
    expect(split('\'it\'\'s, here\',2);')).toEqual(['\'it\'\'s, here\'', '2'])
  })

  test('drops comments between arguments and keeps those inside one', () => {
    expect(split('/* a, */ 1 , (2 /* b) */) ) ;')).toEqual(['1', '(2 /* b) */)'])
  })

  test('an empty argument list has no arguments', () => {
    expect(split(');')).toEqual([])
  })

  test('refuses what is not a whole simple record', () => {
    expect(() => split('\'open);')).toThrow(StepRecordShapeError)
    expect(() => split('1,2;')).toThrow(StepRecordShapeError)
    expect(() => split('1,2) x;')).toThrow(StepRecordShapeError)
    expect(() => split('1 /* open );')).toThrow(StepRecordShapeError)
  })
})


describe('splitComplexRecordParts', () => {

  const split = (text: string) => splitComplexRecordParts(encoder.encode(text)).map((part) =>
    [part.typeName, ...part.args.map((arg) => decoder.decode(arg as Uint8Array))])

  test('splits a complex record into its entities and their arguments', () => {
    expect(split('REPRESENTATION_RELATIONSHIP(\'a)\',\'\',#62,#44) \r\n' +
      'representation_relationship_with_transformation(#749) /* ( */ ' +
      'SHAPE_REPRESENTATION_RELATIONSHIP() );')).toEqual([
      ['REPRESENTATION_RELATIONSHIP', '\'a)\'', '\'\'', '#62', '#44'],
      ['REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION', '#749'],
      ['SHAPE_REPRESENTATION_RELATIONSHIP'],
    ])
  })

  test('refuses what is not a whole complex record', () => {
    expect(() => split('#1,#2);')).toThrow(StepRecordShapeError)
    expect(() => split('A(1) );')).toThrow(StepRecordShapeError)
    expect(() => split('A(1) B(2 );')).toThrow(StepRecordShapeError)
    expect(() => split('A(1) B(2) )')).toThrow(StepRecordShapeError)
    expect(() => split('A(1) B(\'2) );')).toThrow(StepRecordShapeError)
  })
})
