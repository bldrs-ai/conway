/**
 * conway#805 spike: what kinds of fields does a geometry run decode?
 * Histogram of a field_trace.mjs trace's decode (miss) events by field kind
 * and rank, and the top getters. Prints no entity IDs.
 *
 * Usage: node trace_stats.mjs <trace-prefix>
 */
import fs from 'node:fs'

const prefix = process.argv[ 2 ]
const meta = JSON.parse( fs.readFileSync( `${prefix}.json`, 'utf8' ) )
const raw = fs.readFileSync( `${prefix}.bin` )
const t = new Uint32Array( raw.buffer, raw.byteOffset, raw.length >>> 2 )
const KIND = [ 'select', 'number', 'string', 'boolean', 'reference', 'enum', 'binary' ]
const byKind = new Map(), byGetter = new Map()
let misses = 0, events = 0
for ( let i = 0; i < t.length; i += 3 ) {
  ++events
  if ( !( t[ i + 2 ] & 2 ) ) continue
  ++misses
  const g = meta.getters[ t[ i + 1 ] ]
  const k = g.raw ? g.name : g.derived ? 'derived' : `${KIND[ g.kind ] ?? g.kind}${g.rank ? `[rank ${g.rank}]` : ''}`
  byKind.set( k, ( byKind.get( k ) ?? 0 ) + 1 )
  const gk = `${g.owner}.${g.name}`
  byGetter.set( gk, ( byGetter.get( gk ) ?? 0 ) + 1 )
}
const pct = ( x ) => `${( 100 * x / misses ).toFixed( 1 )}%`
console.log( JSON.stringify( {
  events, misses, hitRate: ( 1 - misses / events ).toFixed( 3 ),
  byKind: [ ...byKind ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).map( ( [ k, v ] ) => [ k, v, pct( v ) ] ),
  topGetters: [ ...byGetter ].sort( ( a, b ) => b[ 1 ] - a[ 1 ] ).slice( 0, 12 ).map( ( [ k, v ] ) => [ k, v, pct( v ) ] ),
} ) )
