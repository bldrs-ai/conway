/* eslint-disable no-magic-numbers */
// Surface faces (roadmap ifc-131).
//
// An IfcFaceSurface bounded by an IfcPolyLoop read the loop's raw field text,
// "(#18,#19,...)", as coordinates. The parse failed ("Error encountered
// parsing glm::dvec3 vector data") and the face contributed no geometry.
// The fixture is web-ifc's face-surface/ifc4-surface-bspline: a degree-1
// B-spline surface patch, 4 x 4 in the XY plane.
import { describe, expect, test, beforeAll } from '@jest/globals'

import { ExtractResult } from '../core/shared_constants'
import { ProductBounds, bounds, extractFixture } from './product_bounds_fixture'


const FIXTURE = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('face-surface.ifc','2026-12-09T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1= IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#2= IFCUNITASSIGNMENT((#1));
#3= IFCCARTESIANPOINT((0.,0.,0.));
#6= IFCAXIS2PLACEMENT3D(#3,$,$);
#7= IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#6,$);
#8= IFCPROJECT('0000000000000000000001',$,'P',$,$,$,$,(#7),#2);
#9= IFCLOCALPLACEMENT($,#6);
#13= IFCCARTESIANPOINT((0.,0.,0.));
#14= IFCCARTESIANPOINT((0.,4.,0.));
#15= IFCCARTESIANPOINT((4.,0.,0.));
#16= IFCCARTESIANPOINT((4.,4.,0.));
#17= IFCBSPLINESURFACEWITHKNOTS(1,1,((#13,#14),(#15,#16)),.PLANE_SURF.,.F.,.F.,.F.,(2,2),(2,2),(0.,1.),(0.,1.),.UNSPECIFIED.);
#22= IFCPOLYLOOP((#13,#15,#16,#14));
#23= IFCFACEOUTERBOUND(#22,.T.);
#24= IFCFACESURFACE((#23),#17,.T.);
#25= IFCOPENSHELL((#24));
#26= IFCSHELLBASEDSURFACEMODEL((#25));
#27= IFCSHAPEREPRESENTATION(#7,'Body','SurfaceModel',(#26));
#28= IFCPRODUCTDEFINITIONSHAPE($,$,(#27));
#29= IFCBUILDINGELEMENTPROXY('Surface000000000000000',$,'Surface',$,$,#9,#28,$,$);
ENDSEC;
END-ISO-10303-21;
`

const products = new Map<string, ProductBounds>()

beforeAll(async () => {
  expect(await extractFixture(FIXTURE, products)).toBe(ExtractResult.COMPLETE)
})

describe('Surface faces', () => {

  test('a B-spline IfcFaceSurface bounded by an IfcPolyLoop has geometry', () => {
    const product = bounds(products, 'Surface')
    expect(product.min[0]).toBeCloseTo(0, 3)
    expect(product.max[0]).toBeCloseTo(4, 2)
    expect(product.max[1]).toBeCloseTo(4, 2)
    expect(product.max[2]).toBeCloseTo(0, 6)
  })
})
