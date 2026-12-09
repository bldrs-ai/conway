/* eslint-disable no-magic-numbers */
// The model's plane angle unit on the STEP path (core/named_units.ts,
// shared with IFC).
//
// conway-geom's circle sampler reads a trim parameter as degrees. Before the
// unit was read, a TRIMMED_CURVE on a CIRCLE trimmed by PARAMETER_VALUE
// passed the file's value through raw, so a quarter arc written in radians
// (0 to pi/2, the unit nearly every MCAD exporter declares) came out about
// 1.6 degrees long. Each fixture below is that quarter arc on a radius-2
// circle, once in radians and once in a DEGREE conversion-based unit, and
// both must end at (0, 2).
import { describe, expect, test } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { trimmed_curve } from './AP214E3_2010_gen'
import { AP214GeometryExtraction } from './ap214_geometry_extraction'
import AP214StepParser from './ap214_step_parser'


const fixture = (angleUnit: string, end: string) => `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('plane-angle-unit.step','2026-12-09T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));
ENDSEC;
DATA;
#1=CARTESIAN_POINT('',(0.,0.,0.));
#2=DIRECTION('',(0.,0.,1.));
#3=DIRECTION('',(1.,0.,0.));
#4=AXIS2_PLACEMENT_3D('',#1,#2,#3);
#5=CIRCLE('',#4,2.);
#6=TRIMMED_CURVE('',#5,(PARAMETER_VALUE(0.)),(PARAMETER_VALUE(${end})),.T.,.PARAMETER.);
#10=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));
${angleUnit}
#12=(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT());
#13=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),#10,'','');
#14=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#13))
GLOBAL_UNIT_ASSIGNED_CONTEXT((#10,#11,#12)) REPRESENTATION_CONTEXT('',''));
#15=SHAPE_REPRESENTATION('',(#4),#14);
ENDSEC;
END-ISO-10303-21;
`

const RADIAN = fixture(
    '#11=(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.));',
    '1.5707963267949')

const DEGREE = fixture(
    `#11=(CONVERSION_BASED_UNIT('DEGREE',#20) NAMED_UNIT(#21) PLANE_ANGLE_UNIT());
#20=PLANE_ANGLE_MEASURE_WITH_UNIT(PLANE_ANGLE_MEASURE(0.0174532925199433),#22);
#21=DIMENSIONAL_EXPONENTS(0.,0.,0.,0.,0.,0.,0.);
#22=(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.));`,
    '90.')


/**
 * Extract the fixture's trimmed curve and return its last sample.
 *
 * @param text The STEP text.
 * @return {Promise<{x: number, y: number, count: number}>} The arc's end and
 * sample count.
 */
async function arcEnd(text: string): Promise<{ x: number, y: number, count: number }> {

  const parser = AP214StepParser.Instance
  const input = new ParsingBuffer(Buffer.from(text, 'utf8'))

  expect(parser.parseHeader(input)[1]).toBe(ParseResult.COMPLETE)

  const conwayGeometry = new ConwayGeometry()

  expect(await conwayGeometry.initialize()).toBe(true)

  const [, model] = parser.parseDataToModel(input)

  expect(model).toBeDefined()

  const extraction = new AP214GeometryExtraction(conwayGeometry, model!)
  const curves = Array.from(model!.types(trimmed_curve))

  expect(curves.length).toBe(1)

  const curve = extraction.extractCurve(curves[0])

  expect(curve).toBeDefined()

  const count = curve!.getPointsSize()
  const end = curve!.get3d(count - 1)

  return { x: end.x, y: end.y, count }
}


describe('AP214 plane angle unit', () => {

  test('a radian quarter arc ends at (0, 2)', async () => {
    const end = await arcEnd(RADIAN)
    expect(end.count).toBeGreaterThan(2)
    expect(end.x).toBeCloseTo(0, 6)
    expect(end.y).toBeCloseTo(2, 6)
  })

  test('a degree quarter arc ends at (0, 2)', async () => {
    const end = await arcEnd(DEGREE)
    expect(end.x).toBeCloseTo(0, 6)
    expect(end.y).toBeCloseTo(2, 6)
  })
})
