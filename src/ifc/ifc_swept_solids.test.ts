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

import { ExtractResult } from '../core/shared_constants'
import { ProductBounds, bounds, extractFixture } from './product_bounds_fixture'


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
#39= IFCFIXEDREFERENCESWEPTAREASOLID(#32,#6,#33,0.,1.5707963267949,#4);
#111= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#39));
#112= IFCPRODUCTDEFINITIONSHAPE($,$,(#111));
#113= IFCBUILDINGELEMENTPROXY('FixedRefCircle00000000',$,'FixedRefCircle',$,$,#9,#112,$,$);
#114= IFCTRIMMEDCURVE(#33,(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(3.14159265358979)),.T.,.PARAMETER.);
#115= IFCFIXEDREFERENCESWEPTAREASOLID(#32,#6,#114,0.,1.5707963267949,#4);
#116= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#115));
#117= IFCPRODUCTDEFINITIONSHAPE($,$,(#116));
#118= IFCBUILDINGELEMENTPROXY('FixedRefHalf0000000000',$,'FixedRefHalf',$,$,#9,#117,$,$);
#124= IFCDIRECTION((1.,0.,0.));
#125= IFCVECTOR(#124,1.);
#126= IFCCARTESIANPOINT((0.,0.,0.));
#127= IFCLINE(#126,#125);
#128= IFCFIXEDREFERENCESWEPTAREASOLID(#32,#6,#127,2.,5.,#4);
#129= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#128));
#130= IFCPRODUCTDEFINITIONSHAPE($,$,(#129));
#131= IFCBUILDINGELEMENTPROXY('FixedRefLine0000000000',$,'FixedRefLine',$,$,#9,#130,$,$);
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
#70= IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(1.,1.,0.),(2.,0.,0.),(2.,-3.,0.)));
#71= IFCINDEXEDPOLYCURVE(#70,(IFCARCINDEX((1,2,3)),IFCLINEINDEX((3,4))),$);
#72= IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#71);
#73= IFCCOMPOSITECURVE((#72),.F.);
#74= IFCSWEPTDISKSOLID(#73,0.1,$,1.,2.);
#75= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#74));
#76= IFCPRODUCTDEFINITIONSHAPE($,$,(#75));
#77= IFCBUILDINGELEMENTPROXY('CompositeLine000000000',$,'CompositeLine',$,$,#9,#76,$,$);
#80= IFCCARTESIANPOINT((10.,0.,0.));
#81= IFCCARTESIANPOINT((10.,10.,0.));
#82= IFCCARTESIANPOINT((0.,10.,0.));
#83= IFCPOLYLINE((#10,#80,#81,#82));
#84= IFCSWEPTDISKSOLID(#83,0.5,$,$,$);
#85= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#84));
#86= IFCPRODUCTDEFINITIONSHAPE($,$,(#85));
#87= IFCBUILDINGELEMENTPROXY('SquarePath000000000000',$,'SquarePath',$,$,#9,#86,$,$);
#140= IFCPLANE(#6);
#141= IFCCARTESIANPOINT((4.,0.));
#142= IFCCARTESIANPOINT((4.,4.));
#143= IFCCARTESIANPOINT((0.,4.));
#144= IFCPOLYLINE((#30,#141,#142,#143,#30));
#145= IFCSURFACECURVESWEPTAREASOLID(#32,#6,#144,0.,1.,#140);
#146= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#145));
#147= IFCPRODUCTDEFINITIONSHAPE($,$,(#146));
#148= IFCBUILDINGELEMENTPROXY('ClosedRing000000000000',$,'ClosedRing',$,$,#9,#147,$,$);
#150= IFCPOLYLINE((#30,#141,#142,#143));
#151= IFCSURFACECURVESWEPTAREASOLID(#32,#6,#150,0.,1.,#140);
#152= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#151));
#153= IFCPRODUCTDEFINITIONSHAPE($,$,(#152));
#154= IFCBUILDINGELEMENTPROXY('OpenRun00000000000000',$,'OpenRun',$,$,#9,#153,$,$);
#155= IFCSURFACECURVESWEPTAREASOLID(#32,#6,#150,0.5,1.5,#140);
#156= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#155));
#157= IFCPRODUCTDEFINITIONSHAPE($,$,(#156));
#158= IFCBUILDINGELEMENTPROXY('PartialRun000000000000',$,'PartialRun',$,$,#9,#157,$,$);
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
#100= IFCTRIMMEDCURVE(#20,(IFCPARAMETERVALUE(270.)),(IFCPARAMETERVALUE(0.)),.T.,.PARAMETER.);
#101= IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#100);
#102= IFCCARTESIANPOINT((2.,0.,0.));
#103= IFCCARTESIANPOINT((2.,3.,0.));
#104= IFCPOLYLINE((#102,#103));
#105= IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#104);
#106= IFCCOMPOSITECURVE((#101,#105),.F.);
#107= IFCSWEPTDISKSOLID(#106,0.1,$,90.,91.);
#108= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#107));
#109= IFCPRODUCTDEFINITIONSHAPE($,$,(#108));
#110= IFCBUILDINGELEMENTPROXY('WrappedArcLine00000000',$,'WrappedArcLine',$,$,#9,#109,$,$);
#120= IFCSWEPTDISKSOLID(#100,0.1,$,270.,315.);
#121= IFCSHAPEREPRESENTATION(#7,'Body','AdvancedSweptSolid',(#120));
#122= IFCPRODUCTDEFINITIONSHAPE($,$,(#121));
#123= IFCBUILDINGELEMENTPROXY('WrappedArcHalf00000000',$,'WrappedArcHalf',$,$,#9,#122,$,$);
` + FOOTER


const radian = new Map<string, ProductBounds>()
const degree = new Map<string, ProductBounds>()

beforeAll(async () => {
  expect(await extractFixture(RADIAN_FIXTURE, radian)).toBe(ExtractResult.COMPLETE)
  expect(await extractFixture(DEGREE_FIXTURE, degree)).toBe(ExtractResult.COMPLETE)
})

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

  test('a sweep along a bare circle keeps only StartParam..EndParam', () => {
    // The directrix is the whole circle, so the range is the quarter arc
    // 0..pi/2: (2, 0) to (0, 2), the same solid as FixedRef. The circle has
    // no knots among its samples, so the range used to be dropped and the
    // whole ring swept, down to y = -2.05.
    const product = bounds(radian, 'FixedRefCircle')
    expect(product.min[0]).toBeGreaterThan(-0.1)
    expect(product.min[1]).toBeGreaterThan(-0.1)
    expect(product.max[0]).toBeCloseTo(2.05, 2)
    expect(product.max[1]).toBeCloseTo(2.05, 2)
  })

  test('a sweep along a trimmed arc keeps only StartParam..EndParam of it', () => {
    // The directrix is the half circle 0..pi; the solid sweeps 0..pi/2 of
    // it, the same quarter as FixedRef. Unknotted, the trimmed curve's range
    // was dropped and the whole half swept, out to x = -2.05.
    const product = bounds(radian, 'FixedRefHalf')
    expect(product.min[0]).toBeGreaterThan(-0.1)
    expect(product.max[0]).toBeCloseTo(2.05, 2)
    expect(product.max[1]).toBeCloseTo(2.05, 2)
  })

  test('a sweep along a line keeps only StartParam..EndParam of it', () => {
    // An IfcLine is unbounded; 2..5 along a unit X vector is x = 2 to 5.
    const product = bounds(radian, 'FixedRefLine')
    expect(product.min[0]).toBeCloseTo(2, 6)
    expect(product.max[0]).toBeCloseTo(5, 6)
  })

  test('a range inside a trimmed arc that crosses 0 degrees is part of it', () => {
    // The trim runs 270 to 0 forwards, i.e. to 360, so 270..315 is its first
    // half: (0, -2) round to (1.41, -1.41), not the whole quarter to (2, 0).
    const product = bounds(degree, 'WrappedArcHalf')
    expect(product.min[1]).toBeCloseTo(-2.1, 1)
    expect(product.max[0]).toBeLessThan(1.6)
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

  test('0..1 on a closed polyline is the whole ring, as producers write it', () => {
    // IfcOpenShell writes StartParam 0, EndParam 1 meaning the whole
    // directrix. Read 1 per edge, it kept only the first edge, (0,0) to
    // (4,0), so y stopped at 0.05. The plane's normal is Z, so the 0.2 XDim
    // stands along Z and the 0.1 YDim is the ring's thickness.
    const product = bounds(radian, 'ClosedRing')
    expect(product.min[0]).toBeCloseTo(-0.05, 3)
    expect(product.min[1]).toBeCloseTo(-0.05, 3)
    expect(product.max[0]).toBeCloseTo(4.05, 3)
    expect(product.max[1]).toBeCloseTo(4.05, 3)
    expect(product.min[2]).toBeCloseTo(-0.1, 6)
    expect(product.max[2]).toBeCloseTo(0.1, 6)
  })

  test('0..1 on an open polyline of several edges sweeps all of them', () => {
    // Three edges round three sides of the square; strictly, edge 0 alone.
    const product = bounds(radian, 'OpenRun')
    expect(product.max[0]).toBeCloseTo(4.05, 3)
    expect(product.max[1]).toBeCloseTo(4.05, 3)
  })

  test('any other range on a polyline is still trimmed per edge', () => {
    // 0.5..1.5 is (2,0) round the corner to (4,2).
    const product = bounds(radian, 'PartialRun')
    expect(product.min[0]).toBeCloseTo(2, 3)
    expect(product.max[0]).toBeCloseTo(4.05, 3)
    expect(product.max[1]).toBeCloseTo(2, 3)
  })

  test('a composite segment keeps its indexed parent\'s own knots', () => {
    // The parent is an arc (parameter 0..1) then a line (1..2), so 1..2 is
    // the line alone: x = 2 +- 0.1, y from -3 to 0. Spread evenly over the
    // samples, the range began part way round the arc.
    const product = bounds(radian, 'CompositeLine')
    expect(product.min[0]).toBeGreaterThan(1.85)
    expect(product.min[1]).toBeCloseTo(-3, 1)
    expect(product.max[1]).toBeLessThan(0.15)
  })

  test('a trimmed arc crossing 0 degrees spans its wrapped angle', () => {
    // 270..0 with SenseAgreement runs 90 degrees through the fourth
    // quadrant, so the composite's line starts at parameter 90 and 90..91 is
    // the line alone: x = 2 +- 0.1, y from 0 to 3. Read as |0 - 270| = 270,
    // 90..91 fell a third of the way round the arc and the line was dropped.
    const product = bounds(degree, 'WrappedArcLine')
    expect(product.min[0]).toBeGreaterThan(1.85)
    expect(product.min[1]).toBeGreaterThan(-0.15)
    expect(product.max[1]).toBeCloseTo(3, 1)
  })

  test('a swept disk turning twice in one plane keeps a round section', () => {
    // The frame carried to the second corner of a square path lay along that
    // corner's tangent, so projecting it collapsed the section.
    const product = bounds(radian, 'SquarePath')
    // Nothing reaches past the disk radius beyond the path's own square
    // (0..10 each way); a collapsed frame at the second corner set the last
    // section askew and pushed y to 10.6.
    for (const value of [...product.min, ...product.max]) {
      expect(Number.isFinite(value)).toBe(true)
    }
    expect(product.min[0]).toBeCloseTo(0, 6)
    expect(product.max[0]).toBeLessThan(10.501)
    expect(product.max[1]).toBeLessThan(10.501)
    expect(product.max[1]).toBeGreaterThan(10.45)
    expect(product.min[1]).toBeGreaterThan(-0.501)
    expect(product.max[2]).toBeGreaterThan(0.45)
    expect(product.max[2]).toBeLessThan(0.501)
  })

  test('IfcDerivedProfileDef scales the parent profile\'s holes too', () => {
    const product = bounds(radian, 'DerivedHole')
    expect(product.min[0]).toBeCloseTo(-1, 6)
    expect(product.max[0]).toBeCloseTo(1, 6)
    expect(product.max[2]).toBeCloseTo(4, 6)
  })
})
