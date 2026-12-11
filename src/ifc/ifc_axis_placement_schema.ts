import { AxisPlacementSchema } from '../step/writing/step_axis_placement'
import {
  IfcAxis2Placement2D as Ifc4Axis2Placement2D,
  IfcAxis2Placement3D as Ifc4Axis2Placement3D,
  IfcCartesianPoint as Ifc4CartesianPoint,
  IfcDirection as Ifc4Direction,
} from './ifc4_gen'
import {
  IfcAxis2Placement2D as Ifc4x3Axis2Placement2D,
  IfcAxis2Placement3D as Ifc4x3Axis2Placement3D,
  IfcCartesianPoint as Ifc4x3CartesianPoint,
  IfcDirection as Ifc4x3Direction,
} from './ifc4x3_gen'


/**
 * IFC's axis placements for the shared reader and writer
 * (`step/writing/step_axis_placement.ts`): Part 42's entities without their
 * names, the same layout in IFC2X3, IFC4 and IFC4X3. AP214's are the same
 * entities with them (`AP214E3_2010/ap214_axis_placement_schema.ts`).
 */
const LAYOUTS: AxisPlacementSchema[ 'layouts' ] = {
  axis3D: { arity: 3, offsets: { Location: 0, Axis: 1, RefDirection: 2 } },
  axis2D: { arity: 2, offsets: { Location: 0, RefDirection: 1 } },
  point: { arity: 1, offsets: { Coordinates: 0 } },
  direction: { arity: 1, offsets: { DirectionRatios: 0 } },
}

const TYPE_NAMES: AxisPlacementSchema[ 'typeNames' ] = {
  axis3D: 'IFCAXIS2PLACEMENT3D',
  axis2D: 'IFCAXIS2PLACEMENT2D',
  point: 'IFCCARTESIANPOINT',
  direction: 'IFCDIRECTION',
}

/** IFC2X3 and IFC4, which share a model and type enum. */
export const IFC4_AXIS_PLACEMENT_SCHEMA: AxisPlacementSchema = {
  types: {
    axis3D: Ifc4Axis2Placement3D.expectedType,
    axis2D: Ifc4Axis2Placement2D.expectedType,
    point: Ifc4CartesianPoint.expectedType,
    direction: Ifc4Direction.expectedType,
  },
  typeNames: TYPE_NAMES,
  layouts: LAYOUTS,
}

/** IFC4X3. */
export const IFC4X3_AXIS_PLACEMENT_SCHEMA: AxisPlacementSchema = {
  types: {
    axis3D: Ifc4x3Axis2Placement3D.expectedType,
    axis2D: Ifc4x3Axis2Placement2D.expectedType,
    point: Ifc4x3CartesianPoint.expectedType,
    direction: Ifc4x3Direction.expectedType,
  },
  typeNames: TYPE_NAMES,
  layouts: LAYOUTS,
}
