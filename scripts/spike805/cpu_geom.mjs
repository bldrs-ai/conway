/**
 * conway#805 spike: where does geometry-phase CPU go?
 *
 * Resident parse (untimed), then the V8 CPU profiler around geometry
 * extraction only. Self time is bucketed by the file that owns each frame,
 * so "STEP field access" (everything a wasm decoder could replace or
 * shrink) can be read off directly against wasm, embind glue, GC and the
 * geometry driver.
 *
 * Usage: CONWAY=<compiled> node --max-old-space-size=12000 cpu_geom.mjs <model> [--columnar]
 */
import fs from 'node:fs'
import path from 'node:path'
import inspector from 'node:inspector'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname( fileURLToPath( import.meta.url ) )
const C = process.env.CONWAY ?? path.resolve( here, '../../compiled' )
const imp = ( p ) => import( pathToFileURL( path.join( C, p ) ).href )
const file = process.argv[ 2 ]

const { ConwayGeometry } = await imp( 'dependencies/conway-geom/index.js' )
const ParsingBuffer = ( await imp( 'src/parsing/parsing_buffer.js' ) ).default
const geom = new ConwayGeometry()
await geom.initialize()
const source = fs.readFileSync( file )
const isIfc = /FILE_SCHEMA\s*\(\s*\(\s*'IFC/i.test( source.subarray( 0, 4096 ).toString( 'latin1' ) )
const Parser = isIfc ?
  ( await imp( 'src/ifc/ifc_step_parser.js' ) ).default :
  ( await imp( 'src/AP214E3_2010/ap214_step_parser.js' ) ).default
const parser = Parser.Instance
const input = new ParsingBuffer( source )
const [ header ] = parser.parseHeader( input )
const model = isIfc ? parser.parseDataToModelForHeader( header, input )[ 1 ] : parser.parseDataToModel( input )[ 1 ]
model.nullOnErrors = true

const session = new inspector.Session()
session.connect()
const post = ( m, p ) => new Promise( ( res, rej ) => session.post( m, p, ( e, r ) => e ? rej( e ) : res( r ) ) )
await post( 'Profiler.enable' )
await post( 'Profiler.setSamplingInterval', { interval: 500 } )
await post( 'Profiler.start' )
const t0 = performance.now()
if ( isIfc ) {
  const { IfcGeometryExtraction } = await imp( 'src/ifc/ifc_geometry_extraction.js' )
  new IfcGeometryExtraction( geom, model, true, 20 ).extractIFCGeometryData()
} else {
  const { AP214GeometryExtraction } = await imp( 'src/AP214E3_2010/ap214_geometry_extraction.js' )
  new AP214GeometryExtraction( geom, model, true, 20 ).extractAP214GeometryData( true )
}
const geomMs = performance.now() - t0
const { profile } = await post( 'Profiler.stop' )

const cat = ( url, fn ) => {
  const f = path.basename( url )
  if ( fn === '(garbage collector)' ) return 'gc'
  if ( fn === '(program)' || fn === '(idle)' ) return 'program/idle'
  if ( url.startsWith( 'wasm://' ) || /^\$?wasm-function/.test( fn ) ) return 'wasm (conway-geom)'
  if ( /ConwayGeomWasm/.test( f ) ) return 'embind glue'
  if ( /\.gen\.js$/.test( f ) ) return 'STEP: generated getters'
  if ( /step_entity_base|step_deserialization|step_string_parser|parsing_buffer|uint32_sink|step_buffer_provider|record_field_cursor/.test( f ) ) return 'STEP: field decode'
  if ( f === 'step_model_base.js' || /step_parser|step_vtable/.test( f ) ) return 'STEP: model/descriptors/vtable'
  if ( /geometry_extraction/.test( f ) ) return 'geometry driver'
  if ( /scene_builder|model_geometry|material_cache|conway_geometry|native_/.test( f ) ) return 'scene/geometry glue'
  if ( f === '' ) return 'builtins (unattributed)'
  return 'other'
}
const byId = new Map( profile.nodes.map( ( n ) => [ n.id, n ] ) )
const parent = new Map()
for ( const n of profile.nodes ) for ( const c of n.children ?? [] ) parent.set( c, n.id )
const selfCount = new Map()
for ( const s of profile.samples ) selfCount.set( s, ( selfCount.get( s ) ?? 0 ) + 1 )
const buckets = new Map()
const fns = new Map()
let total = 0
for ( const [ id, count ] of selfCount ) {
  let n = byId.get( id )
  // Builtins (empty url) bill the nearest caller with a url.
  let c = cat( n.callFrame.url, n.callFrame.functionName )
  const own = `${n.callFrame.functionName || '(anon)'} ${path.basename( n.callFrame.url )}`
  if ( c === 'builtins (unattributed)' ) {
    let p = parent.get( id )
    while ( p !== void 0 ) {
      const pn = byId.get( p )
      if ( pn.callFrame.url !== '' ) { c = cat( pn.callFrame.url, pn.callFrame.functionName ); break }
      p = parent.get( p )
    }
  }
  buckets.set( c, ( buckets.get( c ) ?? 0 ) + count )
  fns.set( own, ( fns.get( own ) ?? 0 ) + count )
  total += count
}
const pct = ( x ) => Math.round( 1000 * x / total ) / 10
console.log( JSON.stringify( {
  geomMs: Math.round( geomMs ), samples: total,
  buckets: Object.fromEntries( [ ...buckets ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).map( ( [ k, v ] ) => [ k, pct( v ) ] ) ),
  top: [ ...fns ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 25 ).map( ( [ k, v ] ) => [ k, pct( v ) ] ),
} ) )
