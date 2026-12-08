/* eslint-disable no-magic-numbers */
// IfcBooleanResult honours its Operator.
//
// conway always set `operatorType` on the parameters it hands to
// conway-geom, but the kernel entry point never read it and ran a
// subtraction for every IfcBooleanResult (conway-geom#228). A UNION or an
// INTERSECTION therefore rendered as first operand minus second, with no
// warning.
//
// The two operands are the same 2 x 3 x 4 m box, the second moved 1 m along
// x, so the three results occupy three different x ranges:
//
//   first   x in [-1, 1]
//   second  x in [ 0, 2]
//
//   UNION         [-1, 2]
//   INTERSECTION  [ 0, 1]
//   DIFFERENCE    [-1, 0]
//
// The assertions are on where the result is, not how big it is: the
// intersection and the difference have the same size and volume, which is
// how the defect survived an extent comparison against web-ifc's
// `intersection/ifc4-boolean-intersection.ifc` (the shape used here).
//
// The fixture is inline rather than a data/*.ifc file because the Tier-A
// quick-check in build.yml globs data/*.ifc and would demand a committed
// golden for it (as ifc_csg_clip_chain.test.ts).
import { describe, expect, test, beforeAll } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import { ExtractResult } from '../core/shared_constants'
import ParsingBuffer from '../parsing/parsing_buffer'
import { ParseResult } from '../step/parsing/step_parser'
import { IfcGeometryExtraction } from './ifc_geometry_extraction'
import IfcStepParser from './ifc_step_parser'


const FIXTURE = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('boolean-operator.ifc','2026-12-08T00:00:00',(''),(''),'','','');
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
#10= IFCRECTANGLEPROFILEDEF(.AREA.,$,$,2.,3.);
#11= IFCEXTRUDEDAREASOLID(#10,#6,#4,4.);
#12= IFCCARTESIANPOINT((1.,0.,0.));
#13= IFCAXIS2PLACEMENT3D(#12,$,$);
#14= IFCEXTRUDEDAREASOLID(#10,#13,#4,4.);
#20= IFCBOOLEANRESULT(.UNION.,#11,#14);
#21= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#20));
#22= IFCPRODUCTDEFINITIONSHAPE($,$,(#21));
#23= IFCBUILDINGELEMENTPROXY('Union00000000000000000',$,'Union',$,$,#9,#22,$,$);
#30= IFCBOOLEANRESULT(.INTERSECTION.,#11,#14);
#31= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#30));
#32= IFCPRODUCTDEFINITIONSHAPE($,$,(#31));
#33= IFCBUILDINGELEMENTPROXY('Intersection0000000000',$,'Intersection',$,$,#9,#32,$,$);
#40= IFCBOOLEANRESULT(.DIFFERENCE.,#11,#14);
#41= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#40));
#42= IFCPRODUCTDEFINITIONSHAPE($,$,(#41));
#43= IFCBUILDINGELEMENTPROXY('Difference000000000000',$,'Difference',$,$,#9,#42,$,$);
ENDSEC;
END-ISO-10303-21;
`

interface ProductBounds {
  vertexCount: number
  min: number[]
  max: number[]
}

const products = new Map<string, ProductBounds>()

/**
 * Parse the fixture, extract it, and record each product's placed bounds by
 * product name.
 *
 * @return {Promise<ExtractResult>} The extraction result.
 */
async function extractFixture(): Promise<ExtractResult> {

  const parser = IfcStepParser.Instance
  const input = new ParsingBuffer(Buffer.from(FIXTURE, 'utf8'))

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

beforeAll(async () => {
  expect(await extractFixture()).toBe(ExtractResult.COMPLETE)
})

describe('IfcBooleanResult operators', () => {

  // Along y and z the operands coincide, so every result spans the full box.
  const expectFullYZ = (product: ProductBounds): void => {
    expect(product.min[1]).toBeCloseTo(-1.5, 6)
    expect(product.max[1]).toBeCloseTo(1.5, 6)
    expect(product.min[2]).toBeCloseTo(0, 6)
    expect(product.max[2]).toBeCloseTo(4, 6)
  }

  test('UNION spans both operands', () => {

    const product = products.get('Union')

    expect(product).toBeDefined()
    expect(product!.vertexCount).toBeGreaterThan(0)
    expect(product!.min[0]).toBeCloseTo(-1, 6)
    expect(product!.max[0]).toBeCloseTo(2, 6)
    expectFullYZ(product!)
  })

  test('INTERSECTION is the overlap, not the first operand less the second', () => {

    const product = products.get('Intersection')

    expect(product).toBeDefined()
    expect(product!.vertexCount).toBeGreaterThan(0)
    // As a difference this came out at x in [-1, 0].
    expect(product!.min[0]).toBeCloseTo(0, 6)
    expect(product!.max[0]).toBeCloseTo(1, 6)
    expectFullYZ(product!)
  })

  test('DIFFERENCE is still the first operand less the second', () => {

    const product = products.get('Difference')

    expect(product).toBeDefined()
    expect(product!.vertexCount).toBeGreaterThan(0)
    expect(product!.min[0]).toBeCloseTo(-1, 6)
    expect(product!.max[0]).toBeCloseTo(0, 6)
    expectFullYZ(product!)
  })
})
