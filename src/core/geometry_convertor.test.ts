import { describe, expect, test } from '@jest/globals'
import { ConwayGeometry, StdVector } from '../../dependencies/conway-geom'
import GeometryConvertor from './geometry_convertor'


/**
 * GeometryConvertor.withBufferView must free the copy that `buffers.get()`
 * hands back (bldrs-ai/conway#807).
 *
 * embind's register_vector `get` returns a COPY of the native element in a new
 * handle. The CLIs used to pass that straight to getUint8Array and drop it, so
 * each GLB chunk's full buffer stayed on the wasm heap; on D3D224 the second
 * export in one process then failed with std::bad_alloc. Measured on that
 * model, three back-to-back GLB exports went from 2876 → 3451 → 4096 MB of
 * heap (and failure) to 2876 MB flat once the handle was deleted.
 *
 * Fakes stand in for the wasm module: what is under test is the ownership
 * rule — the handle is deleted after the visit, also when the visit throws,
 * and the visit sees the view made from that same handle.
 */

interface FakeHandle {
  bytes: Uint8Array
  deleted: number
}

/**
 * A fake `buffers` vector over `contents` whose `get` records each handle it
 * hands out, and a convertor whose module views a handle's own bytes.
 *
 * @param contents The bytes of each buffer.
 * @return The fakes, and every handle `get` has returned.
 */
function fakes( contents: Uint8Array[] ) {

  const handles: FakeHandle[] = []

  const buffers = {
    get: ( index: number ) => {
      const handle = {
        bytes: contents[index].slice(),
        deleted: 0,
        delete() {
          this.deleted++
        },
      }
      handles.push( handle )
      return handle
    },
    size: () => contents.length,
  } as unknown as StdVector< StdVector< number > >

  const geometry = {
    wasmModule: {
      getUint8Array: ( handle: FakeHandle ) => handle.bytes,
    },
  } as unknown as ConwayGeometry

  return { buffers, handles, convertor: new GeometryConvertor( geometry ) }
}

describe( 'GeometryConvertor.withBufferView', () => {

  test( 'visits the view of the fetched buffer, then deletes its handle', () => {

    const { buffers, handles, convertor } =
      fakes( [ new Uint8Array( [ 1, 2, 3 ] ), new Uint8Array( [ 4, 5 ] ) ] )

    const seen = convertor.withBufferView( buffers, 1, ( bytes ) => {
      // Still alive while the visit runs.
      expect( handles[0].deleted ).toBe( 0 )
      return Array.from( bytes )
    } )

    expect( seen ).toEqual( [ 4, 5 ] )
    expect( handles ).toHaveLength( 1 )
    expect( handles[0].deleted ).toBe( 1 )
  } )

  test( 'deletes the handle when the visit throws', () => {

    const { buffers, handles, convertor } = fakes( [ new Uint8Array( [ 9 ] ) ] )

    expect( () => convertor.withBufferView( buffers, 0, () => {
      throw new Error( 'disk full' )
    } ) ).toThrow( 'disk full' )

    expect( handles[0].deleted ).toBe( 1 )
  } )
} )
