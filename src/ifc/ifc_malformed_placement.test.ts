/* eslint-disable no-magic-numbers */
// Malformed IfcLocalPlacement chains are recovered rather than dropping the
// product (IfcGeometryExtraction.extractPlacement). Found with web-ifc's own
// fixtures malformed-input/cyclic-placement.ifc and missing-placement.ifc,
// which web-ifc draws and conway drew nothing for: the cycle overflowed the
// stack, and the dangling RelativePlacement threw out of the product.
//
// Every product is the same 2 x 3 x 4 box (x -1..1, y -1.5..1.5, z 0..4
// before placement), so each test reads where its placement put it. Inline
// rather than data/*.ifc, for the reason ifc_boolean_operator.test.ts gives.
import { describe, expect, test, beforeAll } from '@jest/globals'

import { ExtractResult } from '../core/shared_constants'
import { StepBufferNotResidentError } from '../step/step_buffer_provider'
import { IfcLocalPlacement } from './ifc4_gen'
import Logger, { LogLevel } from '../logging/logger'
import { ProductBounds, bounds, extractFixture } from './product_bounds_fixture'


const FIXTURE = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('malformed-placement.ifc','2026-12-09T00:00:00',(''),(''),'','','');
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
#10= IFCRECTANGLEPROFILEDEF(.AREA.,$,$,2.,3.);
#11= IFCEXTRUDEDAREASOLID(#10,#6,#4,4.);
#12= IFCSHAPEREPRESENTATION(#7,'Body','SweptSolid',(#11));
#13= IFCPRODUCTDEFINITIONSHAPE($,$,(#12));
#20= IFCCARTESIANPOINT((10.,0.,0.));
#21= IFCAXIS2PLACEMENT3D(#20,$,$);
#22= IFCLOCALPLACEMENT(#22,#21);
#23= IFCBUILDINGELEMENTPROXY('SelfCycle0000000000000',$,'SelfCycle',$,$,#22,#13,$,$);
#30= IFCCARTESIANPOINT((0.,20.,0.));
#31= IFCAXIS2PLACEMENT3D(#30,$,$);
#32= IFCCARTESIANPOINT((0.,0.,30.));
#33= IFCAXIS2PLACEMENT3D(#32,$,$);
#34= IFCLOCALPLACEMENT(#35,#31);
#35= IFCLOCALPLACEMENT(#34,#33);
#36= IFCBUILDINGELEMENTPROXY('TwoCycle00000000000000',$,'TwoCycle',$,$,#34,#13,$,$);
#40= IFCCARTESIANPOINT((0.,0.,50.));
#41= IFCAXIS2PLACEMENT3D(#40,$,$);
#42= IFCLOCALPLACEMENT($,#41);
#43= IFCLOCALPLACEMENT(#42,#999999);
#44= IFCBUILDINGELEMENTPROXY('Dangling00000000000000',$,'Dangling',$,$,#43,#13,$,$);
ENDSEC;
END-ISO-10303-21;
`

const products = new Map<string, ProductBounds>()


beforeAll(async () => {
  expect(await extractFixture(FIXTURE, products)).toBe(ExtractResult.COMPLETE)
})

describe('Malformed placement chains', () => {

  test('a placement relative to itself keeps its own transform', () => {
    // The self link is dropped; RelativePlacement still moves it to x = 10.
    const product = bounds(products, 'SelfCycle')
    expect(product.min[0]).toBeCloseTo(9, 5)
    expect(product.max[0]).toBeCloseTo(11, 5)
  })

  test('a two-placement cycle applies each placement once', () => {
    // #34 -> #35 -> (#34 again, dropped): #35's z = 30, then #34's y = 20.
    const product = bounds(products, 'TwoCycle')
    expect(product.min[1]).toBeCloseTo(18.5, 5)
    expect(product.min[2]).toBeCloseTo(30, 5)
    expect(product.max[2]).toBeCloseTo(34, 5)
  })

  test('a dangling RelativePlacement sits the product at its parent placement', () => {
    const product = bounds(products, 'Dangling')
    expect(product.min[0]).toBeCloseTo(-1, 5)
    expect(product.min[2]).toBeCloseTo(50, 5)
    expect(product.max[2]).toBeCloseTo(54, 5)
  })

  test('a residency miss on RelativePlacement is not treated as malformed', async () => {
    // On a windowed source the read can fail because the record's window was
    // evicted, which says nothing about the placement. Falling back would draw
    // a valid product at its parent's frame; it must reach the per-product
    // handler instead, as before the fallback existed. Patched on the
    // prototype because the failing read is a generated accessor; the
    // original descriptor is restored, since this getter is the class's own.
    const property = 'RelativePlacement'
    const original = Object.getOwnPropertyDescriptor(IfcLocalPlacement.prototype, property)

    expect(original).toBeDefined()

    const evicted = new Map<string, ProductBounds>()
    const threshold = Logger.getLogLevel()

    Logger.setLogLevel(LogLevel.OFF)

    Object.defineProperty(IfcLocalPlacement.prototype, property, {
      configurable: true,
      /** @return {never} Always throws, as a non-resident read would. */
      get(): never {
        throw new StepBufferNotResidentError(0, 0)
      },
    })

    try {

      await extractFixture(FIXTURE, evicted)

    } finally {

      Object.defineProperty(IfcLocalPlacement.prototype, property, original!)
      Logger.setLogLevel(threshold)
    }

    // Every product's chain hits the miss, so none is drawn at a fallback frame.
    expect(evicted.has('Dangling')).toBe(false)
    expect(evicted.has('SelfCycle')).toBe(false)
  })
})
