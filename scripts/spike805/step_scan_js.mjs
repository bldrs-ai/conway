/**
 * conway#805 spike: the typed-array JS arm. Same algorithm as
 * native/step_scan.cpp, line for line where it matters, over the source
 * Uint8Array with no per-record or per-field JS objects: columns are typed
 * arrays, field offsets go to one reused Uint32Array, decoded numbers and
 * references to reused Float64Array/Uint32Array scratch.
 *
 * Its point is to separate "no per-field JS garbage" from "it runs in wasm":
 * if this arm gets most of the wasm arm's gain, the gain is the data layout,
 * not the language.
 */

const SCRATCH = 1 << 20
const MAX_FIELDS = 4096
const MAX_SAFE_FACTOR_INT = Math.trunc( Number.MAX_SAFE_INTEGER / 10 )

const radix = new Float64Array( 64 )
{
  let m = 1
  for ( let i = 0; i < 64; ++i ) { radix[ i ] = m; m *= 10 }
}

const CH = ( c ) => c.charCodeAt( 0 )
const HASH = CH( '#' ), EQ = CH( '=' ), LP = CH( '(' ), RP = CH( ')' ), COMMA = CH( ',' )
const SEMI = CH( ';' ), QUOTE = CH( '\'' ), DOT = CH( '.' ), SLASH = CH( '/' ), STAR = CH( '*' )
const DQ = CH( '"' ), DOLLAR = CH( '$' ), MINUS = CH( '-' ), PLUS = CH( '+' ), E = CH( 'E' ), e = CH( 'e' )

export class StepScanJs {
  constructor( src ) {
    this.src = src
    this.n = src.length
    this.fields = new Uint32Array( MAX_FIELDS )
    this.fieldCount = 0
    this.recordEnd = 0
    this.f64 = new Float64Array( SCRATCH )
    this.u32 = new Uint32Array( SCRATCH )
    this.f64Count = 0
    this.u32Count = 0
    this.strCount = 0
    this.inlineTyped = 0
    this.cursor = 0
  }

  setTypeNames( names ) {
    // names[i] = keyword for type ID i (or undefined). Open addressing, FNV-1a.
    let cap = 1
    while ( cap < names.length * 2 ) cap <<= 1
    this.mask = cap - 1
    this.slotHash = new Uint32Array( cap )
    this.slotLen = new Uint16Array( cap )
    this.slotId = new Uint16Array( cap )
    this.slotOff = new Uint32Array( cap )
    const bytes = []
    names.forEach( ( name, id ) => {
      if ( !name ) return
      const off = bytes.length
      for ( let i = 0; i < name.length; ++i ) bytes.push( name.charCodeAt( i ) )
      const h = this.fnv( bytes, off, name.length )
      let j = h & this.mask
      while ( this.slotLen[ j ] !== 0 ) j = ( j + 1 ) & this.mask
      this.slotHash[ j ] = h; this.slotLen[ j ] = name.length; this.slotId[ j ] = id; this.slotOff[ j ] = off
    } )
    this.names = Uint8Array.from( bytes )
  }

  fnv( a, p, n ) {
    let h = 2166136261
    for ( let i = 0; i < n; ++i ) { h ^= a[ p + i ]; h = Math.imul( h, 16777619 ) >>> 0 }
    return h >>> 0
  }

  lookupType( p, n ) {
    const src = this.src
    const h = this.fnv( src, p, n )
    for ( let i = h & this.mask; ; i = ( i + 1 ) & this.mask ) {
      const len = this.slotLen[ i ]
      if ( len === 0 ) return 0xFFFF
      if ( this.slotHash[ i ] === h && len === n ) {
        const off = this.slotOff[ i ]
        let k = 0
        while ( k < n && this.names[ off + k ] === src[ p + k ] ) ++k
        if ( k === n ) return this.slotId[ i ]
      }
    }
  }

  skipComment( p ) {
    const src = this.src, n = this.n
    p += 2
    while ( p + 1 < n && !( src[ p ] === STAR && src[ p + 1 ] === SLASH ) ) ++p
    return p + 2
  }

  skipWs( p ) {
    const src = this.src, n = this.n
    for ( ;; ) {
      let c
      while ( p < n && ( ( c = src[ p ] ) === 32 || c === 10 || c === 13 || c === 9 ) ) ++p
      if ( p + 1 < n && src[ p ] === SLASH && src[ p + 1 ] === STAR ) { p = this.skipComment( p ); continue }
      return p
    }
  }

  skipString( p ) {
    const src = this.src
    ++p
    for ( ;; ) {
      const q = src.indexOf( QUOTE, p )
      if ( q < 0 ) return this.n
      p = q + 1
      if ( p < this.n && src[ p ] === QUOTE ) { ++p; continue }
      return p
    }
  }

  walkBody( p, fields ) {
    const src = this.src, n = this.n
    let depth = 1
    if ( fields ) { this.fieldCount = 0; this.fields[ this.fieldCount++ ] = this.skipWs( p ) }
    while ( p < n ) {
      const c = src[ p ]
      if ( c === QUOTE ) { p = this.skipString( p ); continue }
      if ( c === LP ) { ++depth; ++p; continue }
      if ( c === RP ) { ++p; if ( --depth === 0 ) return p; continue }
      if ( c === COMMA ) {
        ++p
        if ( fields && depth === 1 && this.fieldCount < MAX_FIELDS ) this.fields[ this.fieldCount++ ] = this.skipWs( p )
        continue
      }
      if ( c === SLASH ) { if ( p + 1 < n && src[ p + 1 ] === STAR ) { p = this.skipComment( p ); continue } ++p; continue }
      if ( c === DQ ) { const q = src.indexOf( DQ, p + 1 ); p = q < 0 ? n : q + 1; continue }
      if ( !fields && c >= 65 && c <= 90 ) {
        while ( p < n ) { const d = src[ p ]; if ( ( d >= 65 && d <= 90 ) || ( d >= 97 && d <= 122 ) || ( d >= 48 && d <= 57 ) || d === 95 ) ++p; else break }
        if ( p < n && src[ p ] === LP ) ++this.inlineTyped
        continue
      }
      if ( c === DOT ) { const q = src.indexOf( DOT, p + 1 ); p = q < 0 ? n : q + 1; continue }
      if ( ( c >= 48 && c <= 57 ) || c === MINUS || c === PLUS ) {
        ++p
        while ( p < n ) { const d = src[ p ]; if ( ( d >= 48 && d <= 57 ) || d === DOT || d === E || d === e || d === MINUS || d === PLUS ) ++p; else break }
        continue
      }
      ++p
    }
    return p
  }

  readUnsigned( p ) {
    const src = this.src
    let v = 0, d
    while ( p < this.n && ( d = src[ p ] - 48 ) >= 0 && d <= 9 ) { v = v * 10 + d; ++p }
    this.cursor = p
    return v
  }

  /** Index the DATA section starting at `start`. */
  scanIndex( start, reserve ) {
    const src = this.src
    let cap = Math.max( reserve, 1024 )
    let address = new Uint32Array( cap ), length = new Uint32Array( cap )
    let express = new Uint32Array( cap ), type = new Uint16Array( cap )
    let count = 0, maxID = 0
    this.inlineTyped = 0
    let p = start
    for ( ;; ) {
      p = this.skipWs( p )
      if ( p >= this.n || src[ p ] !== HASH ) break
      const recordStart = p
      const id = this.readUnsigned( p + 1 ); p = this.skipWs( this.cursor )
      if ( src[ p ] !== EQ ) return -1
      p = this.skipWs( p + 1 )
      let t = 0
      if ( src[ p ] === LP ) {
        p = this.walkBody( p + 1, false )
      } else {
        const s = p
        while ( p < this.n ) { const d = src[ p ]; if ( ( d >= 65 && d <= 90 ) || ( d >= 97 && d <= 122 ) || ( d >= 48 && d <= 57 ) || d === 95 ) ++p; else break }
        t = this.lookupType( s, p - s )
        p = this.skipWs( p )
        if ( src[ p ] !== LP ) return -1
        p = this.walkBody( p + 1, false )
      }
      p = this.skipWs( p )
      if ( src[ p ] !== SEMI ) return -1
      ++p
      if ( count === cap ) {
        cap *= 2
        const grow = ( a, T ) => { const b = new T( cap ); b.set( a ); return b }
        address = grow( address, Uint32Array ); length = grow( length, Uint32Array )
        express = grow( express, Uint32Array ); type = grow( type, Uint16Array )
      }
      address[ count ] = recordStart; length[ count ] = p - recordStart
      express[ count ] = id; type[ count ] = t
      if ( id > maxID ) maxID = id
      ++count
    }
    const expressToLocal = new Uint32Array( maxID + 1 ).fill( 0xFFFFFFFF )
    for ( let i = 0; i < count; ++i ) expressToLocal[ express[ i ] ] = i
    this.address = address.subarray( 0, count ); this.length = length.subarray( 0, count )
    this.express = express.subarray( 0, count ); this.type = type.subarray( 0, count )
    this.expressToLocal = expressToLocal
    this.indexBytes = cap * 14 + expressToLocal.byteLength
    return count
  }

  recordFields( localID ) {
    const src = this.src
    let p = this.address[ localID ] + 1
    while ( src[ p ] !== EQ ) ++p
    p = this.skipWs( p + 1 )
    if ( src[ p ] === LP ) return 0
    while ( src[ p ] !== LP ) ++p
    this.recordEnd = this.walkBody( p + 1, true )
    return this.fieldCount
  }

  // --- ParsingBuffer#readReal, ported exactly (see step_scan.cpp) --------
  readInteger( c, end ) {
    const src = this.src
    if ( c >= end ) return void 0
    let first = src[ c ] - 48
    let sign = 1
    if ( src[ c ] === MINUS || src[ c ] === PLUS ) {
      if ( src[ c ] === MINUS ) sign = -1
      ++c
      if ( c >= end ) return void 0
      first = src[ c ] - 48
    }
    if ( first < 0 || first > 9 ) return void 0
    let base = first
    ++c
    while ( c < end ) {
      const d = src[ c ] - 48
      if ( d < 0 || d > 9 ) { this.cursor = c; return base * sign }
      base *= 10
      base += d
      ++c
    }
    this.cursor = c
    return base * sign
  }

  readReal( cursor, end ) {
    const src = this.src
    if ( cursor >= end ) return void 0
    const primarySign = src[ cursor ] === MINUS ? -1 : 1
    let primary = this.readInteger( cursor, end )
    if ( primary === void 0 ) return void 0
    const thisCursor = this.cursor
    cursor = thisCursor
    if ( end - cursor < 2 ) return primary
    let decimals = 0
    let absPrimary = Math.abs( primary )
    if ( src[ cursor ] === DOT ) {
      ++cursor
      const firstRead = src[ cursor ]
      if ( firstRead !== e && firstRead !== E ) {
        const firstChar = firstRead - 48
        if ( firstChar < 0 || firstChar > 9 ) { this.cursor = cursor; return primary }
        absPrimary = ( 10 * absPrimary ) + firstChar
        ++cursor
        while ( cursor < end ) {
          const d = src[ cursor ] - 48
          if ( d < 0 || d > 9 ) break
          if ( absPrimary >= MAX_SAFE_FACTOR_INT ) break
          absPrimary *= 10
          absPrimary += d
          ++cursor
        }
        decimals -= ( cursor - thisCursor ) - 1
        while ( cursor < end ) {
          const d = src[ cursor ] - 48
          if ( d < 0 || d > 9 ) break
          ++cursor
        }
      }
    }
    if ( absPrimary === 0 ) { this.cursor = cursor; return absPrimary }
    if ( end - cursor > 1 ) {
      const rc = src[ cursor ]
      if ( rc === e || rc === E ) {
        const exponent = this.readInteger( cursor + 1, end )
        if ( exponent !== void 0 ) { cursor = this.cursor; decimals += exponent }
      }
    }
    primary = primarySign * absPrimary
    this.cursor = cursor
    if ( decimals === 0 || primary === 0 ) return primary
    while ( decimals < 0 ) { const k = Math.min( -decimals, 63 ); decimals += k; primary /= radix[ k ] }
    while ( decimals > 0 ) { const k = Math.min( decimals, 63 ); decimals -= k; primary *= radix[ k ] }
    return primary
  }

  decodeValue( p, end ) {
    const src = this.src
    p = this.skipWs( p )
    const c = src[ p ]
    if ( c === HASH ) {
      const id = this.readUnsigned( p + 1 )
      if ( this.u32Count < SCRATCH ) this.u32[ this.u32Count++ ] = id
      return this.cursor
    }
    if ( c === LP ) {
      p = this.skipWs( p + 1 )
      if ( src[ p ] === RP ) return p + 1
      for ( ;; ) {
        p = this.skipWs( this.decodeValue( p, end ) )
        if ( src[ p ] === COMMA ) { ++p; continue }
        return p + 1
      }
    }
    if ( c === QUOTE ) { ++this.strCount; return this.skipString( p ) }
    if ( c === DOT ) { ++this.strCount; const q = src.indexOf( DOT, p + 1 ); return q < 0 ? this.n : q + 1 }
    if ( c === DOLLAR || c === STAR ) return p + 1
    if ( ( c >= 48 && c <= 57 ) || c === MINUS || c === PLUS ) {
      this.cursor = p
      const v = this.readReal( p, end )
      if ( v !== void 0 && this.f64Count < SCRATCH ) this.f64[ this.f64Count++ ] = v
      // readReal can stop short of the token (a zero mantissa returns before
      // its exponent: `0.000E+00`); the generated getters skipValue() past
      // the whole token, and so do we.
      p = this.cursor
      while ( p < this.n ) { const d = src[ p ]; if ( ( d >= 48 && d <= 57 ) || d === DOT || d === E || d === e || d === MINUS || d === PLUS ) ++p; else break }
      return p
    }
    if ( c >= 65 && c <= 90 ) {
      while ( p < this.n ) { const d = src[ p ]; if ( ( d >= 65 && d <= 90 ) || ( d >= 48 && d <= 57 ) || d === 95 ) ++p; else break }
      p = this.skipWs( p )
      if ( src[ p ] === LP ) return this.skipWs( this.decodeValue( p + 1, end ) ) + 1
      return p
    }
    return p + 1
  }

  decodeField( localID, field ) {
    this.f64Count = 0; this.u32Count = 0; this.strCount = 0
    if ( localID >= this.address.length ) return -1
    const count = this.recordFields( localID )
    if ( field >= count ) return -1
    const p = this.fields[ field ]
    const end = this.src[ p ] === LP ? this.n :
      ( field + 1 < count ? this.fields[ field + 1 ] - 1 : this.recordEnd - 1 )
    this.decodeValue( p, end )
    return this.f64Count
  }
}
