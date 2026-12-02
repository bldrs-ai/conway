/**
 * conway#805 spike: one arm per process, so each arm's memory is its own.
 *
 * Index arms (tokenize + index the DATA section):
 *   index-ts          parseDataToModel (today's resident path: object index,
 *                     then columns)
 *   index-ts-col      the same parser into ColumnarIndexSink (today's
 *                     streamed path)
 *   index-js          typed-array JS scanner (step_scan_js.mjs)
 *   index-wasm        wasm scanner (native/step_scan.cpp); the source copy
 *                     into the wasm heap is timed and reported separately
 *
 * Field-replay arms (replay a geometry run's field-access trace, from
 * field_trace.mjs, against a fresh index):
 *   replay-ts         the real generated getters, top-level events, memo on
 *                     (production)
 *   replay-ts-nomemo  same, model.elementMemoization = false
 *   replay-nav        entity lookup only (getElementByLocalID per top-level
 *                     event, no getter): the entity-layer floor that stays in
 *                     TS whatever the decoder is
 *   replay-js         packed JS decoder over the trace's decode (miss) events
 *   replay-wasm       packed wasm decoder, one JS->wasm call per event
 *   replay-wasm-batch packed wasm decoder, whole trace in one call
 *
 * Usage: CONWAY=<compiled> node --expose-gc --max-old-space-size=12000 \
 *          bench805.mjs <model> <arm> [--trace prefix] [--verify] [--reps 3]
 * Prints one JSON line.
 */
import fs from 'node:fs'
import path from 'node:path'
import v8 from 'node:v8'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { StepScanJs } from './step_scan_js.mjs'

const here = path.dirname( fileURLToPath( import.meta.url ) )
const C = process.env.CONWAY ?? path.resolve( here, '../../compiled' )
const imp = ( p ) => import( pathToFileURL( path.join( C, p ) ).href )
const argv = process.argv.slice( 2 )
const [ file, arm ] = argv
const flag = ( n, d ) => { const i = argv.indexOf( n ); return i >= 0 ? argv[ i + 1 ] : d }
const tracePrefix = flag( '--trace', void 0 )
const verify = argv.includes( '--verify' )
const reps = Number( flag( '--reps', '1' ) )
const MB = 1024 * 1024

const hwm = () => Number( /VmHWM:\s+(\d+)/.exec( fs.readFileSync( '/proc/self/status', 'utf8' ) )[ 1 ] ) / 1024
const mem = () => {
  const m = process.memoryUsage()
  return { rss: Math.round( m.rss / MB ), heapUsed: Math.round( m.heapUsed / MB ), ab: Math.round( m.arrayBuffers / MB ) }
}
const liveHeap = () => { global.gc?.(); return Math.round( process.memoryUsage().heapUsed / MB ) }

const source = fs.readFileSync( file )
const head = source.subarray( 0, 8192 ).toString( 'latin1' )
const isIfc = /FILE_SCHEMA\s*\(\s*\(\s*'IFC/i.test( head )
const dataStart = source.indexOf( 'DATA;' ) + 5
const out = { arm, isIfc, bytes: source.length }
const base = { heap: liveHeap(), ab: mem().ab, rss: mem().rss }

const ParsingBuffer = ( await imp( 'src/parsing/parsing_buffer.js' ) ).default
const Parser = isIfc ?
  ( await imp( 'src/ifc/ifc_step_parser.js' ) ).default :
  ( await imp( 'src/AP214E3_2010/ap214_step_parser.js' ) ).default
const ModelClass = isIfc ?
  ( await imp( 'src/ifc/ifc_step_model.js' ) ).default :
  ( await imp( 'src/AP214E3_2010/ap214_step_model.js' ) ).default
const Types = isIfc ?
  ( await imp( 'src/ifc/ifc4_gen/entity_types_ifc.gen.js' ) ).default :
  ( await imp( 'src/AP214E3_2010/AP214E3_2010_gen/entity_types_ap214.gen.js' ) ).default
const { ColumnarIndexSink } = await imp( 'src/step/parsing/columnar_index.js' )

function tsParse( columnar ) {
  const parser = Parser.Instance
  const input = new ParsingBuffer( source )
  const [ header ] = parser.parseHeader( input )
  if ( columnar ) {
    const sink = new ColumnarIndexSink()
    parser.parseDataBlockStreamed( input, () => {}, void 0, void 0, sink )
    return new ModelClass( source, sink.finalize() )
  }
  return isIfc ?
    parser.parseDataToModelForHeader( header, input )[ 1 ] :
    parser.parseDataToModel( input )[ 1 ]
}

function typeNames() {
  const names = []
  for ( const [ k, v ] of Object.entries( Types ) ) {
    if ( typeof v === 'number' && v !== 0 ) names[ v ] = k
  }
  return names
}

let wasm
async function loadWasm( copySource ) {
  const factory = ( await import( pathToFileURL( path.join( here, 'native/step_scan.mjs' ) ).href ) ).default
  wasm = await factory()
  const names = typeNames()
  const blob = Buffer.from( names.map( ( n ) => n ?? '' ).join( '\n' ), 'latin1' )
  const bp = wasm._malloc( blob.length )
  wasm.HEAPU8.set( blob, bp )
  wasm._set_type_names( bp, blob.length, names.length )
  if ( copySource ) {
    const t = performance.now()
    const p = wasm._alloc_source( source.length )
    wasm.HEAPU8.set( source, p >>> 0 )
    out.copyMs = Math.round( performance.now() - t )
  }
}

function timeIt( fn ) {
  const times = []
  let r
  for ( let i = 0; i < reps; ++i ) {
    const t = performance.now()
    r = fn()
    times.push( performance.now() - t )
  }
  out.ms = Math.round( Math.min( ...times ) )
  out.msAll = times.map( Math.round )
  return r
}

// ---------------------------------------------------------------- index arms
if ( arm === 'index-ts' || arm === 'index-ts-col' ) {
  const model = timeIt( () => tsParse( arm === 'index-ts-col' ) )
  out.records = model.size
  out.peakRss = Math.round( hwm() )
  out.liveHeapAfter = liveHeap() - base.heap
  out.abAfter = mem().ab - base.ab
  globalThis.keep = model
}

if ( arm === 'index-js' ) {
  const s = new StepScanJs( source )
  s.setTypeNames( typeNames() )
  out.records = timeIt( () => s.scanIndex( dataStart, source.length >>> 6 ) )
  out.inlineTyped = s.inlineTyped
  out.indexBytesMb = Math.round( s.indexBytes / MB )
  out.peakRss = Math.round( hwm() )
  out.liveHeapAfter = liveHeap() - base.heap
  out.abAfter = mem().ab - base.ab
  if ( verify ) verifyIndex( ( i ) => [ s.express[ i ], s.type[ i ], s.address[ i ], s.length[ i ] ], out.records )
}

if ( arm === 'index-wasm' ) {
  await loadWasm( true )
  out.records = timeIt( () => wasm._scan_index( dataStart, source.length >>> 6 ) )
  out.inlineTyped = wasm._index_inline_typed()
  out.indexBytesMb = Math.round( wasm._index_bytes() / MB )
  out.wasmHeapMb = Math.round( wasm.HEAPU8.length / MB )
  out.peakRss = Math.round( hwm() )
  out.liveHeapAfter = liveHeap() - base.heap
  if ( verify ) {
    const a = new Uint32Array( wasm.HEAPU8.buffer, wasm._index_address() >>> 0, out.records )
    const l = new Uint32Array( wasm.HEAPU8.buffer, wasm._index_length() >>> 0, out.records )
    const x = new Uint32Array( wasm.HEAPU8.buffer, wasm._index_express() >>> 0, out.records )
    const t = new Uint16Array( wasm.HEAPU8.buffer, wasm._index_type() >>> 0, out.records )
    verifyIndex( ( i ) => [ x[ i ], t[ i ], a[ i ], l[ i ] ], out.records )
  }
}

function verifyIndex( row, count ) {
  const model = tsParse( true )
  let exprBad = 0, typeBad = 0, typeChecked = 0, unknownType = 0
  for ( let i = 0; i < count; ++i ) {
    const [ x, t ] = row( i )
    if ( model.getExpressIDByLocalID( i ) !== x ) ++exprBad
    const tt = model.typeIDOf( i )
    if ( t === 0xFFFF ) ++unknownType
    else { ++typeChecked; if ( tt !== t && !( t === 0 && tt === 0 ) ) ++typeBad }
  }
  out.verify = { tsTopLevelApprox: model.size, exprBad, typeBad, typeChecked, unknownType }
}

// Top-level record count, from a scan (cheap) — cached beside the trace.
function execTopLevel() {
  const cache = `${tracePrefix}.toplevel`
  if ( fs.existsSync( cache ) ) return fs.readFileSync( cache, 'utf8' )
  const s = new StepScanJs( source )
  s.setTypeNames( typeNames() )
  const n = s.scanIndex( dataStart, source.length >>> 6 )
  fs.writeFileSync( cache, String( n ) )
  return String( n )
}

// --------------------------------------------------------------- replay arms
if ( arm.startsWith( 'replay' ) ) {
  const meta = JSON.parse( fs.readFileSync( `${tracePrefix}.json`, 'utf8' ) )
  const raw = fs.readFileSync( `${tracePrefix}.bin` )
  const trace = new Uint32Array( raw.buffer, raw.byteOffset, raw.length >>> 2 )
  const events = trace.length / 3
  const G = meta.getters

  // Decode events for the packed arms: misses on schema fields with a vtable
  // offset, plus raw-reader events; complex (multi-mapped) records skipped.
  // Inline elements (typed values such as IFCLENGTHMEASURE(1.)) have TS
  // local IDs past the top-level records; the packed decoders fold them into
  // their parent field's decode, so their own events are skipped.
  const topLevel = Number( execTopLevel() )
  const pairs = [], rawPairs = []
  let skippedDerived = 0, skippedMulti = 0, skippedInline = 0
  for ( let i = 0; i < trace.length; i += 3 ) {
    const g = G[ trace[ i + 1 ] ], f = trace[ i + 2 ]
    if ( !( f & 2 ) ) continue
    if ( f & 4 ) { ++skippedMulti; continue }
    if ( trace[ i ] >= topLevel ) { ++skippedInline; continue }
    if ( g.derived || g.offset === void 0 ) { ++skippedDerived; continue }
    ( g.raw ? rawPairs : pairs ).push( trace[ i ], g.offset )
  }
  // Getter events are what replay-ts times. Raw-reader events
  // (extractParseBuffer & co, the tessellation fast paths) are timed apart:
  // today they hand bytes to wasm or a Uint32Sink, so replay-ts has no
  // counterpart for them, and folding them in would bill the packed arms for
  // work the TS arm skips.
  const which = flag( '--events', 'getters' )
  const pairArr = Uint32Array.from( which === 'raw' ? rawPairs : pairs )
  out.events_ = which
  out.rawEvents = rawPairs.length / 2
  out.events = events
  out.decodeEvents = pairArr.length / 2
  out.skippedDerived = skippedDerived
  out.skippedMulti = skippedMulti
  out.skippedInline = skippedInline

  if ( arm === 'replay-ts' || arm === 'replay-ts-nomemo' || arm === 'replay-nav' ) {
    const model = tsParse( true )
    model.nullOnErrors = true
    if ( arm === 'replay-ts-nomemo' ) model.elementMemoization = false
    const before = { heap: liveHeap(), ab: mem().ab }
    const names = G.map( ( g ) => g.name )
    const raws = G.map( ( g ) => g.raw === true )
    let errors = 0, calls = 0
    const t = performance.now()
    for ( let i = 0; i < trace.length; i += 3 ) {
      if ( !( trace[ i + 2 ] & 1 ) ) continue
      const gid = trace[ i + 1 ]
      if ( raws[ gid ] ) continue // raw readers need geometry-side buffers
      const e = model.getElementByLocalID( trace[ i ] )
      if ( arm === 'replay-nav' || e === void 0 ) continue
      ++calls
      try { void e[ names[ gid ] ] } catch { ++errors }
    }
    out.ms = Math.round( performance.now() - t )
    out.calls = calls
    out.errors = errors
    out.heapUsedAfter = mem().heapUsed - before.heap // includes garbage, like the real peak
    out.liveHeapRetained = liveHeap() - before.heap
    out.abRetained = mem().ab - before.ab
    out.peakRss = Math.round( hwm() )
    globalThis.keep = model
  }

  if ( arm === 'replay-js' ) {
    const s = new StepScanJs( source )
    s.setTypeNames( typeNames() )
    s.scanIndex( dataStart, source.length >>> 6 )
    const before = { heap: liveHeap(), ab: mem().ab }
    let sum = 0
    timeIt( () => {
      sum = 0
      for ( let i = 0; i < pairArr.length; i += 2 ) {
        const r = s.decodeField( pairArr[ i ], pairArr[ i + 1 ] )
        if ( r < 0 ) continue
        for ( let k = 0; k < s.f64Count; ++k ) sum += s.f64[ k ]
        sum += s.u32Count
      }
    } )
    out.checksum = sum
    out.heapUsedAfter = mem().heapUsed - before.heap
    out.liveHeapRetained = liveHeap() - before.heap
    out.peakRss = Math.round( hwm() )
    if ( verify ) await verifyDecode( ( l, f ) => { const r = s.decodeField( l, f ); return [ r, s.f64.subarray( 0, s.f64Count ), s.u32.subarray( 0, s.u32Count ) ] } )
  }

  if ( arm === 'replay-wasm' || arm === 'replay-wasm-batch' ) {
    await loadWasm( true )
    wasm._scan_index( dataStart, source.length >>> 6 )
    const before = { heap: liveHeap() }
    const f64p = wasm._f64_ptr() >>> 3
    let sum = 0
    if ( arm === 'replay-wasm' ) {
      timeIt( () => {
        sum = 0
        const H = wasm.HEAPF64
        for ( let i = 0; i < pairArr.length; i += 2 ) {
          const r = wasm._decode_field( pairArr[ i ], pairArr[ i + 1 ] ) >>> 0
          if ( r === 0xFFFFFFFF ) continue
          for ( let k = 0; k < r; ++k ) sum += H[ f64p + k ]
          sum += wasm._u32_count()
        }
      } )
    } else {
      const ep = wasm._malloc( pairArr.byteLength )
      wasm.HEAPU32.set( pairArr, ep >>> 2 )
      timeIt( () => { sum = wasm._replay( ep, pairArr.length / 2 ) } )
    }
    out.checksum = sum
    out.wasmHeapMb = Math.round( wasm.HEAPU8.length / MB )
    out.liveHeapRetained = liveHeap() - before.heap
    out.peakRss = Math.round( hwm() )
    if ( verify ) {
      const u32p = wasm._u32_ptr() >>> 2
      await verifyDecode( ( l, f ) => {
        const r = wasm._decode_field( l, f ) >>> 0
        return [ r === 0xFFFFFFFF ? -1 : r, wasm.HEAPF64.subarray( f64p, f64p + r ),
          wasm.HEAPU32.subarray( u32p, u32p + wasm._u32_count() ) ]
      } )
    }
  }

  // Verify the packed decoder against the generated getter on every decode
  // event of a NUMBER field (scalar or list, any rank) and every
  // STEP_REFERENCE field: numbers must be bit-equal, references must name
  // the same express IDs.
  // Local debugging only (never on private models): print a record's text.
  function debugRecord( localID ) {
    const s = new StepScanJs( source ); s.setTypeNames( typeNames() ); s.scanIndex( dataStart, 1024 )
    const a = s.address[ localID ]
    console.error( JSON.stringify( source.subarray( a, a + Math.min( s.length[ localID ], 200 ) ).toString( 'latin1' ) ) )
  }
  async function verifyDecode( decode ) {
    const model = tsParse( true )
    model.nullOnErrors = true
    const v = { numFields: 0, numValues: 0, numBad: 0, refFields: 0, refBad: 0, skipped: 0 }
    const flat = ( x, acc ) => { if ( Array.isArray( x ) ) for ( const y of x ) flat( y, acc ); else acc.push( x ); return acc }
    const seen = new Set()
    for ( let i = 0; i < trace.length; i += 3 ) {
      const g = G[ trace[ i + 1 ] ], fl = trace[ i + 2 ]
      if ( !( fl & 2 ) || ( fl & 4 ) || g.derived || g.raw || trace[ i ] >= topLevel ) continue
      if ( g.kind !== 1 && g.kind !== 4 ) continue
      const key = trace[ i ] * 4096 + g.offset
      if ( seen.has( key ) ) continue
      seen.add( key )
      const e = model.getElementByLocalID( trace[ i ] )
      let tsv
      try { tsv = e[ g.name ] } catch { ++v.skipped; continue }
      const [ r, f64, u32 ] = decode( trace[ i ], g.offset )
      if ( r < 0 ) { ++v.skipped; continue }
      if ( g.kind === 1 ) {
        const want = tsv === null || tsv === void 0 ? [] : flat( tsv, [] )
        ++v.numFields
        v.numValues += want.length
        if ( want.length !== f64.length ) {
          ++v.numBad
          if ( v.numBad < 5 ) console.error( 'num length mismatch', g.owner, g.name, want.length, f64.length, JSON.stringify( tsv ).slice( 0, 120 ) )
          if ( process.env.SPIKE_DEBUG_TEXT ) debugRecord( trace[ i ] )
          continue
        }
        for ( let k = 0; k < want.length; ++k ) {
          if ( !Object.is( want[ k ], f64[ k ] ) ) { ++v.numBad; if ( v.numBad < 5 ) console.error( 'num mismatch', g.owner, g.name, want[ k ], f64[ k ] ); break }
        }
      } else {
        const want = tsv === null || tsv === void 0 ? [] : flat( tsv, [] ).map( ( x ) => x?.expressID )
        ++v.refFields
        // Inline (non-#) references have no express ID; skip those fields.
        if ( want.some( ( x ) => x === void 0 ) ) { ++v.skipped; continue }
        if ( want.length !== u32.length || want.some( ( x, k ) => x !== u32[ k ] ) ) {
          ++v.refBad
          if ( v.refBad < 5 ) console.error( 'ref mismatch', g.owner, g.name, want.slice( 0, 4 ), Array.from( u32.slice( 0, 4 ) ) )
        }
      }
    }
    out.verify = v
  }
}

out.heapSpaces = Object.fromEntries( v8.getHeapSpaceStatistics()
  .filter( ( s ) => s.space_used_size > 4 * MB ).map( ( s ) => [ s.space_name, Math.round( s.space_used_size / MB ) ] ) )
console.log( JSON.stringify( out ) )
