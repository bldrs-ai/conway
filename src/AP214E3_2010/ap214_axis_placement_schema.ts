import { AxisPlacementSchema } from '../step/writing/step_axis_placement'
import {
  axis2_placement_2d,
  axis2_placement_3d,
  cartesian_point,
  direction,
} from './AP214E3_2010_gen'


/**
 * AP214's axis placements for the shared reader and writer
 * (`step/writing/step_axis_placement.ts`): Part 42's entities as written,
 * each with its name first. A name is a mandatory string, so a new record
 * gets `''`, as exporters write it. IFC's are the same entities without the
 * name (`ifc/ifc_placement_edit.ts`).
 */
export const AP214_AXIS_PLACEMENT_SCHEMA: AxisPlacementSchema = {
  types: {
    axis3D: axis2_placement_3d.expectedType,
    axis2D: axis2_placement_2d.expectedType,
    point: cartesian_point.expectedType,
    direction: direction.expectedType,
  },
  typeNames: {
    axis3D: 'AXIS2_PLACEMENT_3D',
    axis2D: 'AXIS2_PLACEMENT_2D',
    point: 'CARTESIAN_POINT',
    direction: 'DIRECTION',
  },
  layouts: {
    axis3D: {
      arity: 4,
      offsets: { Name: 0, Location: 1, Axis: 2, RefDirection: 3 },
      defaults: { Name: '\'\'' },
    },
    axis2D: {
      arity: 3,
      offsets: { Name: 0, Location: 1, RefDirection: 2 },
      defaults: { Name: '\'\'' },
    },
    point: { arity: 2, offsets: { Name: 0, Coordinates: 1 }, defaults: { Name: '\'\'' } },
    direction: { arity: 2, offsets: { Name: 0, DirectionRatios: 1 }, defaults: { Name: '\'\'' } },
  },
}
