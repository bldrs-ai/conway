// conway#805 spike: a STEP DATA-section tokenizer, record index and field
// decoder that reads straight from the source bytes.
//
// One implementation serves IFC and AP214: nothing here knows a schema. The
// only schema input is the entity-name table (set_type_names), which maps a
// record's keyword to the schema's type ID the same way the TS parser does.
//
// This is spike code, not a production design. What it does and doesn't do
// relative to today's TS parse (step_parser.ts):
//  - indexes every top-level record: address, length, express ID, type ID,
//    and an express-ID -> local-ID map, in file order (so local IDs match
//    conway's for top-level records);
//  - tokenizes every record to its end (strings with '' escapes, comments,
//    nested lists, typed values), counting inline typed values, so the index
//    pays a full token walk like the TS one does;
//  - complex (AND-combined) records get type 0, as the TS index does, but
//    their partial records aren't split out (the TS parser builds a
//    multi-mapping for them);
//  - does NOT report syntax errors with line numbers or build inline-entity
//    descriptors.
//
// Number decode reproduces ParsingBuffer#readReal exactly, including its
// truncation of the mantissa at MAX_SAFE_INTEGER/10 and its division by a
// repeated-multiplication power-of-ten table, so that results are bit-equal
// to today's TS decode (field_replay.mjs --verify checks this). It is not a
// correctly-rounded strtod, on purpose: geometry digests depend on today's
// values.

#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <vector>
#include <emscripten/emscripten.h>

namespace {

const uint8_t* g_src    = nullptr;
uint32_t       g_srcLen = 0;

std::vector< uint32_t > g_address;
std::vector< uint32_t > g_length;
std::vector< uint32_t > g_expressID;
std::vector< uint16_t > g_typeID;
std::vector< uint32_t > g_expressToLocal;
uint32_t g_inlineTyped = 0;

// Entity keyword table: open addressing over FNV-1a.
struct Slot { uint32_t hash; uint32_t nameOffset; uint16_t nameLength; uint16_t id; };
std::vector< Slot >    g_slots;
std::vector< uint8_t > g_names;
uint32_t               g_slotMask = 0;

// Field vtable scratch and decode outputs (fixed capacity, never reallocated
// during a replay so JS views over them stay valid).
const uint32_t kMaxFields = 4096;
uint32_t g_fields[ kMaxFields ];
uint32_t g_fieldCount = 0;
uint32_t g_recordEnd  = 0;

const uint32_t kScratch = 1u << 20;
double*   g_f64 = nullptr;
uint32_t* g_u32 = nullptr;
uint32_t  g_f64Count = 0;
uint32_t  g_u32Count = 0;
uint32_t  g_strCount = 0;

double g_radix[ 64 ];

inline uint32_t fnv( const uint8_t* p, uint32_t n ) {
  uint32_t h = 2166136261u;
  for ( uint32_t i = 0; i < n; ++i ) { h ^= p[ i ]; h *= 16777619u; }
  return h;
}

inline bool isWs( uint8_t c ) { return c == ' ' || c == '\n' || c == '\r' || c == '\t'; }
inline bool isDigit( uint8_t c ) { return (uint8_t)( c - '0' ) <= 9; }
inline bool isIdent( uint8_t c ) {
  return (uint8_t)( c - 'A' ) < 26 || (uint8_t)( c - 'a' ) < 26 || isDigit( c ) || c == '_';
}

inline uint32_t skipComment( uint32_t p ) {
  // at "/*"
  p += 2;
  while ( p + 1 < g_srcLen && !( g_src[ p ] == '*' && g_src[ p + 1 ] == '/' ) ) ++p;
  return p + 2;
}

inline uint32_t skipWs( uint32_t p ) {
  for ( ;; ) {
    while ( p < g_srcLen && isWs( g_src[ p ] ) ) ++p;
    if ( p + 1 < g_srcLen && g_src[ p ] == '/' && g_src[ p + 1 ] == '*' ) { p = skipComment( p ); continue; }
    return p;
  }
}

inline uint32_t skipString( uint32_t p ) {
  // at opening quote
  ++p;
  for ( ;; ) {
    const uint8_t* q = (const uint8_t*)memchr( g_src + p, '\'', g_srcLen - p );
    if ( q == nullptr ) return g_srcLen;
    p = (uint32_t)( q - g_src ) + 1;
    if ( p < g_srcLen && g_src[ p ] == '\'' ) { ++p; continue; }
    return p;
  }
}

inline uint32_t lookupType( uint32_t p, uint32_t n ) {
  if ( g_slotMask == 0 ) return 0xFFFF;
  uint32_t h = fnv( g_src + p, n );
  for ( uint32_t i = h & g_slotMask;; i = ( i + 1 ) & g_slotMask ) {
    const Slot& s = g_slots[ i ];
    if ( s.nameLength == 0 ) return 0xFFFF;
    if ( s.hash == h && s.nameLength == n && memcmp( g_names.data() + s.nameOffset, g_src + p, n ) == 0 ) {
      return s.id;
    }
  }
}

// Walk a record body from just after its opening '(' (depth 1) to just past
// the matching ')'. When `fields` is set, records each depth-1 field start.
inline uint32_t walkBody( uint32_t p, bool fields ) {
  uint32_t depth = 1;
  if ( fields ) { g_fieldCount = 0; g_fields[ g_fieldCount++ ] = skipWs( p ); }
  while ( p < g_srcLen ) {
    uint8_t c = g_src[ p ];
    switch ( c ) {
      case '\'': p = skipString( p ); continue;
      case '(':  ++depth; ++p; continue;
      case ')':
        ++p;
        if ( --depth == 0 ) return p;
        continue;
      case ',':
        ++p;
        if ( fields && depth == 1 && g_fieldCount < kMaxFields ) g_fields[ g_fieldCount++ ] = skipWs( p );
        continue;
      case '/':
        if ( p + 1 < g_srcLen && g_src[ p + 1 ] == '*' ) { p = skipComment( p ); continue; }
        ++p; continue;
      case '"': { // binary
        const uint8_t* q = (const uint8_t*)memchr( g_src + p + 1, '"', g_srcLen - p - 1 );
        p = q ? (uint32_t)( q - g_src ) + 1 : g_srcLen; continue;
      }
      default:
        if ( !fields && (uint8_t)( c - 'A' ) < 26 ) {
          // Typed value / inline entity keyword inside a record body.
          uint32_t s = p;
          while ( p < g_srcLen && isIdent( g_src[ p ] ) ) ++p;
          if ( p < g_srcLen && g_src[ p ] == '(' && s > 0 && g_src[ s - 1 ] != '.' ) ++g_inlineTyped;
          continue;
        }
        if ( c == '.' ) { // enum / logical: skip to the closing dot
          const uint8_t* q = (const uint8_t*)memchr( g_src + p + 1, '.', g_srcLen - p - 1 );
          // A real like ".5" never appears unquoted in STEP; '.' starts an enum.
          // But '.' also appears inside numbers, which we never start on here
          // because digits are consumed below.
          p = q ? (uint32_t)( q - g_src ) + 1 : g_srcLen; continue;
        }
        if ( isDigit( c ) || c == '-' || c == '+' ) {
          ++p;
          while ( p < g_srcLen ) {
            uint8_t d = g_src[ p ];
            if ( isDigit( d ) || d == '.' || d == 'E' || d == 'e' || d == '-' || d == '+' ) ++p; else break;
          }
          continue;
        }
        ++p;
    }
  }
  return p;
}

// --- ParsingBuffer#readReal, ported exactly -------------------------------

const double kMaxSafeFactorInt = 900719925474099.0; // trunc(MAX_SAFE_INTEGER / 10)

// readInteger: returns false on no match. Sets *cursor past the digits.
inline bool readInteger( uint32_t& cursor, uint32_t end, double& out ) {
  if ( cursor >= end ) return false;
  uint32_t c = cursor;
  int first = (int)g_src[ c ] - '0';
  double sign = 1;
  if ( g_src[ c ] == '-' || g_src[ c ] == '+' ) {
    if ( g_src[ c ] == '-' ) sign = -1;
    ++c;
    if ( c >= end ) return false;
    first = (int)g_src[ c ] - '0';
  }
  if ( first < 0 || first > 9 ) return false;
  double base = first;
  ++c;
  while ( c < end ) {
    int d = (int)g_src[ c ] - '0';
    if ( d < 0 || d > 9 ) { cursor = c; out = base * sign; return true; }
    base *= 10;
    base += d;
    ++c;
  }
  cursor = c;
  out = base * sign;
  return true;
}

// Returns false when the value isn't a number. Advances cursor.
inline bool readReal( uint32_t& cursorRef, uint32_t end, double& out ) {
  uint32_t cursor = cursorRef;
  if ( cursor >= end ) return false;
  double primarySign = g_src[ cursor ] == '-' ? -1 : 1;
  uint32_t thisCursor = cursor;
  double primary;
  if ( !readInteger( thisCursor, end, primary ) ) return false;
  cursor = thisCursor;
  if ( end - cursor < 2 ) { cursorRef = cursor; out = primary; return true; }
  double decimals = 0;
  double absPrimary = primary < 0 ? -primary : primary;
  if ( g_src[ cursor ] == '.' ) {
    ++cursor;
    uint8_t firstRead = g_src[ cursor ];
    if ( firstRead != 'e' && firstRead != 'E' ) {
      int firstChar = (int)firstRead - '0';
      if ( firstChar < 0 || firstChar > 9 ) { cursorRef = cursor; out = primary; return true; }
      absPrimary = ( 10 * absPrimary ) + firstChar;
      ++cursor;
      while ( cursor < end ) {
        int d = (int)g_src[ cursor ] - '0';
        if ( d < 0 || d > 9 ) break;
        if ( absPrimary >= kMaxSafeFactorInt ) break;
        absPrimary *= 10;
        absPrimary += d;
        ++cursor;
      }
      decimals -= (double)( cursor - thisCursor ) - 1;
      while ( cursor < end ) {
        int d = (int)g_src[ cursor ] - '0';
        if ( d < 0 || d > 9 ) break;
        ++cursor;
      }
    }
  }
  if ( absPrimary == 0 ) { cursorRef = cursor; out = absPrimary; return true; }
  if ( end - cursor > 1 ) {
    uint8_t rc = g_src[ cursor ];
    if ( rc == 'e' || rc == 'E' ) {
      uint32_t ec = cursor + 1;
      double exponent;
      if ( readInteger( ec, end, exponent ) ) { cursor = ec; decimals += exponent; }
    }
  }
  primary = primarySign * absPrimary;
  cursorRef = cursor;
  if ( decimals == 0 || primary == 0 ) { out = primary; return true; }
  while ( decimals < 0 ) {
    double e = -decimals < 63 ? -decimals : 63;
    decimals += e;
    primary /= g_radix[ (int)e ];
  }
  while ( decimals > 0 ) {
    double e = decimals < 63 ? decimals : 63;
    decimals -= e;
    primary *= g_radix[ (int)e ];
  }
  out = primary;
  return true;
}

inline uint32_t readUnsigned( uint32_t& p ) {
  uint32_t v = 0;
  while ( p < g_srcLen && isDigit( g_src[ p ] ) ) { v = v * 10 + ( g_src[ p ] - '0' ); ++p; }
  return v;
}

// Generic self-describing decode of one value at p into the packed outputs.
// Returns the cursor after the value.
uint32_t decodeValue( uint32_t p, uint32_t end, uint32_t depth ) {
  p = skipWs( p );
  uint8_t c = g_src[ p ];
  if ( c == '#' ) {
    ++p;
    uint32_t id = readUnsigned( p );
    if ( g_u32Count < kScratch ) g_u32[ g_u32Count++ ] = id;
    return p;
  }
  if ( c == '(' ) {
    ++p;
    p = skipWs( p );
    if ( g_src[ p ] == ')' ) return p + 1;
    for ( ;; ) {
      p = decodeValue( p, end, depth + 1 );
      p = skipWs( p );
      if ( g_src[ p ] == ',' ) { ++p; continue; }
      return p + 1; // ')'
    }
  }
  if ( c == '\'' ) { uint32_t e = skipString( p ); ++g_strCount; return e; }
  if ( c == '.' ) {
    const uint8_t* q = (const uint8_t*)memchr( g_src + p + 1, '.', g_srcLen - p - 1 );
    ++g_strCount;
    return q ? (uint32_t)( q - g_src ) + 1 : g_srcLen;
  }
  if ( c == '$' || c == '*' ) return p + 1;
  if ( isDigit( c ) || c == '-' || c == '+' ) {
    double v;
    // Generated getters pass the buffer length as the end bound for list
    // elements and the field end for scalars; `end` mirrors that.
    if ( readReal( p, end, v ) && g_f64Count < kScratch ) g_f64[ g_f64Count++ ] = v;
    // readReal can stop short of the token (a zero mantissa returns before
    // its exponent: `0.000E+00`); the generated getters skipValue() past the
    // whole token, and so do we.
    while ( p < g_srcLen ) {
      uint8_t d = g_src[ p ];
      if ( isDigit( d ) || d == '.' || d == 'E' || d == 'e' || d == '-' || d == '+' ) ++p; else break;
    }
    return p;
  }
  if ( (uint8_t)( c - 'A' ) < 26 ) { // typed value
    while ( p < g_srcLen && isIdent( g_src[ p ] ) ) ++p;
    p = skipWs( p );
    if ( g_src[ p ] == '(' ) {
      p = decodeValue( p + 1, end, depth + 1 );
      p = skipWs( p );
      return p + 1;
    }
    return p;
  }
  return p + 1;
}

} // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE uint8_t* alloc_source( uint32_t n ) {
  g_src = (const uint8_t*)malloc( n );
  g_srcLen = n;
  return (uint8_t*)g_src;
}

EMSCRIPTEN_KEEPALIVE void set_type_names( const uint8_t* blob, uint32_t n, uint32_t count ) {
  // blob: '\n'-separated names, line i = type ID i (empty lines allowed).
  g_names.assign( blob, blob + n );
  uint32_t cap = 1;
  while ( cap < count * 2 ) cap <<= 1;
  g_slots.assign( cap, Slot{ 0, 0, 0, 0 } );
  g_slotMask = cap - 1;
  uint32_t id = 0, start = 0;
  for ( uint32_t i = 0; i <= n; ++i ) {
    if ( i == n || blob[ i ] == '\n' ) {
      uint32_t len = i - start;
      if ( len > 0 ) {
        uint32_t h = fnv( blob + start, len );
        uint32_t j = h & g_slotMask;
        while ( g_slots[ j ].nameLength != 0 ) j = ( j + 1 ) & g_slotMask;
        g_slots[ j ] = Slot{ h, start, (uint16_t)len, (uint16_t)id };
      }
      ++id; start = i + 1;
    }
  }
  for ( int i = 0; i < 64; ++i ) g_radix[ i ] = i == 0 ? 1 : g_radix[ i - 1 ] * 10;
  if ( g_f64 == nullptr ) {
    g_f64 = (double*)malloc( kScratch * 8 );
    g_u32 = (uint32_t*)malloc( kScratch * 4 );
  }
}

// Index the DATA section starting at `start`. Returns the record count, or
// 0xFFFFFFFF on a structural error.
EMSCRIPTEN_KEEPALIVE uint32_t scan_index( uint32_t start, uint32_t reserve ) {
  g_address.clear(); g_length.clear(); g_expressID.clear(); g_typeID.clear();
  g_address.reserve( reserve ); g_length.reserve( reserve );
  g_expressID.reserve( reserve ); g_typeID.reserve( reserve );
  g_inlineTyped = 0;
  uint32_t p = start, maxID = 0;
  for ( ;; ) {
    p = skipWs( p );
    if ( p >= g_srcLen ) break;
    if ( g_src[ p ] != '#' ) break; // ENDSEC or junk
    uint32_t recordStart = p++;
    uint32_t id = readUnsigned( p );
    p = skipWs( p );
    if ( g_src[ p ] != '=' ) return 0xFFFFFFFF;
    p = skipWs( p + 1 );
    uint32_t type = 0;
    if ( g_src[ p ] == '(' ) {
      p = walkBody( p + 1, false ); // complex record: type 0
    } else {
      uint32_t s = p;
      while ( p < g_srcLen && isIdent( g_src[ p ] ) ) ++p;
      type = lookupType( s, p - s );
      p = skipWs( p );
      if ( g_src[ p ] != '(' ) return 0xFFFFFFFF;
      p = walkBody( p + 1, false );
    }
    p = skipWs( p );
    if ( g_src[ p ] != ';' ) return 0xFFFFFFFF;
    ++p;
    g_address.push_back( recordStart );
    g_length.push_back( p - recordStart );
    g_expressID.push_back( id );
    g_typeID.push_back( (uint16_t)type );
    if ( id > maxID ) maxID = id;
  }
  g_expressToLocal.assign( maxID + 1, 0xFFFFFFFF );
  for ( uint32_t i = 0; i < g_expressID.size(); ++i ) g_expressToLocal[ g_expressID[ i ] ] = i;
  return (uint32_t)g_address.size();
}

EMSCRIPTEN_KEEPALIVE uint32_t* index_address() { return g_address.data(); }
EMSCRIPTEN_KEEPALIVE uint32_t* index_length() { return g_length.data(); }
EMSCRIPTEN_KEEPALIVE uint32_t* index_express() { return g_expressID.data(); }
EMSCRIPTEN_KEEPALIVE uint16_t* index_type() { return g_typeID.data(); }
EMSCRIPTEN_KEEPALIVE uint32_t index_inline_typed() { return g_inlineTyped; }
EMSCRIPTEN_KEEPALIVE uint32_t index_bytes() {
  return (uint32_t)( g_address.capacity() * 4 + g_length.capacity() * 4 +
    g_expressID.capacity() * 4 + g_typeID.capacity() * 2 + g_expressToLocal.capacity() * 4 );
}

// Field vtable of one simple record (complex records: returns 0).
EMSCRIPTEN_KEEPALIVE uint32_t record_fields( uint32_t localID ) {
  uint32_t p = g_address[ localID ] + 1;
  while ( g_src[ p ] != '=' ) ++p;
  p = skipWs( p + 1 );
  if ( g_src[ p ] == '(' ) return 0;
  while ( g_src[ p ] != '(' ) ++p;
  g_recordEnd = walkBody( p + 1, true );
  return g_fieldCount;
}

EMSCRIPTEN_KEEPALIVE uint32_t* fields_ptr() { return g_fields; }
EMSCRIPTEN_KEEPALIVE double* f64_ptr() { return g_f64; }
EMSCRIPTEN_KEEPALIVE uint32_t* u32_ptr() { return g_u32; }

// Decode field `field` of record `localID` into the packed outputs. Returns
// (f64Count << 0) and leaves u32/str counts in their getters. 0xFFFFFFFF when
// the field doesn't exist.
EMSCRIPTEN_KEEPALIVE uint32_t decode_field( uint32_t localID, uint32_t field ) {
  g_f64Count = 0; g_u32Count = 0; g_strCount = 0;
  if ( localID >= g_address.size() ) return 0xFFFFFFFF;
  uint32_t count = record_fields( localID );
  if ( field >= count ) return 0xFFFFFFFF;
  uint32_t p = g_fields[ field ];
  // Scalars are bounded by the field end, list elements by the buffer end,
  // as the generated getters do.
  uint32_t end = g_src[ p ] == '(' ? g_srcLen :
    ( field + 1 < count ? g_fields[ field + 1 ] - 1 : g_recordEnd - 1 );
  decodeValue( p, end, 0 );
  return g_f64Count;
}
EMSCRIPTEN_KEEPALIVE uint32_t u32_count() { return g_u32Count; }
EMSCRIPTEN_KEEPALIVE uint32_t str_count() { return g_strCount; }

// Replay a whole trace inside wasm (no per-event JS boundary). events is
// (localID, field) pairs. Returns a checksum so nothing is optimised out.
EMSCRIPTEN_KEEPALIVE double replay( const uint32_t* events, uint32_t pairs ) {
  double sum = 0;
  for ( uint32_t i = 0; i < pairs; ++i ) {
    uint32_t r = decode_field( events[ 2 * i ], events[ 2 * i + 1 ] );
    if ( r == 0xFFFFFFFF ) continue;
    for ( uint32_t k = 0; k < g_f64Count; ++k ) sum += g_f64[ k ];
    sum += g_u32Count;
  }
  return sum;
}

} // extern "C"
