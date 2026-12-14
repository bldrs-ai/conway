/* eslint-disable no-magic-numbers */
// IfcGeometryExtraction.releaseTemporariesPerProduct (conway#870): the
// full-model walk frees each product's CSG temporaries (boolean operands and
// intermediate boolean results, stored `temporary`) at the next product
// boundary, instead of keeping every one the walk built until the end-of-walk
// deleteTemporaries. The wasm heap is grow-only, so on a CSG-heavy model
// those kept temporaries set the high-water.
//
// The fixture is built so that a released temporary IS wanted again later:
//
//   - #20, a box, is the FirstOperand of three products' clips (#34, #44,
//     #54), each with its own half-space. With the memo it is built once;
//     released, it is rebuilt for each product.
//   - #64 nests: (#20 minus #33) minus #63. Its inner result #62 is an
//     intermediate temporary of its own.
//   - #80 is a clip's operand and then, in the same product (#85), an item
//     of its own: a temporary the product claims before its boundary, so
//     the release must keep it.
//   - #20 is finally the whole Body of the last proxy, #73: a temporary that
//     becomes scene geometry. Kept, the walk flips the stored operand's
//     flag; released, it builds #20 again as a body.
//
// The release must leave every product's geometry, and so the scene, exactly
// as the unreleased walk makes it, and leave no temporary standing at a
// product boundary but the last product's.
//
// Inline rather than a data/*.ifc file, as in release_canonical_topology.test.ts:
// the Tier-A quick-check in build.yml globs data/*.ifc and would demand a
// committed golden.
import { describe, expect, test, beforeAll } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import { CanonicalMeshType } from '../core/canonical_mesh'
import { MemoizationCapture, RegressionCaptureState } from '../core/regression_capture_state'
import { ExtractResult } from '../core/shared_constants'
import Logger from '../logging/logger'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import { geometryHashes } from './ifc_model_geometry_node'
import IfcStepModel from './ifc_step_model'
import IfcStepParser from './ifc_step_parser'


const FIXTURE = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('release-temporaries.ifc','2026-12-14T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1= IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#2= IFCUNITASSIGNMENT((#1));
#3= IFCCARTESIANPOINT((0.,0.,0.));
#4= IFCDIRECTION((0.,0.,1.));
#5= IFCDIRECTION((1.,0.,0.));
#6= IFCAXIS2PLACEMENT3D(#3,#4,#5);
#7= IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#6,$);
#8= IFCPROJECT('0000000000000000000008',$,'P',$,$,$,$,(#7),#2);
#9= IFCLOCALPLACEMENT($,#6);
/* #20: a 1 x 1 x 2 box, the shared first operand. */
#17= IFCCARTESIANPOINT((0.5,0.5));
#18= IFCAXIS2PLACEMENT2D(#17,$);
#19= IFCRECTANGLEPROFILEDEF(.AREA.,$,#18,1.,1.);
#20= IFCEXTRUDEDAREASOLID(#19,#6,#4,2.);
/* Three products, each clipping #20 with a half-space of its own. */
#30= IFCCARTESIANPOINT((0.,0.,1.5));
#31= IFCAXIS2PLACEMENT3D(#30,#4,#5);
#32= IFCPLANE(#31);
#33= IFCHALFSPACESOLID(#32,.F.);
#34= IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#20,#33);
#35= IFCSHAPEREPRESENTATION(#7,'Body','Clipping',(#34));
#36= IFCPRODUCTDEFINITIONSHAPE($,$,(#35));
#37= IFCBUILDINGELEMENTPROXY('0000000000000000000037',$,'Clip A',$,$,#9,#36,$,.NOTDEFINED.);
#40= IFCCARTESIANPOINT((0.,0.,1.));
#41= IFCAXIS2PLACEMENT3D(#40,#4,#5);
#42= IFCPLANE(#41);
#43= IFCHALFSPACESOLID(#42,.F.);
#44= IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#20,#43);
#45= IFCSHAPEREPRESENTATION(#7,'Body','Clipping',(#44));
#46= IFCPRODUCTDEFINITIONSHAPE($,$,(#45));
#47= IFCBUILDINGELEMENTPROXY('0000000000000000000047',$,'Clip B',$,$,#9,#46,$,.NOTDEFINED.);
#50= IFCCARTESIANPOINT((0.,0.,0.5));
#51= IFCAXIS2PLACEMENT3D(#50,#4,#5);
#52= IFCPLANE(#51);
#53= IFCHALFSPACESOLID(#52,.F.);
#54= IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#20,#53);
#55= IFCSHAPEREPRESENTATION(#7,'Body','Clipping',(#54));
#56= IFCPRODUCTDEFINITIONSHAPE($,$,(#55));
#57= IFCBUILDINGELEMENTPROXY('0000000000000000000057',$,'Clip C',$,$,#9,#56,$,.NOTDEFINED.);
/* A nested clip: (#20 - #33) - #63, whose inner result #62 is an
   intermediate temporary. */
#60= IFCCARTESIANPOINT((0.,0.,1.75));
#61= IFCAXIS2PLACEMENT3D(#60,#4,#5);
#65= IFCPLANE(#61);
#63= IFCHALFSPACESOLID(#65,.F.);
#62= IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#20,#33);
#64= IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#62,#63);
#66= IFCSHAPEREPRESENTATION(#7,'Body','Clipping',(#64));
#67= IFCPRODUCTDEFINITIONSHAPE($,$,(#66));
#68= IFCBUILDINGELEMENTPROXY('0000000000000000000068',$,'Nested',$,$,#9,#67,$,.NOTDEFINED.);
/* One product with two items: a clip of #80, then #80 itself. The clip
   builds #80 as a temporary operand, and the second item claims it. */
#80= IFCEXTRUDEDAREASOLID(#19,#6,#4,3.);
#82= IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#80,#33);
#83= IFCSHAPEREPRESENTATION(#7,'Body','Clipping',(#82,#80));
#84= IFCPRODUCTDEFINITIONSHAPE($,$,(#83));
#85= IFCBUILDINGELEMENTPROXY('0000000000000000000085',$,'Claimed',$,$,#9,#84,$,.NOTDEFINED.);
/* Last: #20 itself as a whole Body. */
#71= IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#20));
#72= IFCPRODUCTDEFINITIONSHAPE($,$,(#71));
#73= IFCBUILDINGELEMENTPROXY('0000000000000000000073',$,'Box',$,$,#9,#72,$,.NOTDEFINED.);
ENDSEC;
END-ISO-10303-21;
`

/*
 * A non-clip boolean shared by two products at different CSG depths
 * (conway#871 review). #30 = box #20 minus cutter #21. Product #42 uses it
 * one level down (its clip's depth is 1, #30's is 2); product #58 uses it
 * three levels down, under a depth limit of 3, so there #30 sits past the
 * budget (depth 4) and #52 (depth 3) is passed through as its first operand.
 *
 * With the memo, #58 reuses #30 as #42 evaluated it, cut. Freed after #42
 * and rebuilt at depth 4, #30 would be passed through as the uncut box, and
 * #58 would come out different. #30 is referenced from two booleans, so the
 * release must keep it.
 */
const DEPTH_FIXTURE = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('release-temporaries-depth.ifc','2026-12-14T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1= IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#2= IFCUNITASSIGNMENT((#1));
#3= IFCCARTESIANPOINT((0.,0.,0.));
#4= IFCDIRECTION((0.,0.,1.));
#5= IFCDIRECTION((1.,0.,0.));
#6= IFCAXIS2PLACEMENT3D(#3,#4,#5);
#7= IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#6,$);
#8= IFCPROJECT('0000000000000000000008',$,'P',$,$,$,$,(#7),#2);
#9= IFCLOCALPLACEMENT($,#6);
/* #20: a 4 x 4 x 2 box; #21..#25: 1 x 1 x 4 cutters along it. */
#10= IFCCARTESIANPOINT((2.,2.));
#11= IFCAXIS2PLACEMENT2D(#10,$);
#12= IFCRECTANGLEPROFILEDEF(.AREA.,$,#11,4.,4.);
#20= IFCEXTRUDEDAREASOLID(#12,#6,#4,2.);
#13= IFCRECTANGLEPROFILEDEF(.AREA.,$,#14,1.,1.);
#14= IFCAXIS2PLACEMENT2D(#15,$);
#15= IFCCARTESIANPOINT((0.5,0.5));
#16= IFCCARTESIANPOINT((0.,0.,-1.));
#17= IFCAXIS2PLACEMENT3D(#16,#4,#5);
#18= IFCCARTESIANPOINT((1.,0.,-1.));
#19= IFCAXIS2PLACEMENT3D(#18,#4,#5);
#26= IFCCARTESIANPOINT((2.,0.,-1.));
#27= IFCAXIS2PLACEMENT3D(#26,#4,#5);
#28= IFCCARTESIANPOINT((3.,0.,-1.));
#29= IFCAXIS2PLACEMENT3D(#28,#4,#5);
#31= IFCCARTESIANPOINT((0.,3.,-1.));
#32= IFCAXIS2PLACEMENT3D(#31,#4,#5);
#21= IFCEXTRUDEDAREASOLID(#13,#17,#4,4.);
#22= IFCEXTRUDEDAREASOLID(#13,#19,#4,4.);
#23= IFCEXTRUDEDAREASOLID(#13,#27,#4,4.);
#24= IFCEXTRUDEDAREASOLID(#13,#29,#4,4.);
#25= IFCEXTRUDEDAREASOLID(#13,#32,#4,4.);
/* The shared boolean. */
#30= IFCBOOLEANRESULT(.DIFFERENCE.,#20,#21);
/* Shallow: one cut on top of #30. */
#40= IFCBOOLEANRESULT(.DIFFERENCE.,#30,#22);
#41= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#40));
#43= IFCPRODUCTDEFINITIONSHAPE($,$,(#41));
#42= IFCBUILDINGELEMENTPROXY('0000000000000000000042',$,'Shallow',$,$,#9,#43,$,.NOTDEFINED.);
/* Deep: three cuts on top of #30. */
#50= IFCBOOLEANRESULT(.DIFFERENCE.,#30,#23);
#52= IFCBOOLEANRESULT(.DIFFERENCE.,#50,#24);
#54= IFCBOOLEANRESULT(.DIFFERENCE.,#52,#25);
#55= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#54));
#56= IFCPRODUCTDEFINITIONSHAPE($,$,(#55));
#58= IFCBUILDINGELEMENTPROXY('0000000000000000000058',$,'Deep',$,$,#9,#56,$,.NOTDEFINED.);
ENDSEC;
END-ISO-10303-21;
`

const DEPTH_LIMIT = 3

/*
 * Sharing two hops above the boolean the depth limit bites (conway#871
 * review, round 2). #60, an IfcCsgSolid, is shared by two products. Its tree
 * root #61 and #61's first operand #62 are each referenced once, so only the
 * propagation from #60 says they are shared. With a depth limit of 4, the
 * shallow product #72 evaluates all of #60 (#70 at depth 1, #61 at 2, #62
 * at 3); the deep product #88 reaches #61 at depth 4, past the budget.
 */
const CSG_SOLID_FIXTURE = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('release-temporaries-csg-solid.ifc','2026-12-14T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1= IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#2= IFCUNITASSIGNMENT((#1));
#3= IFCCARTESIANPOINT((0.,0.,0.));
#4= IFCDIRECTION((0.,0.,1.));
#5= IFCDIRECTION((1.,0.,0.));
#6= IFCAXIS2PLACEMENT3D(#3,#4,#5);
#7= IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#6,$);
#8= IFCPROJECT('0000000000000000000008',$,'P',$,$,$,$,(#7),#2);
#9= IFCLOCALPLACEMENT($,#6);
#10= IFCCARTESIANPOINT((2.,2.));
#11= IFCAXIS2PLACEMENT2D(#10,$);
#12= IFCRECTANGLEPROFILEDEF(.AREA.,$,#11,4.,4.);
#20= IFCEXTRUDEDAREASOLID(#12,#6,#4,2.);
#13= IFCRECTANGLEPROFILEDEF(.AREA.,$,#14,1.,1.);
#14= IFCAXIS2PLACEMENT2D(#15,$);
#15= IFCCARTESIANPOINT((0.5,0.5));
#16= IFCCARTESIANPOINT((0.,0.,-1.));
#17= IFCAXIS2PLACEMENT3D(#16,#4,#5);
#18= IFCCARTESIANPOINT((1.,0.,-1.));
#19= IFCAXIS2PLACEMENT3D(#18,#4,#5);
#26= IFCCARTESIANPOINT((2.,0.,-1.));
#27= IFCAXIS2PLACEMENT3D(#26,#4,#5);
#28= IFCCARTESIANPOINT((3.,0.,-1.));
#29= IFCAXIS2PLACEMENT3D(#28,#4,#5);
#31= IFCCARTESIANPOINT((0.,3.,-1.));
#32= IFCAXIS2PLACEMENT3D(#31,#4,#5);
#33= IFCCARTESIANPOINT((3.,3.,-1.));
#34= IFCAXIS2PLACEMENT3D(#33,#4,#5);
#21= IFCEXTRUDEDAREASOLID(#13,#17,#4,4.);
#22= IFCEXTRUDEDAREASOLID(#13,#19,#4,4.);
#23= IFCEXTRUDEDAREASOLID(#13,#27,#4,4.);
#24= IFCEXTRUDEDAREASOLID(#13,#29,#4,4.);
#25= IFCEXTRUDEDAREASOLID(#13,#32,#4,4.);
#35= IFCEXTRUDEDAREASOLID(#13,#34,#4,4.);
/* The shared solid #60 and the two booleans under it. */
#62= IFCBOOLEANRESULT(.DIFFERENCE.,#20,#21);
#61= IFCBOOLEANRESULT(.DIFFERENCE.,#62,#22);
#60= IFCCSGSOLID(#61);
/* Shallow: one cut on top of #60. */
#70= IFCBOOLEANRESULT(.DIFFERENCE.,#60,#23);
#71= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#70));
#73= IFCPRODUCTDEFINITIONSHAPE($,$,(#71));
#72= IFCBUILDINGELEMENTPROXY('0000000000000000000072',$,'Shallow',$,$,#9,#73,$,.NOTDEFINED.);
/* Deep: three cuts on top of #60. */
#80= IFCBOOLEANRESULT(.DIFFERENCE.,#60,#24);
#82= IFCBOOLEANRESULT(.DIFFERENCE.,#80,#25);
#84= IFCBOOLEANRESULT(.DIFFERENCE.,#82,#35);
#85= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#84));
#86= IFCPRODUCTDEFINITIONSHAPE($,$,(#85));
#88= IFCBUILDINGELEMENTPROXY('0000000000000000000088',$,'Deep',$,$,#9,#86,$,.NOTDEFINED.);
ENDSEC;
END-ISO-10303-21;
`

const CSG_SOLID_DEPTH_LIMIT = 4

let conwayGeometry: ConwayGeometry


/** What one walk produced. */
interface Walked {
  extraction: IfcGeometryExtraction
  model: IfcStepModel

  /** Digest rows for `model.geometry`, keyed by the item's express ID. */
  hashes: Map< number, string >

  /** The scene, in walk order: owner, item and the item's digest. */
  scene: string[]

  /** Temporaries in both stores at each progress tick, i.e. before each product. */
  temporariesAtTicks: number[]

  errors: string[]
}

/**
 * Count the temporaries a model's two stores hold.
 *
 * @param model The model.
 * @return {number} The count.
 */
function temporaries( model: IfcStepModel ): number {

  let count = 0

  for ( const store of [ model.geometry, model.voidGeometry ] ) {
    for ( const mesh of store ) {
      if ( mesh.temporary === true ) {
        ++count
      }
    }
  }

  return count
}

/**
 * Parse the fixture and run the full walk once.
 *
 * @param release Whether to set releaseTemporariesPerProduct.
 * @param fixture The IFC text.
 * @param csgDepthLimit The CSG depth limit, if not the default.
 * @return {Walked} The walk's outputs.
 */
function walk(
    release: boolean,
    fixture: string = FIXTURE,
    csgDepthLimit?: number ): Walked {

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer( Buffer.from( fixture, 'utf8' ) )

  expect( parser.parseHeader( input )[ 1 ] ).toBe( ParseResult.COMPLETE )

  const [, model] = parser.parseDataToModel( input )

  expect( model ).toBeDefined()

  const extraction = csgDepthLimit === void 0 ?
    new IfcGeometryExtraction( conwayGeometry, model! ) :
    new IfcGeometryExtraction( conwayGeometry, model!, true, csgDepthLimit )

  extraction.releaseTemporariesPerProduct = release

  const errors: string[] = []
  const originalError = Logger.error

  Logger.error = ( message: string ) => {
    errors.push( message )
  }

  const temporariesAtTicks: number[] = []

  try {

    const [result] = extraction.extractIFCGeometryData( () => {
      temporariesAtTicks.push( temporaries( model! ) )
    })

    expect( result ).toBe( ExtractResult.COMPLETE )

  } finally {
    Logger.error = originalError
  }

  const hashes = new Map< number, string >()

  for ( const [item, hash] of geometryHashes( model!.geometry ) ) {
    hashes.set( item.expressID!, Buffer.from( hash ).toString( 'hex' ) )
  }

  const scene: string[] = []

  for ( const [, mesh,, owner] of extraction.scene.walk( true ) ) {

    expect( mesh.type ).toBe( CanonicalMeshType.BUFFER_GEOMETRY )

    const itemExpressID = model!.getElementByLocalID( mesh.localID )!.expressID!

    scene.push( `${owner?.expressID}:${itemExpressID}:${hashes.get( itemExpressID )}` )
  }

  return { extraction, model: model!, hashes, scene, temporariesAtTicks, errors }
}

let kept: Walked
let released: Walked

beforeAll( async () => {

  conwayGeometry = new ConwayGeometry()

  expect( await conwayGeometry.initialize() ).toBe( true )

  kept = walk( false )
  released = walk( true )
})

describe( 'releaseTemporariesPerProduct', () => {

  test( 'on by default', () => {
    expect( new IfcGeometryExtraction( conwayGeometry, kept.model ).releaseTemporariesPerProduct )
        .toBe( true )
  })

  test( 'the scene and the stored geometry are unchanged', () => {

    expect( released.errors ).toEqual( [] )
    expect( kept.errors ).toEqual( [] )

    // Non-vacuous: every product placed its items, the clips and the nested
    // clip included, #80 beside its own clip, and #20 as the last proxy's
    // body.
    expect( kept.scene.length ).toBe( 7 )
    expect( [ ...kept.hashes.keys() ].sort( ( a, b ) => a - b ) )
        .toEqual( [ 20, 34, 44, 54, 64, 80, 82 ] )
    expect( kept.scene ).toContain( `85:80:${kept.hashes.get( 80 )}` )

    // The clips differ from one another, so a clip that read the wrong
    // operand would not hash the same as its kept twin.
    expect( new Set( [ 34, 44, 54, 64 ].map( ( id ) => kept.hashes.get( id ) ) ).size ).toBe( 4 )

    expect( released.scene ).toEqual( kept.scene )
    expect( released.hashes ).toEqual( kept.hashes )
  })

  test( 'temporaries do not outlive the next product boundary', () => {

    // Kept, the walk accumulates the operands of every clip it has done:
    // #20, three half-spaces and the nested clip's inner result.
    expect( Math.max( ...kept.temporariesAtTicks ) ).toBeGreaterThanOrEqual( 5 )

    // Released, a tick (taken before a product's boundary) sees at most
    // the previous product's own: the nested clip's #20, #33, #62 and #63.
    expect( Math.max( ...released.temporariesAtTicks ) ).toBeLessThanOrEqual( 4 )
    expect( released.extraction.temporariesReleasedCount ).toBeGreaterThan( 0 )
    expect( kept.extraction.temporariesReleasedCount ).toBe( 0 )

    // And the end-of-walk delete still takes what the last product left.
    expect( temporaries( released.model ) ).toBe( 0 )
    expect( temporaries( kept.model ) ).toBe( 0 )
  })

  test( 'off under full memoization capture, which keeps temporaries for the digest', () => {

    const previous = RegressionCaptureState.memoization

    RegressionCaptureState.memoization = MemoizationCapture.FULL

    try {

      const full = walk( true )

      expect( full.extraction.temporariesReleasedCount ).toBe( 0 )
      expect( temporaries( full.model ) ).toBeGreaterThan( 0 )

    } finally {
      RegressionCaptureState.memoization = previous
    }
  })
})

describe( 'releaseTemporariesPerProduct and the CSG depth limit', () => {

  test( 'a boolean shared shallow and deep keeps the result its first evaluation made', () => {

    const keptDepth = walk( false, DEPTH_FIXTURE, DEPTH_LIMIT )
    const releasedDepth = walk( true, DEPTH_FIXTURE, DEPTH_LIMIT )

    expect( keptDepth.errors ).toEqual( [] )
    expect( releasedDepth.errors ).toEqual( [] )
    expect( keptDepth.scene.length ).toBe( 2 )

    // Non-vacuous: the release ran (the cutters and the deep chain's own
    // intermediates are freed), and rebuilding #30 at the deep product's
    // depth would change the deep product (checked by hand against a build
    // without the shared-boolean guard).
    expect( releasedDepth.extraction.temporariesReleasedCount ).toBeGreaterThan( 0 )

    expect( releasedDepth.scene ).toEqual( keptDepth.scene )
    expect( releasedDepth.hashes ).toEqual( keptDepth.hashes )
  })

  test( 'a CSG solid shared shallow and deep keeps the result its first evaluation made', () => {

    const keptSolid = walk( false, CSG_SOLID_FIXTURE, CSG_SOLID_DEPTH_LIMIT )
    const releasedSolid = walk( true, CSG_SOLID_FIXTURE, CSG_SOLID_DEPTH_LIMIT )

    expect( keptSolid.errors ).toEqual( [] )
    expect( releasedSolid.errors ).toEqual( [] )
    expect( keptSolid.scene.length ).toBe( 2 )
    expect( releasedSolid.extraction.temporariesReleasedCount ).toBeGreaterThan( 0 )

    expect( releasedSolid.scene ).toEqual( keptSolid.scene )
    expect( releasedSolid.hashes ).toEqual( keptSolid.hashes )
  })

  /**
   * The express IDs prepareTemporaryRelease_ marks shared in a fixture.
   *
   * @param fixture The IFC text.
   * @return {number[]} The shared express IDs, ascending.
   */
  function sharedExpressIDs( fixture: string ): number[] {

    const parser = IfcStepParser.Instance
    const input = new ParsingBuffer( Buffer.from( fixture, 'utf8' ) )

    parser.parseHeader( input )

    const [, model] = parser.parseDataToModel( input )
    const extraction = new IfcGeometryExtraction( conwayGeometry, model! )

    const seams = extraction as unknown as {
      prepareTemporaryRelease_(): void
      sharedDepthDependentLocalIDs_?: Set< number >
    }

    seams.prepareTemporaryRelease_()

    return [ ...seams.sharedDepthDependentLocalIDs_! ]
        .map( ( localID ) => model!.getElementByLocalID( localID )!.expressID! )
        .sort( ( a, b ) => a - b )
  }

  test( 'sharing propagates down the CSG graph, to depth-dependent records only', () => {

    // #60 is referenced twice; #61 and #62 once each, one and two hops
    // below it. The products' own chains (#70, #80, #82, #84) and every
    // leaf are not shared.
    expect( sharedExpressIDs( CSG_SOLID_FIXTURE ) ).toEqual( [ 60, 61, 62 ] )

    // A shared boolean over leaves: only the boolean. Its extruded operands
    // are below a shared record too, but read no depth, so they still go.
    expect( sharedExpressIDs( DEPTH_FIXTURE ) ).toEqual( [ 30 ] )
  })
})
