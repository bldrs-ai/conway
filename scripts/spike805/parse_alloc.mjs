/**
 * conway#805 spike: who allocates during the resident parse?
 *
 * The mem probe shows the post-parse JS heap is ~23 MB live but several
 * hundred MB used (garbage nobody has collected yet, because a resident load
 * goes straight from parse into geometry with no major GC in between). This
 * script runs only the parse under the sampling heap profiler with collected
 * objects INCLUDED, so the profile is total allocation by site, not just
 * survivors.
 *
 * Usage: CONWAY=<compiled root> node parse_alloc.mjs <model>
 */
import fs from 'node:fs'
import path from 'node:path'
import inspector from 'node:inspector'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname( fileURLToPath( import.meta.url ) )
const C = process.env.CONWAY ?? path.resolve( here, '../../compiled' )
const imp = ( p ) => import( pathToFileURL( path.join( C, p ) ).href )
const file = process.argv[ 2 ]
const MB = 1024 * 1024

const ParsingBuffer = ( await imp( 'src/parsing/parsing_buffer.js' ) ).default
const source = fs.readFileSync( file )
const isIfc = /FILE_SCHEMA\s*\(\s*\(\s*'IFC/i.test( source.subarray( 0, 4096 ).toString( 'latin1' ) )
const Parser = isIfc ?
  ( await imp( 'src/ifc/ifc_step_parser.js' ) ).default :
  ( await imp( 'src/AP214E3_2010/ap214_step_parser.js' ) ).default

const session = new inspector.Session()
session.connect()
const post = ( m, p ) => new Promise( ( res, rej ) => session.post( m, p, ( e, r ) => e ? rej( e ) : res( r ) ) )
await post( 'HeapProfiler.startSampling', {
  samplingInterval: 16384,
  includeObjectsCollectedByMajorGC: true,
  includeObjectsCollectedByMinorGC: true,
} )

const bufferInput = new ParsingBuffer( source )
const parser = Parser.Instance
const [ header ] = parser.parseHeader( bufferInput )
const before = process.memoryUsage().heapUsed
const t0 = performance.now()
const model = isIfc ?
  parser.parseDataToModelForHeader( header, bufferInput )[ 1 ] :
  parser.parseDataToModel( bufferInput )[ 1 ]
const ms = performance.now() - t0
const after = process.memoryUsage().heapUsed
const { profile } = await post( 'HeapProfiler.getSamplingProfile' )

const byStack = new Map()
const walk = ( node, stack ) => {
  const cf = node.callFrame
  const name = `${cf.functionName || '(anon)'} ${path.basename( cf.url )}:${cf.lineNumber + 1}`
  const st = stack.concat( [ name ] )
  if ( node.selfSize > 0 ) {
    const key = st.slice( -4 ).join( ' < ' )
    byStack.set( key, ( byStack.get( key ) ?? 0 ) + node.selfSize )
  }
  for ( const c of node.children ) walk( c, st )
}
walk( profile.head, [] )
const total = [ ...byStack.values() ].reduce( ( a, b ) => a + b, 0 )
console.log( JSON.stringify( { parseMs: Math.round( ms ), entities: model.size,
  heapUsedDeltaMb: Math.round( ( after - before ) / MB ), sampledAllocMb: Math.round( total / MB ) } ) )
for ( const [ k, v ] of [ ...byStack ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 25 ) ) {
  console.log( String( Math.round( v / MB ) ).padStart( 6 ), k )
}
