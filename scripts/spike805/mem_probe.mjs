/**
 * conway#805 spike: where does a resident CLI-style load's memory go?
 *
 * Runs the same sequence as `ifc_command_line_main` / `ap214_command_line_main`
 * with `-g -n` (read whole file, parse, extract geometry, invalidate) and
 * samples memory at phase boundaries and, during the parse-free geometry
 * phase, every N field reads (a wrapper on StepEntityBase#guaranteeVTable,
 * which every generated getter goes through), so the sample with the highest
 * RSS is a decomposed peak rather than a single number.
 *
 * Buckets reported per sample:
 *   rss          process RSS (VmRSS)
 *   heapUsed     V8 JS heap (objects, strings, arrays, closures)
 *   arrayBuffers backing stores of ArrayBuffers (Node Buffers incl. the source)
 *   wasm         conway-geom linear memory (wasmHeapByteLength)
 *   other        rss - heapTotal - arrayBuffers - wasm (code, native, malloc
 *                slack, V8 heap reserved-but-unused shows in heapTotal)
 *
 * Usage:
 *   CONWAY=<compiled root> node --expose-gc --max-old-space-size=12000 \
 *     mem_probe.mjs <model> [--json out.json] [--sample-every 200000]
 *     [--snapshot after-parse|after-geom]   (writes a .heapsnapshot)
 *     [--sampling]                          (sampling heap profile at phases)
 *
 * CONWAY defaults to ../../compiled relative to this file (a built checkout).
 */
import fs from 'node:fs'
import path from 'node:path'
import v8 from 'node:v8'
import inspector from 'node:inspector'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname( fileURLToPath( import.meta.url ) )
const C = process.env.CONWAY ?? path.resolve( here, '../../compiled' )
const imp = ( p ) => import( pathToFileURL( path.join( C, p ) ).href )

const argv = process.argv.slice( 2 )
const flag = ( n, d ) => { const i = argv.indexOf( n ); return i >= 0 ? argv[ i + 1 ] : d }
const file = argv.find( ( a, i ) => !a.startsWith( '--' ) && !argv[ i - 1 ]?.startsWith( '--' ) )
const sampleEvery = Number( flag( '--sample-every', '200000' ) )
const snapshotAt = flag( '--snapshot', void 0 )
const wantSampling = argv.includes( '--sampling' )
const jsonOut = flag( '--json', void 0 )

const MB = 1024 * 1024
const { ConwayGeometry } = await imp( 'dependencies/conway-geom/index.js' )
const { wasmHeapByteLength } = await imp( 'src/core/wasm_heap.js' )
const ParsingBuffer = ( await imp( 'src/parsing/parsing_buffer.js' ) ).default
const StepEntityBase = ( await imp( 'src/step/step_entity_base.js' ) ).default

const geom = new ConwayGeometry()
await geom.initialize()

function vmHWM() {
  const s = fs.readFileSync( '/proc/self/status', 'utf8' )
  return Number( /VmHWM:\s+(\d+)/.exec( s )[ 1 ] ) * 1024
}

function sample( label ) {
  const m = process.memoryUsage()
  const wasm = geom.wasmModule ? wasmHeapByteLength( geom.wasmModule ) : 0
  const spaces = {}
  for ( const s of v8.getHeapSpaceStatistics() ) {
    spaces[ s.space_name ] = Math.round( s.space_used_size / MB )
  }
  const r = {
    label,
    t: Math.round( performance.now() ),
    rss: Math.round( m.rss / MB ),
    hwm: Math.round( vmHWM() / MB ),
    heapTotal: Math.round( m.heapTotal / MB ),
    heapUsed: Math.round( m.heapUsed / MB ),
    external: Math.round( m.external / MB ),
    arrayBuffers: Math.round( m.arrayBuffers / MB ),
    wasm: Math.round( wasm / MB ),
    spaces,
  }
  r.other = r.rss - r.heapTotal - r.arrayBuffers - r.wasm
  return r
}

const samples = []
let peak = null
const gcAtPhases = argv.includes( '--gc-at-phases' )
const record = ( label ) => {
  const s = sample( label )
  samples.push( s )
  if ( peak === null || s.rss > peak.rss ) peak = s
  console.error( JSON.stringify( s ) )
  if ( gcAtPhases && global.gc ) {
    global.gc()
    const l = sample( `${label}-live` )
    samples.push( l )
    console.error( JSON.stringify( l ) )
  }
  return s
}

// Periodic sampling inside the synchronous geometry phase.
let reads = 0
let tracking = false
const origGuarantee = StepEntityBase.prototype.guaranteeVTable
StepEntityBase.prototype.guaranteeVTable = function( depth ) {
  if ( tracking && ++reads % sampleEvery === 0 ) {
    const s = sample( 'geom-tick' )
    if ( s.rss > peak.rss ) peak = s
  }
  return origGuarantee.call( this, depth )
}

let session
async function post( method, params ) {
  return new Promise( ( res, rej ) => session.post( method, params, ( e, r ) => e ? rej( e ) : res( r ) ) )
}
const samplingProfiles = {}
async function takeSampling( label ) {
  if ( !wantSampling ) return
  const { profile } = await post( 'HeapProfiler.getSamplingProfile' )
  // Aggregate live sampled bytes by allocating function (top frame) and by
  // the nearest conway frame up the stack.
  const byFn = new Map()
  const byCat = new Map()
  // Category = the nearest frame (walking up from the allocation) whose file
  // names a conway subsystem; builtins (Map#set, Object.create, ...) and the
  // probe's own wrapper are skipped so they bill their caller.
  const catOf = ( url, fn ) => {
    const f = path.basename( url )
    if ( f === '' || f === 'mem_probe.mjs' ) return void 0
    if ( /ConwayGeomWasm/.test( f ) ) return 'embind/wasm handles'
    if ( f === 'step_model_base.js' ) return 'step model: descriptors/vtable'
    if ( /\.gen\.js$/.test( f ) ) return /^get /.test( fn ) ? 'generated getters: decoded fields' : 'generated: entity objects'
    if ( /step_entity_base|step_deserialization|step_string_parser|parsing_buffer|uint32_sink/.test( f ) ) return 'step decode (strings, refs, arrays)'
    if ( /scene_builder/.test( f ) ) return 'scene builder'
    if ( /geometry_extraction/.test( f ) ) return 'geometry extraction (caches, temps)'
    if ( /step_parser|columnar|index|vtable/.test( f ) ) return 'parse/index'
    return 'other: ' + f
  }
  const walk = ( node, stack ) => {
    const cf = node.callFrame
    const name = `${cf.functionName || '(anon)'} ${path.basename( cf.url )}:${cf.lineNumber + 1}`
    const st = stack.concat( [ [ cf.url, cf.functionName, name ] ] )
    const self = node.selfSize
    if ( self > 0 ) {
      let top = name
      let cat = 'unattributed'
      for ( let i = st.length - 1; i >= 0; --i ) {
        const c = catOf( st[ i ][ 0 ], st[ i ][ 1 ] )
        if ( c !== void 0 ) { cat = c; top = st[ i ][ 2 ]; break }
      }
      byFn.set( top, ( byFn.get( top ) ?? 0 ) + self )
      byCat.set( cat, ( byCat.get( cat ) ?? 0 ) + self )
    }
    for ( const c of node.children ) walk( c, st )
  }
  walk( profile.head, [] )
  samplingProfiles[ label + ':cat' ] = [ ...byCat ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] )
    .map( ( [ k, v ] ) => [ k, Math.round( v / MB ) ] )
  samplingProfiles[ label ] = [ ...byFn ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 40 )
    .map( ( [ k, v ] ) => [ k, Math.round( v / MB ) ] )
  try {
    samplingProfiles[ label + ':entities' ] = [ [ 'StepEntityBase instances', v8.queryObjects( StepEntityBase, { format: 'count' } ) ] ]
  } catch ( e ) { /* older node */ }
}

if ( wantSampling ) {
  session = new inspector.Session()
  session.connect()
  await post( 'HeapProfiler.startSampling', { samplingInterval: 65536 } )
}

const snap = ( label ) => {
  if ( snapshotAt === label ) {
    const out = `${jsonOut ?? 'probe'}.${label}.heapsnapshot`
    v8.writeHeapSnapshot( out )
    console.error( `snapshot -> ${out}` )
  }
}

record( 'start' )
const t0 = performance.now()
const source = fs.readFileSync( file )
record( 'after-read' )

const head = source.subarray( 0, 4096 ).toString( 'latin1' )
const isIfc = /FILE_SCHEMA\s*\(\s*\(\s*'IFC/i.test( head )
const bufferInput = new ParsingBuffer( source )
let model
// --columnar: build the resident model through ColumnarIndexSink (what the
// streamed/windowed opens already do) instead of parseDataToModel's object
// index, which keeps one StepIndexEntry per record alive until the end of the
// parse.
const columnar = argv.includes( '--columnar' )
const { ColumnarIndexSink } = await imp( 'src/step/parsing/columnar_index.js' )
function columnarParse( parser, input ) {
  const sink = new ColumnarIndexSink()
  parser.parseDataBlockStreamed( input, () => {}, void 0, void 0, sink )
  return sink.finalize()
}
const tp0 = performance.now()
if ( isIfc ) {
  const IfcStepParser = ( await imp( 'src/ifc/ifc_step_parser.js' ) ).default
  const parser = IfcStepParser.Instance
  const [ header ] = parser.parseHeader( bufferInput )
  if ( columnar ) {
    model = new ( ( await imp( 'src/ifc/ifc_step_model.js' ) ).default )( source, columnarParse( parser, bufferInput ) )
  } else {
    model = parser.parseDataToModelForHeader( header, bufferInput )[ 1 ]
  }
} else {
  const AP214StepParser = ( await imp( 'src/AP214E3_2010/ap214_step_parser.js' ) ).default
  const parser = AP214StepParser.Instance
  parser.parseHeader( bufferInput )
  if ( columnar ) {
    model = new ( ( await imp( 'src/AP214E3_2010/ap214_step_model.js' ) ).default )( source, columnarParse( parser, bufferInput ) )
  } else {
    model = parser.parseDataToModel( bufferInput )[ 1 ]
  }
}
const parseMs = performance.now() - tp0
model.nullOnErrors = true
// --no-memo: entities are not memoized on their descriptors during geometry.
if ( argv.includes( '--no-memo' ) ) model.elementMemoization = false
record( 'after-parse' )
await takeSampling( 'after-parse' )
snap( 'after-parse' )

tracking = true
const tg0 = performance.now()
let scene
if ( isIfc ) {
  const { IfcGeometryExtraction } = await imp( 'src/ifc/ifc_geometry_extraction.js' )
  const x = new IfcGeometryExtraction( geom, model, true, 20 )
  scene = x.extractIFCGeometryData()[ 1 ]
} else {
  const { AP214GeometryExtraction } = await imp( 'src/AP214E3_2010/ap214_geometry_extraction.js' )
  const x = new AP214GeometryExtraction( geom, model, true, 20 )
  scene = x.extractAP214GeometryData( true )[ 1 ]
}
const geomMs = performance.now() - tg0
tracking = false
record( 'after-geom' )
await takeSampling( 'after-geom' )
snap( 'after-geom' )

model.invalidate( true )
record( 'after-invalidate' )
if ( global.gc ) { global.gc(); record( 'after-invalidate-gc' ) }
await takeSampling( 'after-invalidate' )

const result = {
  // No file name in the record: private corpus models are named by shard code only.
  isIfc, bytes: source.length, parseMs: Math.round( parseMs ), geomMs: Math.round( geomMs ),
  totalMs: Math.round( performance.now() - t0 ), fieldReads: reads,
  entities: model.size, peak, hwm: Math.round( vmHWM() / MB ),
  samples, samplingProfiles,
}
void scene
console.log( JSON.stringify( { peak, hwm: result.hwm, parseMs: result.parseMs, geomMs: result.geomMs, fieldReads: reads, entities: result.entities } ) )
if ( jsonOut ) fs.writeFileSync( jsonOut, JSON.stringify( result, null, 1 ) )
