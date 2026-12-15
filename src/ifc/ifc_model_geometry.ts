 
import { CanonicalMesh, CanonicalMeshType } from '../core/canonical_mesh'
import { ModelGeometry } from '../core/model'
import IfcStepModel from './ifc_step_model'
import { IfcBooleanResult, IfcGeometricRepresentationItem } from './ifc4_gen'
import { CanonicalMaterial, getMTLCleanName } from '../core/canonical_material'
import { GeometrySizeTracker } from '../core/geometry_size_tracker'


/**
 * Geometry for an IFC model.
 */
export class IfcModelGeometry implements ModelGeometry {

  private readonly meshes_ = new Map<number, CanonicalMesh>()

  /* Meshes added since the last takeAdditions(), while recording is on —
   * how the full-model walk finds what a product added, to release its
   * canonical topology at the next product boundary (conway#818). Undefined,
   * and add() pays one optional-chain, when nobody is recording. */
  private additions_?: CanonicalMesh[]

  /* Temporary meshes (CSG operands and intermediate boolean results) added
   * since the last releaseTrackedTemporaries(), while tracking is on — how
   * the full-model walk frees them at a product boundary instead of at the
   * walk's end (see IfcGeometryExtraction.releaseTemporariesPerProduct).
   * Undefined, and add() pays one test, when nobody is tracking. */
  private temporaryAdditions_?: CanonicalMesh[]

  /**
   * Running geometry bytes and their high-water mark, for
   * Statistics.geometryMemory on the demand path — see GeometrySizeTracker.
   */
  public readonly size = new GeometrySizeTracker()

  /**
   * Construct this with an IFC step model.
   *
   * @param model The model this is from
   * @param isVoid
   */
  constructor( public readonly model: IfcStepModel, public readonly isVoid: boolean = false ) {

    // So a budget enabled after extraction has started can seed from what
    // this already holds — see GeometryResidency.setBudgetBytes.
    model.geometryResidency.registerStore( this )
  }

  /**
   * Get the number of items in this.
   *
   * @return {number}
   */
  get length(): number {
    return this.meshes_.size
  }

  /**
   * Delete the temporaries from this.
   */
  public deleteTemporaries(): void {

    for ( const [key, value] of this.meshes_ ) {

      if ( value.temporary ) {

        this.meshes_.delete( key )
        this.size.noteRemoved( key )

        const isLastReference =
          this.model.geometryResidency.releaseReference( this, key )

        if (value.type === CanonicalMeshType.BUFFER_GEOMETRY && isLastReference) {

          value.geometry.delete()
        }
      }
    }
  }

  /**
   * Add a mesh to the geometry cache.
   *
   * Builds the native float vertex mirror at add time (one GetVertexData
   * call), for two reasons that used to be one.
   *
   * The surviving reason is accounting: `noteAdded` below charges the
   * residency `getAllocationSize()`, which counts the float mirror among
   * the native's bytes. Reifying first means a geometry is charged what it
   * will actually cost, once, for its whole life — the budget does not
   * then drift as consumers read.
   *
   * The reason that is GONE, and the note is here because the old comment
   * asserted the opposite: this used to double as a deliberate FREEZE.
   * Centering (`Geometry::Normalize()`) shifts the f64 vertices but, on
   * the pinned wasm, returns a dead (0,0,0) instead of the centre, so the
   * compat layer's emitted transform never carried the shift — and a
   * consumer that first read floats after the shift got shifted vertices
   * against an unshifted transform, i.e. Share's demand-path "scatter".
   * Keeping every path on creation-frame floats made all of them
   * consistently wrong in a way that cancelled.
   *
   * `compat/web-ifc/geometry_recentre.ts` removed the premise: it measures
   * the shift `Normalize()` will not report, puts it in the transform, and
   * calls `clearReification()` so the mirror is rebuilt from the shifted
   * vertices. Refreshing the mirror after centering is now REQUIRED — it
   * is what keeps a georeferenced model's vertices off 2.6e6 m, where a
   * float32 ULP is 0.25 m (Share#1634). Do not reinstate the freeze.
   *
   * @param mesh
   */
  public add(mesh: CanonicalMesh) {

    if (mesh.type === CanonicalMeshType.BUFFER_GEOMETRY) {
      mesh.geometry.GetVertexData()
    }

    this.meshes_.set(mesh.localID, mesh)
    this.size.noteAdded( mesh.localID, mesh )
    this.model.geometryResidency.noteAdded( this, mesh )
    this.additions_?.push( mesh )

    if ( mesh.temporary === true ) {
      this.temporaryAdditions_?.push( mesh )
    }
  }

  /**
   * Start or stop tracking the temporary meshes {@link add} stores, for
   * {@link releaseTrackedTemporaries}. Stopping forgets anything not yet
   * released; it stays in the store, as before, for
   * {@link deleteTemporaries}.
   *
   * @param on Whether to track.
   */
  public trackTemporaries( on: boolean ): void {
    this.temporaryAdditions_ = on ? ( this.temporaryAdditions_ ?? [] ) : void 0
  }

  /**
   * Delete the temporary meshes added since the last call (or since
   * tracking started), as {@link deleteTemporaries} would at the end of a
   * walk, but only those that are still what the store holds under their
   * local ID and are still temporary — a temporary that a representation
   * item has since claimed (`extractRepresentationItem` clears the flag) is
   * scene geometry now and stays.
   *
   * @param keep Called for each candidate; return true to leave it in the
   * store (the caller knows of a reference this store cannot see).
   * @return {number} How many meshes were deleted.
   */
  public releaseTrackedTemporaries( keep?: ( mesh: CanonicalMesh ) => boolean ): number {

    const tracked = this.temporaryAdditions_

    if ( tracked === void 0 || tracked.length === 0 ) {
      return 0
    }

    this.temporaryAdditions_ = []

    let released = 0

    for ( const mesh of tracked ) {

      if ( mesh.temporary !== true || this.meshes_.get( mesh.localID ) !== mesh ) {
        continue
      }

      if ( keep?.( mesh ) === true ) {
        continue
      }

      this.delete( mesh.localID )
      ++released
    }

    return released
  }

  /**
   * Start or stop recording the meshes {@link add} stores, for
   * {@link takeAdditions}. Stopping drops anything not yet taken.
   *
   * @param on Whether to record.
   */
  public recordAdditions( on: boolean ): void {
    this.additions_ = on ? ( this.additions_ ?? [] ) : void 0
  }

  /**
   * The meshes added since the last call (or since recording started), in
   * the order they were added. Empty when not recording.
   *
   * A mesh listed here may since have been replaced or deleted under its
   * local ID; compare against {@link peekByLocalID} before acting on it.
   *
   * @return {CanonicalMesh[]} The recorded meshes, now owned by the caller.
   */
  public takeAdditions(): CanonicalMesh[] {

    const additions = this.additions_

    if ( additions === void 0 || additions.length === 0 ) {
      return []
    }

    this.additions_ = []

    return additions
  }

  /**
   * The mesh held for a local ID WITHOUT touching residency recency, as
   * {@link hasLocalID} does — for bookkeeping that must not reorder eviction.
   *
   * @param localID The geometry's local ID.
   * @return {CanonicalMesh | undefined} The mesh, if held.
   */
  public peekByLocalID( localID: number ): CanonicalMesh | undefined {
    return this.meshes_.get( localID )
  }

  /**
   * Drop the mesh for a particular local ID
   *
   * @param localID The local ID of the item to delete.
   */
  public delete(localID: number) {

    const value = this.meshes_.get(localID)

    if (value !== void 0) {

      this.meshes_.delete(localID)
      this.size.noteRemoved(localID)

      // Freeing the native is the residency's call, not ours: a native can be
      // cached under more than one local ID (6 % of D3D's), and freeing one
      // entry's copy leaves its siblings pointing at freed memory with no
      // diagnostic until something reads them. releaseReference returns true
      // for the last reference — and unconditionally when no budget is
      // configured, which is exactly the behaviour this had before.
      const isLastReference =
        this.model.geometryResidency.releaseReference( this, localID )

      if (value.type === CanonicalMeshType.BUFFER_GEOMETRY && isLastReference) {

        value.geometry.delete()
      }
    }
  }

  /**
   * Whether a mesh is held for this local ID, WITHOUT touching residency
   * recency the way {@link getByLocalID} does — for bookkeeping that must
   * not reorder eviction (conway#740's products-with-geometry count).
   *
   * @param localID The geometry's local ID.
   * @return {boolean} True if a mesh is held for it.
   */
  public hasLocalID(localID: number): boolean {

    return this.meshes_.has(localID)
  }

  /**
   * Get an mesh by its matching local ID.
   *
   * @param localID
   * @return {CanonicalMesh | undefined}
   */
  public getByLocalID(localID: number): CanonicalMesh | undefined {

    // Recency for the residency budget. Gated inside noteUsed on whether a
    // budget is configured at all, because this is the scene walk's hot path.
    this.model.geometryResidency.noteUsed( this, localID )

    return this.meshes_.get(localID)
  }

  /**
   * Allows iteration through this.
   *
   * @return {IterableIterator}
   */
  public [Symbol.iterator](): IterableIterator<CanonicalMesh> {
    return this.meshes_.values()
  }

  /**
   * Calculate the size of the geometry data in this.
   *
   * @return {number} - size of the geometry data
   */
  public calculateGeometrySize(): number {
    let size:number = 0

     
    for (const [_, mesh] of this.meshes_) {
      if (mesh.type === CanonicalMeshType.BUFFER_GEOMETRY) {
        const geometryObject = mesh.geometry

        // using * 8 here because the points are being stored as doubles
         
        const pointsDataSize = geometryObject.GetVertexDataSize() * 8

         
        const indexDataSize = geometryObject.GetIndexDataSize() * 4
        size += pointsDataSize + indexDataSize
      }
    }

    return size
  }

  /**
   * Get the OBJs for all the curves in the cache (lazily)
   *
   * @yields {[IfcGeometricRepresentationItem, string]} Curves with their matching OBJ as a string
   */
  public* objs() : IterableIterator< [
    IfcGeometricRepresentationItem,
    string,
    CanonicalMaterial,
    string] | [
    IfcGeometricRepresentationItem,
    string,
    undefined,
    undefined]> {

    const model = this.model

    for ( const [localID, mesh] of this.meshes_ ) {

      const geometryItem = model.getElementByLocalID( localID )

      if ( !( geometryItem instanceof IfcGeometricRepresentationItem ) ) {
        continue
      }

      if ( mesh.type !== CanonicalMeshType.BUFFER_GEOMETRY ) {
        continue
      }

      let preamble = `# Mesh for ${geometryItem.toString()}\n`

      if ( geometryItem instanceof IfcBooleanResult ) {

        const firstOperand = geometryItem.FirstOperand.toString()
        const secondOperand = geometryItem.SecondOperand.toString()

        preamble += `# IfcBooleanResult ${firstOperand} ${secondOperand}\n`
      }

      const materials = this.isVoid ? this.model.voidMaterials : this.model.materials

      const geometryMaterial = materials.getMaterialByGeometryID( localID )

      if ( geometryMaterial !== void 0 ) {

        const materialObject = this.model.getElementByLocalID( geometryMaterial[ 1 ] )

        if ( materialObject !== void 0 ) {

          const materialName = `${geometryItem.expressID!}_${materialObject.expressID!}.mtl`

          preamble += `mtllib ${materialName}\n`
          preamble += `usemtl ${getMTLCleanName( geometryMaterial[ 0 ] )}\n`

          const objFileContents = mesh.geometry.dumpToOBJ( preamble )

          yield [geometryItem, objFileContents, geometryMaterial[ 0 ], materialName]

        }
      }

      const objFileContents = mesh.geometry.dumpToOBJ( preamble )

      yield [geometryItem, objFileContents, undefined, undefined]
    }
  }
}

