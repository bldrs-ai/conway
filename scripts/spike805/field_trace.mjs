/**
 * conway#805 spike: record the STEP field-access trace of a geometry run.
 *
 * Wraps every accessor on every generated entity prototype (and the raw field
 * readers on StepEntityBase that bypass the generated getters:
 * extractParseBuffer, extractIntegerArrayInto, forEachReferenceInField), runs
 * the same resident parse + geometry as the CLI, and writes:
 *
 *   <out>.bin   Uint32 triples (localID, getterId, flags) in call order
 *               flags bit0: top-level (not called from inside another getter)
 *               flags bit1: cache miss (the generated `<name>_` slot was
 *                           undefined before the call, i.e. it decoded)
 *   <out>.json  the getter table: name, field offset, kind, rank, derived
 *
 * The replay (field_replay.mjs) uses top-level events to drive the real
 * generated getters, and miss events to drive the packed decoders.
 *
 * Usage: CONWAY=<compiled root> node --max-old-space-size=12000 \
 *          field_trace.mjs <model> <out-prefix>
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname( fileURLToPath( import.meta.url ) )
const C = process.env.CONWAY ?? path.resolve( here, '../../compiled' )
const imp = ( p ) => import( pathToFileURL( path.join( C, p ) ).href )
const [ file, out ] = process.argv.slice( 2 )

const { ConwayGeometry } = await imp( 'dependencies/conway-geom/index.js' )
const ParsingBuffer = ( await imp( 'src/parsing/parsing_buffer.js' ) ).default
const StepEntityBase = ( await imp( 'src/step/step_entity_base.js' ) ).default
const geom = new ConwayGeometry()
await geom.initialize()

const source = fs.readFileSync( file )
const isIfc = /FILE_SCHEMA\s*\(\s*\(\s*'IFC/i.test( source.subarray( 0, 4096 ).toString( 'latin1' ) )
const Parser = isIfc ?
  ( await imp( 'src/ifc/ifc_step_parser.js' ) ).default :
  ( await imp( 'src/AP214E3_2010/ap214_step_parser.js' ) ).default
const parser = Parser.Instance
const bufferInput = new ParsingBuffer( source )
const [ header ] = parser.parseHeader( bufferInput )
const model = isIfc ?
  parser.parseDataToModelForHeader( header, bufferInput )[ 1 ] :
  parser.parseDataToModel( bufferInput )[ 1 ]
model.nullOnErrors = true

// ---- trace buffer
let trace = new Uint32Array( 1 << 24 )
let n = 0
const push = ( a, b, c ) => {
  if ( n + 3 > trace.length ) {
    const t = new Uint32Array( trace.length * 2 ); t.set( trace ); trace = t
  }
  trace[ n++ ] = a; trace[ n++ ] = b; trace[ n++ ] = c
}

const getters = [] // { name, owner, offset, kind, rank, derived, raw }
const getterIndex = new Map()
let depth = 0

function getterId( key, info ) {
  let id = getterIndex.get( key )
  if ( id === void 0 ) {
    id = getters.length
    getters.push( info )
    getterIndex.set( key, id )
  }
  return id
}

// Walk every schema prototype chain up to StepEntityBase.
const protos = new Set()
for ( const ctor of model.schema.constructors ) {
  if ( ctor === void 0 ) continue
  let p = ctor.prototype
  while ( p && p !== StepEntityBase.prototype ) { protos.add( p ); p = Object.getPrototypeOf( p ) }
}

const SKIP = new Set( [ 'type', 'typeInfo', 'fields', 'orderedFields', 'variants', 'expressID', 'isInline', 'buffer' ] )
let wrapped = 0
for ( const p of protos ) {
  const owner = p.constructor.name
  for ( const [ name, d ] of Object.entries( Object.getOwnPropertyDescriptors( p ) ) ) {
    if ( d.get === void 0 || SKIP.has( name ) ) continue
    const orig = d.get
    const slot = `${name}_`
    const key = `${owner}.${name}`
    let id
    Object.defineProperty( p, name, {
      configurable: true,
      enumerable: d.enumerable,
      set: d.set,
      get() {
        if ( id === void 0 ) {
          const fd = this.fields[ name ]
          id = getterId( key, {
            name, owner, offset: fd?.offset, kind: fd?.kind, rank: fd?.rank,
            derived: fd === void 0 || fd.derived === true || fd.offset === void 0,
          } )
        }
        const miss = this[ slot ] === void 0 ? 2 : 0
        push( this.localID, id, ( depth === 0 ? 1 : 0 ) | miss | ( this.multiReference_ !== void 0 ? 4 : 0 ) )
        ++depth
        try { return orig.call( this ) } finally { --depth }
      },
    } )
    ++wrapped
  }
}

// Raw readers that bypass generated getters (geometry fast paths).
for ( const m of [ 'extractParseBuffer', 'extractIntegerArrayInto', 'forEachReferenceInField' ] ) {
  const orig = StepEntityBase.prototype[ m ]
  if ( orig === void 0 ) continue
  const ids = new Map()
  StepEntityBase.prototype[ m ] = function( offset, ...rest ) {
    let id = ids.get( offset )
    if ( id === void 0 ) {
      id = getterId( `@${m}:${offset}`, { name: `@${m}`, owner: '*', offset, kind: -1, raw: true, derived: false } )
      ids.set( offset, id )
    }
    push( this.localID, id, ( depth === 0 ? 1 : 0 ) | 2 | ( this.multiReference_ !== void 0 ? 4 : 0 ) )
    ++depth
    try { return orig.call( this, offset, ...rest ) } finally { --depth }
  }
}

const t0 = performance.now()
if ( isIfc ) {
  const { IfcGeometryExtraction } = await imp( 'src/ifc/ifc_geometry_extraction.js' )
  new IfcGeometryExtraction( geom, model, true, 20 ).extractIFCGeometryData()
} else {
  const { AP214GeometryExtraction } = await imp( 'src/AP214E3_2010/ap214_geometry_extraction.js' )
  new AP214GeometryExtraction( geom, model, true, 20 ).extractAP214GeometryData( true )
}
const geomMs = performance.now() - t0

fs.writeFileSync( `${out}.bin`, Buffer.from( trace.buffer, 0, n * 4 ) )
let top = 0, miss = 0, multi = 0
for ( let i = 0; i < n; i += 3 ) {
  if ( trace[ i + 2 ] & 1 ) ++top
  if ( trace[ i + 2 ] & 2 ) ++miss
  if ( trace[ i + 2 ] & 4 ) ++multi
}
fs.writeFileSync( `${out}.json`, JSON.stringify( { isIfc, entities: model.size, geomMsTraced: Math.round( geomMs ), events: n / 3, top, miss, multi, getters } ) )
console.log( JSON.stringify( { wrapped, events: n / 3, top, miss, multi, getters: getters.length, geomMsTraced: Math.round( geomMs ) } ) )
