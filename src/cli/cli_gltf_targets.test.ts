import { describe, expect, test } from '@jest/globals'
import { indexedChunkUri, modelChunkUri } from '../core/geometry_convertor'
import { cliGltfTargets, gltfExportFlags } from './cli_gltf_targets'


/* eslint-disable no-magic-numbers -- chunk indices and counts. */

describe( 'cliGltfTargets', () => {

  test( 'defaults to one Draco GLB named after the model', () => {

    const targets = cliGltfTargets( 'dir/model', gltfExportFlags( {} ) )

    expect( targets.map( ( { format, fileUri } ) => ( { format, fileUri } ) ) )
        .toEqual( [ { format: 'glbDraco', fileUri: 'dir/model' } ] )
    expect( targets[ 0 ].chunkUri ).toBe( modelChunkUri )
  } )

  test( '--no-draco gives the plain GLB under the same name', () => {

    expect( cliGltfTargets( 'model', gltfExportFlags( { draco: false } ) ).map( ( t ) => t.format ) )
        .toEqual( [ 'glb' ] )
  } )

  test( '--gltf adds glTF after the GLB, compressed by the same flag', () => {

    expect( cliGltfTargets( 'model', gltfExportFlags( { gltf: true } ) ).map( ( t ) => t.format ) )
        .toEqual( [ 'glbDraco', 'gltfDraco' ] )
    expect( cliGltfTargets( 'model', gltfExportFlags( { gltf: true, draco: false } ) )
        .map( ( t ) => t.format ) ).toEqual( [ 'glb', 'gltf' ] )
  } )

  test( 'the removed --glb-draco / --gltf-draco fail, naming the replacement', () => {

    expect( () => gltfExportFlags( { 'glb-draco': true } ) ).toThrow( /--glb-draco was removed/ )
    expect( () => gltfExportFlags( { 'gltf-draco': false } ) ).toThrow( /--gltf-draco was removed: use --gltf/ )
  } )

  test( '--no-glb alone asks for nothing', () => {

    expect( cliGltfTargets( 'model', gltfExportFlags( { glb: false } ) ) ).toEqual( [] )
  } )
} )

describe( 'chunk uri schemes', () => {

  test( 'modelChunkUri: the model name, then _1, _2, ... unpadded', () => {

    expect( [ 0, 1, 2, 10 ].map( ( index ) => modelChunkUri( 'm', index ) ) )
        .toEqual( [ 'm', 'm_1', 'm_2', 'm_10' ] )
  } )

  test( 'indexedChunkUri: the original zero-padded index on every chunk', () => {

    expect( indexedChunkUri( 'm', 0, 1 ) ).toBe( 'm0' )
    expect( indexedChunkUri( 'm', 3, 12 ) ).toBe( 'm03' )
  } )
} )
