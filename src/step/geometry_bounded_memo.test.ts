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
import { IfcAPI } from '../compat/web-ifc/ifc_api'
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
    // The per-product path, called the way the web-ifc proxy's pumps call
    // it: prepare under the call's scope, then one product at a time by
    // local ID. Before conway#824 nothing set a budget here, so every
    // entity it touched stayed memoized until invalidate.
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

  test( 'IFC demand path through the pump: memos released, meshes unchanged, ' +
      'no budget between calls', async () => {
    // What Share runs: a deferred open, then ExtractGeometryBatch until
    // drained. Unbounded is the same pump with the release stubbed out.
    const pump = async ( stubRelease: boolean ) => {

      const stub = stubRelease ?
        jest.spyOn( StepModelBase.prototype, 'releaseMemoizedEntitiesOverBudget' )
            .mockImplementation( () => false ) : void 0

      try {

        const api = new IfcAPI()

        await api.Init()

        const modelID = await api.OpenModelStreamed(
            new Uint8Array( fs.readFileSync( 'data/index.ifc' ) ),
            { COORDINATE_TO_ORIGIN: true, USE_FAST_BOOLS: true, DEFER_GEOMETRY: true } )
        const model = ( api as any ).models.get( modelID ).model[ 0 ]
        const meshes: string[] = []
        const budgetsBetweenCalls: unknown[] = []

        for ( ;; ) {

          const { extracted, remaining } = api.ExtractGeometryBatch( modelID, 2, ( mesh ) => {
            for ( let i = 0; i < mesh.geometries.size(); ++i ) {
              const placed = mesh.geometries.get( i )
              const geometry: any = api.GetGeometry( modelID, placed.geometryExpressID )
              meshes.push( `${mesh.expressID}:${placed.geometryExpressID}:` +
                `${Array.from( placed.flatTransformation ).join( ',' )}:` +
                `${geometry.GetVertexDataSize()}/${geometry.GetIndexDataSize()}` )
              geometry.delete()
            }
          } )

          budgetsBetweenCalls.push( model.memoizationBudget )

          if ( extracted === 0 && remaining === 0 ) {
            break
          }
        }

        const memos = liveMemos( model )

        api.CloseModel( modelID )

        return { meshes, memos, budgetsBetweenCalls }

      } finally {
        stub?.mockRestore()
      }
    }

    const unbounded = await pump( true )
    const bounded = await pump( false )

    expect( bounded.meshes.length ).toBeGreaterThan( 0 )
    expect( bounded.meshes ).toEqual( unbounded.meshes )

    expect( unbounded.memos ).toBeGreaterThan( 100 )
    expect( bounded.memos ).toBeLessThan( unbounded.memos / 4 )

    // Between calls — where a consumer can stop pumping for good — the
    // model holds no budget.
    expect( bounded.budgetsBetweenCalls.length ).toBeGreaterThan( 2 )
    expect( bounded.budgetsBetweenCalls.every( ( budget ) => budget === void 0 ) ).toBe( true )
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
