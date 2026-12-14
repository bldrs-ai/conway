import EntityTypesIfc, {EntityTypesIfcCount} from './ifc4_gen/entity_types_ifc.gen'
import StepModelBase from '../step/step_model_base'
import SchemaIfc from './ifc4_gen/schema_ifc.gen'
import {StepIndexEntry} from '../step/parsing/step_parser'
import {StepIndexColumns} from '../step/parsing/columnar_index'
import {StepTypeIndexer} from '../step/indexing/step_type_indexer'
import {MultiIndexSet} from '../indexing/multi_index_set'
import { GeometryResidency } from './geometry_residency'
import { IfcModelGeometry } from './ifc_model_geometry'
import { IfcModelProfile } from './ifc_model_profile'
import IfcStepExternalMapping from './ifc_step_external_mapping'
import IfcModelCurves from './ifc_model_curves'
import { CsgMemoization } from '../core/csg_operations'
import { IfcMaterialCache } from './ifc_material_cache'
import { IfcProduct } from './ifc4_gen'
import { StepBufferProvider, StepExternalByteStore } from '../step/step_buffer_provider'
import type { Ifc4x3Overlay } from './ifc4x3_overlay'


const indexerInstance = new StepTypeIndexer< EntityTypesIfc >( EntityTypesIfcCount )

/**
 * IfcProduct and its subtypes, built on first use.
 *
 * TODO(conway#280 phase 2b): Ifc4x3StepModel needs the same exemption from
 * its own 4X3 `IfcProduct.query` when it lands; this set is IFC4's.
 */
let PRODUCT_TYPE_IDS: ReadonlySet< number > | undefined

/**
 * Represents an IFC model deserialized from step.
 */
export default class IfcStepModel extends StepModelBase< EntityTypesIfc > {

  public readonly typeIndex: MultiIndexSet< EntityTypesIfc >
  public readonly externalMappingType = IfcStepExternalMapping
  /* Declared BEFORE the stores: field initialisers run in order, and both
   * stores call into this on their first add. */
  public readonly geometryResidency = new GeometryResidency()
  public readonly geometry = new IfcModelGeometry( this )
  public readonly voidGeometry = new IfcModelGeometry( this, true )
  public readonly profiles = new IfcModelProfile(this)
  public readonly curves = new IfcModelCurves(this)
  public readonly csgOperations = new CsgMemoization()
  public readonly materials = new IfcMaterialCache( this )
  public readonly voidMaterials = new IfcMaterialCache( this, true )
  public readonly elementTypeIDs = EntityTypesIfc

  /**
   * The IFC4X3 view of an IFC4-compatible IFC4X3 model whose file has
   * foreign records (the alignment family, ifc-111); set by
   * `applyIfc4x3CompatDecoding`, undefined for every other model. The
   * geometry extractor reads alignment placements and sectioned solids
   * through it.
   */
  public ifc4x3Overlay?: Ifc4x3Overlay

  /**
   * Construct this model given a buffer containing the data and the parsed data index on that,
   * adding the typeIndex on top of that.
   *
   * @param buffer The buffer to values from, or `undefined` with `provider`
   * set for a windowed (streaming) source.
   * @param elementIndex The parsed index to elements in the STEP.
   * @param provider Optional pre-built buffer provider (windowed source).
   */
  constructor(
      buffer: Uint8Array | undefined,
      elementIndex: StepIndexEntry< EntityTypesIfc >[] | StepIndexColumns< EntityTypesIfc >,
      provider?: StepBufferProvider ) {
    super( SchemaIfc, buffer, elementIndex, provider )

    this.typeIndex = indexerInstance.createFor( elementIndex )

    // A product's decoded fields hold its whole representation graph, and
    // several readers touch every product (the index-time tree, the demand
    // pump's worklist, its extraction), so pinning would keep that graph for
    // the model's life (conway#824). IFC's generated `query` is the full
    // subtype closure.
    this.memoizationPinExemptTypeIDs = PRODUCT_TYPE_IDS ??= new Set( IfcProduct.query )
  }

  /**
   * Spill as the base model does, and release the IFC4X3 overlay with the
   * buffer, so it doesn't keep the released source alive (ifc-111).
   *
   * @param store The external store holding the source bytes.
   * @param chunkBytes Optional window size in bytes.
   * @param maxResidentChunks Optional residency cap in windows.
   */
  public override spillSourceToExternalStore(
      store: StepExternalByteStore,
      chunkBytes?: number,
      maxResidentChunks?: number ): void {

    super.spillSourceToExternalStore( store, chunkBytes, maxResidentChunks )
    this.ifc4x3Overlay?.release()
  }
}
