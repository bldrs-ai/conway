 
import { CanonicalMesh, CanonicalMeshType } from '../core/canonical_mesh'
import { ModelGeometry } from '../core/model'
import IfcStepModel from './ifc_step_model'
import { IfcBooleanResult, IfcGeometricRepresentationItem } from './ifc4_gen'
import { CanonicalMaterial, getMTLCleanName } from '../core/canonical_material'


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

  /* Derived geometry keys (conway#825), see {@link derivedLocalID}: the
   * source item and consumer express ID of each, by `key -
   * DERIVED_LOCAL_ID_BASE`, the key each (source, owner, placement) triple
   * was given, so a re-walk of the same product lands on the same key, and
   * the express IDs given out. Undefined until the first is minted. */
  private derivedSources_?: number[]
  private derivedExpressIDs_?: number[]
  private derivedKeys_?: Map< string, number >
  private derivedExpressIDsTaken_?: Set< number >
  private derivedByOwner_?: Map< number, number[] >

  /**
   * Where derived local IDs start: above any element local ID (they are
   * dense from 0 and a model would need 2^31 entities to reach it), and
   * still inside the scene's Uint32 local ID column.
   */
  public static readonly DERIVED_LOCAL_ID_BASE = 0x80000000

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
   * A geometry key of its own for a result derived from a representation
   * item for one placement of it in one product — a product's openings
   * subtracted from the item (conway#825).
   *
   * Item geometry is stored under the item's local ID, and that is right
   * for what the item IS. A voided result is not: an item several products
   * share (walls with one body, a representation map's items) is cut by
   * each product's own openings, and a mapped item placed twice in one
   * product is cut differently at each placement. Stored under the item's
   * key, each result replaced the last, and every product's scene node
   * resolved to whichever product was voided last. A product with no
   * openings that shares the item fared no better: its plain extraction
   * found the key taken and drew someone else's cut, or the cut overwrote
   * its plain geometry.
   *
   * So each (item, owner, placement) gets its own key here. It is stable: a
   * second extraction of the same product (another walk, a demand
   * extraction after one) gets the same key back, and replaces its own
   * earlier result there rather than adding another. The item keeps its own
   * key for its plain geometry.
   *
   * A derived key is not an element's local ID, so
   * `model.getElementByLocalID` knows nothing of it: resolve it with
   * {@link sourceLocalID} (the item it came from) or {@link expressIDOf}
   * (the express ID a consumer identifies it by).
   *
   * @param sourceLocalID The representation item.
   * @param ownerLocalID The product it is voided for.
   * @param placementLocalID The local ID of the scene transform it is
   * placed under (a mapped item's own, else the product's placement), or
   * -1 for none.
   * @return {number} The key.
   */
  public derivedLocalID(
      sourceLocalID: number,
      ownerLocalID: number,
      placementLocalID: number ): number {

    const keys = ( this.derivedKeys_ ??= new Map() )
    const sources = ( this.derivedSources_ ??= [] )
    const expressIDs = ( this.derivedExpressIDs_ ??= [] )
    const taken = ( this.derivedExpressIDsTaken_ ??= new Set() )
    const triple = `${sourceLocalID},${ownerLocalID},${placementLocalID}`

    let localID = keys.get( triple )

    if ( localID === void 0 ) {

      localID = IfcModelGeometry.DERIVED_LOCAL_ID_BASE + sources.length

      const byOwner = ( this.derivedByOwner_ ??= new Map() )
      let owned = byOwner.get( ownerLocalID )

      if ( owned === void 0 ) {
        owned = []
        byOwner.set( ownerLocalID, owned )
      }

      // The product's ordinal for this result: the order its own extraction
      // reaches its (item, placement) pairs, which is the walk of its
      // representation and so the same in every store (see
      // derivedExpressID_).
      let expressID = this.derivedExpressID_( ownerLocalID, owned.length )

      // Only an ID outside the injective slices can clash (two overflow
      // hashes alike, or a real express ID at 2^31 or above): probe it within
      // the overflow slice, keeping every ID unique within this store.
      if ( taken.has( expressID ) || this.model.resolveExpressID( expressID ) !== void 0 ) {

        expressID = this.overflowExpressID_( ownerLocalID, owned.length )

        while ( taken.has( expressID ) || this.model.resolveExpressID( expressID ) !== void 0 ) {
          expressID = expressID + 1 < IfcModelGeometry.DERIVED_EXPRESS_ID_END ?
            expressID + 1 : IfcModelGeometry.DERIVED_OVERFLOW_BASE
        }
      }

      taken.add( expressID )
      sources.push( sourceLocalID )
      expressIDs.push( expressID )
      keys.set( triple, localID )
      owned.push( localID )
    }

    return localID
  }

  /**
   * The derived keys minted for one product, in the order they were first
   * minted: where its voided results are stored, rather than under its
   * items' own keys (see {@link derivedLocalID}). The stored mesh may since
   * have been evicted.
   *
   * @param ownerLocalID The product.
   * @return {number[]} Its derived keys; empty for none.
   */
  public derivedLocalIDsOf( ownerLocalID: number ): readonly number[] {
    return this.derivedByOwner_?.get( ownerLocalID ) ?? []
  }

  /**
   * Where derived express IDs start: 2^31, above the express IDs real files
   * use (they are dense from #1; a real one in the band is probed past).
   */
  public static readonly DERIVED_EXPRESS_ID_BASE = 0x80000000

  /**
   * Where they end: 2^32, so an ID survives a Uint32Array. Consumers pack
   * geometry IDs into one (Share's engine-worker placement stream and its
   * GLB BLDRS_instance_tables); a wider ID would be truncated there and
   * collide again.
   */
  public static readonly DERIVED_EXPRESS_ID_END = 0x100000000

  /** Bits of the product's express ID an injective derived ID carries. */
  public static readonly DERIVED_PRODUCT_BITS = 26

  /**
   * Ordinals per product with an injective slice of their own (0 to 30);
   * the 32nd slice is the overflow. 18 results is the most one product has
   * on the corpus models measured (AHMAC555).
   */
  public static readonly DERIVED_ORDINAL_SLICES = 31

  /** Where the overflow slice starts: 2^31 + 31 * 2^26. */
  public static readonly DERIVED_OVERFLOW_BASE =
    IfcModelGeometry.DERIVED_EXPRESS_ID_BASE +
    IfcModelGeometry.DERIVED_ORDINAL_SLICES * 2 ** IfcModelGeometry.DERIVED_PRODUCT_BITS

  /**
   * The express ID a derived result is identified by, from which product it
   * belongs to and which of that product's results it is: `2^31 + ordinal
   * * 2^26 + productExpressID`.
   *
   * Injective, not hashed, because separately built geometry stores over
   * the same file must agree on it AND must not collide: a streamed
   * preview rebuilds its prefix model per generation while its consumer
   * keeps the IDs it has already been sent, and SetGeometryShard workers
   * each extract part of the model for the consumer to union. An
   * allocation-order counter handed different products' cuts the same ID
   * there (codex on bldrs-ai/conway#884), and a hash would still do so
   * with probability about n^2 / 2^33 over n results — no store sees the
   * other's to probe past it.
   *
   * The product's express ID is unique in the file, and the ordinal is the
   * position of the (item, placement) pair in the product's own
   * extraction, which walks its representation in file order whatever
   * order the store reaches products in. So the ID is the same in every
   * store, and two results share it only if they are the same result.
   * Uint32 fits 32 slices of 2^26: ordinals 0 to 30 for products whose
   * express ID is below 2^26 (67 M; the largest corpus models stay below
   * 10 M), which is every result measured. Anything else (a 16th result
   * of one product, a larger or missing express ID) falls into the
   * overflow slice through {@link overflowExpressID_}, where a cross-store
   * collision is possible again, at about m^2 / 2^27 over the m results
   * that overflow.
   *
   * One more assumption: a store that extracts a product extracts all of
   * it. A prefix generation that drops one of a product's items while
   * keeping a later one would number the later one differently; the
   * durable pump re-extracts every product, so that lasts until the
   * preview is replaced.
   *
   * @param ownerLocalID The product.
   * @param ordinal Which of the product's derived results this is.
   * @return {number} An integer in [2^31, 2^32).
   */
  private derivedExpressID_( ownerLocalID: number, ordinal: number ): number {

    const productExpressID = this.model.getExpressIDByLocalID( ownerLocalID )
    const productLimit = 2 ** IfcModelGeometry.DERIVED_PRODUCT_BITS

    if ( productExpressID === void 0 || productExpressID >= productLimit ||
      ordinal >= IfcModelGeometry.DERIVED_ORDINAL_SLICES ) {
      return this.overflowExpressID_( ownerLocalID, ordinal )
    }

    return IfcModelGeometry.DERIVED_EXPRESS_ID_BASE + ordinal * productLimit + productExpressID
  }

  /* eslint-disable no-magic-numbers -- the hash's mixing constants are the
     hash. */

  /**
   * A derived ID in the overflow slice, for a result the injective
   * encoding cannot hold: a hash of the product's express ID (its local ID
   * if inline) and its ordinal, still the same in every store.
   *
   * @param ownerLocalID The product.
   * @param ordinal Which of the product's derived results this is.
   * @return {number} An integer in [DERIVED_OVERFLOW_BASE, 2^32).
   */
  private overflowExpressID_( ownerLocalID: number, ordinal: number ): number {

    const product =
      this.model.getExpressIDByLocalID( ownerLocalID ) ?? -( ownerLocalID + 1 )

    // A multiply-xor fold with murmur3's finalizer.
    let h = 0x2545f491

    for ( const value of [ product, ordinal ] ) {
      h = Math.imul( h ^ ( value | 0 ), 0x9e3779b1 )
      h = Math.imul( h ^ ( h >>> 15 ), 0x85ebca6b )
      h ^= h >>> 13
    }

    h = Math.imul( h ^ ( h >>> 16 ), 0x85ebca6b )
    h = Math.imul( h ^ ( h >>> 13 ), 0xc2b2ae35 )
    h = ( h ^ ( h >>> 16 ) ) >>> 0

    return IfcModelGeometry.DERIVED_OVERFLOW_BASE +
      ( h % ( IfcModelGeometry.DERIVED_EXPRESS_ID_END - IfcModelGeometry.DERIVED_OVERFLOW_BASE ) )
  }

  /* eslint-enable no-magic-numbers */

  /**
   * Whether a geometry key was minted by {@link derivedLocalID}.
   *
   * @param localID The geometry's key.
   * @return {boolean} True for a derived key.
   */
  public isDerivedLocalID( localID: number ): boolean {

    const ordinal = localID - IfcModelGeometry.DERIVED_LOCAL_ID_BASE

    return ordinal >= 0 && ordinal < ( this.derivedSources_?.length ?? 0 )
  }

  /**
   * The representation item a geometry key stands for: the key itself for
   * an item's own geometry, the item it was derived from for a key from
   * {@link derivedLocalID}. Use it wherever a geometry key is looked up as
   * an element (its type, its material, its digest line).
   *
   * @param localID The geometry's key.
   * @return {number} The item's local ID.
   */
  public sourceLocalID( localID: number ): number {

    if ( !this.isDerivedLocalID( localID ) ) {
      return localID
    }

    return this.derivedSources_![ localID - IfcModelGeometry.DERIVED_LOCAL_ID_BASE ]
  }

  /**
   * The express ID a consumer identifies a geometry by (`PlacedGeometry.
   * geometryExpressID`, `GetGeometry`, the preview's payload dedup).
   *
   * An item's own geometry is its item's express ID. A derived one cannot
   * be — that is the collision conway#825 is about: Share keys its buffers
   * on this ID and would draw one product's cut for every product sharing
   * the item — so it is built from the product's express ID and which of
   * the product's results it is (see derivedExpressID_): in [2^31, 2^32),
   * which fits the Uint32Arrays consumers pack IDs into, the same in every
   * geometry store over the file, and distinct for distinct results. It
   * names no record: GetLine on it finds nothing, as for any geometry ID
   * that is not an item's.
   *
   * @param localID The geometry's key.
   * @return {number | undefined} The express ID, undefined for an inline
   * item.
   */
  public expressIDOf( localID: number ): number | undefined {

    if ( !this.isDerivedLocalID( localID ) ) {
      // From the index, not from an entity: a FOREIGN IFC4X3 item (an
      // IfcSectionedSolidHorizontal on the IFC4-compatible route) has an
      // express ID but no IFC4 entity, so `getElementByLocalID(...)?.expressID`
      // left every such geometry keyed `undefined`, and GetGeometry served
      // all of them the one geometry last stored under that key (conway#878).
      // An inline item is undefined either way.
      return this.model.getExpressIDByLocalID( localID )
    }

    return this.derivedExpressIDs_![ localID - IfcModelGeometry.DERIVED_LOCAL_ID_BASE ]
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

    for ( const [key, mesh] of this.meshes_ ) {

      // A voided result keyed per product is dumped as its item, one entry
      // per product (conway#825), so an unshared item's line is unchanged.
      const localID = this.sourceLocalID( key )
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

