/* eslint-disable no-magic-numbers */
// Conversion-based units in IfcUnitAssignment (core/named_units.ts, shared
// with the STEP path).
//
// A length unit given as an IfcConversionBasedUnit (FOOT, INCH, the units US
// exporters declare) was skipped by extractLinearScalingFactor's old TODO,
// so a foot-unit model came out at 1 foot = 1 metre. The factor is now the
// conversion's measure times its SI base unit, through the same reader the
// AP214 path uses, and a FOOT unit must scale by 0.3048.
//
// Inline rather than data/*.ifc, for the reason ifc_boolean_operator.test.ts
// gives (Tier A would demand a golden).
import { describe, expect, test } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import IfcStepParser from './ifc_step_parser'


const fixture = (units: string, assigned: string) => `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('conversion-units.ifc','2026-12-09T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
${units}
#2= IFCUNITASSIGNMENT((${assigned}));
#3= IFCCARTESIANPOINT((0.,0.,0.));
#4= IFCAXIS2PLACEMENT3D(#3,$,$);
#7= IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#4,$);
#8= IFCPROJECT('0000000000000000000001',$,'P',$,$,$,$,(#7),#2);
ENDSEC;
END-ISO-10303-21;
`

const FOOT = fixture(
    `#1= IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#10= IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);
#11= IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.3048),#1);
#12= IFCCONVERSIONBASEDUNIT(#10,.LENGTHUNIT.,'FOOT',#11);`,
    '#12')

const MILLIMETRE = fixture(
    '#1= IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);',
    '#1')


/**
 * Read the fixture's linear scaling factor.
 *
 * @param text The IFC text.
 * @return {Promise<number>} Metres per model length unit.
 */
async function linearScale(text: string): Promise<number> {

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer(Buffer.from(text, 'utf8'))

  expect(parser.parseHeader(input)[1]).toBe(ParseResult.COMPLETE)

  const conwayGeometry = new ConwayGeometry()

  expect(await conwayGeometry.initialize()).toBe(true)

  const [, model] = parser.parseDataToModel(input)

  expect(model).toBeDefined()

  const extraction = new IfcGeometryExtraction(conwayGeometry, model!)

  extraction.extractLinearScalingFactor()

  return extraction.getLinearScalingFactor()
}


describe('IFC conversion-based units', () => {

  test('a FOOT length unit scales by 0.3048', async () => {
    expect(await linearScale(FOOT)).toBeCloseTo(0.3048, 12)
  })

  test('an SI millimetre still scales by 0.001', async () => {
    expect(await linearScale(MILLIMETRE)).toBeCloseTo(0.001, 12)
  })
})
