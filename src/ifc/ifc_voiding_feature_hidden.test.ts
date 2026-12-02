/* eslint-disable no-magic-numbers */
// An IfcVoidingFeature is a cutting volume, not something the scene shows.
//
// IfcVoidingFeature, like IfcOpeningElement, is an
// IfcFeatureElementSubtraction: IfcRelVoidsElement attaches it to a host
// and its Body is subtracted from the host's (extractRelVoids). The product
// walk also visits it as an ordinary IfcProduct, and it used to hide only
// the opening types there, so a voiding feature's cutter was ALSO emitted
// as a visible solid.
//
// That is conway#810. Tekla writes edge and chamfer cuts as voiding
// features whose Body is a triangular prism with one leg authored
// effectively unbounded (~7.8e12 mm, so the cut runs past any plate), and
// in one headline model four such cutters rendered as a line running out to
// apparent infinity, which also wrecked every whole-model framing. The
// fixture reproduces that shape: a 1 m plate, chamfered by a voiding
// feature whose wedge is 7.8e9 m long.
//
// Hiding is the scene node's isSpace flag only. The voiding feature's
// geometry is still extracted, so regression digests (which hash
// model.geometry, not scene nodes) do not move; the last test pins that.
//
// The fixture is inline rather than a data/*.ifc file because the Tier-A
// quick-check in build.yml globs data/*.ifc and would demand a committed
// golden for it.
import { describe, expect, test, beforeAll } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import { ExtractResult } from '../core/shared_constants'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import IfcStepParser from './ifc_step_parser'


/** The cutter wedge's long leg, in metres: the Tekla "unbounded" shape. */
const WEDGE_LENGTH = 7.8e9

const FIXTURE = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('voiding-feature.ifc','2026-12-01T00:00:00',(''),(''),'','','');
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
#8= IFCPROJECT('0000000000000000000001',$,'P',$,$,$,$,(#7),#2);
#9= IFCLOCALPLACEMENT($,#6);
/* Plate: 1 x 1 x 0.1 m box spanning (0,0,0)..(1,1,0.1). */
#10= IFCCARTESIANPOINT((0.5,0.5));
#11= IFCAXIS2PLACEMENT2D(#10,$);
#12= IFCRECTANGLEPROFILEDEF(.AREA.,$,#11,1.,1.);
#13= IFCEXTRUDEDAREASOLID(#12,#6,#4,0.1);
#14= IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#13));
#15= IFCPRODUCTDEFINITIONSHAPE($,$,(#14));
#16= IFCPLATE('0000000000000000000016',$,'Plate',$,$,#9,#15,$,.NOTDEFINED.);
/* Voiding feature: a prism over the triangle (0,0) (0.1,0) (0,L) through
   z -0.5..0.5, i.e. a 0.1 m edge cut along x = 0 whose long leg is
   authored effectively unbounded. */
#20= IFCCARTESIANPOINTLIST3D(((0.,0.,0.5),(0.,${WEDGE_LENGTH},0.5),(0.,${WEDGE_LENGTH},-0.5),(0.,0.,-0.5),(0.1,0.,0.5),(0.1,0.,-0.5)));
#21= IFCINDEXEDPOLYGONALFACE((1,2,3,4));
#22= IFCINDEXEDPOLYGONALFACE((2,5,6,3));
#23= IFCINDEXEDPOLYGONALFACE((5,1,4,6));
#24= IFCINDEXEDPOLYGONALFACE((6,4,3));
#25= IFCINDEXEDPOLYGONALFACE((5,2,1));
#26= IFCPOLYGONALFACESET(#20,.T.,(#21,#22,#23,#24,#25),$);
#27= IFCSHAPEREPRESENTATION(#7,'Body','Tessellation',(#26));
#28= IFCPRODUCTDEFINITIONSHAPE($,$,(#27));
#29= IFCVOIDINGFEATURE('0000000000000000000029',$,'Cut',$,$,#9,#28,$,.CHAMFER.);
#30= IFCRELVOIDSELEMENT('0000000000000000000030',$,$,$,#16,#29);
ENDSEC;
END-ISO-10303-21;
`

interface WalkedProduct {
  type: string
  max: number[]
}

let walkedDefault: WalkedProduct[] = []
let walkedWithSpaces: WalkedProduct[] = []
let voidingFeatureGeometryExtracted = false

/**
 * Walk the scene and record each node's owning product type and placed
 * upper bounds.
 *
 * @param conwayGeometry The geometry kernel the scene's meshes live in.
 * @param walk The scene walk to read.
 * @return {WalkedProduct[]} One entry per walked geometry node.
 */
function record(
    conwayGeometry: ConwayGeometry,
    walk: ReturnType<ReturnType<IfcGeometryExtraction['extractIFCGeometryData']>[1]['walk']>):
    WalkedProduct[] {

  const out: WalkedProduct[] = []

  for (const [transform, geometry, , entity] of walk) {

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
    const max = [-Infinity, -Infinity, -Infinity]

    // Interleaved position + normal.
    for (let offset = 0; offset < vertices.length; offset += 6) {
      for (let axis = 0; axis < 3; ++axis) {
        max[axis] = Math.max(max[axis], vertices[offset + axis])
      }
    }

    placed.delete()

    out.push({ type: entity?.constructor.name ?? '', max })
  }

  return out
}

beforeAll(async () => {

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer(Buffer.from(FIXTURE, 'utf8'))

  expect(parser.parseHeader(input)[1]).toBe(ParseResult.COMPLETE)

  const conwayGeometry = new ConwayGeometry()

  expect(await conwayGeometry.initialize()).toBe(true)

  const [, model] = parser.parseDataToModel(input)

  expect(model).toBeDefined()

  const extraction = new IfcGeometryExtraction(conwayGeometry, model!)
  const [result, scene] = extraction.extractIFCGeometryData()

  expect(result).toBe(ExtractResult.COMPLETE)

  walkedDefault = record(conwayGeometry, scene.walk())
  walkedWithSpaces = record(conwayGeometry, scene.walk(true))

  const polygonalFaceSet = model!.getElementByExpressID(26)

  voidingFeatureGeometryExtracted =
    polygonalFaceSet !== void 0 &&
    model!.geometry.getByLocalID(polygonalFaceSet.localID) !== void 0
})

describe('IfcVoidingFeature in the scene', () => {

  test('the default walk shows the host plate and not the cutter', () => {

    expect(walkedDefault.map((each) => each.type)).toEqual([ 'IfcPlate' ])
  })

  test('nothing in the default walk reaches the cutter\'s unbounded leg', () => {

    for (const each of walkedDefault) {
      expect(Math.max(...each.max)).toBeLessThan(10)
    }
  })

  test('the cutter is still in the scene, hidden like an opening', () => {

    const cutter = walkedWithSpaces.find((each) => each.type === 'IfcVoidingFeature')

    expect(cutter).toBeDefined()
    expect(cutter!.max[1]).toBeGreaterThan(WEDGE_LENGTH / 2)
  })

  test('the cutter\'s geometry is still extracted, so digests do not move', () => {

    expect(voidingFeatureGeometryExtracted).toBe(true)
  })
})
