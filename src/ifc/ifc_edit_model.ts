import Ifc4x3StepModel from './ifc4x3_step_model'
import IfcStepModel from './ifc_step_model'


/**
 * A model the IFC editors work on (IFC2X3 and IFC4 share the first). The
 * record access under them is schema-neutral
 * (`step/writing/step_edit_records.ts`); only the editors are IFC's.
 */
export type AnyIfcStepModel = IfcStepModel | Ifc4x3StepModel
