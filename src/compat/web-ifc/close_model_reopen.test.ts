/* eslint-disable no-magic-numbers */
// Opening a model again on an IfcAPI that has closed one (conway#768,
// conway#782).
//
// CloseModel used to free the wasm module's geometry processor, which every
// model on the IfcAPI shares. Every later open on that IfcAPI then got empty
// results from the processor-backed calls: placements read back with a zero
// translation (or wholly zero) and geometry with no vertices, while a fresh
// IfcAPI per open was correct. Each case here opens a fixture, drains it,
// closes it, and opens it again on the same IfcAPI. Both drains must deliver
// the same placed geometry, and that geometry must be real (a non-zero
// vertex count). The comparison covers the classic whole-model stream and
// the deferred pump, for IFC and for STEP.
import * as fs from 'fs'

import { beforeAll, describe, expect, test } from '@jest/globals'

import { FlatMesh, IfcAPI } from './ifc_api'

const CLASSIC = { COORDINATE_TO_ORIGIN: true, USE_FAST_BOOLS: true }
const DEFERRED = { ...CLASSIC, DEFER_GEOMETRY: true }

// index_georeferenced.ifc is far from the origin, so the recentre it gets
// from COORDINATE_TO_ORIGIN is non-zero: the case that read back as zero on a
// second open and moved its placements onto the origin (conway#537).
const FIXTURES = [
  'data/index.ifc',
  'data/block.ifc',
  'data/index_georeferenced.ifc',
  'data/as1-oc-214.stp',
]

type Drain = 'classic' | 'deferred'

/**
 * Open a fixture on `api`, drain every placed geometry, and close it.
 *
 * Each placement is keyed by its product, its exact transform and its
 * vertex count, read inside the mesh callback as a consumer would.
 *
 * @param api The IfcAPI, possibly with an earlier model already closed.
 * @param bytes The fixture.
 * @param drain Classic StreamAllMeshes, or the deferred batch pump.
 * @return {Promise<object>} The sorted placement keys, how many placements
 * had no vertices, and the coordination the open applied.
 */
async function openDrainClose(
    api: IfcAPI,
    bytes: Uint8Array,
    drain: Drain ): Promise< { keys: string[], empty: number, applied: number[] } > {

  const keys: string[] = []
  let empty = 0

  const modelID = drain === 'deferred' ?
    await api.OpenModelStreamed( bytes, DEFERRED ) :
    api.OpenModel( bytes, CLASSIC )

  expect( modelID ).toBeGreaterThanOrEqual( 0 )

  const take = ( mesh: FlatMesh ) => {

    for ( let index = 0; index < mesh.geometries.size(); ++index ) {

      const placed = mesh.geometries.get( index )
      const geometry = api.GetGeometry( modelID, placed.geometryExpressID )
      const vertices = api.GetVertexArray(
          geometry.GetVertexData(), geometry.GetVertexDataSize() )

      if ( vertices.length === 0 ) {
        ++empty
      }

      keys.push( `${mesh.expressID}:${Array.from( placed.flatTransformation ).join( ',' )}:` +
        `${vertices.length}` )
    }
  }

  if ( drain === 'deferred' ) {

    for ( ;; ) {

      const { extracted, remaining } =
        await api.ExtractGeometryBatchAsync( modelID, 8, take )

      if ( extracted === 0 && remaining === 0 ) {
        break
      }
    }
  } else {
    api.StreamAllMeshes( modelID, take )
  }

  const applied = Array.from( api.GetAppliedCoordinationMatrix( modelID ) )

  api.CloseModel( modelID )

  return { keys: keys.sort(), empty, applied }
}

describe( 'an open after CloseModel on the same IfcAPI (conway#768, conway#782)', () => {

  const bytes = new Map< string, Uint8Array >()

  beforeAll( () => {
    for ( const path of FIXTURES ) {
      bytes.set( path, new Uint8Array( fs.readFileSync( path ) ) )
    }
  } )

  for ( const path of FIXTURES ) {
    for ( const drain of [ 'classic', 'deferred' ] as Drain[] ) {

      test( `${path}, ${drain}: the second open places what the first did`, async () => {

        const api = new IfcAPI()

        await api.Init()

        const first = await openDrainClose( api, bytes.get( path )!, drain )
        const second = await openDrainClose( api, bytes.get( path )!, drain )

        // The first open is the reference: it is what a fresh IfcAPI gives,
        // so it must itself be real geometry for the comparison to mean
        // anything.
        expect( first.keys.length ).toBeGreaterThan( 0 )
        expect( first.empty ).toBe( 0 )

        expect( second.empty ).toBe( 0 )
        expect( second.keys ).toEqual( first.keys )
        expect( second.applied ).toEqual( first.applied )
      } )
    }
  }
} )
