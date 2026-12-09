/* eslint-disable no-magic-numbers */
// CSG primitives and IfcCsgSolid (roadmap ifc-122).
//
// IfcSphere, IfcRightCircularCylinder, IfcRightCircularCone and
// IfcRectangularPyramid were logged "Unsupported type" and skipped, and so
// was IfcCsgSolid around them. Their meshes now come from
// core/csg_primitives.ts. Each product here is checked by where its placed
// bounds are, which tests the frame convention (sphere centred on its
// Position, cylinder and cone based on it, pyramid cornered on it) as well as
// that geometry exists at all.
//
// `SweptOperand` covers the operand routing fixed with it: an
// IfcSweptDiskSolid (like an IfcRevolvedAreaSolid) was handled by
// extractBooleanOperand but never routed to it, so the boolean lost it.
//
// Inline rather than data/*.ifc, for the reason ifc_boolean_operator.test.ts
// gives (Tier A would demand a golden).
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
FILE_NAME('csg-primitives.ifc','2026-12-09T00:00:00',(''),(''),'','','');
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
#10= IFCCARTESIANPOINT((10.,0.,0.));
#11= IFCAXIS2PLACEMENT3D(#10,$,$);
#12= IFCSPHERE(#11,1.);
#13= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#12));
#14= IFCPRODUCTDEFINITIONSHAPE($,$,(#13));
#15= IFCBUILDINGELEMENTPROXY('Sphere0000000000000000',$,'Sphere',$,$,#9,#14,$,$);
#20= IFCRIGHTCIRCULARCYLINDER(#6,2.,1.);
#21= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#20));
#22= IFCPRODUCTDEFINITIONSHAPE($,$,(#21));
#23= IFCBUILDINGELEMENTPROXY('Cylinder00000000000000',$,'Cylinder',$,$,#9,#22,$,$);
#30= IFCRECTANGULARPYRAMID(#6,2.,3.,4.);
#31= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#30));
#32= IFCPRODUCTDEFINITIONSHAPE($,$,(#31));
#33= IFCBUILDINGELEMENTPROXY('Pyramid000000000000000',$,'Pyramid',$,$,#9,#32,$,$);
#40= IFCRIGHTCIRCULARCONE(#6,3.,1.);
#41= IFCCSGSOLID(#40);
#42= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#41));
#43= IFCPRODUCTDEFINITIONSHAPE($,$,(#42));
#44= IFCBUILDINGELEMENTPROXY('Cone000000000000000000',$,'CsgCone',$,$,#9,#43,$,$);
#50= IFCBLOCK(#6,2.,2.,2.);
#51= IFCCARTESIANPOINT((3.,1.,1.));
#52= IFCAXIS2PLACEMENT3D(#51,$,$);
#53= IFCSPHERE(#52,1.);
#54= IFCBOOLEANRESULT(.UNION.,#50,#53);
#55= IFCCSGSOLID(#54);
#56= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#55));
#57= IFCPRODUCTDEFINITIONSHAPE($,$,(#56));
#58= IFCBUILDINGELEMENTPROXY('Union00000000000000000',$,'CsgUnion',$,$,#9,#57,$,$);
#60= IFCCARTESIANPOINT((1.,1.,0.));
#61= IFCCARTESIANPOINT((1.,1.,5.));
#62= IFCPOLYLINE((#60,#61));
#63= IFCSWEPTDISKSOLID(#62,0.5,$,$,$);
#64= IFCBOOLEANRESULT(.UNION.,#50,#63);
#65= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#64));
#66= IFCPRODUCTDEFINITIONSHAPE($,$,(#65));
#67= IFCBUILDINGELEMENTPROXY('SweptOperand0000000000',$,'SweptOperand',$,$,#9,#66,$,$);
#70= IFCBOOLEANRESULT(.UNION.,#50,#53);
#71= IFCCSGSOLID(#70);
#72= IFCSHAPEREPRESENTATION(#7,'Body','CSG',(#71));
#73= IFCPRODUCTDEFINITIONSHAPE($,$,(#72));
#74= IFCBUILDINGELEMENTPROXY('StyledRoot000000000000',$,'StyledRoot',$,$,#9,#73,$,$);
#75= IFCCOLOURRGB($,1.,0.,0.);
#76= IFCSURFACESTYLERENDERING(#75,0.,$,$,$,$,$,$,.NOTDEFINED.);
#77= IFCSURFACESTYLE($,.BOTH.,(#76));
#78= IFCSTYLEDITEM(#70,(#77),$);
ENDSEC;
END-ISO-10303-21;
`

interface ProductBounds {
  vertexCount: number
  baseColor?: readonly number[]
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

  for (const [transform, geometry, material, entity] of scene.walk()) {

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

    products.set(name, { vertexCount: vertices.length / 6, min, max, baseColor: material?.baseColor })
  }

  return result
}

beforeAll(async () => {
  expect(await extractFixture()).toBe(ExtractResult.COMPLETE)
})

describe('CSG primitives', () => {

  const expectBounds = (name: string, min: number[], max: number[]): void => {
    const product = products.get(name)

    expect(product).toBeDefined()
    expect(product!.vertexCount).toBeGreaterThan(0)
    for (let axis = 0; axis < 3; ++axis) {
      expect(product!.min[axis]).toBeCloseTo(min[axis], 6)
      expect(product!.max[axis]).toBeCloseTo(max[axis], 6)
    }
  }

  test('IfcSphere is centred on its Position', () => {
    expectBounds('Sphere', [9, -1, -1], [11, 1, 1])
  })

  test('IfcRightCircularCylinder stands on its Position along +Z', () => {
    // 12 segments start on +X, so x reaches both -1 and 1 exactly; y
    // reaches sin(90 deg) = 1 at segment 3.
    expectBounds('Cylinder', [-1, -1, 0], [1, 1, 2])
  })

  test('IfcRectangularPyramid has a base corner on its Position', () => {
    expectBounds('Pyramid', [0, 0, 0], [2, 3, 4])
  })

  test('IfcCsgSolid over a primitive renders the primitive', () => {
    expectBounds('CsgCone', [-1, -1, 0], [1, 1, 3])
  })

  test('IfcCsgSolid over a boolean of primitives renders the boolean', () => {
    // Block [0, 2]^3 united with a unit sphere centred at (3, 1, 1).
    expectBounds('CsgUnion', [0, 0, 0], [4, 2, 2])
  })

  test('an IfcSweptDiskSolid operand reaches its boolean', () => {
    // Without the routing fix the union was the block alone, z in [0, 2].
    const product = products.get('SweptOperand')

    expect(product).toBeDefined()
    expect(product!.max[2]).toBeCloseTo(5, 3)
  })

  test('IfcCsgSolid keeps the style of its tree root', () => {
    // The root's IfcStyledItem was bound to the root's local ID, and the
    // copy registered under the solid's ID rendered with no material.
    const product = products.get('StyledRoot')

    expect(product).toBeDefined()
    expect(product!.baseColor?.slice(0, 3)).toEqual([1, 0, 0])
  })
})
