/* eslint-disable no-magic-numbers */
// ifc-111 phase 3 (#880): the rest of the sectioned and directrix solids.
// An IfcSectionedSurface of IfcOpenCrossProfileDef sections, a sectioned
// solid whose sections differ in point count but match by TagList, one
// along a 3D IfcIndexedPolyCurve, and an
// IfcDirectrixDerivedReferenceSweptAreaSolid whose reference rolls with a
// canted directrix. Checked against closed forms; the loft itself is
// checked in core/alignment/sectioned_solid.test.ts.
import { describe, expect, test } from '@jest/globals'

import { ExtractResult } from '../core/shared_constants'
import { BufferByteSource } from '../step/parsing/byte_source'
import { buildIfc4x3CompatIndex } from './ifc4x3_ifc4_compat'
import { ProductBounds, bounds, extractFixture } from './product_bounds_fixture'


const ELEVATION = 10
/** The crown's crossfall, 2%, as an angle. */
const CROSSFALL = Math.atan( 0.02 )
/** Rail head distance b, and the full cant D reached at 100 m. */
const RAIL_HEAD = 1.5
const CANT = 0.15
const FULL_ROLL = CANT / RAIL_HEAD

/**
 * @return {string} The fixture: a 200 m straight along +X, flat at
 * elevation 10.
 * - 'Road': an IfcSectionedSurface from 0 to 100 m of a 7 m crowned
 *   carriageway (IfcOpenCrossProfileDef, horizontal widths 3.5 + 3.5 at
 *   ±2%, tagged R, C, L); the second section has an untagged ('') point
 *   half way up its right half, so the two match by tag.
 * - 'Deck': an IfcSectionedSolidHorizontal from a 2 × 2 square to a 4 × 4
 *   one over 0..10 m, indexed poly curves with a TagList on the corners; the
 *   second has an untagged fifth point on its bottom edge.
 * - 'Pipe': a 2 × 3 rectangle along a 3D IfcIndexedPolyCurve from the
 *   origin to (30, 0, 40), 50 m long.
 * - 'Rail' and 'RailFixed': a 2 m × 1 cm plate (profile X along the
 *   reference) swept from 150 to 200 m along a segmented reference curve
 *   that cants in over 0..100 m to D = 0.15 on b = 1.5, with a fixed
 *   reference Z: directrix-derived, so the plate rolls with the cant, and
 *   fixed, so it stays upright.
 */
function fixture(): string {
  const sin = FULL_ROLL / Math.hypot( 1, FULL_ROLL )
  const cos = 1 / Math.hypot( 1, FULL_ROLL )

  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('','',(''),(''),'','','');
FILE_SCHEMA(('IFC4X3_ADD2'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));
#2=IFCAXIS2PLACEMENT3D(#1,$,$);
#3=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#2,$);
#4=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#7=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#5=IFCUNITASSIGNMENT((#4,#7));
#6=IFCPROJECT('0000000000000000000001',$,'Sections',$,$,$,$,(#3),#5);
#8=IFCLOCALPLACEMENT($,#2);
#10=IFCCARTESIANPOINT((0.,0.));
#11=IFCDIRECTION((1.,0.));
#12=IFCAXIS2PLACEMENT2D(#10,#11);
#25=IFCVECTOR(#11,1.);
#13=IFCLINE(#10,#25);
#14=IFCCURVESEGMENT(.CONTINUOUS.,#12,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(200.),#13);
#19=IFCCOMPOSITECURVE((#14),.F.);
#20=IFCCARTESIANPOINT((0.,${ELEVATION}.));
#22=IFCAXIS2PLACEMENT2D(#20,#11);
#23=IFCCURVESEGMENT(.CONTINUOUS.,#22,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(200.),#13);
#24=IFCGRADIENTCURVE((#23),.F.,#19,$);
#26=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(0.),$,$,$,#24);
#27=IFCAXIS2PLACEMENTLINEAR(#26,$,$);
#28=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(100.),$,$,$,#24);
#29=IFCAXIS2PLACEMENTLINEAR(#28,$,$);
#40=IFCCARTESIANPOINT((-3.5,0.));
#41=IFCOPENCROSSPROFILEDEF(.CURVE.,$,.T.,(3.5,3.5),(${CROSSFALL},${-CROSSFALL}),('R','C','L'),#40);
#42=IFCOPENCROSSPROFILEDEF(.CURVE.,$,.T.,(1.75,1.75,3.5),(${CROSSFALL},${CROSSFALL},${-CROSSFALL}),('R','','C','L'),#40);
#43=IFCSECTIONEDSURFACE(#24,(#27,#29),(#41,#42));
#44=IFCSHAPEREPRESENTATION(#3,'Body','SectionedSurface',(#43));
#45=IFCPRODUCTDEFINITIONSHAPE($,$,(#44));
#46=IFCBUILTELEMENT('0000000000000000000002',$,'Road',$,$,#8,#45,$);
#50=IFCCARTESIANPOINTLIST2D(((-1.,-1.),(1.,-1.),(1.,1.),(-1.,1.)),('a','b','c','d'));
#51=IFCINDEXEDPOLYCURVE(#50,$,$);
#52=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#51);
#53=IFCCARTESIANPOINTLIST2D(((-2.,-2.),(0.,-2.),(2.,-2.),(2.,2.),(-2.,2.)),('a','','b','c','d'));
#54=IFCINDEXEDPOLYCURVE(#53,$,$);
#55=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#54);
#56=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(10.),$,$,$,#24);
#57=IFCAXIS2PLACEMENTLINEAR(#56,$,$);
#58=IFCSECTIONEDSOLIDHORIZONTAL(#24,(#52,#55),(#27,#57));
#59=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#58));
#60=IFCPRODUCTDEFINITIONSHAPE($,$,(#59));
#61=IFCBUILTELEMENT('0000000000000000000003',$,'Deck',$,$,#8,#60,$);
#70=IFCCARTESIANPOINTLIST3D(((0.,0.,0.),(30.,0.,40.)),$);
#71=IFCINDEXEDPOLYCURVE(#70,$,$);
#72=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,2.,3.);
#73=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(0.),$,$,$,#71);
#74=IFCAXIS2PLACEMENTLINEAR(#73,$,$);
#75=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(50.),$,$,$,#71);
#76=IFCAXIS2PLACEMENTLINEAR(#75,$,$);
#77=IFCSECTIONEDSOLIDHORIZONTAL(#71,(#72,#72),(#74,#76));
#78=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#77));
#79=IFCPRODUCTDEFINITIONSHAPE($,$,(#78));
#80=IFCBUILTELEMENT('0000000000000000000004',$,'Pipe',$,$,#8,#79,$);
#90=IFCDIRECTION((0.,0.,1.));
#91=IFCDIRECTION((1.,0.,0.));
#92=IFCAXIS2PLACEMENT3D(#1,#90,#91);
#93=IFCCOSINESPIRAL(#12,800.,800.);
#94=IFCCURVESEGMENT(.CONTINUOUS.,#92,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(100.),#93);
#95=IFCCARTESIANPOINT((100.,${CANT / 2},0.));
#96=IFCDIRECTION((0.,${sin},${cos}));
#97=IFCAXIS2PLACEMENT3D(#95,#96,#91);
#98=IFCCURVESEGMENT(.CONTINUOUS.,#97,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(100.),#13);
#99=IFCCARTESIANPOINT((200.,${CANT / 2},0.));
#100=IFCAXIS2PLACEMENT3D(#99,#96,#91);
#101=IFCSEGMENTEDREFERENCECURVE((#94,#98),.F.,#24,#100);
#102=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,2.,0.01);
#103=IFCDIRECTRIXDERIVEDREFERENCESWEPTAREASOLID(#102,#2,#101,IFCLENGTHMEASURE(150.),IFCLENGTHMEASURE(200.),#90);
#104=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#103));
#105=IFCPRODUCTDEFINITIONSHAPE($,$,(#104));
#106=IFCBUILTELEMENT('0000000000000000000005',$,'Rail',$,$,#8,#105,$);
#107=IFCFIXEDREFERENCESWEPTAREASOLID(#102,#2,#101,IFCLENGTHMEASURE(150.),IFCLENGTHMEASURE(200.),#90);
#108=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#107));
#109=IFCPRODUCTDEFINITIONSHAPE($,$,(#108));
#110=IFCBUILTELEMENT('0000000000000000000006',$,'RailFixed',$,$,#8,#109,$);
#120=IFCALIGNMENT('0000000000000000000007',$,'Axis',$,$,$,$,$);
#121=IFCRELAGGREGATES('0000000000000000000008',$,$,$,#6,(#120));
ENDSEC;
END-ISO-10303-21;
`
}


describe( 'IFC4X3 sectioned and directrix solids (#880)', () => {

  /** Extract the fixture once per test. */
  async function products(): Promise< Map< string, ProductBounds > > {
    const result = new Map< string, ProductBounds >()
    expect( await extractFixture( fixture(), result ) ).toBe( ExtractResult.COMPLETE )
    return result
  }

  test( 'the new keywords open as foreign records under ADD2', () => {

    const index = buildIfc4x3CompatIndex(
        new BufferByteSource( Buffer.from( fixture(), 'utf8' ) ), 1 << 20 )

    expect( [ ...index.foreignTypes.keys() ] ).toEqual( expect.arrayContaining( [ 41, 42, 43, 103 ] ) )
  } )

  test( 'a sectioned surface of open cross profiles is the crowned strip between them', async () => {

    const road = bounds( await products(), 'Road' )

    // Two planar strips, each 100 m by √(3.5² + 0.07²); the crown at the
    // centre line, 7 cm above the edges, which sit 3.5 m either side.
    // Float32 vertices: a part in 1e8 of the area.
    expect( road.area / ( 200 * Math.hypot( 3.5, 3.5 * 0.02 ) ) ).toBeCloseTo( 1, 7 )
    expect( road.min ).toEqual( [ 0, -3.5, ELEVATION ].map( ( v ) => expect.closeTo( v, 5 ) ) )
    expect( road.max ).toEqual( [ 100, 3.5, ELEVATION + 0.07 ].map( ( v ) => expect.closeTo( v, 5 ) ) )
  } )

  test( 'tagged sections with different point counts loft to the frustum', async () => {

    const deck = bounds( await products(), 'Deck' )

    expect( Math.abs( deck.volume ) ).toBeCloseTo( ( 10 / 3 ) * ( 4 + 16 + 8 ), 5 )
    expect( deck.min ).toEqual( [ 0, -2, ELEVATION - 2 ].map( ( v ) => expect.closeTo( v, 5 ) ) )
    expect( deck.max ).toEqual( [ 10, 2, ELEVATION + 2 ].map( ( v ) => expect.closeTo( v, 5 ) ) )
  } )

  test( 'a sectioned solid along a 3D indexed poly curve follows it', async () => {

    const pipe = bounds( await products(), 'Pipe' )

    // Along (0.6, 0, 0.8): profile X (2 m) to the left (+Y), Y (3 m) on
    // the up in the vertical plane, (−0.8, 0, 0.6).
    expect( Math.abs( pipe.volume ) / ( 6 * 50 ) ).toBeCloseTo( 1, 5 )
    expect( pipe.min ).toEqual( [ -1.2, -1, -0.9 ].map( ( v ) => expect.closeTo( v, 4 ) ) )
    expect( pipe.max ).toEqual( [ 31.2, 1, 40.9 ].map( ( v ) => expect.closeTo( v, 4 ) ) )
  } )

  test( 'a directrix-derived reference rolls with the cant; a fixed one does not', async () => {

    const all = await products()
    const rail = bounds( all, 'Rail' )
    const fixed = bounds( all, 'RailFixed' )

    // Full cant over 150..200 m: ψ = atan(0.1), the change since the
    // directrix's start (ψ = 0 there). The plate's 2 m runs along the
    // turned reference, its 1 cm across; raised by the deviating elevation.
    const psi = Math.atan( FULL_ROLL )
    const centre = ELEVATION + ( CANT / 2 )
    const halfY = Math.sin( psi ) + ( 0.005 * Math.cos( psi ) )
    const halfZ = Math.cos( psi ) + ( 0.005 * Math.sin( psi ) )

    expect( rail.min ).toEqual( [ 150, -halfY, centre - halfZ ].map( ( v ) => expect.closeTo( v, 4 ) ) )
    expect( rail.max ).toEqual( [ 200, halfY, centre + halfZ ].map( ( v ) => expect.closeTo( v, 4 ) ) )
    expect( Math.abs( rail.volume ) ).toBeCloseTo( 2 * 0.01 * 50, 6 )

    expect( fixed.min[ 1 ] ).toBeCloseTo( -0.005, 4 )
    expect( fixed.max[ 1 ] ).toBeCloseTo( 0.005, 4 )
    expect( fixed.max[ 2 ] ).toBeCloseTo( centre + 1, 4 )
  } )
} )
