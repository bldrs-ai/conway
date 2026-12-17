/* eslint-disable no-magic-numbers */
// ifc-111: alignment geometry through the IFC4-compatible IFC4X3 route.
// A product placed by IfcLinearPlacement on an IfcGradientCurve and an
// IfcSectionedSolidHorizontal along it, checked against closed-form
// positions (the curve maths itself is checked in core/alignment).
import { describe, expect, test } from '@jest/globals'

import { ExtractResult } from '../core/shared_constants'
import { BufferByteSource } from '../step/parsing/byte_source'
import { InMemoryStepByteStore } from '../step/step_buffer_provider'
import {
  buildIfc4x3CompatIndex,
  ifc4x3CompatModel,
  Ifc4x3IneligibleError,
} from './ifc4x3_ifc4_compat'
import { ProductBounds, bounds, extractFixture } from './product_bounds_fixture'


const QUARTER_ARC = 50 * Math.PI
const GRADE = 0.02

/**
 * @param schema The FILE_SCHEMA identifier.
 * @return {string} The fixture: a 100 m straight then a left quarter arc
 * of R 100, at a constant 2% grade from elevation 10, with a 0.5 m sphere
 * linearly placed half way round the arc ('Marker'), the same sphere 2 m
 * up from it by a local placement relative to that linear placement
 * ('Lamp'), a 2 × 3 rectangle lofted along the straight ('Deck'), and the
 * deck's representation mapped 50 m up ('Pier'), and a copy of the deck
 * ('Slab') whose top half over its last 10 m is cut away by an opening
 * placed linearly at its end ('Notch').
 */
function fixture( schema: string ): string {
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
#13=IFCLINE(#10,IFCVECTOR(#11,1.));
#14=IFCCURVESEGMENT(.CONTINUOUS.,#12,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(100.),#13);
#15=IFCCARTESIANPOINT((100.,0.));
#16=IFCAXIS2PLACEMENT2D(#15,#11);
#17=IFCCIRCLE(IFCAXIS2PLACEMENT2D(#10,$),100.);
#18=IFCCURVESEGMENT(.CONTINUOUS.,#16,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(${QUARTER_ARC}),#17);
#19=IFCCOMPOSITECURVE((#14,#18),.F.);
#20=IFCCARTESIANPOINT((0.,10.));
#21=IFCDIRECTION((1.,${GRADE}));
#22=IFCAXIS2PLACEMENT2D(#20,#21);
#23=IFCCURVESEGMENT(.CONTINUOUS.,#22,IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(300.),#13);
#24=IFCGRADIENTCURVE((#23),.F.,#19,$);
#30=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(${100 + ( QUARTER_ARC / 2 )}),$,$,$,#24);
#31=IFCAXIS2PLACEMENTLINEAR(#30,$,$);
#32=IFCLINEARPLACEMENT($,#31,$);
#33=IFCSPHERE(#2,0.5);
#34=IFCSHAPEREPRESENTATION(#3,'Body','CSG',(#33));
#35=IFCPRODUCTDEFINITIONSHAPE($,$,(#34));
#36=IFCBUILTELEMENT('0000000000000000000002',$,'Marker',$,$,#32,#35,$);
#40=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,2.,3.);
#41=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(0.),$,$,$,#24);
#42=IFCAXIS2PLACEMENTLINEAR(#41,$,$);
#43=IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(100.),$,$,$,#24);
#44=IFCAXIS2PLACEMENTLINEAR(#43,$,$);
#45=IFCSECTIONEDSOLIDHORIZONTAL(#24,(#40,#40),(#42,#44));
#46=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#45));
#47=IFCPRODUCTDEFINITIONSHAPE($,$,(#46));
#48=IFCLOCALPLACEMENT($,#2);
#49=IFCBUILTELEMENT('0000000000000000000003',$,'Deck',$,$,#48,#47,$);
#50=IFCALIGNMENT('0000000000000000000004',$,'Axis',$,$,$,$,$);
#51=IFCRELAGGREGATES('0000000000000000000005',$,$,$,#6,(#50));
#60=IFCCARTESIANPOINT((0.,0.,2.));
#61=IFCAXIS2PLACEMENT3D(#60,$,$);
#62=IFCLOCALPLACEMENT(#32,#61);
#63=IFCBUILTELEMENT('0000000000000000000006',$,'Lamp',$,$,#62,#35,$);
#70=IFCCARTESIANPOINT((0.,0.,50.));
#71=IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,#70,$,$);
#72=IFCREPRESENTATIONMAP(#2,#46);
#73=IFCMAPPEDITEM(#72,#71);
#74=IFCSHAPEREPRESENTATION(#3,'Body','MappedRepresentation',(#73));
#75=IFCPRODUCTDEFINITIONSHAPE($,$,(#74));
#76=IFCBUILTELEMENT('0000000000000000000007',$,'Pier',$,$,#48,#75,$);
#80=IFCSECTIONEDSOLIDHORIZONTAL(#24,(#40,#40),(#42,#44));
#81=IFCSHAPEREPRESENTATION(#3,'Body','AdvancedSweptSolid',(#80));
#82=IFCPRODUCTDEFINITIONSHAPE($,$,(#81));
#83=IFCBUILTELEMENT('0000000000000000000008',$,'Slab',$,$,#48,#82,$);
#85=IFCLINEARPLACEMENT($,#44,$);
#86=IFCCARTESIANPOINT((-10.,-2.,0.));
#87=IFCAXIS2PLACEMENT3D(#86,$,$);
#88=IFCBLOCK(#87,11.,4.,2.);
#89=IFCSHAPEREPRESENTATION(#3,'Body','CSG',(#88));
#90=IFCPRODUCTDEFINITIONSHAPE($,$,(#89));
#91=IFCOPENINGELEMENT('0000000000000000000009',$,'Notch',$,$,#85,#90,$,.OPENING.);
#92=IFCRELVOIDSELEMENT('000000000000000000000A',$,$,$,#83,#91);
ENDSEC;
END-ISO-10303-21;
`
}


describe( 'IFC4X3 alignment geometry (ifc-111)', () => {

  test( 'a sphere placed half way round the arc sits on the gradient curve', async () => {

    const products = new Map< string, ProductBounds >()

    expect( await extractFixture( fixture( 'IFC4X3_ADD2' ), products ) )
        .toBe( ExtractResult.COMPLETE )

    // Arc centre (100, 100), 45° round from (100, 0); the grade applies to
    // the horizontal distance along, 100 + 25π.
    const marker = bounds( products, 'Marker' )
    const centre = [
      100 + ( 100 * Math.SQRT1_2 ),
      100 - ( 100 * Math.SQRT1_2 ),
      10 + ( GRADE * ( 100 + ( QUARTER_ARC / 2 ) ) ),
    ]

    for ( let axis = 0; axis < 3; ++axis ) {
      expect( ( marker.min[ axis ] + marker.max[ axis ] ) / 2 ).toBeCloseTo( centre[ axis ], 3 )
    }
  } )

  test( 'a rectangle lofted along the straight has its closed-form extent', async () => {

    const products = new Map< string, ProductBounds >()

    expect( await extractFixture( fixture( 'IFC4X3_ADD2' ), products ) )
        .toBe( ExtractResult.COMPLETE )

    // Profile X is the curve's left (±1 in y), profile Y its up (±1.5),
    // which leans back by the grade: up = (−g, 0, 1) / √(1 + g²).
    const deck = bounds( products, 'Deck' )
    const norm = Math.sqrt( 1 + ( GRADE * GRADE ) )

    expect( deck.min[ 0 ] ).toBeCloseTo( -1.5 * GRADE / norm, 4 )
    expect( deck.max[ 0 ] ).toBeCloseTo( 100 + ( 1.5 * GRADE / norm ), 4 )
    expect( deck.min[ 1 ] ).toBeCloseTo( -1, 4 )
    expect( deck.max[ 1 ] ).toBeCloseTo( 1, 4 )
    expect( deck.min[ 2 ] ).toBeCloseTo( 10 - ( 1.5 / norm ), 4 )
    expect( deck.max[ 2 ] ).toBeCloseTo( 10 + ( 100 * GRADE ) + ( 1.5 / norm ), 4 )
  } )

  test( 'a local placement relative to a linear placement composes onto it', async () => {

    const products = new Map< string, ProductBounds >()

    expect( await extractFixture( fixture( 'IFC4X3_ADD2' ), products ) )
        .toBe( ExtractResult.COMPLETE )

    // 2 m along the linear placement's z, which defaults to the curve's up:
    // perpendicular to the graded tangent, so it leans back against the
    // horizontal tangent (√½, √½, 0) by the grade.
    const lamp = bounds( products, 'Lamp' )
    const norm = Math.sqrt( 1 + ( GRADE * GRADE ) )
    const up = [ -GRADE * Math.SQRT1_2 / norm, -GRADE * Math.SQRT1_2 / norm, 1 / norm ]
    const centre = [
      100 + ( 100 * Math.SQRT1_2 ) + ( 2 * up[ 0 ] ),
      100 - ( 100 * Math.SQRT1_2 ) + ( 2 * up[ 1 ] ),
      10 + ( GRADE * ( 100 + ( QUARTER_ARC / 2 ) ) ) + ( 2 * up[ 2 ] ),
    ]

    for ( let axis = 0; axis < 3; ++axis ) {
      expect( ( lamp.min[ axis ] + lamp.max[ axis ] ) / 2 ).toBeCloseTo( centre[ axis ], 3 )
    }
  } )

  test( 'a sectioned solid inside a mapped representation is drawn at the mapping', async () => {

    const products = new Map< string, ProductBounds >()

    expect( await extractFixture( fixture( 'IFC4X3_ADD2' ), products ) )
        .toBe( ExtractResult.COMPLETE )

    const deck = bounds( products, 'Deck' )
    const pier = bounds( products, 'Pier' )

    for ( let axis = 0; axis < 3; ++axis ) {
      const shift = axis === 2 ? 50 : 0
      expect( pier.min[ axis ] ).toBeCloseTo( deck.min[ axis ] + shift, 4 )
      expect( pier.max[ axis ] ).toBeCloseTo( deck.max[ axis ] + shift, 4 )
    }
  } )

  test( 'an opening placed on the alignment cuts a sectioned-solid host', async () => {

    const products = new Map< string, ProductBounds >()

    expect( await extractFixture( fixture( 'IFC4X3_ADD2' ), products ) )
        .toBe( ExtractResult.COMPLETE )

    // The notch is a block in the frame at d = 100: 10 m back along the
    // graded tangent to 1 m past the end, ±2 m across (wider than the
    // slab), and from the curve up 2 m (past the slab's top). The slab's
    // top is a plane, so its highest point is now the top edge at the cut,
    // 10 m back along the tangent: z = 12 + (1.5 − 10g) / √(1 + g²), not
    // the uncut 12 + 1.5 / √(1 + g²). Everything else is the deck's.
    const deck = bounds( products, 'Deck' )
    const slab = bounds( products, 'Slab' )
    const norm = Math.sqrt( 1 + ( GRADE * GRADE ) )

    expect( slab.max[ 2 ] ).toBeCloseTo( 12 + ( ( 1.5 - ( 10 * GRADE ) ) / norm ), 4 )
    expect( slab.min[ 2 ] ).toBeCloseTo( deck.min[ 2 ], 4 )
    expect( slab.min[ 1 ] ).toBeCloseTo( -1, 4 )
    expect( slab.max[ 1 ] ).toBeCloseTo( 1, 4 )
    expect( slab.min[ 0 ] ).toBeCloseTo( deck.min[ 0 ], 4 )
  } )

  test( 'spilling the source releases the overlay built over it', () => {

    const buffer = Buffer.from( fixture( 'IFC4X3_ADD2' ), 'utf8' )
    const index = buildIfc4x3CompatIndex( new BufferByteSource( buffer ), 1 << 20 )
    const model = ifc4x3CompatModel( buffer, index )
    const overlay = model.ifc4x3Overlay!

    expect( overlay.model.getElementByExpressID( 32 ) ).toBeDefined()
    expect( overlay.isBuilt ).toBe( true )

    model.spillSourceToExternalStore( new InMemoryStepByteStore( buffer ) )

    // Nothing in the overlay may still reach the released buffer.
    expect( overlay.isBuilt ).toBe( false )
    expect( ( overlay as unknown as { builtOver_?: Uint8Array } ).builtOver_ ).toBeUndefined()
  } )

  test.each( [ 'IFC4X3_RC1', 'IFC4X3_RC2', 'IFC4X3_RC3', 'IFC4X3_RC4' ] )(
      'foreign records are refused under a release candidate\'s header (%s)', ( version ) => {

        const build = () => buildIfc4x3CompatIndex(
            new BufferByteSource( Buffer.from( fixture( version ), 'utf8' ) ), 1 << 20 )

        expect( build ).toThrow( Ifc4x3IneligibleError )
        expect( build ).toThrow( new RegExp(
            'IFCGRADIENTCURVE is alignment geometry, which conway reads only from a ' +
            `released IFC 4.3 version, and this file is ${version}` ) )
      } )

  // bldrs-ai/conway#881: the released versions' alignment layouts differ
  // from ADD2's only where a record can show which one it holds
  // (ifc4x3_versions.ts), and this fixture's records read the same.
  test.each( [ 'IFC4X3', 'IFC4X3_TC1', 'IFC4X3_ADD1' ] )(
      'a released version\'s header admits them like ADD2 (%s)', ( version ) => {

        const build = ( schema: string ) => buildIfc4x3CompatIndex(
            new BufferByteSource( Buffer.from( fixture( schema ), 'utf8' ) ), 1 << 20 )
        const index = build( version )
        const reference = build( 'IFC4X3_ADD2' )

        expect( new Map( index.foreignTypes ) ).toEqual( new Map( reference.foreignTypes ) )
        expect( new Map( index.fieldMasks ) ).toEqual( new Map( reference.fieldMasks ) )
      } )

  test( 'an ADD2 header admits them, typed for the overlay', () => {

    const index = buildIfc4x3CompatIndex(
        new BufferByteSource( Buffer.from( fixture( 'IFC4X3_ADD2' ), 'utf8' ) ), 1 << 20 )

    expect( [ ...index.foreignTypes.keys() ].sort( ( a, b ) => a - b ) )
        .toEqual( [ 14, 18, 23, 24, 30, 31, 32, 41, 42, 43, 44, 45, 50, 80, 85 ] )
  } )
} )
