/* eslint-disable no-magic-numbers, @typescript-eslint/no-explicit-any */
// conway#821: geometry extraction memoizes within a unit (an IFC product, an
// AP214 demand unit) and releases those memos at the next unit boundary,
// instead of keeping every entity the walk touched until `invalidate`.
//
// For each format this pins:
//   - the walk actually releases: far fewer live memos at the end than a
//     walk whose release is stubbed out (the behaviour before #821);
//   - the scene is the same as that unbounded walk's — node for node,
//     transform for transform — which is the in-suite stand-in for the
//     regression digests;
//   - the budget is restored afterwards, as the memoization flag is.
import fs from 'fs'

import { afterEach, beforeAll, describe, expect, jest, test } from '@jest/globals'

import { ConwayGeometry } from '../../dependencies/conway-geom'
import ParsingBuffer from '../parsing/parsing_buffer'
import { IfcGeometryExtraction } from '../ifc/ifc_geometry_extraction'
import IfcStepParser from '../ifc/ifc_step_parser'
import { AP214GeometryExtraction } from '../AP214E3_2010/ap214_geometry_extraction'
import AP214StepParser from '../AP214E3_2010/ap214_step_parser'
import StepModelBase from './step_model_base'
import { IfcProduct } from '../ifc/ifc4_gen'
import { FlatMesh, IfcAPI } from '../compat/web-ifc/ifc_api'
import { InMemoryStepByteStore } from './step_buffer_provider'
import { canonicalMaterialToString } from '../core/canonical_material'


const WASM_INIT_TIMEOUT_MS = 60_000

const conwayGeometry = new ConwayGeometry()

beforeAll( async () => {
  expect( await conwayGeometry.initialize() ).toBe( true )
}, WASM_INIT_TIMEOUT_MS )

afterEach( () => {
  jest.restoreAllMocks()
} )


/**
 * Parse a fixture resident.
 *
 * @param path The fixture.
 * @param parser The parser for its schema.
 * @return {any} The model.
 */
function open( path: string, parser: any ): any {
  const input = new ParsingBuffer( new Uint8Array( fs.readFileSync( path ) ) )
  parser.parseHeader( input )
  const model = parser.parseDataToModel( input )[ 1 ]

  expect( model ).toBeDefined()

  return model
}

/**
 * How many cached descriptors hold an entity memo.
 *
 * @param model The model.
 * @return {number} The count.
 */
function liveMemos( model: any ): number {
  let count = 0

  for ( const descriptor of model.descriptorCache_ ) {
    if ( descriptor?.entity !== void 0 ) {
      ++count
    }
  }

  return count
}

/**
 * A comparable signature of a scene: per walked geometry node, its
 * transform, the element it belongs to, the mesh's local ID, vertex and
 * triangle counts, and its material.
 *
 * @param scene The scene builder.
 * @return {string[]} One entry per node.
 */
function sceneSignature( scene: any ): string[] {
  const out: string[] = []

  for ( const [ transform, , mesh, material, entity ] of scene.walk( true ) ) {
    out.push( JSON.stringify( [
      transform !== void 0 ? Array.from( transform as number[] ) : null,
      entity?.expressID ?? null,
      mesh?.localID ?? null,
      mesh?.geometry?.getVertexCount() ?? null,
      mesh?.geometry?.getTriangleCount() ?? null,
      material !== void 0 ? canonicalMaterialToString( material ) : null,
    ] ) )
  }

  return out
}

/**
 * Run an extraction twice on fresh models — once as shipped, once with the
 * unit-boundary release stubbed out — and return what each left behind.
 *
 * @param openModel Opens a fresh model.
 * @param extract Runs the extraction and returns its scene.
 * @return {object} Live memos and scene signatures for both runs, and the
 * shipped run's model and release count.
 */
function boundedVersusUnbounded(
    openModel: () => any,
    extract: ( model: any ) => any ) {

  const unboundedModel = openModel()
  const stub = jest.spyOn( StepModelBase.prototype, 'releaseMemoizedEntitiesOverBudget' )
      .mockImplementation( () => false )
  const unboundedScene = extract( unboundedModel )
  stub.mockRestore()

  const model = openModel()
  const release = jest.spyOn( StepModelBase.prototype, 'releaseMemoizedEntitiesOverBudget' )
  const scene = extract( model )
  const releases = release.mock.results.filter( ( result ) => result.value === true ).length

  return {
    model,
    releases,
    bounded: { memos: liveMemos( model ), scene: sceneSignature( scene ) },
    unbounded: { memos: liveMemos( unboundedModel ), scene: sceneSignature( unboundedScene ) },
  }
}


describe( 'geometry extraction bounds entity memoization (conway#821)', () => {

  test( 'IFC: memos are released per product, scene unchanged', () => {
    const run = boundedVersusUnbounded(
        () => open( 'data/index.ifc', IfcStepParser.Instance ),
        ( model ) => {
          const [ , scene ] = new IfcGeometryExtraction( conwayGeometry, model ).extractIFCGeometryData()
          return scene
        } )

    expect( run.bounded.scene.length ).toBeGreaterThan( 0 )
    expect( run.bounded.scene ).toEqual( run.unbounded.scene )

    expect( run.releases ).toBeGreaterThan( 1 )
    expect( run.unbounded.memos ).toBeGreaterThan( 100 )
    expect( run.bounded.memos ).toBeLessThan( run.unbounded.memos / 4 )

    expect( run.model.memoizationBudget ).toBeUndefined()
    expect( run.model.elementMemoization ).toBe( true )
  } )

  test( 'IFC demand path: memos are released per product, scene unchanged', () => {
    // The per-product path by local ID: prepare under a scope, then one
    // product at a time. Before conway#824 nothing set a budget here, so
    // every entity it touched stayed memoized until invalidate. The products
    // are listed outside any scope here (model.types), unlike the pump,
    // which reads them inside its call's scope; the pump tests below cover
    // that.
    const run = boundedVersusUnbounded(
        () => open( 'data/index.ifc', IfcStepParser.Instance ),
        ( model ) => {
          const extraction = new IfcGeometryExtraction( conwayGeometry, model )

          extraction.withBoundedMemoization( () => extraction.prepareDemandExtraction() )

          for ( const product of model.types( IfcProduct ) ) {
            extraction.extractProductGeometryByLocalID( product.localID )
          }

          return extraction.scene
        } )

    expect( run.bounded.scene.length ).toBeGreaterThan( 0 )
    expect( run.bounded.scene ).toEqual( run.unbounded.scene )

    expect( run.releases ).toBeGreaterThan( 1 )
    expect( run.unbounded.memos ).toBeGreaterThan( 100 )
    expect( run.bounded.memos ).toBeLessThan( run.unbounded.memos / 4 )

    // The budget is scoped to each call, so nothing is left set after it.
    expect( run.model.memoizationBudget ).toBeUndefined()
    expect( run.model.elementMemoization ).toBe( true )
  } )

  /**
   * Pump a deferred open of data/index.ifc to the end the way Share does
   * and report what it left memoized.
   *
   * @param options How: `stubRelease` turns the release off (the unbounded
   * baseline), `async` opens over a store (OpenModelStream on an async-only
   * store, so the async pump's paging awaits sit inside its scope) and pumps
   * with ExtractGeometryBatchAsync, `treeFirst` reads the spatial tree in
   * 'names' mode before the first batch, as Share does at the index.
   * @return {Promise<object>} Streamed meshes, live memos, memoized
   * products, and the budget seen after each call.
   */
  async function pumpIndex(
      options: { stubRelease?: boolean, async?: boolean, treeFirst?: boolean } ) {

    const stub = options.stubRelease === true ?
      jest.spyOn( StepModelBase.prototype, 'releaseMemoizedEntitiesOverBudget' )
          .mockImplementation( () => false ) : void 0

    try {

      const api = new IfcAPI()

      await api.Init()

      const settings = { COORDINATE_TO_ORIGIN: true, USE_FAST_BOOLS: true, DEFER_GEOMETRY: true }
      const bytes = new Uint8Array( fs.readFileSync( 'data/index.ifc' ) )
      const modelID = options.async === true ?
        await api.OpenModelStream( new InMemoryStepByteStore( bytes ), settings ) :
        await api.OpenModelStreamed( bytes, settings )
      const model = ( api as any ).models.get( modelID ).model[ 0 ]

      // Pinning keeps the memo of an entity released three times, products
      // included, whichever scope read it; with it off, a product memoized
      // after the pump can only have been read outside every scope.
      model.memoizationPinAfterReleases = 255

      if ( options.treeFirst === true ) {
        await api.properties.getSpatialStructure( modelID, 'names' )
      }

      const meshes: string[] = []
      const budgetsBetweenCalls: unknown[] = []
      const callback = ( mesh: FlatMesh ) => {
        for ( let i = 0; i < mesh.geometries.size(); ++i ) {
          const placed = mesh.geometries.get( i )
          const geometry: any = api.GetGeometry( modelID, placed.geometryExpressID )
          meshes.push( `${mesh.expressID}:${placed.geometryExpressID}:` +
            `${Array.from( placed.flatTransformation ).join( ',' )}:` +
            `${geometry.GetVertexDataSize()}/${geometry.GetIndexDataSize()}` )
          geometry.delete()
        }
      }

      for ( ;; ) {

        const { extracted, remaining } = options.async === true ?
          await api.ExtractGeometryBatchAsync( modelID, 2, callback ) :
          api.ExtractGeometryBatch( modelID, 2, callback )

        budgetsBetweenCalls.push( model.memoizationBudget )

        if ( extracted === 0 && remaining === 0 ) {
          break
        }
      }

      let products = 0

      for ( const descriptor of model.descriptorCache_ ) {
        if ( descriptor?.entity instanceof IfcProduct ) {
          ++products
        }
      }

      const memos = liveMemos( model )

      api.CloseModel( modelID )

      return { meshes, memos, products, budgetsBetweenCalls }

    } finally {
      stub?.mockRestore()
    }
  }

  test.each( [
    [ 'ExtractGeometryBatch, resident', false ],
    [ 'ExtractGeometryBatchAsync, store-backed', true ],
  ] )( 'IFC demand path through the pump (%s): memos released, meshes unchanged, ' +
      'no budget between calls', async ( _, isAsync ) => {

    const unbounded = await pumpIndex( { stubRelease: true, async: isAsync } )
    const bounded = await pumpIndex( { async: isAsync } )

    expect( bounded.meshes.length ).toBeGreaterThan( 0 )
    expect( bounded.meshes ).toEqual( unbounded.meshes )

    expect( unbounded.memos ).toBeGreaterThan( 100 )
    expect( bounded.memos ).toBeLessThan( unbounded.memos / 4 )

    // Every product was read inside a pump call's scope (the worklist's
    // reads included), so none is left memoized.
    expect( unbounded.products ).toBeGreaterThan( 0 )
    expect( bounded.products ).toBe( 0 )

    // Between calls — where a consumer can stop pumping for good — the
    // model holds no budget.
    expect( bounded.budgetsBetweenCalls.length ).toBeGreaterThan( 2 )
    expect( bounded.budgetsBetweenCalls.every( ( budget ) => budget === void 0 ) ).toBe( true )
  } )

  test( 'IFC: the tree read at the index leaves no product memoized for the pump', async () => {
    // Share reads the 'names' tree at the index, between pump calls, where
    // no pump scope is open. A product it memoized there would stay
    // memoized, and the pump would decode its representation graph onto
    // it for the model's life.
    const run = await pumpIndex( { async: true, treeFirst: true } )

    expect( run.meshes.length ).toBeGreaterThan( 0 )
    expect( run.products ).toBe( 0 )
  } )

  test( 'overlapping scopes: the budget stays until the last one closes', () => {
    // A pump call and the index-time tree read both await, so their scopes
    // overlap without nesting: here the first opened closes first.
    const model = open( 'data/index.ifc', IfcStepParser.Instance )

    model.beginBoundedMemoization( 0 )
    model.beginBoundedMemoization( 0 )
    model.endBoundedMemoization()

    expect( model.memoizationBudget ).toBe( 0 )

    model.getElementByLocalID( 0 )
    expect( model.memoizedSinceReleaseCount ).toBeGreaterThan( 0 )

    model.endBoundedMemoization()

    expect( model.memoizationBudget ).toBeUndefined()
    expect( model.memoizedSinceReleaseCount ).toBe( 0 )

    // A budget someone else set (the whole-model walk) is theirs to restore.
    model.memoizationBudget = 7
    model.beginBoundedMemoization( 0 )
    model.endBoundedMemoization()

    expect( model.memoizationBudget ).toBe( 7 )
  } )

  test( 'IFC: a product that throws leaves no budget behind', () => {
    const model = open( 'data/index.ifc', IfcStepParser.Instance )
    const extraction = new IfcGeometryExtraction( conwayGeometry, model )

    extraction.prepareDemandExtraction()

    const product = model.types( IfcProduct )[ Symbol.iterator ]().next().value

    jest.spyOn( extraction, 'extractProductGeometry' ).mockImplementation( () => {
      expect( model.memoizationBudget ).toBe( 0 )
      throw new Error( 'product failed' )
    } )

    expect( () => extraction.extractProductGeometryByLocalID( product.localID ) )
        .toThrow( 'product failed' )

    expect( model.memoizationBudget ).toBeUndefined()
  } )

  test( 'AP214: memos are released per demand unit, scene unchanged', () => {
    const run = boundedVersusUnbounded(
        () => open( 'data/as1-oc-214.stp', AP214StepParser.Instance ),
        ( model ) => {
          const [ , scene ] =
            new AP214GeometryExtraction( conwayGeometry, model ).extractAP214GeometryData()
          return scene
        } )

    expect( run.bounded.scene.length ).toBeGreaterThan( 0 )
    expect( run.bounded.scene ).toEqual( run.unbounded.scene )

    expect( run.releases ).toBeGreaterThan( 1 )
    expect( run.unbounded.memos ).toBeGreaterThan( 100 )
    expect( run.bounded.memos ).toBeLessThan( run.unbounded.memos / 4 )

    expect( run.model.memoizationBudget ).toBeUndefined()
    expect( run.model.elementMemoization ).toBe( true )
  } )
} )
