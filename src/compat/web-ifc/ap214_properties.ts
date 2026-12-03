import {
  AP214ProductStructureExtraction,
  ProductStructureNode,
} from '../../AP214E3_2010/ap214_product_structure_extraction'
import {
  AP214PropertyExtraction,
  ExtractedProperty,
  ExtractedPropertyMap,
} from '../../AP214E3_2010/ap214_property_extraction'
import EntityTypesAP214 from '../../AP214E3_2010/AP214E3_2010_gen/entity_types_ap214.gen'
import { ap214TypeName } from '../../AP214E3_2010/ap214_tessellated_types'
import AP214StepModel from '../../AP214E3_2010/ap214_step_model'
import { IfcApiProxyAP214 } from './ifc_api_proxy_ap214'
import {
  IncludeProperties,
  Node,
  SpatialStructureOptions,
} from './properties_passthrough'


/**
 * A web-ifc value handle — `{ type, value }`. Share reads these two ways and
 * both must work:
 *
 * - `reifyName` (`@bldrs-ai/ifclib`) and the pset path read `.value` directly;
 * - the Properties panel runs an element's identity row through `deref`, which
 *   only unwraps a handle whose `type` passes its `isTypeValue` guard (`type`
 *   AND `value` both non-null) and then switches on `type` (1 → `decodeIFCString`,
 *   4 → numeric measure, returned as-is). A handle *without* `type` fails that
 *   guard, so deref returns the wrapping object untouched and React throws
 *   "Objects are not valid as a React child (found: object with keys {value})".
 *   So every handle carries the tape type code — a bare `{ value }` crashed the
 *   panel on every STEP element. Build them with {@link valueHandle}.
 */
interface ValueHandle {
  type: number
  value: string | number
}

/**
 * web-ifc tape type codes `deref` switches on: 1 = string (decoded via
 * `decodeIFCString`), 4 = numeric measure (returned as-is).
 */
const WEB_IFC_STRING_TYPE = 1
const WEB_IFC_MEASURE_TYPE = 4

/**
 * Wrap a scalar as a web-ifc value handle carrying the tape type code `deref`
 * needs — string → 1, number → 4.
 *
 * @param value The scalar to wrap.
 * @return {ValueHandle} The typed value handle.
 */
function valueHandle( value: string | number ): ValueHandle {
  return {
    type: typeof value === 'number' ? WEB_IFC_MEASURE_TYPE : WEB_IFC_STRING_TYPE,
    value,
  }
}

/**
 * A web-ifc tape reference handle — `{ type: 5, value: expressID }`. STEP psets
 * surface their properties as these handles in `HasProperties` (matching
 * `IfcPropertySet`), and Share's Properties panel (`itemProperties.js`
 * `unpackHelper`) resolves each one via `getItemProperties(expressID)`; an
 * inline property object would throw its "Array contains non-reference type".
 */
interface ReferenceHandle {
  type: number
  value: number
}

/**
 * web-ifc tape type code for an entity reference. `unpackHelper` rejects any
 * `HasProperties` entry whose `type` is not this.
 */
const WEB_IFC_REF_TYPE = 5

/**
 * Spatial node enriched with the STEP fields Share consumes
 * (`bldrsSpatialTree.js serializeNode` preserves `Name`) plus the occurrence
 * identity that STEP forces.
 */
interface AP214Node extends Node {

  /** Display label (web-ifc `{type,value}` handle), emitted from `product.name`. */
  Name: ValueHandle

  /** Express id of the underlying `product_definition` (the part *type*). */
  productDefinitionExpressID: number

  /**
   * Ordered occurrence path (NAUO express ids) root→node. This is the
   * format-agnostic selection / permalink token that a scalar `expressID`
   * cannot represent — see `design/new/step-metadata-nist.md`
   * §"Occurrence identity". Share still keys selection on `expressID` today;
   * generalizing that to this path is the STEP-driven follow-up flagged in the
   * plan (and the same per-occurrence handle GPU instancing needs — see
   * Share `design/new/viewer-replacement.md` §3b.iv).
   */
  occurrencePath: number[]

  /**
   * Express ids of the `product_definition_shape`s describing this node — the
   * ids a geometry instance reports as its owner (its parent / "expressID" on
   * the scene side). A row resolves to the node whose `occurrencePath` equals
   * its own AND whose list holds its owner; that pair is exact where the path
   * alone is not, i.e. the several roots of a multi-root file, which all
   * carry `[]`. Empty on the synthetic multi-root wrapper. See
   * `ProductStructureNode.productDefinitionShapeExpressIDs`.
   */
  productDefinitionShapeExpressIDs: number[]

  children: AP214Node[]

  /**
   * True for ephemeral (non-product) nodes — solid-level bodies of a
   * multibody part, on by default and dropped by
   * `SpatialStructureOptions.includeSolids: false`. Share should render these
   * lighter-weight, selectable-but-not-product.
   */
  ephemeral?: boolean

  /** Solids suppressed under this node by the ephemeral-layer limits. */
  droppedSolids?: number
}

/**
 * A property row resolved for an element: the source representation-item
 * express id (so it can be surfaced as a `HasProperties` reference and resolved
 * back via `getItemProperties`), the key, the value, and the grouping label.
 */
interface AP214PropertyRow {
  expressID?: number
  Name: string
  value: string | number
  group: string
}

/** Express id used for a synthetic root when a file has multiple roots. */
const SYNTHETIC_ROOT_EXPRESS_ID = 0

/**
 * web-ifc-compatible property/spatial surface over an AP214/AP242 step model.
 *
 * Backed by {@link AP214ProductStructureExtraction} and
 * {@link AP214PropertyExtraction}: `getSpatialStructure` returns the real
 * nested, named, occurrence-keyed tree (replacing the old flat, nameless stub);
 * `getItemProperties` / `getPropertySets` return the extracted attribute and
 * validation rows; `getAllItemsOfType` is backed by the model type index.
 *
 * This is the seam Share consumes (via `IfcApiProxyAP214`); nothing in Share
 * changes — it lights up the moment this returns a real tree.
 */
export class AP214Properties {

  private structureRoots_?: ProductStructureNode[]
  private structureRootsWithoutSolids_?: ProductStructureNode[]
  private propertyMap_?: ExtractedPropertyMap
  private ownerByExpressID_?: Map<number, number>
  private nodeNameByExpressID_?: Map<number, string>
  private nodeTypeByExpressID_?: Map<number, string>
  private propertyByItemId_?: Map<number, ExtractedProperty>

  /**
   * @param api The AP214 passthrough proxy owning the step model.
   */
  constructor( private api: IfcApiProxyAP214 ) {
  }

  /**
   * No-op type-name lookup retained for interface compatibility; AP214 surfaces
   * STEP entity names directly on the nodes.
   *
   * @param type The numeric type code.
   * @return {string} The empty string (AP214 has no IFC type-name map).
   */
  getIfcType( type: number ): string {
    return ''
  }

  /**
   * Resolve one express id to a web-ifc-shaped item, dispatching on what the id
   * denotes:
   *
   * - a **property single** (a `descriptive_/measure_representation_item` id,
   *   referenced from a pset's `HasProperties`) → `{ expressID, Name: {type,value},
   *   NominalValue: {type,value} }`, the shape `unpackHelper` reads after it
   *   dereferences a `HasProperties` handle;
   * - a **tree node** (NAUO occurrence id, or `product_definition[_shape]` id
   *   for single-part files) → `{ expressID, type, Name: {type,value} }`, the
   *   part's identity row that the Properties panel runs through `deref`.
   *   `type` is the node entity's STEP type name (`NEXT_ASSEMBLY_USAGE_
   *   OCCURRENCE`, `PRODUCT_DEFINITION`, …), the same shape the arbitrary-
   *   entity fallback below returns — so a consumer's Type row reads the same
   *   for a part as for any other entity.
   *
   * Property-single ids and node ids are disjoint (distinct STEP entities), so
   * the lookup is unambiguous.
   *
   * @param id Express id to resolve.
   * @param recursive Unused; kept for web-ifc signature parity.
   * @return {Promise<object>} The web-ifc-shaped item.
   */
  async getItemProperties( id: number, recursive = false ): Promise<object> {

    this.buildIndexes()

    const property = this.propertyByItemId_!.get( id )

    if ( property !== void 0 ) {
      return {
        expressID: id,
        Name: valueHandle( property.name ),
        NominalValue: valueHandle( property.numericValue ?? property.value ),
      }
    }

    const nodeName = this.nodeNameByExpressID_!.get( id )

    if ( nodeName !== void 0 ) {

      const nodeType = this.nodeTypeByExpressID_!.get( id )

      return nodeType === void 0 ?
        { expressID: id, Name: valueHandle( nodeName ) } :
        { expressID: id, type: nodeType, Name: valueHandle( nodeName ) }
    }

    // Arbitrary-entity fallback: an id that is neither a property single nor
    // a tree node — e.g. an *anonymous* solid or face a viewer picked
    // (geometry below the ephemeral solid layer, issue #387). Resolve it
    // through the model's O(1) express-id index and surface the STEP entity
    // type name plus the item's own name (usually empty for anonymous
    // geometry), so a consumer can synthesize a label like "Face #6321"
    // without any tree or persisted state.
    const element = this.api.StepModel.getElementByExpressID( id )

    if ( element !== void 0 ) {

      let itemName = ''

      try {
        const candidate = ( element as { name?: unknown } ).name

        if ( typeof candidate === 'string' ) {
          itemName = candidate
        }
      } catch {
        // Malformed name attribute — the type name still identifies the item.
      }

      return {
        expressID: id,
        type: ap214TypeName( element.type ),
        Name: valueHandle( itemName ),
      }
    }

    return {
      expressID: id,
      Name: valueHandle( '' ),
    }
  }

  /**
   * Get a part's property sets: one `IfcPropertySet`-shaped set per grouping
   * label (plain attributes vs. validation properties). Each set's
   * `HasProperties` is an array of web-ifc reference handles
   * (`{ type: 5, value: itemExpressID }`) that Share's Properties panel resolves
   * back to individual properties via `getItemProperties` — emitting inline
   * property objects instead would trip `unpackHelper`'s reference-type guard.
   *
   * @param elementID Node express id.
   * @param recursive Unused; kept for web-ifc signature parity.
   * @return {Promise<any[]>} The property sets for the element.
   */
  async getPropertySets( elementID: number, recursive = false ): Promise<any[]> {

    const rows = this.rowsForElement( elementID )

    if ( rows.length === 0 ) {
      return []
    }

    const byGroup = new Map<string, AP214PropertyRow[]>()

    for ( const row of rows ) {

      let groupRows = byGroup.get( row.group )

      if ( groupRows === void 0 ) {
        groupRows = []
        byGroup.set( row.group, groupRows )
      }

      groupRows.push( row )
    }

    const propertySets: any[] = []

    for ( const [ group, groupRows ] of byGroup ) {

      const hasProperties: ReferenceHandle[] = []

      for ( const row of groupRows ) {
        if ( row.expressID !== void 0 ) {
          hasProperties.push( { type: WEB_IFC_REF_TYPE, value: row.expressID } )
        }
      }

      if ( hasProperties.length === 0 ) {
        continue
      }

      propertySets.push( {
        // The set's own id is never dereferenced by the panel; use the first
        // member's id so it is stable and distinct per group.
        expressID: hasProperties[0].value,
        Name: valueHandle( group.length > 0 ? group : 'Attributes' ),
        HasProperties: hasProperties,
      } )
    }

    return propertySets
  }

  /**
   * Type properties are not modeled for AP214 at the Simplified tier.
   *
   * @param elementID Node express id.
   * @param recursive Unused; kept for web-ifc signature parity.
   * @return {Promise<any[]>} An empty array.
   */
  async getTypeProperties( elementID: number, recursive = false ): Promise<any[]> {
    return []
  }

  /**
   * Material properties are not modeled for AP214 at the Simplified tier.
   *
   * @param elementID Node express id.
   * @param recursive Unused; kept for web-ifc signature parity.
   * @return {Promise<any[]>} An empty array.
   */
  async getMaterialsProperties( elementID: number, recursive = false ): Promise<any[]> {
    return []
  }

  /**
   * Get the real nested, named, occurrence-keyed product structure.
   *
   * @param includeProperties When true, merge each node's item properties onto
   * the node (mirrors the IFC surface's `includeProperties`).
   * @param options Optional shaping: `{ includeSolids: false }` drops the
   * solid layer beneath multibody products (`type: 'solid'`, `ephemeral: true`
   * nodes) — see `design/new/step-nonproduct-semantics.md`.
   * @return {Promise<Node>} The root node. A single-root file returns its root
   * directly; a multi-root file is wrapped in a synthetic container root.
   */
  async getSpatialStructure(
      includeProperties?: IncludeProperties,
      options?: SpatialStructureOptions ): Promise<Node> {

    const roots = options?.includeSolids === false ?
      this.productStructureWithoutSolids() : this.productStructure()

    const nodes = await Promise.all(
        roots.map( ( root ) => this.toSpatialNode( root, includeProperties ) ) )

    if ( nodes.length === 1 ) {
      return nodes[0]
    }

    const syntheticRoot: AP214Node = {
      expressID: SYNTHETIC_ROOT_EXPRESS_ID,
      type: 'product_structure',
      Name: valueHandle( 'Model' ),
      productDefinitionExpressID: SYNTHETIC_ROOT_EXPRESS_ID,
      occurrencePath: [],
      // The wrapper is not in the file, so no PDS describes it and no row can
      // join to it: this is what keeps a root's rows off the wrapper, which
      // shares the roots' empty path.
      productDefinitionShapeExpressIDs: [],
      children: nodes,
    }

    return syntheticRoot
  }

  /**
   * Get every element of a STEP entity type, backed by the model type index.
   *
   * @param type The numeric AP214 entity type id.
   * @param verbose When true, return raw line data; otherwise express ids.
   * @return {Promise<any[]>} The matching elements (ids or raw lines).
   */
  async getAllItemsOfType( type: number, verbose: boolean ): Promise<any[]> {

    const model = this.api.StepModel
    const results: any[] = []

    for ( const element of model.typeIDs( type as EntityTypesAP214 ) ) {

      const expressID = element.expressID

      if ( expressID === void 0 ) {
        continue
      }

      results.push( verbose ? this.api.getRawLineData( expressID ) : expressID )
    }

    return results
  }

  /**
   * Convert an extracted structure node into a spatial node for the compat
   * surface, recursing into children.
   *
   * @param node The extracted product-structure node.
   * @param includeProperties When true, merge the node's item properties.
   * @return {Promise<AP214Node>} The converted spatial node.
   */
  private async toSpatialNode(
      node: ProductStructureNode,
      includeProperties?: IncludeProperties ): Promise<AP214Node> {

    const children = await Promise.all(
        node.children.map( ( childNode ) => this.toSpatialNode( childNode, includeProperties ) ) )

    let spatialNode: AP214Node = {
      expressID: node.expressID,
      type: node.type,
      Name: valueHandle( node.name ),
      productDefinitionExpressID: node.productDefinitionExpressID,
      occurrencePath: node.occurrencePath,
      productDefinitionShapeExpressIDs: node.productDefinitionShapeExpressIDs,
      children,
    }

    if ( node.ephemeral === true ) {
      spatialNode.ephemeral = true
    }

    if ( node.droppedSolids !== void 0 ) {
      spatialNode.droppedSolids = node.droppedSolids
    }

    if ( includeProperties === 'names' ) {
      // Satisfied by the unconditional Name handle above.
    } else if ( includeProperties ) {
      // Truthy semantics match the IFC path (web-ifc parity for untyped
      // JS callers passing truthy non-booleans).
      const properties = await this.getItemProperties( node.expressID )
      spatialNode = { ...properties, ...spatialNode }
    }

    return spatialNode
  }

  /**
   * Resolve the property rows for an element, mapping an occurrence node id back
   * to its owning product definition (where properties are keyed).
   *
   * @param id Node express id.
   * @return {AP214PropertyRow[]} The element's property rows (possibly empty).
   */
  private rowsForElement( id: number ): AP214PropertyRow[] {

    this.buildIndexes()

    const ownerId = this.ownerByExpressID_!.get( id ) ?? id
    const extracted = this.properties().get( ownerId )

    if ( extracted === void 0 ) {
      return []
    }

    return extracted.map( ( property: ExtractedProperty ) => ( {
      expressID: property.expressID,
      Name: property.name,
      value: property.numericValue ?? property.value,
      group: property.group,
    } ) )
  }

  /**
   * Lazily build and cache every index the surface reads in one pass:
   * - `structureRoots_` — the assembly forest;
   * - `ownerByExpressID_` — node id → owning product-definition id (where the
   *   property map is keyed);
   * - `nodeNameByExpressID_` — node id → display name (for `getItemProperties`
   *   identity rows);
   * - `nodeTypeByExpressID_` — node id → STEP entity type name, for the same
   *   rows. Resolved here, not per call, because this sweep runs while the
   *   source is resident (see {@link primeIndexes}); after a spill the row
   *   stays a pure map lookup, like the name;
   * - `propertyByItemId_` — representation-item id → property (so a pset's
   *   `HasProperties` reference resolves back to its key/value).
   */
  /**
   * Build the property/structure indexes NOW (they are otherwise built
   * lazily on first property access). Called before a source-buffer
   * spill: the index build is a full-model sweep of synchronous record
   * reads, so it must run while the source is resident — after it,
   * post-spill property reads are pure map lookups.
   */
  public primeIndexes(): void {
    this.buildIndexes()
  }

  private buildIndexes(): void {

    if ( this.structureRoots_ !== void 0 ) {
      return
    }

    const model: AP214StepModel = this.api.StepModel

    // The whole sweep (the product structure, each node's own record read in
    // indexNodes, and the properties) runs in one bounded-memoization scope
    // (see StepModelBase.withBoundedMemoization): it reads nearly every
    // product definition, assembly usage, solid and property once, and the
    // indexes below hold copies, so what it decodes is released afterwards
    // instead of staying memoized until invalidate.
    model.withBoundedMemoization( () => {

      this.structureRoots_ =
        new AP214ProductStructureExtraction( model ).extractProductStructure()

      this.ownerByExpressID_ = new Map<number, number>()
      this.nodeNameByExpressID_ = new Map<number, string>()
      this.nodeTypeByExpressID_ = new Map<number, string>()

      for ( const root of this.structureRoots_ ) {
        this.indexNodes( root )
      }

      this.propertyByItemId_ = new Map<number, ExtractedProperty>()

      for ( const rows of this.properties().values() ) {
        for ( const property of rows ) {
          if ( property.expressID !== void 0 ) {
            this.propertyByItemId_.set( property.expressID, property )
          }
        }
      }
    } )

    // A full-model sweep over a windowed source (conway#757) faulted in
    // every window it read and left a view on each record; the indexes
    // above hold copies, so drop the views and trim back to the cap. No-op
    // when resident.
    model.releaseCapturedSourceViews()
    model.trimSourceResidency()
  }

  /**
   * Record a node's owning product-definition id, display name and STEP type
   * name, recursing into children.
   *
   * @param node The node to index.
   */
  private indexNodes( node: ProductStructureNode ): void {

    this.ownerByExpressID_!.set( node.expressID, node.productDefinitionExpressID )
    this.nodeNameByExpressID_!.set( node.expressID, node.name )

    const element = this.api.StepModel.getElementByExpressID( node.expressID )

    if ( element !== void 0 ) {
      this.nodeTypeByExpressID_!.set( node.expressID, ap214TypeName( element.type ) )
    }

    for ( const childNode of node.children ) {
      this.indexNodes( childNode )
    }
  }

  /**
   * Return the cached product-structure forest, building the indexes if needed.
   *
   * @return {ProductStructureNode[]} The cached assembly roots.
   */
  private productStructure(): ProductStructureNode[] {
    this.buildIndexes()
    return this.structureRoots_!
  }

  /**
   * Return (and cache) the products-only forest, for the
   * `{ includeSolids: false }` opt-out. Built separately from the default
   * forest — and never indexed, since its nodes are a subset of the default
   * one's, already in `ownerByExpressID_` / `nodeNameByExpressID_`.
   *
   * @return {ProductStructureNode[]} The cached products-only roots.
   */
  private productStructureWithoutSolids(): ProductStructureNode[] {

    this.buildIndexes()

    const model: AP214StepModel = this.api.StepModel

    this.structureRootsWithoutSolids_ ??= model.withBoundedMemoization(
        () => new AP214ProductStructureExtraction( model )
            .extractProductStructure( { includeSolids: false } ) )

    return this.structureRootsWithoutSolids_
  }

  /**
   * Lazily build and cache the extracted property map.
   *
   * @return {ExtractedPropertyMap} The cached per-part property map.
   */
  private properties(): ExtractedPropertyMap {

    if ( this.propertyMap_ === void 0 ) {
      const model: AP214StepModel = this.api.StepModel

      this.propertyMap_ = model.withBoundedMemoization(
          () => new AP214PropertyExtraction( model ).extractProperties() )
    }

    return this.propertyMap_
  }
}
