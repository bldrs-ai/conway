import { StepIndexColumns } from '../step/parsing/columnar_index'
import {
  StepBufferAcquisition,
  StepBufferProvider,
} from '../step/step_buffer_provider'
import EntityTypesIfc from './ifc4_gen/entity_types_ifc.gen'
import EntityTypesIfc4x3 from './ifc4x3_gen/entity_types_ifc4x3.gen'
import Ifc4x3StepModel from './ifc4x3_step_model'
import IfcStepModel from './ifc_step_model'


/**
 * The IFC4X3 view of an IFC4-compatible IFC4X3 model (ifc-111).
 *
 * An eligible IFC4X3 file is indexed once, with the IFC4 schema
 * (ifc4x3_ifc4_compat.ts). Its FOREIGN records, the alignment family that
 * IFC4 has no type for (IFC4X3_FOREIGN_KEYWORDS), sit in that index with no
 * IFC4 type. This is a second model over the SAME index rows, decoded with
 * the generated IFC4X3 schema: the IFC4 type of every typed row is mapped to
 * the IFC4X3 type of the same name, and each foreign row gets the IFC4X3
 * type the eligibility collector recorded for it. Nothing is parsed again.
 *
 * Because the rows are the same, a record has the same local ID in both
 * models. Geometry the extractor builds for a foreign item is keyed by that
 * local ID in the IFC4 model's stores, and an overlay entity that refers to
 * a shared record (a profile, a point, a local placement) is looked up in
 * the IFC4 model by express ID when the IFC4 extractor is to read it.
 *
 * Shared records decode the same way under both schemas: that is what the
 * eligibility gate established for every IFC4 keyword it admitted.
 * Translated records (IfcRoad as IfcBuilding, …) carry their IFC4 type
 * here too, with the same field masks, so the overlay never reads them as
 * anything the IFC4 model would not.
 *
 * The overlay is built lazily, on first use, from `indexColumns()`, and
 * rebuilt if the IFC4 model's source has been spilled since (see
 * {@link model}).
 */
export class Ifc4x3Overlay {

  private model_?: Ifc4x3StepModel
  private builtOver_?: Uint8Array
  private readonly foreignByExpressID_: ReadonlyMap< number, EntityTypesIfc4x3 >

  /**
   * @param ifc4 The IFC4 model over the compat index.
   * @param foreignTypes IFC4X3 types of the foreign records, by express ID.
   * @param fieldMasks The compat index's field masks, by express ID.
   * @param alongCurveRecords Sweeps IFC4 reads with a distance-along
   * parameter masked, by express ID (Ifc4x3CompatIndex.alongCurveRecords).
   */
  constructor(
      public readonly ifc4: IfcStepModel,
      foreignTypes: ReadonlyMap< number, EntityTypesIfc4x3 >,
      private readonly fieldMasks: ReadonlyMap< number, number >,
      private readonly alongCurveRecords: ReadonlySet< number > = new Set() ) {

    this.foreignByExpressID_ = foreignTypes
  }

  /**
   * @param expressID A record's express ID.
   * @return {boolean} Whether it is a directrix sweep with a distance-along
   * parameter, which only this overlay reads as written.
   */
  public isAlongCurve( expressID: number ): boolean {
    return this.alongCurveRecords.has( expressID )
  }

  /** @return {number} How many foreign records the file has. */
  public get foreignCount(): number {
    return this.foreignByExpressID_.size
  }

  /**
   * @param expressID A record's express ID.
   * @return {EntityTypesIfc4x3 | undefined} Its IFC4X3 type if it is a
   * foreign record.
   */
  public foreignType( expressID: number ): EntityTypesIfc4x3 | undefined {
    return this.foreignByExpressID_.get( expressID )
  }

  /**
   * @return {Iterable} Every foreign record as `[expressID, IFC4X3 type]`,
   * in file order (the order the private index build met them).
   */
  public foreignRecords(): Iterable< [ number, EntityTypesIfc4x3 ] > {
    return this.foreignByExpressID_.entries()
  }

  /**
   * The IFC4X3 model over the shared index. Rebuilt when the IFC4 model's
   * resident buffer is no longer the one it was built over (a spill), so
   * the overlay never pins a buffer the IFC4 model has let go of.
   *
   * @return {Ifc4x3StepModel} The model.
   */
  public get model(): Ifc4x3StepModel {

    const resident = this.ifc4.residentSourceBuffer

    if ( this.model_ === void 0 || this.builtOver_ !== resident ) {
      this.model_ = this.build_( resident )
      this.builtOver_ = resident
    }

    return this.model_
  }

  /** @return {boolean} Whether an overlay model is currently built. */
  public get isBuilt(): boolean {
    return this.model_ !== void 0
  }

  /**
   * Drop the built overlay model and the buffer it was built over. Called
   * when the IFC4 model spills its source (IfcStepModel's
   * spillSourceToExternalStore): {@link model} would rebuild on its next
   * access anyway, but that access may never come, and until then the
   * overlay alone would keep the released source buffer alive (codex on
   * conway#872).
   */
  public release(): void {
    this.model_ = void 0
    this.builtOver_ = void 0
  }

  /**
   * @param resident The IFC4 model's resident buffer, if any.
   * @return {Ifc4x3StepModel} A fresh overlay model.
   */
  private build_( resident: Uint8Array | undefined ): Ifc4x3StepModel {

    const columns = this.ifc4.indexColumns()
    const typeID = new Int32Array( columns.count )

    for ( let row = 0; row < columns.count; ++row ) {

      const ifc4Type = columns.typeID[ row ]

      typeID[ row ] = ifc4Type >= 0 ? IFC4_TO_IFC4X3[ ifc4Type ] : ifc4Type
    }

    if ( this.foreignByExpressID_.size > 0 ) {
      for ( let row = 0; row < columns.firstInlineElement; ++row ) {

        const foreign = this.foreignByExpressID_.get( columns.expressID[ row ] )

        if ( foreign !== void 0 ) {
          typeID[ row ] = foreign
        }
      }
    }

    // Complex instances are dropped: an eligible file has none that a
    // foreign record could need (the gate refuses a foreign or translated
    // keyword inside one), and IFC4's are read through the IFC4 model.
    const overlayColumns: StepIndexColumns< EntityTypesIfc4x3 > = {
      address: columns.address,
      length: columns.length,
      typeID,
      expressID: columns.expressID,
      count: columns.count,
      firstInlineElement: columns.firstInlineElement,
      expressIdsSorted: columns.expressIdsSorted,
      indexIsPrefix: columns.indexIsPrefix,
    }

    // Resident: read the very same buffer. Windowed: read through the IFC4
    // model's provider, asked for afresh on every call, so residency the
    // IFC4 side arranges (pins, closure paging) is the overlay's too.
    const model = resident !== void 0 ?
      new Ifc4x3StepModel( resident, overlayColumns ) :
      new Ifc4x3StepModel( void 0, overlayColumns, new DelegatingBufferProvider( this.ifc4 ) )

    model.setFieldMasks( this.fieldMasks )

    return model
  }
}


/**
 * IFC4 type ID → the IFC4X3 type ID of the same name, or
 * `COLUMN_UNDEFINED_TYPE` (-1) for the IFC4-only types (only those in
 * IFC4_ONLY_KEYWORDS_ALLOWED_IN_IFC4X3 can be in an eligible file, and no
 * foreign record refers to one).
 */
const IFC4_TO_IFC4X3: Int32Array = ( () => {

  const ids = Object.values( EntityTypesIfc ).filter(
      ( value ): value is number => typeof value === 'number' )
  const table = new Int32Array( Math.max( ...ids ) + 1 ).fill( -1 )

  for ( const id of ids ) {

    const name = EntityTypesIfc[ id ] as keyof typeof EntityTypesIfc4x3
    const mapped = EntityTypesIfc4x3[ name ]

    if ( mapped !== void 0 ) {
      table[ id ] = mapped
    }
  }

  return table
} )()


/**
 * A provider that forwards to whatever provider an IFC4 model holds at the
 * time of each call (it is replaced on a spill).
 */
class DelegatingBufferProvider implements StepBufferProvider {

  /**
   * @param owner The model whose provider to forward to.
   */
  constructor( private readonly owner: IfcStepModel ) {}

  /** @return {StepBufferProvider} The owner's current provider. */
  private get inner(): StepBufferProvider {
    return this.owner.sourceBufferProvider
  }

  /** @inheritdoc */
  public get byteLength(): number {
    return this.inner.byteLength
  }

  /** @inheritdoc */
  public get residentBytes(): number {
    return this.inner.residentBytes
  }

  /** @inheritdoc */
  public get faultsInSynchronously(): boolean | undefined {
    return this.inner.faultsInSynchronously
  }

  /** @inheritdoc */
  public acquire( address: number, length: number ): StepBufferAcquisition {
    return this.inner.acquire( address, length )
  }

  /** @inheritdoc */
  public ensureResident( address: number, length: number ): Promise< void > {
    return this.inner.ensureResident( address, length )
  }

  /** @inheritdoc */
  public readSpan( address: number, length: number ): Promise< Uint8Array > {
    return this.inner.readSpan( address, length )
  }

  /** @inheritdoc */
  public pinRange( address: number, length: number ): void {
    this.inner.pinRange?.( address, length )
  }

  /** @inheritdoc */
  public unpinRange( address: number, length: number ): void {
    this.inner.unpinRange?.( address, length )
  }

  /** @inheritdoc */
  public touchIfResident( address: number, length: number ): boolean {
    return this.inner.touchIfResident?.( address, length ) ?? false
  }
}
