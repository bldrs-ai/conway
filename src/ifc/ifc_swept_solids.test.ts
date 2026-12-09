/* eslint-disable no-magic-numbers */
// Swept solids (roadmap ifc-121), each found with web-ifc's own fixtures
// (scripts/conformance/web_ifc_compare.mjs, regression/conformance/).
//
// - IfcSweptDiskSolid StartParam/EndParam: ignored before, so the whole
//   directrix was swept (core/curve_parameter_trim.ts).
// - A parameter-trimmed IfcCircle with a 3D placement came out mirrored
//   across the placement's X axis (conway-geom getIfcCircle).
// - The project's plane angle unit: conic trims were always read as degrees
//   and IfcRevolvedAreaSolid.Angle always as radians.
// - IfcFixedReferenceSweptAreaSolid and IfcSurfaceCurveSweptAreaSolid had no
//   extraction path.
// - IfcDerivedProfileDef transformed a parent profile's outer curve but not
//   its holes.
//
// Every product is checked by its placed bounds. Inline rather than
// data/*.ifc, for the reason ifc_boolean_operator.test.ts gives.
import { describe, expect, test, beforeAll } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import { ExtractResult } from '../core/shared_constants'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import IfcStepParser from './ifc_step_parser'


const HEADER = (units: string) => `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('swept-solids.ifc','2026-12-09T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1= IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
${units}
#3= IFCCARTESIANPOINT((0.,0.,0.));
#4= IFCDIRECTION((0.,0.,1.));
#5= IFCDIRECTION((1.,0.,0.));
#6= IFCAXIS2PLACEMENT3D(#3,#4,#5);
#7= IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#6,$);
#8= IFCPROJECT('0000000000000000000001',$,'P',$,$,$,$,(#7),#2);
#9= IFCLOCALPLACEMENT($,#6);
`

const FOOTER = `ENDSEC;
END-ISO-10303-21;
`

// Plane angles in radians.
const RADIAN_FIXTURE = HEADER(`#90= IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#2= IFCUNITASSIGNMENT((#1,#90));`) + `#10= IFCCARTESIANPOINT((0.,0.,0.));
#11= IFCCARTESIANPOINT((1.,0.,0.));
#12= IFCCARTESIANPOINT((1.,1.,0.));
#13= IFCPOLYLINE((#10,#11,#12));
#14= IFCSWEPTDISKSOLID(#13,0.1,$,0.5,1.5);
#15= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#14));
#16= IFCPRODUCTDEFINITIONSHAPE($,$,(#15));
#17= IFCBUILDINGELEMENTPROXY('PartialDisk00000000000',$,'PartialDisk',$,$,#9,#16,$,$);
#20= IFCCIRCLE(#6,2.);
#21= IFCTRIMMEDCURVE(#20,(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(1.5707963267949)),.T.,.PARAMETER.);
#22= IFCSWEPTDISKSOLID(#21,0.1,$,$,$);
#23= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#22));
#24= IFCPRODUCTDEFINITIONSHAPE($,$,(#23));
#25= IFCBUILDINGELEMENTPROXY('ArcDisk000000000000000',$,'ArcDisk',$,$,#9,#24,$,$);
#30= IFCCARTESIANPOINT((0.,0.));
#31= IFCAXIS2PLACEMENT2D(#30,$);
#32= IFCRECTANGLEPROFILEDEF(.AREA.,$,#31,0.2,0.1);
#33= IFCCIRCLE(#31,2.);
#34= IFCTRIMMEDCURVE(#33,(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(1.5707963267949)),.T.,.PARAMETER.);
#35= IFCFIXEDREFERENCESWEPTAREASOLID(#32,#6,#34,0.,1.5707963267949,#4);
#36= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#35));
#37= IFCPRODUCTDEFINITIONSHAPE($,$,(#36));
#38= IFCBUILDINGELEMENTPROXY('FixedRef00000000000000',$,'FixedRef',$,$,#9,#37,$,$);
#40= IFCARBITRARYOPENPROFILEDEF(.CURVE.,$,#34);
#41= IFCSURFACEOFLINEAREXTRUSION(#40,#6,#4,1.);
#42= IFCSURFACECURVESWEPTAREASOLID(#32,#6,#34,0.,1.5707963267949,#41);
#43= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#42));
#44= IFCPRODUCTDEFINITIONSHAPE($,$,(#43));
#45= IFCBUILDINGELEMENTPROXY('SurfaceCurve0000000000',$,'SurfaceCurve',$,$,#9,#44,$,$);
#50= IFCCARTESIANPOINT((-2.,-2.));
#51= IFCCARTESIANPOINT((2.,-2.));
#52= IFCCARTESIANPOINT((2.,2.));
#53= IFCCARTESIANPOINT((-2.,2.));
#54= IFCPOLYLINE((#50,#51,#52,#53,#50));
#55= IFCCARTESIANPOINT((-1.,-1.));
#56= IFCCARTESIANPOINT((-1.,1.));
#57= IFCCARTESIANPOINT((1.,1.));
#58= IFCCARTESIANPOINT((1.,-1.));
#59= IFCPOLYLINE((#55,#56,#57,#58,#55));
#60= IFCARBITRARYPROFILEDEFWITHVOIDS(.AREA.,$,#54,(#59));
#61= IFCCARTESIANTRANSFORMATIONOPERATOR2D($,$,#30,0.5);
#62= IFCDERIVEDPROFILEDEF(.AREA.,$,#60,#61,$);
#63= IFCEXTRUDEDAREASOLID(#62,#6,#4,4.);
#64= IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#63));
#65= IFCPRODUCTDEFINITIONSHAPE($,$,(#64));
#66= IFCBUILDINGELEMENTPROXY('DerivedHole00000000000',$,'DerivedHole',$,$,#9,#65,$,$);
` + FOOTER

// Plane angles in degrees, as a conversion-based unit.
const DEGREE_FIXTURE = HEADER(`#90= IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#91= IFCDIMENSIONALEXPONENTS(0,0,0,0,0,0,0);
#92= IFCMEASUREWITHUNIT(IFCPLANEANGLEMEASURE(0.017453292519943295),#90);
#93= IFCCONVERSIONBASEDUNIT(#91,.PLANEANGLEUNIT.,'DEGREE',#92);
#2= IFCUNITASSIGNMENT((#1,#93));`) + `#10= IFCCARTESIANPOINT((0.,0.));
#11= IFCAXIS2PLACEMENT2D(#10,$);
#12= IFCRECTANGLEPROFILEDEF(.AREA.,$,#11,1.,1.);
#13= IFCCARTESIANPOINT((3.,0.,0.));
#14= IFCDIRECTION((0.,1.,0.));
#15= IFCAXIS1PLACEMENT(#13,#14);
#16= IFCREVOLVEDAREASOLID(#12,#6,#15,90.);
#17= IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#16));
#18= IFCPRODUCTDEFINITIONSHAPE($,$,(#17));
#19= IFCBUILDINGELEMENTPROXY('Revolve000000000000000',$,'Revolve',$,$,#9,#18,$,$);
#20= IFCCIRCLE(#6,2.);
#21= IFCTRIMMEDCURVE(#20,(IFCPARAMETERVALUE(270.)),(IFCPARAMETERVALUE(360.)),.T.,.PARAMETER.);
#22= IFCSWEPTDISKSOLID(#21,0.1,$,$,$);
#23= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#22));
#24= IFCPRODUCTDEFINITIONSHAPE($,$,(#23));
#25= IFCBUILDINGELEMENTPROXY('ArcDisk000000000000000',$,'ArcDisk',$,$,#9,#24,$,$);
` + FOOTER


interface ProductBounds {
  vertexCount: number
  min: number[]
  max: number[]
}


/**
 * Parse a fixture, extract it, and record each product's placed bounds by
 * product name.
 *
 * @param fixture The IFC text.
 * @param products Filled with the bounds.
 * @return {Promise<ExtractResult>} The extraction result.
 */
async function extractFixture(
    fixture: string, products: Map<string, ProductBounds>): Promise<ExtractResult> {

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer(Buffer.from(fixture, 'utf8'))

  if (parser.parseHeader(input)[1] !== ParseResult.COMPLETE) {
    return ExtractResult.INCOMPLETE
  }

  const conwayGeometry = new ConwayGeometry()

  if (!await conwayGeometry.initialize()) {
    return ExtractResult.INCOMPLETE
  }

  const [, model] = parser.parseDataToModel(input)

  if (model === void 0) {
    return ExtractResult.INCOMPLETE
  }

  const extraction = new IfcGeometryExtraction(conwayGeometry, model)
  const [result, scene] = extraction.extractIFCGeometryData()

  for (const [transform, geometry, , entity] of scene.walk()) {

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
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]

    // Interleaved position + normal.
    for (let offset = 0; offset < vertices.length; offset += 6) {
      for (let axis = 0; axis < 3; ++axis) {
        min[axis] = Math.min(min[axis], vertices[offset + axis])
        max[axis] = Math.max(max[axis], vertices[offset + axis])
      }
    }

    placed.delete()

    const name = (entity as unknown as { Name: string | null } | undefined)?.Name ?? ''

    products.set(name, { vertexCount: vertices.length / 6, min, max })
  }

  return result
}

const radian = new Map<string, ProductBounds>()
const degree = new Map<string, ProductBounds>()

beforeAll(async () => {
  expect(await extractFixture(RADIAN_FIXTURE, radian)).toBe(ExtractResult.COMPLETE)
  expect(await extractFixture(DEGREE_FIXTURE, degree)).toBe(ExtractResult.COMPLETE)
})

/**
 * @param products The fixture's products.
 * @param name A product name.
 * @return {ProductBounds} Its bounds, asserted to have geometry.
 */
function bounds(products: Map<string, ProductBounds>, name: string): ProductBounds {
  const product = products.get(name)
  expect(product).toBeDefined()
  expect(product!.vertexCount).toBeGreaterThan(0)
  return product!
}

describe('Swept solids', () => {

  test('IfcSweptDiskSolid sweeps only StartParam..EndParam of its directrix', () => {
    // Polyline parameters count 1 per edge: 0.5..1.5 runs from (0.5, 0) to
    // (1, 0.5), not (0, 0) to (1, 1).
    const product = bounds(radian, 'PartialDisk')
    expect(product.min[0]).toBeGreaterThan(0.35)
    expect(product.max[1]).toBeLessThan(0.65)
    expect(product.max[0]).toBeCloseTo(1.1, 2)
  })

  test('a parameter-trimmed 3D arc runs counter-clockwise from its start', () => {
    // 0..pi/2 radians about the origin: (2, 0) to (0, 2). Mirrored, it ran
    // (2, 0) to (0, -2).
    const product = bounds(radian, 'ArcDisk')
    expect(product.min[1]).toBeGreaterThan(-0.2)
    expect(product.max[1]).toBeCloseTo(2.1, 1)
    expect(product.max[0]).toBeCloseTo(2.1, 1)
  })

  test('degree trims read the plane angle unit: 270..360 is the fourth quadrant', () => {
    const product = bounds(degree, 'ArcDisk')
    expect(product.min[1]).toBeCloseTo(-2.1, 1)
    expect(product.max[1]).toBeLessThan(0.2)
    expect(product.max[0]).toBeCloseTo(2.1, 1)
  })

  test('IfcRevolvedAreaSolid.Angle reads the plane angle unit', () => {
    // A unit square at the origin turned 90 degrees about a Y axis at x = 3:
    // a quarter ring that stays at x <= 3 and reaches 3.5 along one side of
    // Z. Read as radians, 90 is fourteen turns and change: a full ring that
    // reaches x = 6.5 and both sides of Z.
    const product = bounds(degree, 'Revolve')
    expect(product.max[0]).toBeCloseTo(3, 3)
    expect(Math.max(-product.min[2], product.max[2])).toBeCloseTo(3.5, 3)
    expect(Math.min(-product.min[2], product.max[2])).toBeLessThan(0.01)
    expect(product.max[1]).toBeCloseTo(0.5, 3)
  })

  test('IfcFixedReferenceSweptAreaSolid holds the profile X axis to the reference', () => {
    // IfcOpenShell 0.8.5 on web-ifc's fixed-reference fixture: x and y to
    // 2.05, z +-0.1 (the profile's 0.2 XDim along the Z reference).
    const product = bounds(radian, 'FixedRef')
    expect(product.max[0]).toBeCloseTo(2.05, 3)
    expect(product.max[1]).toBeCloseTo(2.05, 3)
    expect(product.min[2]).toBeCloseTo(-0.1, 6)
    expect(product.max[2]).toBeCloseTo(0.1, 6)
  })

  test('IfcSurfaceCurveSweptAreaSolid sets the profile X axis to the surface normal', () => {
    // The surface extrudes the directrix along Z, so its normal is radial:
    // the 0.2 XDim lies radially (to 2.1) and the 0.1 YDim along Z.
    const product = bounds(radian, 'SurfaceCurve')
    expect(product.max[0]).toBeCloseTo(2.1, 3)
    expect(product.max[1]).toBeCloseTo(2.1, 3)
    expect(product.min[2]).toBeCloseTo(-0.05, 6)
    expect(product.max[2]).toBeCloseTo(0.05, 6)
  })

  test('IfcDerivedProfileDef scales the parent profile\'s holes too', () => {
    const product = bounds(radian, 'DerivedHole')
    expect(product.min[0]).toBeCloseTo(-1, 6)
    expect(product.max[0]).toBeCloseTo(1, 6)
    expect(product.max[2]).toBeCloseTo(4, 6)
  })
})
