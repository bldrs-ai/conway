/* eslint-disable no-magic-numbers */
// IfcGeometryExtraction.releaseCanonicalTopology (conway#818): the full-model
// walk frees each stored geometry's canonical topology at the next product
// boundary, keeping only the reified stream, unless the geometry is one a
// later product can still read canonically.
//
// The fixture is built around the two ways a stored geometry IS read again
// during the walk, each placed so the reader comes AFTER the boundary that
// would release it:
//
//   - #20, an extruded box, is the whole Body of the first proxy, and then the
//     FirstOperand of the second proxy's clipping result. The boolean finds
//     #20 already in the store (csgMemoization) and hands that native to the
//     CSG kernel.
//   - #40, a wall body, is shared by two walls. The first wall's opening has
//     no Body, so its rel-void pass subtracts nothing and stores the
//     VOID-store native for #40 in `model.geometry` too. The second wall's
//     opening is real, and its pass clones that same void-store native.
//
// Release must leave both alone, and every other stored geometry released,
// with the digest (which hashes dumpToOBJ, i.e. the stream) unchanged. The
// last two tests take each skip away in turn and show the walk then breaks,
// so neither skip is decoration.
//
// The fixture is inline rather than a data/*.ifc file because the Tier-A
// quick-check in build.yml globs data/*.ifc and would demand a committed
// golden for it.
import { describe, expect, test, beforeAll } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import { CanonicalMesh, CanonicalMeshType } from '../core/canonical_mesh'
import GeometryAggregator from '../core/geometry_aggregator'
import GeometryConvertor, { writeGltfOutputs } from '../core/geometry_convertor'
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
FILE_NAME('release-topology.ifc','2026-12-01T00:00:00',(''),(''),'','','');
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
/* #20: a 1 x 1 x 2 box. The first proxy's whole Body... */
#17= IFCCARTESIANPOINT((0.5,0.5));
#18= IFCAXIS2PLACEMENT2D(#17,$);
#19= IFCRECTANGLEPROFILEDEF(.AREA.,$,#18,1.,1.);
#20= IFCEXTRUDEDAREASOLID(#19,#6,#4,2.);
#21= IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#20));
#22= IFCPRODUCTDEFINITIONSHAPE($,$,(#21));
#23= IFCBUILDINGELEMENTPROXY('0000000000000000000023',$,'Box',$,$,#9,#22,$,.NOTDEFINED.);
/* ...and the operand the second proxy clips at z = 1.5. */
#30= IFCCARTESIANPOINT((0.,0.,1.5));
#31= IFCAXIS2PLACEMENT3D(#30,#4,#5);
#32= IFCPLANE(#31);
#33= IFCHALFSPACESOLID(#32,.F.);
#34= IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#20,#33);
#35= IFCSHAPEREPRESENTATION(#7,'Body','Clipping',(#34));
#36= IFCPRODUCTDEFINITIONSHAPE($,$,(#35));
#37= IFCBUILDINGELEMENTPROXY('0000000000000000000037',$,'Clipped',$,$,#9,#36,$,.NOTDEFINED.);
/* #40: a 4 x 0.2 x 3 wall body shared by two walls. */
#38= IFCCARTESIANPOINT((2.,0.1));
#39= IFCAXIS2PLACEMENT2D(#38,$);
#41= IFCRECTANGLEPROFILEDEF(.AREA.,$,#39,4.,0.2);
#40= IFCEXTRUDEDAREASOLID(#41,#6,#4,3.);
#42= IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#40));
#43= IFCPRODUCTDEFINITIONSHAPE($,$,(#42));
#44= IFCWALL('0000000000000000000044',$,'Wall A',$,$,#9,#43,$,.NOTDEFINED.);
#45= IFCCARTESIANPOINT((0.,2.,0.));
#46= IFCAXIS2PLACEMENT3D(#45,$,$);
#47= IFCLOCALPLACEMENT($,#46);
#48= IFCWALL('0000000000000000000048',$,'Wall B',$,$,#47,#43,$,.NOTDEFINED.);
/* Wall A's opening has no Body: its rel-void pass subtracts nothing. */
#50= IFCOPENINGELEMENT('0000000000000000000050',$,'Empty',$,$,#9,$,$,.OPENING.);
#51= IFCRELVOIDSELEMENT('0000000000000000000051',$,$,$,#44,#50);
/* Wall B's opening is a real 1 x 1 hole. */
#52= IFCCARTESIANPOINT((2.,0.1));
#53= IFCAXIS2PLACEMENT2D(#52,$);
#54= IFCRECTANGLEPROFILEDEF(.AREA.,$,#53,1.,1.);
#55= IFCCARTESIANPOINT((0.,0.,0.5));
#56= IFCAXIS2PLACEMENT3D(#55,$,$);
#57= IFCEXTRUDEDAREASOLID(#54,#56,#4,2.);
#58= IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#57));
#59= IFCPRODUCTDEFINITIONSHAPE($,$,(#58));
#60= IFCOPENINGELEMENT('0000000000000000000060',$,'Hole',$,$,#47,#59,$,.OPENING.);
#61= IFCRELVOIDSELEMENT('0000000000000000000061',$,$,$,#48,#60);
ENDSEC;
END-ISO-10303-21;
`

/*
 * Three more shapes the release rule's audit relies on, each placed so the
 * re-read (or the absence of one) comes after the boundary that releases:
 *
 *   - #70 is a representation map's source, placed by two products through
 *     IfcMappedItem. Mapping goes through a scene transform, never a clone,
 *     so releasing #70 after the first product must leave the second intact.
 *   - #90, a clipping result, is the whole Body of one product and then the
 *     FirstOperand of a later product's clip #95: a nested boolean whose
 *     inner result is also a direct item.
 *   - #110's FirstOperand is written inline, which the operand scan cannot
 *     read off the record bytes; it has to come through the entity fallback.
 */
const SHAPES_FIXTURE = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('release-topology-shapes.ifc','2026-12-01T00:00:00',(''),(''),'','','');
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
#17= IFCCARTESIANPOINT((0.5,0.5));
#18= IFCAXIS2PLACEMENT2D(#17,$);
#19= IFCRECTANGLEPROFILEDEF(.AREA.,$,#18,1.,1.);
#30= IFCCARTESIANPOINT((0.,0.,1.5));
#31= IFCAXIS2PLACEMENT3D(#30,#4,#5);
#32= IFCPLANE(#31);
#33= IFCHALFSPACESOLID(#32,.F.);
/* A representation map whose source is placed by two products. */
#70= IFCEXTRUDEDAREASOLID(#19,#6,#4,1.);
#71= IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#70));
#72= IFCREPRESENTATIONMAP(#6,#71);
#73= IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,#3,1.,$);
#74= IFCMAPPEDITEM(#72,#73);
#75= IFCSHAPEREPRESENTATION(#7,'Body','MappedRepresentation',(#74));
#76= IFCPRODUCTDEFINITIONSHAPE($,$,(#75));
#77= IFCBUILDINGELEMENTPROXY('0000000000000000000077',$,'Mapped A',$,$,#9,#76,$,.NOTDEFINED.);
#78= IFCCARTESIANPOINT((3.,0.,0.));
#79= IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,#78,1.,$);
#80= IFCMAPPEDITEM(#72,#79);
#81= IFCSHAPEREPRESENTATION(#7,'Body','MappedRepresentation',(#80));
#82= IFCPRODUCTDEFINITIONSHAPE($,$,(#81));
#83= IFCBUILDINGELEMENTPROXY('0000000000000000000083',$,'Mapped B',$,$,#9,#82,$,.NOTDEFINED.);
/* A nested boolean: the inner clip #90 is the whole Body of an earlier
   product, then the first operand of a later product's outer clip #95. */
#89= IFCEXTRUDEDAREASOLID(#19,#6,#4,2.);
#90= IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#89,#33);
#91= IFCSHAPEREPRESENTATION(#7,'Body','Clipping',(#90));
#92= IFCPRODUCTDEFINITIONSHAPE($,$,(#91));
#93= IFCBUILDINGELEMENTPROXY('0000000000000000000093',$,'Inner',$,$,#9,#92,$,.NOTDEFINED.);
#94= IFCCARTESIANPOINT((0.,0.,1.));
#96= IFCAXIS2PLACEMENT3D(#94,#4,#5);
#97= IFCPLANE(#96);
#98= IFCHALFSPACESOLID(#97,.F.);
#95= IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#90,#98);
#99= IFCSHAPEREPRESENTATION(#7,'Body','Clipping',(#95));
#100= IFCPRODUCTDEFINITIONSHAPE($,$,(#99));
#101= IFCBUILDINGELEMENTPROXY('0000000000000000000101',$,'Outer',$,$,#9,#100,$,.NOTDEFINED.);
/* A boolean whose first operand is written inline, which the operand scan
   cannot read off the record bytes and resolves through the entity. Its
   half-space is its own, so nothing here is shared with #90. */
#114= IFCAXIS2PLACEMENT3D(#30,#4,#5);
#115= IFCPLANE(#114);
#116= IFCHALFSPACESOLID(#115,.F.);
#110= IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,IFCEXTRUDEDAREASOLID(#19,#6,#4,2.),#116);
#111= IFCSHAPEREPRESENTATION(#7,'Body','Clipping',(#110));
#112= IFCPRODUCTDEFINITIONSHAPE($,$,(#111));
#113= IFCBUILDINGELEMENTPROXY('0000000000000000000113',$,'Inline',$,$,#9,#112,$,.NOTDEFINED.);
ENDSEC;
END-ISO-10303-21;
`

let conwayGeometry: ConwayGeometry

/** The private members the skip-removal test reaches into. */
interface ReleaseSeams {
  prepareTopologyRelease_(): void
  booleanOperandLocalIDs_?: Set< number >
}


/** What one walk produced, keyed by the stored item's express ID. */
interface Walked {
  extraction: IfcGeometryExtraction
  model: IfcStepModel

  /** Digest rows for `model.geometry`, as the regression main writes them. */
  hashes: Map< number, string >

  /** Digest rows for `model.voidGeometry`. */
  voidHashes: Map< number, string >

  /** Express IDs whose stored geometry is released, per store. */
  released: Set< number >
  voidReleased: Set< number >

  errors: string[]

  /** releasedTopologyViolations after the walk. */
  violations: number

  /** Operand-scan records that went through the entity fallback. */
  fallbackRecords: number
}

/**
 * Parse the fixture and run the full walk once.
 *
 * @param release Whether to set releaseCanonicalTopology.
 * @param tamper Optional hook to weaken the release rule before the walk.
 * @return {Walked} The walk's outputs.
 */
function walk(
    release: boolean,
    tamper?: ( extraction: IfcGeometryExtraction, model: IfcStepModel ) => void,
    fixture: string = FIXTURE ): Walked {

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer( Buffer.from( fixture, 'utf8' ) )

  expect( parser.parseHeader( input )[ 1 ] ).toBe( ParseResult.COMPLETE )

  const [, model] = parser.parseDataToModel( input )

  expect( model ).toBeDefined()

  // Count the operand scan's entity-fallback records, without changing them.
  let fallbackRecords = 0
  const forEachReference = model!.forEachReferenceInFieldOfTypes.bind( model! )

  model!.forEachReferenceInFieldOfTypes = ( types, field, onReference, onOther, targetType ) =>
    forEachReference( types, field, onReference, ( localID ) => {
      ++fallbackRecords
      onOther( localID )
    }, targetType )

  const extraction = new IfcGeometryExtraction( conwayGeometry, model! )

  extraction.releaseCanonicalTopology = release

  tamper?.( extraction, model! )

  // Item extraction failures are logged, not thrown, so collect them: a
  // released geometry that a boolean or a clone still needed shows up here.
  const errors: string[] = []
  const originalError = Logger.error

  Logger.error = ( message: string ) => {
    errors.push( message )
  }

  try {

    const [result] = extraction.extractIFCGeometryData()

    expect( result ).toBe( ExtractResult.COMPLETE )

  } finally {
    Logger.error = originalError
  }

  const digest = ( store: IfcStepModel[ 'geometry' ] ) => {

    const rows = new Map< number, string >()

    for ( const [item, hash] of geometryHashes( store ) ) {
      rows.set( item.expressID!, Buffer.from( hash ).toString( 'hex' ) )
    }

    return rows
  }

  const releasedIn = ( store: IfcStepModel[ 'geometry' ] ) => {

    const ids = new Set< number >()

    for ( const mesh of store ) {

      if ( mesh.type === CanonicalMeshType.BUFFER_GEOMETRY &&
          mesh.geometry.isTopologyReleased?.() === true ) {

        // A rel-void result is keyed per product, by its item (conway#825).
        ids.add( model!.getElementByLocalID( store.sourceLocalID( mesh.localID ) )!.expressID! )
      }
    }

    return ids
  }

  return {
    extraction,
    model: model!,
    hashes: digest( model!.geometry ),
    voidHashes: digest( model!.voidGeometry ),
    released: releasedIn( model!.geometry ),
    voidReleased: releasedIn( model!.voidGeometry ),
    errors,
    violations: extraction.releasedTopologyViolations,
    fallbackRecords,
  }
}

let kept: Walked
let released: Walked

/**
 * The GLB the CLI's writer makes from a set of stored meshes, each placed at
 * identity, as one chunk.
 *
 * @param meshes The meshes to export.
 * @return {Buffer} The GLB's bytes.
 */
function glbOf( meshes: CanonicalMesh[] ): Buffer {

  const aggregator = new GeometryAggregator( conwayGeometry, { maxGeometrySize: 1 << 30 } )

  // The slice of WalkableScene the aggregator reads.
  aggregator.append( {
    isAllSpaces: () => false,
    *walk() {
      for ( const mesh of meshes ) {
        // [absoluteTransform, geometry, material], as walk() yields since #831.
        yield [ void 0, mesh, void 0 ]
      }
    },
  } as unknown as Parameters< GeometryAggregator[ 'append' ] >[ 0 ] )

  const aggregated = aggregator.aggregateNative()
  const convertor = new GeometryConvertor( conwayGeometry )
  const out: Buffer[] = []

  // The CLI's own write path (conway#833): zero-copy views, deleted per chunk.
  const failures = writeGltfOutputs(
      convertor.toGltfOutputs( aggregated, true, false, 'release-topology' ),
      'GLB',
      ( _uri, bytes ) => {
        out.push( Buffer.from( bytes ) )
      },
      ( message ) => {
        throw new Error( message )
      } )

  expect( failures ).toBe( 0 )

  aggregated.geometry.delete()
  aggregated.materials.delete()

  return Buffer.concat( out )
}

/**
 * The stored mesh for an express ID.
 *
 * @param from The walk.
 * @param expressID The stored item's express ID.
 * @return {CanonicalMesh} Its mesh in `model.geometry`.
 */
function meshOf( from: Walked, expressID: number ): CanonicalMesh {
  return from.model.geometry.peekByLocalID(
      from.model.getElementByExpressID( expressID )!.localID )!
}

beforeAll( async () => {

  conwayGeometry = new ConwayGeometry()

  expect( await conwayGeometry.initialize() ).toBe( true )

  kept = walk( false )
  released = walk( true )
})

describe( 'releaseCanonicalTopology', () => {

  test( 'the digest is unchanged, store by store', () => {

    expect( released.errors ).toEqual( [] )
    expect( kept.errors ).toEqual( [] )
    expect( released.violations ).toBe( 0 )

    // Non-vacuous: the clipped result (#34) and Wall B's voided result
    // (#40) are both here, so the two re-reads the fixture is built around
    // both ran. #57 is the hole's body, which the walk also visits as a
    // product of its own.
    expect( [ ...kept.hashes.keys() ].sort( ( a, b ) => a - b ) ).toEqual( [ 20, 34, 40, 57 ] )

    expect( released.hashes ).toEqual( kept.hashes )
    expect( released.voidHashes ).toEqual( kept.voidHashes )
  })

  test( 'off by default, and off releases nothing', () => {

    expect( new IfcGeometryExtraction( conwayGeometry, kept.model ).releaseCanonicalTopology )
        .toBe( false )
    expect( kept.released.size ).toBe( 0 )
    expect( kept.extraction.topologyReleasedCount ).toBe( 0 )
  })

  test( 'the clipping result is released; its operands are not', () => {

    expect( released.released.has( 34 ) ).toBe( true )
    expect( released.released.has( 20 ) ).toBe( false )
    expect( released.released.has( 33 ) ).toBe( false )
  })

  test( 'nothing in the void store is released', () => {

    expect( released.voidReleased.size ).toBe( 0 )
  })

  test( 'a rel-void result is released; the void-store native the other wall shares is not', () => {

    // Each wall's rel-void result is stored under a key of its own derived
    // from #40 (conway#825). Wall B's is a fresh native, and released. Wall
    // A's is the void-store native for #40 itself, shared in because its
    // opening subtracts nothing: skipped at Wall A's boundary, since Wall B
    // still clones it, and still the void store's #40, unreleased (previous
    // test).
    expect( released.released ).toEqual( new Set( [ 34, 40, 57 ] ) )
    expect( released.extraction.topologyReleasedCount ).toBe( 3 )
  })

  test( 'the GLB writer exports a released geometry as it would the kept one', () => {

    // Released only, so the collection has no unreleased component to vouch
    // for it: this is the case the writer's "has triangles" test used to
    // read off the (now empty) canonical triangle list, and skip.
    const releasedGlb = glbOf( [ meshOf( released, 34 ) ] )
    const keptGlb = glbOf( [ meshOf( kept, 34 ) ] )

    expect( meshOf( released, 34 ).geometry.isTopologyReleased?.() ).toBe( true )
    expect( releasedGlb.length ).toBeGreaterThan( 1024 )
    expect( releasedGlb.equals( keptGlb ) ).toBe( true )
  })

  test( 'GLB chunk boundaries do not move when geometry is released', () => {

    // Export chunks on getAllocationSize (GeometryAggregator here, and
    // GeometryCollection's currentSize in the native writer). When it
    // shrank on release, D3D224 went from two GLB chunks to one ~1.34 GB
    // GLB whose buffer copy failed in the wasm heap. So it must report the
    // same figure released or not, mesh by mesh...
    const sizes = ( from: Walked ) =>
      [ ...from.model.geometry ]
          .sort( ( a, b ) => a.localID - b.localID )
          .map( ( mesh ) => mesh.geometry.getAllocationSize() )

    expect( sizes( released ) ).toEqual( sizes( kept ) )

    // ...and so the chunks come out the same, under a ceiling that forces
    // several of them.
    const chunks = ( from: Walked, ceiling: number ) => {

      const aggregator = new GeometryAggregator( conwayGeometry, { maxGeometrySize: ceiling } )

      aggregator.append( from.extraction.scene )

      const aggregated = aggregator.aggregateNative()
      const layout = aggregated.chunks.map( ( chunk ) => [ chunk.offset, chunk.count ] )

      aggregated.geometry.delete()
      aggregated.materials.delete()

      return layout
    }

    const ceiling = Math.ceil( sizes( kept ).reduce( ( a, b ) => a + b, 0 ) / 2 )

    expect( chunks( kept, ceiling ).length ).toBeGreaterThan( 1 )
    expect( chunks( released, ceiling ) ).toEqual( chunks( kept, ceiling ) )
  })

  test( 'the whole-model GLB is byte-identical', () => {

    const all = ( from: Walked ) => [ ...from.model.geometry ].sort( ( a, b ) => a.localID - b.localID )

    expect( glbOf( all( released ) ).equals( glbOf( all( kept ) ) ) ).toBe( true )
  })

  test( 'an engine without the violation counter releases nothing', () => {

    // Otherwise the release would run and the gate would read 0.
    const module = conwayGeometry.wasmModule as unknown as Record< string, unknown >
    const counter = module.getReleasedTopologyViolations

    module.getReleasedTopologyViolations = void 0

    try {

      const stale = walk( true )

      expect( stale.released.size ).toBe( 0 )
      expect( stale.hashes ).toEqual( kept.hashes )

    } finally {
      module.getReleasedTopologyViolations = counter
    }
  })

  test( 'a released geometry refuses a canonical read instead of reading as empty', () => {

    const mesh = meshOf( released, 34 )

    expect( mesh.type ).toBe( CanonicalMeshType.BUFFER_GEOMETRY )

    const geometry = mesh.geometry

    expect( geometry.getVertexCount() ).toBeGreaterThan( 0 )
    expect( geometry.GetIndexDataSize() ).toBeGreaterThan( 0 )
    expect( () => geometry.getPoint( 0 ) ).toThrow()
    expect( () => geometry.normalize() ).toThrow()
  })

  test( 'without the operand skip, the boolean reads a released operand and fails', () => {

    const broken = walk( true, ( extraction ) => {

      // Let the walk build the operand set, then empty it.
      const seams = extraction as unknown as ReleaseSeams
      const prepare = seams.prepareTopologyRelease_.bind( extraction )

      seams.prepareTopologyRelease_ = () => {
        prepare()
        seams.booleanOperandLocalIDs_?.clear()
      }
    })

    // The CSG kernel's Cleanup() refused the released operand and counted
    // the refusal; the item catch logged it generically and the clipped
    // result never got stored. The count is what the mains exit on.
    expect( broken.violations ).toBeGreaterThan( 0 )
    expect( broken.hashes.has( 34 ) ).toBe( false )
  })

  test( 'without the void-store skip, the second wall clones a released host and fails', () => {

    const broken = walk( true, ( _extraction, model ) => {
      model.voidGeometry.peekByLocalID = () => void 0
    })

    // Wall B's clone of the host threw in applyTransform, so its subtraction
    // never ran: the only #40 row left is Wall A's unvoided body.
    expect( broken.violations ).toBeGreaterThan( 0 )
    expect( broken.hashes.get( 40 ) ).toBe( kept.voidHashes.get( 40 ) )
    expect( broken.hashes.get( 40 ) ).not.toBe( kept.hashes.get( 40 ) )
  })
})


describe( 'releaseCanonicalTopology on mapped, nested and inline shapes', () => {

  let shapesKept: Walked
  let shapesReleased: Walked

  beforeAll( () => {
    shapesKept = walk( false, void 0, SHAPES_FIXTURE )
    shapesReleased = walk( true, void 0, SHAPES_FIXTURE )
  })

  test( 'the digest is unchanged and nothing was read after release', () => {

    expect( [ ...shapesKept.hashes.keys() ].sort( ( a, b ) => a - b ) ).toEqual( [ 70, 90, 95, 110 ] )
    expect( shapesReleased.hashes ).toEqual( shapesKept.hashes )
    expect( shapesReleased.errors ).toEqual( [] )
    expect( shapesReleased.violations ).toBe( 0 )
  })

  test( 'a mapped source is released after its first product and still serves the second', () => {

    expect( shapesReleased.released.has( 70 ) ).toBe( true )
  })

  test( 'a nested inner result that is also a direct item is kept for the outer clip', () => {

    expect( shapesReleased.released.has( 90 ) ).toBe( false )
    expect( shapesReleased.released.has( 95 ) ).toBe( true )
  })

  test( 'an inline operand reaches the operand set through the entity fallback', () => {

    expect( shapesReleased.fallbackRecords ).toBeGreaterThan( 0 )
    expect( shapesReleased.released.has( 110 ) ).toBe( true )

    const seams = shapesReleased.extraction as unknown as ReleaseSeams
    const boolean = shapesReleased.model.getElementByExpressID( 110 )!
    const inlineOperand = boolean.extractReferenceLocalID( 1, 0, 2, false )!

    // The walk drops its operand set when it ends, so re-derive it.
    seams.prepareTopologyRelease_()

    expect( seams.booleanOperandLocalIDs_?.has( inlineOperand ) ).toBe( true )
  })

  test( 'with the fallback dropped, the inline operand is missing from the set', () => {

    // The set-membership check above is the pin for the entity fallback: an
    // inline operand has exactly one referencing boolean, so nothing re-reads
    // it across products and a walk cannot show it missing. Show the check
    // can fail: drop the fallback's records and the operand is absent.
    const parser = IfcStepParser.Instance
    const input = new ParsingBuffer( Buffer.from( SHAPES_FIXTURE, 'utf8' ) )

    parser.parseHeader( input )

    const [, model] = parser.parseDataToModel( input )
    const forEachReference = model!.forEachReferenceInFieldOfTypes.bind( model! )

    model!.forEachReferenceInFieldOfTypes = ( types, field, onReference, _onOther, targetType ) =>
      forEachReference( types, field, onReference, () => {}, targetType )

    const extraction = new IfcGeometryExtraction( conwayGeometry, model! )
    const seams = extraction as unknown as ReleaseSeams

    seams.prepareTopologyRelease_()

    const inlineOperand =
      model!.getElementByExpressID( 110 )!.extractReferenceLocalID( 1, 0, 2, false )!

    expect( seams.booleanOperandLocalIDs_ ).toBeDefined()
    expect( seams.booleanOperandLocalIDs_!.has( inlineOperand ) ).toBe( false )

    model!.geometry.recordAdditions( false )
  })

  test( 'without the operand skip, the nested clip fails', () => {

    const broken = walk( true, ( extraction ) => {

      const seams = extraction as unknown as ReleaseSeams
      const prepare = seams.prepareTopologyRelease_.bind( extraction )

      seams.prepareTopologyRelease_ = () => {
        prepare()
        seams.booleanOperandLocalIDs_?.clear()
      }
    }, SHAPES_FIXTURE )

    expect( broken.violations ).toBeGreaterThan( 0 )
    expect( broken.hashes.has( 95 ) ).toBe( false )

    // The inline clip shares nothing, so it survives even this.
    expect( broken.hashes.get( 110 ) ).toBe( shapesKept.hashes.get( 110 ) )
  })
})
