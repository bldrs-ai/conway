/* eslint-disable no-magic-numbers */
// ifc-111 phase 2 (#879): the frames an IFC4X3 alignment carries beyond its
// gradient curve. An IfcSegmentedReferenceCurve's cant rolls and raises the
// frame of what is placed on it, and IfcFixedReferenceSweptAreaSolid /
// IfcSurfaceCurveSweptAreaSolid sweep along an alignment between distances
// along (IfcLengthMeasure). Checked against closed forms; the curve maths
// itself is checked in core/alignment.
import { describe, expect, test } from '@jest/globals'

import { ExtractResult } from '../core/shared_constants'
import { BufferByteSource } from '../step/parsing/byte_source'
import { buildIfc4x3CompatIndex, Ifc4x3IneligibleError } from './ifc4x3_ifc4_compat'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import { ProductBounds, bounds, extractFixture } from './product_bounds_fixture'


const RADIUS = 100
const EIGHTH_ARC = RADIUS * Math.PI / 4
const ELEVATION = 10
/** Rail head distance b, and the full cant D reached at 100 m. */
const RAIL_HEAD = 1.5
const CANT = 0.15
/** tan ψ = D / b at full cant. */
const FULL_ROLL = CANT / RAIL_HEAD
/** A post's height: its top shows the frame's up. */
const POST = 2
/** And its square section. */
const WIDTH = 0.01

/**
 * @param schema The FILE_SCHEMA identifier.
 * @return {string} The fixture: a 200 m straight along +X then a left
 * quarter arc of R 100, flat at elevation 10. A segmented reference curve
 * over it cants in over 0..100 m by a cosine transition (an IfcCosineSpiral
 * parent) to D = 0.15 on b = 1.5, then holds it to 200 m; the deviating
 * elevation is half the cant. Posts (2 m tall, 1 cm square) are placed
 * linearly on it at 0, 50 and 150 m. Along the first eighth of the arc a
 * 1 × 2 rectangle is swept with a fixed reference Z ('Kerb'), the same
 * through an IfcDerivedProfileDef whose operator gives only Axis1 ('Rail'),
 * the same as a surface-curve sweep on the plane z = 0 ('Verge'), and once
 * with IfcParameterValue bounds ('Skipped'). 'Lintel' extrudes a 2 × 1
 * rectangle centred at (0.5, 0) through that operator 3 m straight up, and
 * 'Lintel3D' maps it through a 3D operator that turns Z to −Y.
 */
function fixture( schema: string ): string {
  const sin = FULL_ROLL / Math.hypot( 1, FULL_ROLL )
  const cos = 1 / Math.hypot( 1, FULL_ROLL )

  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('','',(''),(''),'','','');
FILE_SCHEMA(('${schema}'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));
#2=IFCAXIS2PLACEMENT3D(#1,$,$);
#3=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#2,$);
#4=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#5=IFCUNITASSIGNMENT((#4));
#6=IFCPROJECT('0000000000000000000001',$,'Alignment',$,$,$,$,(#3),#5);
#10=IFCCARTESIANPOINT((0.,0.));
#11=IFCDIRECTION((1.,0.));
#12=IFCAXIS2PLACEMENT2D(#10,#11);
#25=IFCVECTOR(#11,1.);
#13=IFCLINE(#10,#25);
#14=IFCCURVESEGMENT(.CONTINUOUS.,#12,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(200.),#13);
#15=IFCCARTESIANPOINT((200.,0.));
#16=IFCAXIS2PLACEMENT2D(#15,#11);
#21=IFCAXIS2PLACEMENT2D(#10,$);
#17=IFCCIRCLE(#21,${RADIUS}.);
#18=IFCCURVESEGMENT(.CONTINUOUS.,#16,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(${2 * EIGHTH_ARC}),#17);
#19=IFCCOMPOSITECURVE((#14,#18),.F.);
#20=IFCCARTESIANPOINT((0.,${ELEVATION}.));
#22=IFCAXIS2PLACEMENT2D(#20,#11);
#23=IFCCURVESEGMENT(.CONTINUOUS.,#22,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(400.),#13);
#24=IFCGRADIENTCURVE((#23),.F.,#19,$);
#30=IFCDIRECTION((0.,0.,1.));
#31=IFCDIRECTION((1.,0.,0.));
#32=IFCAXIS2PLACEMENT3D(#1,#30,#31);
#33=IFCCOSINESPIRAL(#12,800.,800.);
#34=IFCCURVESEGMENT(.CONTINUOUS.,#32,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(100.),#33);
#35=IFCCARTESIANPOINT((100.,${CANT / 2},0.));
#36=IFCDIRECTION((0.,${sin},${cos}));
#37=IFCAXIS2PLACEMENT3D(#35,#36,#31);
#38=IFCCURVESEGMENT(.CONTINUOUS.,#37,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(100.),#13);
#39=IFCCARTESIANPOINT((200.,${CANT / 2},0.));
#40=IFCAXIS2PLACEMENT3D(#39,#36,#31);
#41=IFCSEGMENTEDREFERENCECURVE((#34,#38),.F.,#24,#40);
#49=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,${WIDTH},${WIDTH});
#50=IFCEXTRUDEDAREASOLID(#49,#2,#30,${POST}.);
#51=IFCSHAPEREPRESENTATION(#3,'Body','SweptSolid',(#50));
#52=IFCPRODUCTDEFINITIONSHAPE($,$,(#51));
#53=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(0.),$,$,$,#41);
#62=IFCAXIS2PLACEMENTLINEAR(#53,$,$);
#54=IFCLINEARPLACEMENT($,#62,$);
#55=IFCBUILTELEMENT('0000000000000000000002',$,'Post0',$,$,#54,#52,$);
#56=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(50.),$,$,$,#41);
#63=IFCAXIS2PLACEMENTLINEAR(#56,$,$);
#57=IFCLINEARPLACEMENT($,#63,$);
#58=IFCBUILTELEMENT('0000000000000000000003',$,'Post50',$,$,#57,#52,$);
#59=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(150.),$,$,$,#41);
#64=IFCAXIS2PLACEMENTLINEAR(#59,$,$);
#60=IFCLINEARPLACEMENT($,#64,$);
#61=IFCBUILTELEMENT('0000000000000000000004',$,'Post150',$,$,#60,#52,$);
#70=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,1.,2.);
#71=IFCLOCALPLACEMENT($,#2);
#72=IFCFIXEDREFERENCESWEPTAREASOLID(#70,#2,#24,IFCLENGTHMEASURE(200.),IFCLENGTHMEASURE(${200 + EIGHTH_ARC}),#30);
#73=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#72));
#74=IFCPRODUCTDEFINITIONSHAPE($,$,(#73));
#75=IFCBUILTELEMENT('0000000000000000000005',$,'Kerb',$,$,#71,#74,$);
#80=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,2.,1.);
#81=IFCDIRECTION((0.,-1.));
#82=IFCCARTESIANTRANSFORMATIONOPERATOR2D(#81,$,#10,$);
#83=IFCDERIVEDPROFILEDEF(.AREA.,$,#80,#82,$);
#84=IFCFIXEDREFERENCESWEPTAREASOLID(#83,#2,#24,IFCLENGTHMEASURE(200.),IFCLENGTHMEASURE(${200 + EIGHTH_ARC}),#30);
#85=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#84));
#86=IFCPRODUCTDEFINITIONSHAPE($,$,(#85));
#87=IFCBUILTELEMENT('0000000000000000000006',$,'Rail',$,$,#71,#86,$);
#90=IFCPLANE(#2);
#91=IFCSURFACECURVESWEPTAREASOLID(#70,#2,#24,IFCLENGTHMEASURE(200.),IFCLENGTHMEASURE(${200 + EIGHTH_ARC}),#90);
#92=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#91));
#93=IFCPRODUCTDEFINITIONSHAPE($,$,(#92));
#94=IFCBUILTELEMENT('0000000000000000000007',$,'Verge',$,$,#71,#93,$);
#95=IFCFIXEDREFERENCESWEPTAREASOLID(#70,#2,#24,IFCPARAMETERVALUE(0.),IFCPARAMETERVALUE(1.),#30);
#96=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#95));
#97=IFCPRODUCTDEFINITIONSHAPE($,$,(#96));
#98=IFCBUILTELEMENT('0000000000000000000008',$,'Skipped',$,$,#71,#97,$);
#104=IFCCARTESIANPOINT((0.5,0.));
#105=IFCAXIS2PLACEMENT2D(#104,$);
#99=IFCRECTANGLEPROFILEDEF(.AREA.,$,#105,2.,1.);
#106=IFCDERIVEDPROFILEDEF(.AREA.,$,#99,#82,$);
#100=IFCEXTRUDEDAREASOLID(#106,#2,#30,3.);
#101=IFCSHAPEREPRESENTATION(#3,'Body','SweptSolid',(#100));
#102=IFCPRODUCTDEFINITIONSHAPE($,$,(#101));
#103=IFCBUILTELEMENT('0000000000000000000009',$,'Lintel',$,$,#71,#102,$);
#107=IFCDIRECTION((0.,-1.,0.));
#108=IFCCARTESIANTRANSFORMATIONOPERATOR3D(#31,#30,#1,$,#107);
#109=IFCREPRESENTATIONMAP(#2,#101);
#112=IFCMAPPEDITEM(#109,#108);
#113=IFCSHAPEREPRESENTATION(#3,'Body','MappedRepresentation',(#112));
#114=IFCPRODUCTDEFINITIONSHAPE($,$,(#113));
#115=IFCBUILTELEMENT('000000000000000000000C',$,'Lintel3D',$,$,#71,#114,$);
#110=IFCALIGNMENT('000000000000000000000A',$,'Axis',$,$,$,$,$);
#111=IFCRELAGGREGATES('000000000000000000000B',$,$,$,#6,(#110));
ENDSEC;
END-ISO-10303-21;
`
}


/**
 * @param schema The FILE_SCHEMA identifier.
 * @param range The sweep's StartParam and EndParam.
 * @return {string} A 10 m IFC4 polyline along +X with a 1 × 2 rectangle swept
 * along it between the given parameters ('Post'): an IFC4 sweep but for an
 * ADD2 range.
 */
function polylineFixture( schema: string, range: string ): string {
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('','',(''),(''),'','','');
FILE_SCHEMA(('${schema}'));
ENDSEC;
DATA;
#1=IFCCARTESIANPOINT((0.,0.,0.));
#2=IFCAXIS2PLACEMENT3D(#1,$,$);
#3=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#2,$);
#4=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#5=IFCUNITASSIGNMENT((#4));
#6=IFCPROJECT('0000000000000000000001',$,'Polyline',$,$,$,$,(#3),#5);
#9=IFCCARTESIANPOINT((10.,0.,0.));
#10=IFCPOLYLINE((#1,#9));
#11=IFCDIRECTION((0.,0.,1.));
#12=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,1.,2.);
#13=IFCFIXEDREFERENCESWEPTAREASOLID(#12,#2,#10,${range},#11);
#14=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#13));
#15=IFCPRODUCTDEFINITIONSHAPE($,$,(#14));
#17=IFCLOCALPLACEMENT($,#2);
#16=IFCBUILTELEMENT('0000000000000000000002',$,'Post',$,$,#17,#15,$);
ENDSEC;
END-ISO-10303-21;
`
}


describe( 'IFC4X3 cant (IfcSegmentedReferenceCurve, #879)', () => {

  test( 'a post placed on the canted curve rolls by atan(D / b) and rises by the deviating elevation', async () => {

    const products = new Map< string, ProductBounds >()

    expect( await extractFixture( fixture( 'IFC4X3_ADD2' ), products ) )
        .toBe( ExtractResult.COMPLETE )

    // ADD2's COSINECURVE: D(ξ) = D·½(1 − cos πξ) over the transition, then
    // constant; elevation D/2 here. Positive cant raises the right rail, so
    // up leans left: +Y on a straight along +X.
    for ( const [ name, distance ] of [ [ 'Post0', 0 ], [ 'Post50', 50 ], [ 'Post150', 150 ] ] as const ) {
      const xi = Math.min( distance / 100, 1 )
      const cant = CANT * 0.5 * ( 1 - Math.cos( Math.PI * xi ) )
      const psi = Math.atan( cant / RAIL_HEAD )
      const post = bounds( products, name )

      // The post's local (y, z) is rolled: y' = y cos ψ + z sin ψ,
      // z' = z cos ψ − y sin ψ, over y in ±WIDTH/2, z in [0, POST].
      const [ sin, cos ] = [ Math.sin( psi ), Math.cos( psi ) ]
      const base = ELEVATION + ( cant / 2 )

      const half = WIDTH / 2

      expect( post.min[ 0 ] ).toBeCloseTo( distance - half, 5 )
      expect( post.min[ 1 ] ).toBeCloseTo( -half * cos, 5 )
      expect( post.max[ 1 ] ).toBeCloseTo( ( half * cos ) + ( POST * sin ), 5 )
      expect( post.min[ 2 ] ).toBeCloseTo( base - ( half * sin ), 5 )
      expect( post.max[ 2 ] ).toBeCloseTo( base + ( POST * cos ) + ( half * sin ), 5 )
    }
  } )
} )


describe( 'IFC4X3 sweeps along an alignment (#879)', () => {

  // The first eighth of the arc: centre (200, 100), from (200, 0) heading
  // +X to 45° round, where the left of the curve is (−sin 45°, cos 45°).
  const endPoint = [ 200 + ( RADIUS * Math.SQRT1_2 ), RADIUS - ( RADIUS * Math.SQRT1_2 ) ]

  test( 'a fixed-reference sweep between distances along has its closed-form bounds and volume', async () => {

    const products = new Map< string, ProductBounds >()

    expect( await extractFixture( fixture( 'IFC4X3_ADD2' ), products ) )
        .toBe( ExtractResult.COMPLETE )

    // Profile X along the fixed reference (Z, 1 m), Y across (2 m); the
    // centroid on the directrix, so by Pappus V = 2 m² × 25π m.
    for ( const name of [ 'Kerb', 'Rail', 'Verge' ] ) {
      const kerb = bounds( products, name )

      // The end caps are square to the first and last chords, ≤ 1° off.
      expect( kerb.min[ 0 ] ).toBeCloseTo( 200, 1 )
      expect( kerb.max[ 0 ] ).toBeCloseTo( endPoint[ 0 ] + Math.SQRT1_2, 1 )
      expect( kerb.min[ 1 ] ).toBeCloseTo( -1, 2 )
      expect( kerb.max[ 1 ] ).toBeCloseTo( endPoint[ 1 ] + Math.SQRT1_2, 1 )
      expect( kerb.min[ 2 ] ).toBeCloseTo( ELEVATION - 0.5, 4 )
      expect( kerb.max[ 2 ] ).toBeCloseTo( ELEVATION + 0.5, 4 )
      // The sampled directrix is the arc's chords, within 1°: short of the
      // arc by at most θ²/24 ≈ 1e-5 of its length.
      expect( Math.abs( kerb.volume ) / ( 2 * EIGHTH_ARC ) ).toBeCloseTo( 1, 3 )
    }
  } )

  test( 'an IfcParameterValue range on an alignment directrix is refused, not guessed', async () => {

    const products = new Map< string, ProductBounds >()

    await extractFixture( fixture( 'IFC4X3_ADD2' ), products )

    expect( products.get( 'Skipped' )?.vertexCount ?? 0 ).toBe( 0 )
  } )

  test( 'a distance-along range on an IFC4 directrix is admitted under ADD2', async () => {

    const text = polylineFixture( 'IFC4X3_ADD2', 'IFCLENGTHMEASURE(2.),IFCLENGTHMEASURE(7.)' )
    const index = buildIfc4x3CompatIndex( new BufferByteSource( Buffer.from( text, 'utf8' ) ), 1 << 20 )

    expect( [ ...index.alongCurveRecords ] ).toEqual( [ 13 ] )

    const products = new Map< string, ProductBounds >()

    expect( await extractFixture( text, products ) ).toBe( ExtractResult.COMPLETE )

    const post = bounds( products, 'Post' )

    expect( post.min[ 0 ] ).toBeCloseTo( 2, 5 )
    expect( post.max[ 0 ] ).toBeCloseTo( 7, 5 )
    expect( Math.abs( post.volume ) ).toBeCloseTo( 10, 5 )
  } )

  test( 'and refused under an IFC4X3_RC2 header', () => {

    const text = polylineFixture( 'IFC4X3_RC2', 'IFCLENGTHMEASURE(2.),IFCLENGTHMEASURE(7.)' )

    expect( () => buildIfc4x3CompatIndex(
        new BufferByteSource( Buffer.from( text, 'utf8' ) ), 1 << 20 ) )
        .toThrow( Ifc4x3IneligibleError )
  } )
} )


describe( 'IfcCartesianTransformationOperator2D axes', () => {

  test( 'an absent axis is the orthogonal complement of the given one (IfcBaseAxis)', async () => {

    // Flattened, and +0 so a −0 ratio compares equal.
    const axes = ( ...given: Parameters< typeof IfcGeometryExtraction.baseAxis2D > ) =>
      IfcGeometryExtraction.baseAxis2D( ...given ).flatMap( ( { x, y } ) => [ x + 0, y + 0 ] )

    expect( axes( { x: 0, y: -2, z: 0 } ) ).toEqual( [ 0, -1, 1, 0 ] )
    expect( axes( void 0, { x: -1, y: 0, z: 0 } ) ).toEqual( [ 0, 1, -1, 0 ] )
    // Axis2 given against Axis1's complement flips it.
    expect( axes( { x: 1, y: 0, z: 0 }, { x: 0.1, y: -1, z: 0 } ) ).toEqual( [ 1, 0, 0, -1 ] )
    expect( axes() ).toEqual( [ 1, 0, 0, 1 ] )

    // A 2 × 1 rectangle centred at (0.5, 0) turned a quarter clockwise by
    // Axis1 = (0, −1) alone: (x, y) → (y, −x).
    const products = new Map< string, ProductBounds >()

    await extractFixture( fixture( 'IFC4X3_ADD2' ), products )

    const lintel = bounds( products, 'Lintel' )

    expect( lintel.min ).toEqual( [ -0.5, -1.5, 0 ].map( ( v ) => expect.closeTo( v, 6 ) ) )
    expect( lintel.max ).toEqual( [ 0.5, 0.5, 3 ].map( ( v ) => expect.closeTo( v, 6 ) ) )
    expect( Math.abs( lintel.volume ) ).toBeCloseTo( 6, 5 )

    // A 3D operator keeps its own axes: Axis1 X, Axis2 Z, Axis3 −Y maps
    // (x, y, z) → (x, −z, y), out of the XY plane.
    const mapped = bounds( products, 'Lintel3D' )

    expect( mapped.min ).toEqual( [ -0.5, -3, -1.5 ].map( ( v ) => expect.closeTo( v, 5 ) ) )
    expect( mapped.max ).toEqual( [ 0.5, 0, 0.5 ].map( ( v ) => expect.closeTo( v, 5 ) ) )
  } )
} )
