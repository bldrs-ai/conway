import { extractFileSchemaEntries } from '../format_detection/model_format_detector'
import TypeIndex from '../indexing/type_index'
import { ByteSource, ReadableByteSource } from '../step/parsing/byte_source'
import { ColumnarIndexSink } from '../step/parsing/columnar_index'
import StepParser, { ParseResult, StepHeader } from '../step/parsing/step_parser'
import {
  buildColumnarIndexStreaming,
  buildColumnarIndexStreamingAsync,
  StreamingColumnarIndexResult,
} from '../step/parsing/streaming_index_builder'
import EntityTypesIfc, { EntityTypesIfcCount } from './ifc4_gen/entity_types_ifc.gen'
import EntityTypesIfcSearch from './ifc4_gen/entity_types_search.gen'
import { Ifc4x3WidenedEnumField } from './ifc4x3_decode_compat_derive'
import DECODE_COMPAT from './ifc4x3_ifc4_compat_gen/decode_compat.gen'
import EntityTypesIfc4x3 from './ifc4x3_gen/entity_types_ifc4x3.gen'
import {
  IFC4_ONLY_KEYWORDS_ALLOWED_IN_IFC4X3,
  IFC4X3_FOREIGN_KEYWORDS,
  IFC4X3_SHARED_OVERRIDES,
  IFC4X3_TO_IFC4_TRANSLATIONS,
  Ifc4x3SharedOverride,
  Ifc4x3Translation,
} from './ifc4x3_ifc4_translation'
import { selectIfcSchemaKindForHeader } from './ifc_schema_selection'
import {
  IFC4X3_REFERENCE_VERSION,
  IFC4X3_VERSIONS,
  Ifc4x3VersionKeyword,
  checkVersionRecord,
  versionLayouts,
} from './ifc4x3_versions'
import IfcStepModel from './ifc_step_model'
import { Ifc4x3Overlay } from './ifc4x3_overlay'


/**
 * The IFC4-compatible route for IFC4X3 files: an IFC4X3 file whose content
 * IFC4 can decode correctly is parsed with conway's IFC4 schema and runs
 * through the unchanged IFC4 pipeline. Any other IFC4X3 file is refused,
 * exactly as bldrs-ai/conway#713 refused all of them.
 *
 * ELIGIBILITY. A file is eligible iff every keyword it uses (top-level
 * records, complex-instance parts and inline typed values alike) is one of:
 *
 *  1. an IFC4 keyword in the derived decode-compatibility set
 *     (ifc4x3_ifc4_compat_gen/decode_compat.gen.ts; the rule is in
 *     ifc4x3_decode_compat_derive.ts), or in the explicit IFC4-only
 *     allowlist (IFC4_ONLY_KEYWORDS_ALLOWED_IN_IFC4X3);
 *  2. an IFC4X3-only keyword in the translation table
 *     (IFC4X3_TO_IFC4_TRANSLATIONS), used as the keyword of a simple
 *     top-level record. Translated keywords inside complex instances or as
 *     inline values are refused;
 *  3. an unknown INLINE keyword (e.g. `IFCROADPARTTYPEENUM(.ROADSEGMENT.)`)
 *     that sits inside a translated record at an attribute position the
 *     mask hides. Anywhere else, an unknown keyword refuses the file;
 *  4. a shared keyword with a layout override (IFC4X3_SHARED_OVERRIDES),
 *     used as the keyword of a simple top-level record whose overridden
 *     fields pass {@link checkParameterValueField}. Under a header that
 *     admits foreign records (rule 6), a sweep's `IFCLENGTHMEASURE`
 *     parameter passes too: IFC4 reads the field as `$`
 *     ({@link Ifc4x3CompatIndex.maskedFields}) and the record is listed in
 *     {@link Ifc4x3CompatIndex.alongCurveRecords}, which the extractor
 *     sweeps through the IFC4X3 overlay. Such a keyword inside a complex
 *     instance refuses the file;
 *  5. a shared keyword whose only layout difference is ADD2 values added to
 *     scalar enumerations (DECODE_COMPAT.widenedEnums, rule (e) of
 *     ifc4x3_decode_compat_derive.ts), used as the keyword of a simple
 *     top-level record. Each such field is read from the record: `$` or a
 *     value IFC4's enumeration has decodes identically under IFC4. A value
 *     only ADD2 has (`IFCBEAM(…,.PIERCAP.)`) is MASKED for that record
 *     ({@link Ifc4x3CompatIndex.maskedFields}): the IFC4 getters read it as
 *     `$`, so an optional field reads as absent and a required one throws
 *     rather than decoding as some other value. The raw (web-ifc tape) path
 *     keeps the value as written, which is what web-ifc itself returns: its
 *     enumeration objects hold the value as a string. Inside a complex
 *     instance such a keyword refuses the file;
 *  6. an IFC4X3-only FOREIGN keyword (IFC4X3_FOREIGN_KEYWORDS: the
 *     alignment family, ifc-111), used as the keyword of a simple top-level
 *     record in a file whose header names one released IFC 4.3 version
 *     (IFC4X3, TC1, ADD1 or ADD2; not a release candidate, see
 *     ifc4x3_versions.ts). It is indexed with no IFC4 type, its IFC4X3 type
 *     is recorded in `foreignTypes`, and the IFC4X3 overlay
 *     (ifc4x3_overlay.ts) reads it.
 *
 * And, on top of whichever of 1-6 admits it:
 *
 *  7. a record whose keyword's layout differs between the header's IFC 4.3
 *     version and ADD2 is checked against that version's generated rules
 *     (ifc4x3_versions.ts): it must read the same under ADD2's layout, or
 *     it refuses the file with a reason naming the attribute and the
 *     version. A record shorter or longer than ADD2's layout is masked to
 *     ADD2's length. Such a keyword inside a complex instance refuses the
 *     file. Under ADD2 itself nothing is checked.
 *
 * WHY THE WHOLE FILE IS INDEXED PRIVATELY FIRST. Eligibility needs the
 * file's full keyword set, and the header alone does not give it.
 * bldrs-ai/conway#713's review history (rounds 2-4) was gates that fired
 * after typed records, preview meshes or `onRecordIndexed` callbacks had
 * already escaped. So an IFC4X3 file is indexed by
 * {@link buildIfc4x3CompatIndex} with a private parser, a private sink and
 * its own record hook. No caller callback, preview channel or caller sink
 * ever sees it. Only once eligibility is decided does the SAME index go to
 * the normal pipeline ({@link ifc4x3CompatModel}); there is no second
 * parse. IFC4X3 files lose progressive preview; IFC4/IFC2x3/STEP files are
 * untouched, because this route is entered only from a header that
 * `selectIfcSchemaKindForHeader` classifies as 'ifc4x3'.
 *
 * Relative to the builder's `onHeaderParsed` seam
 * (streaming_index_builder.ts): every streamed IFC4 entry point still
 * passes a hook that throws {@link Ifc4x3CompatRouteRequired} on a 4X3
 * header, before the IFC4 build emits anything. Entry points that support
 * this route catch that and call {@link buildIfc4x3CompatIndex} instead.
 * Entry points that do not support it (native streamed opens that hand
 * records to caller callbacks as they parse, and the sidecar open, which
 * has no parse at all) let it propagate as a refusal. The private build
 * runs its own hook, {@link assertIfc4x3Header}, from the same seam.
 */


/**
 * A 4X3 file that is not eligible for the IFC4-compatible route. Names
 * IFC4X3 in its message, like every refusal since bldrs-ai/conway#713.
 */
export class Ifc4x3IneligibleError extends Error {

  /** The IFC 4.3 version the header names (an IFC4X3_VERSIONS key). */
  public readonly schema?: string

  /**
   * Whether the parse stopped before the end of the file: a truncated or
   * syntactically broken file, refused because nothing past the stop was
   * checked, rather than one that uses something conway can't read.
   */
  public readonly incomplete: boolean

  /**
   * @param reasons Distinct reasons, in first-seen order.
   * @param details The header's version, and whether the parse was cut short.
   * @param details.schema The IFC 4.3 version the header names.
   * @param details.incomplete Whether the parse stopped before the end.
   */
  constructor(
      public readonly reasons: readonly string[],
      details?: { schema?: string, incomplete?: boolean } ) {

    const shown = reasons.slice( 0, MAX_REASONS_IN_MESSAGE ).join( '; ' )
    const more = reasons.length > MAX_REASONS_IN_MESSAGE ?
      ` (+${reasons.length - MAX_REASONS_IN_MESSAGE} more)` : ''

    super(
        'IFC4X3 file is not eligible for IFC4-compatible decoding, and ' +
        'geometry extraction is not yet implemented for the IFC4X3 schema ' +
        `itself (bldrs-ai/conway#280 phase 2b): ${shown}${more}` )
    this.name = 'Ifc4x3IneligibleError'
    this.schema = details?.schema
    this.incomplete = details?.incomplete === true
  }
}

const MAX_REASONS_IN_MESSAGE = 5

/** Cap on collected reasons: a refusal needs a few examples, not all. */
const MAX_REASONS = 64


const TRANSLATION_TARGET_IDS = new Map< string, EntityTypesIfc >(
    Object.entries( IFC4X3_TO_IFC4_TRANSLATIONS ).map( ( [ source, translation ] ) => {

      const target = EntityTypesIfc[ translation.target as keyof typeof EntityTypesIfc ]

      if ( target === void 0 ) {
        throw new Error( `Translation target ${translation.target} is not an IFC4 type` )
      }

      return [ source, target ]
    } ) )

const SHARED_OVERRIDES = new Map< EntityTypesIfc, Ifc4x3SharedOverride >(
    Object.entries( IFC4X3_SHARED_OVERRIDES ).map( ( [ keyword, override ] ) => {

      const typeID = EntityTypesIfc[ keyword as keyof typeof EntityTypesIfc ]

      if ( typeID === void 0 ) {
        throw new Error( `Shared override ${keyword} is not an IFC4 type` )
      }

      return [ typeID, override ]
    } ) )

/**
 * The typed-value fields a compat model reads through their wrapper
 * (StepModelBase.setTypedValueFields), by IFC4 type.
 */
const TYPED_VALUE_FIELDS = new Map< EntityTypesIfc, readonly number[] >(
    [ ...SHARED_OVERRIDES ]
        .filter( ( [ , override ] ) => override.parameterValueFields !== void 0 )
        .map( ( [ typeID, override ] ) => [ typeID, override.parameterValueFields! ] ) )

/** Rule (e) fields, by IFC4 type (see rule 5 in the module comment). */
const WIDENED_ENUMS = new Map< EntityTypesIfc, readonly Ifc4x3WidenedEnumField[] >(
    Object.entries( DECODE_COMPAT.widenedEnums ).map( ( [ keyword, fields ] ) => {

      const typeID = EntityTypesIfc[ keyword as keyof typeof EntityTypesIfc ]

      if ( typeID === void 0 ) {
        throw new Error( `Widened-enum keyword ${keyword} is not an IFC4 type` )
      }

      return [ typeID, fields ]
    } ) )

const FOREIGN_TYPE_IDS = new Map< string, EntityTypesIfc4x3 >(
    [ ...IFC4X3_FOREIGN_KEYWORDS ].map( ( keyword ) => {

      const typeID = EntityTypesIfc4x3[ keyword as keyof typeof EntityTypesIfc4x3 ]

      if ( typeID === void 0 ) {
        throw new Error( `Foreign keyword ${keyword} is not an IFC4X3 type` )
      }

      return [ keyword, typeID ]
    } ) )

const ALLOWED_IFC4_KEYWORDS = new Set< string >( [
  ...DECODE_COMPAT.compatible,
  ...IFC4_ONLY_KEYWORDS_ALLOWED_IN_IFC4X3,
] )

const ASCII = new TextDecoder( 'latin1' )

const QUOTE = 0x27
// Space, tab, line feed and carriage return.
// eslint-disable-next-line no-magic-numbers
const WHITESPACE: ReadonlySet< number > = new Set( [ 0x20, 0x09, 0x0a, 0x0d ] )
const OPEN_PAREN = 0x28
const CLOSE_PAREN = 0x29
const COMMA = 0x2c
const SLASH = 0x2f
const STAR = 0x2a


/**
 * The top-level attribute index of the byte at `at` within a record whose
 * attributes start at `from` (just after the record's opening parenthesis).
 * Commas inside nested parentheses, strings or `/* … *\/` comments do not
 * count (the parser accepts comments wherever it accepts whitespace, and
 * KIT-Simple-Road carries some); a STEP string's `''` escape toggles the
 * in-string state twice, so it needs no special case.
 *
 * @param buffer The record's bytes.
 * @param from Start of the first attribute.
 * @param at The byte to locate.
 * @return {number} The attribute index.
 */
function attributeIndexAt( buffer: Uint8Array, from: number, at: number ): number {

  let depth = 0
  let index = 0
  let inString = false

  for ( let cursor = from; cursor < at; ++cursor ) {

    const byte = buffer[ cursor ]

    if ( !inString && byte === SLASH && buffer[ cursor + 1 ] === STAR ) {

      cursor += 2

      while ( cursor + 1 < at &&
        !( buffer[ cursor ] === STAR && buffer[ cursor + 1 ] === SLASH ) ) {
        ++cursor
      }

      ++cursor
      continue
    }

    if ( byte === QUOTE ) {
      inString = !inString
    } else if ( !inString ) {
      if ( byte === OPEN_PAREN ) {
        ++depth
      } else if ( byte === CLOSE_PAREN ) {
        --depth
      } else if ( byte === COMMA && depth === 0 ) {
        ++index
      }
    }
  }

  return index
}


/**
 * The text of top-level attribute `index` of a record whose attributes
 * start at `from`, with comments read as a space and trimmed of
 * surrounding whitespace, under the same comment and string rules as
 * {@link attributeIndexAt}.
 *
 * @param buffer The record's bytes.
 * @param from Start of the first attribute.
 * @param end End of the record (past its closing parenthesis).
 * @param index The attribute to find.
 * @return {string | undefined} The attribute's text, or undefined if the
 * record has fewer attributes.
 */
function attributeText(
    buffer: Uint8Array, from: number, end: number, index: number ): string | undefined {

  let depth = 0
  let at = 0
  let inString = false
  let start = at === index ? from : -1
  // The attribute's text read so far, up to `start`, with each comment
  // replaced by a space: the parser skips comments as whitespace, so the
  // version rules must neither see a comment as a value (`/* x */ $` is
  // absent) nor let one hide a value from them.
  let text = ''

  for ( let cursor = from; cursor < end; ++cursor ) {

    const byte = buffer[ cursor ]

    if ( !inString && byte === SLASH && buffer[ cursor + 1 ] === STAR ) {

      if ( start >= 0 ) {
        text += `${ASCII.decode( buffer.subarray( start, cursor ) )} `
      }

      cursor += 2

      while ( cursor + 1 < end &&
        !( buffer[ cursor ] === STAR && buffer[ cursor + 1 ] === SLASH ) ) {
        ++cursor
      }

      ++cursor

      if ( start >= 0 ) {
        start = cursor + 1
      }
      continue
    }

    if ( byte === QUOTE ) {
      inString = !inString
    } else if ( !inString ) {
      if ( byte === OPEN_PAREN ) {
        ++depth
      } else if ( ( byte === COMMA && depth === 0 ) || ( byte === CLOSE_PAREN && depth === 0 ) ) {

        if ( start >= 0 ) {
          return ( text + ASCII.decode( buffer.subarray( start, cursor ) ) ).trim()
        }

        if ( byte === CLOSE_PAREN ) {
          return void 0
        }

        if ( ++at === index ) {
          start = cursor + 1
        }
      } else if ( byte === CLOSE_PAREN ) {
        --depth
      }
    }
  }

  return void 0
}


/**
 * The number of top-level attributes of a record whose attributes start at
 * `from`, under the same comment and string rules as
 * {@link attributeIndexAt}.
 *
 * @param buffer The record's bytes.
 * @param from Start of the first attribute.
 * @param end End of the record (past its closing parenthesis).
 * @return {number} The attribute count (0 for `()`).
 */
function attributeCount( buffer: Uint8Array, from: number, end: number ): number {

  let depth = 0
  let count = 0
  let inString = false
  let empty = true

  for ( let cursor = from; cursor < end; ++cursor ) {

    const byte = buffer[ cursor ]

    if ( !inString && byte === SLASH && buffer[ cursor + 1 ] === STAR ) {

      cursor += 2

      while ( cursor + 1 < end &&
        !( buffer[ cursor ] === STAR && buffer[ cursor + 1 ] === SLASH ) ) {
        ++cursor
      }

      ++cursor
      continue
    }

    if ( byte === QUOTE ) {
      inString = !inString
    } else if ( !inString ) {
      if ( byte === OPEN_PAREN ) {
        ++depth
      } else if ( byte === CLOSE_PAREN ) {
        if ( depth === 0 ) {
          return empty ? 0 : count + 1
        }
        --depth
      } else if ( byte === COMMA && depth === 0 ) {
        ++count
      }
    }

    if ( !WHITESPACE.has( byte ) ) {
      empty = false
    }
  }

  return empty ? 0 : count + 1
}


// A bare REAL, which IFC4 reads as it is, or an IfcParameterValue written
// typed as ADD2's IfcCurveMeasureSelect requires, which the model unwraps
// (StepModelBase.setTypedValueFields). Nothing between the wrapper's
// parenthesis and the number: the unwrapped cursor must land on the number.
const BARE_REAL = /^[+-]?[0-9][0-9.]*(E[+-]?[0-9]+)?$/i
// An enumeration value as STEP writes it: `.PIERCAP.`.
const ENUM_VALUE = /^\.([A-Z0-9_]+)\.$/i
const TYPED_LENGTH_MEASURE = /^IFCLENGTHMEASURE\([+-]?[0-9][0-9.]*(E[+-]?[0-9]+)?\)$/i

const TYPED_PARAMETER_VALUE = /^IFCPARAMETERVALUE\([+-]?[0-9][0-9.]*(E[+-]?[0-9]+)?\)$/i


/**
 * Why an overridden IfcParameterValue field cannot be decoded as IFC4's
 * REAL, or undefined when it can.
 *
 * @param text The field's text (see {@link attributeText}).
 * @return {string | undefined} The reason, if any.
 */
function checkParameterValueField( text: string | undefined ): string | undefined {

  if ( text === void 0 ) {
    return 'is missing'
  }

  if ( text === '$' || BARE_REAL.test( text ) || TYPED_PARAMETER_VALUE.test( text ) ) {
    return void 0
  }

  // IFCLENGTHMEASURE is the select's other member: a distance along the
  // directrix, which IFC4's curve parameter cannot express (see
  // Ifc4x3SharedOverride.parameterValueFields).
  const keyword = /^[A-Z][A-Z0-9_]*/i.exec( text )?.[ 0 ]

  return keyword !== void 0 ?
    `is ${keyword.toUpperCase()}, not an IfcParameterValue` :
    'is not an IfcParameterValue'
}


/** A keyword lookup IFC4 could not resolve (or resolved by translation). */
interface PendingLookup {
  buffer: Uint8Array
  start: number
  end: number
  name: string
  translation?: Ifc4x3Translation

  /** Set for a known IFC4 keyword with a layout override. */
  override?: Ifc4x3SharedOverride

  /** Set for a known IFC4 keyword with widened enumerations (rule 5). */
  widened?: readonly Ifc4x3WidenedEnumField[]

  /**
   * Set when the keyword's layout in the file's IFC 4.3 version differs
   * from ADD2's (rule 7).
   */
  layout?: Ifc4x3VersionKeyword

  /** Whether IFC4's schema knows the keyword. */
  known?: boolean
}


/**
 * Collects what eligibility needs during the private index build.
 *
 * Every keyword the parser resolves goes through {@link typeIndex}. Known
 * IFC4 keywords are recorded in a bitmap. Unknown ones are kept as pending
 * lookups until the record they belong to is announced by
 * {@link onRecordIndexed}, which attributes them by position. The window
 * buffer does not slide inside a record, so a lookup whose `end` is at or
 * before the record's attribute start is the record's own keyword, and one
 * at or after it is inline.
 *
 * A grow-and-restart (streaming_index_builder.ts) re-parses the whole file
 * from byte 0 into a freshly allocated window, while a slide keeps the same
 * window buffer. So the first lookup against a new buffer means everything
 * collected so far came from a parse the builder abandoned, and all of it
 * is discarded: the restarted parse looks every keyword up again, and
 * announces every record again. Dropping only the stale PENDING lookups is
 * not enough — the attempt that overflowed may have resolved a truncated
 * identifier at the window's end as a different, known keyword
 * (`IFCPROPERTY` cut out of `IFCPROPERTYSINGLEVALUE`) and marked it seen
 * (codex review of bldrs-ai/conway#718, P2).
 */
class Ifc4x3EligibilityCollector {

  private readonly seen_ = new Uint8Array( EntityTypesIfcCount )
  private pending_: PendingLookup[] = []
  private readonly reasons_ = new Set< string >()
  private incomplete_ = false
  private window_?: Uint8Array

  /** Decoded-field counts for translated records, by express ID. */
  public readonly fieldMasks = new Map< number, number >()

  /** IFC4X3 types of admitted foreign records, by express ID. */
  public readonly foreignTypes = new Map< number, EntityTypesIfc4x3 >()

  /**
   * Fields IFC4 reads as `$`, by express ID: an ADD2-only enumeration value
   * (rule 5), or a sweep's distance-along parameter (rule 4).
   */
  public readonly maskedFields = new Map< number, number[] >()

  /** Sweeps with a distance-along parameter, read through the overlay (rule 4). */
  public readonly alongCurveRecords = new Set< number >()

  /**
   * Records whose field mask is a shared keyword's IFC4 prefix: the overlay
   * reads them whole (see Ifc4x3CompatIndex.overlayFieldMasks).
   */
  public readonly sharedTailRecords = new Set< number >()

  // Set from the header (see onHeaderParsed). The header precedes every
  // record and a grow-and-restart parses the same header again, so these
  // are not part of what discardAbandonedParse forgets.
  private admitsForeign_ = false
  private version_ = IFC4X3_REFERENCE_VERSION
  private layouts_?: Readonly< Record< string, Ifc4x3VersionKeyword > >
  private headerProblem_?: string

  /**
   * The IFC 4.3 version the header names.
   *
   * @return {string} An IFC4X3_VERSIONS key.
   */
  public get version(): string {
    return this.version_
  }

  /**
   * The private build's `onHeaderParsed` hook: {@link assertIfc4x3Header},
   * then whether this header admits foreign records.
   *
   * @param header The parsed header.
   */
  public readonly onHeaderParsed = ( header: StepHeader ): void => {

    assertIfc4x3Header( header )

    const versions = [ ...new Set(
        extractFileSchemaEntries( header.headers.get( 'FILE_SCHEMA' ) )
            .map( ( entry ) => entry.toUpperCase() )
            .filter( ( entry ) => IFC4X3_VERSIONS[ entry ] !== void 0 ) ) ]

    // assertIfc4x3Header has established there is at least one. Two
    // versions of one schema can't both describe the file's layouts.
    this.version_ = versions[ 0 ]
    this.headerProblem_ = versions.length > 1 ?
      `the header names more than one IFC 4.3 version (${versions.join( ', ' )})` : void 0
    this.layouts_ = versionLayouts( this.version_ )
    this.admitsForeign_ = versions.length === 1 && IFC4X3_VERSIONS[ this.version_ ].foreignRecords
  }

  public readonly typeIndex: TypeIndex< EntityTypesIfc > = {

    get: ( buffer: Uint8Array, offset?: number, end?: number ) => {

      if ( buffer !== this.window_ ) {
        if ( this.window_ !== void 0 ) {
          this.discardAbandonedParse()
        }
        this.window_ = buffer
      }

      const start = offset ?? 0
      const stop = end ?? buffer.length
      const known = EntityTypesIfcSearch.get( buffer, start, stop )

      if ( known !== void 0 ) {

        this.seen_[ known ] = 1

        const override = SHARED_OVERRIDES.get( known )
        const widened = WIDENED_ENUMS.get( known )
        const name = EntityTypesIfc[ known ]
        const layout = this.layouts_?.[ name ]

        // Kept for attribution like an unknown keyword: an overridden or
        // widened keyword, or one whose layout differs in the file's
        // version, is admitted per record, once its fields are checked.
        if ( override !== void 0 || widened !== void 0 || layout !== void 0 ) {
          this.pending_.push( {
            buffer, start, end: stop, name, override, widened, layout, known: true } )
        }

        return known
      }

      const name = ASCII.decode( buffer.subarray( start, stop ) )
      const translation = IFC4X3_TO_IFC4_TRANSLATIONS[ name ]

      this.pending_.push( {
        buffer, start, end: stop, name, translation, layout: this.layouts_?.[ name ] } )

      return translation !== void 0 ? TRANSLATION_TARGET_IDS.get( name ) : void 0
    },
  }

  /**
   * The private build's record hook: attributes pending lookups to this
   * record, and records the mask for a translated one.
   *
   * @param localID Unused.
   * @param expressID The record's express ID.
   * @param typeID The record's type (0 for a complex instance).
   * @param buffer The parse window.
   * @param byteOffset Start of the record's first attribute in `buffer`.
   * @param byteLength The record's length.
   */
  public readonly onRecordIndexed = (
      localID: number,
      expressID: number,
      typeID: EntityTypesIfc | undefined,
      buffer?: Uint8Array,
      byteOffset?: number,
      byteLength?: number ): void => {

    if ( this.pending_.length === 0 ) {
      return
    }

    const pending = this.pending_

    this.pending_ = []

    if ( buffer === void 0 || byteOffset === void 0 || byteLength === void 0 ) {
      this.refuse( `#${expressID}: record bytes unavailable for attribution` )
      return
    }

    let own: PendingLookup | undefined

    for ( const lookup of pending ) {
      if ( lookup.buffer === buffer && lookup.end <= byteOffset ) {
        own = lookup
      }
    }

    // A complex instance (typeID 0) has no own keyword: all of its parts
    // start after byteOffset and are handled as inline below, where a
    // translated or unknown part refuses.
    const translation = typeID !== 0 ? own?.translation : void 0

    if ( own !== void 0 ) {
      if ( translation !== void 0 ) {
        this.fieldMasks.set( expressID, translation.decodedPrefix )
      } else if (
        ( own.override !== void 0 || own.widened !== void 0 ) && typeID !== 0 ) {

        if ( own.override !== void 0 ) {
          this.admitOverride( expressID, own, buffer, byteOffset, byteOffset + byteLength )
        }

        if ( own.widened !== void 0 ) {
          this.admitWidened( expressID, own.widened, buffer, byteOffset, byteOffset + byteLength )
        }
      } else if ( typeID !== 0 && FOREIGN_TYPE_IDS.has( own.name ) ) {

        if ( this.admitsForeign_ ) {
          this.foreignTypes.set( expressID, FOREIGN_TYPE_IDS.get( own.name )! )
        } else {
          this.refuse( `#${expressID}: ${own.name} is alignment geometry, which conway ` +
            `reads only from a released IFC 4.3 version, and this file is ${this.versionLabel()}` )
        }
      } else if ( own.known !== true ) {
        this.refuse( `#${expressID}: keyword ${own.name} is unknown to IFC4 and ` +
          'has no IFC4X3 translation' )
      }

      if ( own.layout !== void 0 && typeID !== 0 ) {
        this.admitVersion(
            expressID, own, translation, buffer, byteOffset, byteOffset + byteLength )
      }
    }

    for ( const lookup of pending ) {

      if ( lookup.buffer !== buffer || lookup.start < byteOffset ) {
        continue
      }

      if ( lookup.override !== void 0 ) {
        this.refuse( `#${expressID}: ${lookup.name} has an IFC4X3 layout override, ` +
          'which applies only to a simple top-level record' )
        continue
      }

      if ( lookup.widened !== void 0 ) {
        this.refuse( `#${expressID}: ${lookup.name} has enumerations ADD2 widens, ` +
          'which are checked only on a simple top-level record' )
        continue
      }

      const masked =
        translation !== void 0 && lookup.translation === void 0 &&
        attributeIndexAt( buffer, byteOffset, lookup.start ) >= translation.decodedPrefix

      if ( lookup.known === true ) {

        // Here only for its version's layout (rule 7).
        if ( !masked ) {
          this.refuse( `#${expressID}: ${lookup.name}'s layout differs in ` +
            `${this.versionLabel()}, which is checked only on a simple top-level record` )
        }

        continue
      }

      if ( !masked ) {
        this.refuse( `#${expressID}: inline keyword ${lookup.name} is unknown to IFC4 ` +
          'and not inside a translated record\'s masked attributes' )
      }
    }
  }

  /**
   * Admit one record of a shared keyword with a layout override: check its
   * overridden fields, and mask its ADD2-only tail.
   *
   * @param expressID The record's express ID.
   * @param own The record's own keyword lookup.
   * @param buffer The parse window.
   * @param from Start of the record's first attribute.
   * @param end End of the record.
   */
  private admitOverride(
      expressID: number,
      own: PendingLookup,
      buffer: Uint8Array,
      from: number,
      end: number ): void {

    const override = own.override!

    for ( const field of override.presentFields ?? [] ) {

      const text = attributeText( buffer, from, end, field )

      if ( text === void 0 || text === '$' ) {
        this.refuse( `#${expressID}: ${own.name} attribute ${field} is absent, ` +
          'which IFC4 requires' )
      }
    }

    for ( const field of override.parameterValueFields ?? [] ) {

      const text = attributeText( buffer, from, end, field )

      // A distance along the directrix: IFC4 reads the field as `$`, and
      // the extractor reads the record through the overlay (see
      // Ifc4x3SharedOverride.parameterValueFields).
      if ( this.admitsForeign_ && text !== void 0 && TYPED_LENGTH_MEASURE.test( text ) ) {
        this.alongCurveRecords.add( expressID )
        const masked = this.maskedFields.get( expressID ) ?? []
        this.maskedFields.set( expressID, [ ...masked, field ] )
        continue
      }

      const problem = checkParameterValueField( text )

      if ( problem !== void 0 ) {
        this.refuse( `#${expressID}: ${own.name} attribute ${field} ${problem}, ` +
          'which IFC4 cannot represent' )
      }
    }

    if ( override.decodedPrefix !== void 0 ) {
      this.fieldMasks.set( expressID, override.decodedPrefix )
      this.sharedTailRecords.add( expressID )
    }
  }

  /**
   * Admit one record whose keyword's layout differs in the file's version
   * (rule 7, ifc4x3_versions.ts), and mask it to ADD2's length if its own
   * differs.
   *
   * @param expressID The record's express ID.
   * @param own The record's own keyword lookup.
   * @param translation The record's translation, if any.
   * @param buffer The parse window.
   * @param from Start of the record's first attribute.
   * @param end End of the record.
   */
  private admitVersion(
      expressID: number,
      own: PendingLookup,
      translation: Ifc4x3Translation | undefined,
      buffer: Uint8Array,
      from: number,
      end: number ): void {

    const check = checkVersionRecord(
        own.layout!,
        attributeCount( buffer, from, end ),
        ( index ) => attributeText( buffer, from, end, index ),
        {
          before: translation?.decodedPrefix,
          // A shared override that keeps only a prefix (IfcAnnotation's 7)
          // has already discarded the rest, so a version difference there
          // misreads nothing.
          kept: own.override?.decodedPrefix,
          skip: own.override?.parameterValueFields,
          ifc4Reader: own.known === true,
        } )

    for ( const problem of check.problems ) {
      this.refuse( `#${expressID}: ${own.name} ${problem} in ${this.versionLabel()}, ` +
        'which conway reads as IFC4X3_ADD2' )
    }

    if ( check.mask !== void 0 ) {

      const existing = this.fieldMasks.get( expressID )

      this.fieldMasks.set( expressID, Math.min( existing ?? check.mask, check.mask ) )
      // The overlay can no longer read past the record's own end.
      this.sharedTailRecords.delete( expressID )
    }
  }

  /**
   * The file's IFC 4.3 version, as a refusal names it.
   *
   * @return {string} e.g. `IFC4X3_RC2 (IFC 4.3 release candidate 2)`.
   */
  private versionLabel(): string {
    return `${this.version_} (${IFC4X3_VERSIONS[ this.version_ ].label})`
  }

  /**
   * Admit one record of a keyword with widened enumerations (rule 5): mask
   * each such field that holds a value only ADD2 has.
   *
   * @param expressID The record's express ID.
   * @param fields The keyword's widened fields.
   * @param buffer The parse window.
   * @param from Start of the record's first attribute.
   * @param end End of the record.
   */
  private admitWidened(
      expressID: number,
      fields: readonly Ifc4x3WidenedEnumField[],
      buffer: Uint8Array,
      from: number,
      end: number ): void {

    let masked: number[] | undefined

    for ( const field of fields ) {

      const value = ENUM_VALUE.exec( attributeText( buffer, from, end, field.field ) ?? '' )?.[ 1 ]

      // `$`, an IFC4 value, or anything that is not an enumeration value at
      // all: IFC4 decodes each of those exactly as it would in an IFC4 file.
      if ( value !== void 0 && field.values.includes( value.toUpperCase() ) ) {
        ( masked ??= [] ).push( field.field )
      }
    }

    if ( masked !== void 0 ) {
      this.maskedFields.set( expressID, masked )
    }
  }

  /** Forget everything a grow-and-restart abandoned (see the class comment). */
  private discardAbandonedParse(): void {
    this.seen_.fill( 0 )
    this.pending_ = []
    this.reasons_.clear()
    this.fieldMasks.clear()
    this.foreignTypes.clear()
    this.maskedFields.clear()
    this.alongCurveRecords.clear()
    this.sharedTailRecords.clear()
  }

  /**
   * @param reason A reason the file is ineligible.
   */
  private refuse( reason: string ): void {
    if ( this.reasons_.size < MAX_REASONS ) {
      this.reasons_.add( reason )
    }
  }

  /**
   * Decide eligibility over everything indexed.
   *
   * Eligibility is a claim about the WHOLE file, so a parse that stopped
   * short cannot establish it: records past the stop were never looked at,
   * and a keyword lookup whose record never completed was never attributed
   * (codex review of bldrs-ai/conway#718, P1 — a valid record followed by a
   * truncated `#2=IFCALIGNMENT(` came back SYNTAX_ERROR with a one-row index
   * and no reason recorded). IFC4 files keep the builder's warn-and-continue
   * on a partial parse; an IFC4X3 file fails closed instead, because a
   * partial index of it is exactly what #713's refusal exists to prevent.
   *
   * @param result How the private parse ended.
   * @throws {Ifc4x3IneligibleError} If the file is not eligible.
   */
  public decide( result: ParseResult ): void {

    if ( result !== ParseResult.COMPLETE ) {
      this.incomplete_ = true
      this.refuse( `the parse ended ${ParseResult[ result ]} before the whole file ` +
        'was checked' )
    }

    if ( this.headerProblem_ !== void 0 ) {
      this.refuse( this.headerProblem_ )
    }

    // After a complete parse every lookup has been attributed by a later
    // record's hook (a grow-and-restart re-parses, and so re-attributes, the
    // record it discarded), so a leftover one is a keyword no record owns.
    for ( const lookup of this.pending_ ) {
      this.refuse( `keyword ${lookup.name} was looked up in a record that never completed` )
    }

    this.pending_ = []

    for ( let typeID = 0; typeID < this.seen_.length; ++typeID ) {

      if ( this.seen_[ typeID ] === 0 ) {
        continue
      }

      const name = EntityTypesIfc[ typeID ]

      // Overridden and widened keywords were admitted, or refused, record by
      // record.
      if ( !ALLOWED_IFC4_KEYWORDS.has( name ) && !SHARED_OVERRIDES.has( typeID ) &&
           !WIDENED_ENUMS.has( typeID ) ) {

        const why = DECODE_COMPAT.incompatible[ name ] ??
          'IFC4-only and not in IFC4_ONLY_KEYWORDS_ALLOWED_IN_IFC4X3'

        this.refuse( `${name} does not decode identically under IFC4 (${why})` )
      }
    }

    if ( this.reasons_.size > 0 ) {
      throw new Ifc4x3IneligibleError(
          [ ...this.reasons_ ], { schema: this.version_, incomplete: this.incomplete_ } )
    }
  }
}


/**
 * The private build's `onHeaderParsed` hook. The caller routed here from a
 * header it classified as 4X3; this re-checks the header the private parse
 * itself produced, so the two can never disagree.
 *
 * @param header The parsed header.
 * @throws {Error} If the header is not IFC4X3.
 */
export function assertIfc4x3Header( header: StepHeader ): void {

  if ( selectIfcSchemaKindForHeader( header ) !== 'ifc4x3' ) {
    throw new Error( 'IFC4-compatible IFC4X3 route entered for a non-IFC4X3 header' )
  }
}


/** An eligible IFC4X3 file's IFC4 index, and the masks it must be read with. */
export interface Ifc4x3CompatIndex extends StreamingColumnarIndexResult< EntityTypesIfc > {

  /** Decoded-field counts for translated records, by express ID. */
  fieldMasks: ReadonlyMap< number, number >

  /** IFC4X3 types of foreign records, by express ID (see rule 6 above). */
  foreignTypes: ReadonlyMap< number, EntityTypesIfc4x3 >

  /**
   * Fields read as `$` by the IFC4 getters, by express ID: those holding an
   * enumeration value only ADD2 has (see rule 5 above).
   */
  maskedFields: ReadonlyMap< number, readonly number[] >

  /**
   * Directrix sweeps whose StartParam or EndParam is an IfcLengthMeasure
   * (a distance along), by express ID: IFC4 reads the field as `$`, and the
   * extractor sweeps them through the IFC4X3 overlay instead (see
   * Ifc4x3SharedOverride.parameterValueFields).
   */
  alongCurveRecords: ReadonlySet< number >

  /**
   * The field masks the IFC4X3 overlay reads with: `fieldMasks` less the
   * shared keywords' IFC4 prefixes. A shared keyword is the same entity in
   * both schemas, so the overlay, which reads ADD2's layout, can read the
   * tail IFC4 drops (IfcCartesianPointList2D.TagList, the string lines of a
   * sectioned solid, #880). A translated record keeps its mask: the overlay
   * reads it under its IFC4 target's name, whose ADD2 layout is not the
   * record's.
   */
  overlayFieldMasks: ReadonlyMap< number, number >
}


/**
 * Index an IFC4X3 file privately with the IFC4 schema plus translation,
 * and decide eligibility (see the module comment). Nothing the caller can
 * observe runs during the parse.
 *
 * @param source The whole file, from byte 0.
 * @param pool Parse window size.
 * @return {Ifc4x3CompatIndex} The index, on success.
 * @throws {Ifc4x3IneligibleError} If the file is not eligible.
 */
export function buildIfc4x3CompatIndex( source: ByteSource, pool: number ): Ifc4x3CompatIndex {

  const collector = new Ifc4x3EligibilityCollector()
  const parser = new StepParser< EntityTypesIfc >( collector.typeIndex )

  const built = buildColumnarIndexStreaming(
      source, parser, pool, collector.onRecordIndexed,
      new ColumnarIndexSink< EntityTypesIfc >(), collector.onHeaderParsed )

  collector.decide( built.result )

  return {
    ...built,
    fieldMasks: collector.fieldMasks,
    foreignTypes: collector.foreignTypes,
    maskedFields: collector.maskedFields,
    alongCurveRecords: collector.alongCurveRecords,
    overlayFieldMasks: overlayFieldMasks( collector ),
  }
}


/**
 * Cooperative twin of {@link buildIfc4x3CompatIndex}.
 *
 * @param source The whole file, from byte 0 (sync or async).
 * @param pool Parse window size.
 * @param onProgress Optional absolute byte-cursor progress. Byte counts
 * only, never records: safe to report before eligibility is decided.
 * @return {Promise<Ifc4x3CompatIndex>} The index, on success.
 * @throws {Ifc4x3IneligibleError} If the file is not eligible.
 */
export async function buildIfc4x3CompatIndexAsync(
    source: ReadableByteSource,
    pool: number,
    onProgress?: ( absoluteByteCursor: number ) => unknown ): Promise<Ifc4x3CompatIndex> {

  const collector = new Ifc4x3EligibilityCollector()
  const parser = new StepParser< EntityTypesIfc >( collector.typeIndex )

  const built = await buildColumnarIndexStreamingAsync(
      source, parser, pool, collector.onRecordIndexed, onProgress, void 0,
      new ColumnarIndexSink< EntityTypesIfc >(), collector.onHeaderParsed )

  collector.decide( built.result )

  return {
    ...built,
    fieldMasks: collector.fieldMasks,
    foreignTypes: collector.foreignTypes,
    maskedFields: collector.maskedFields,
    alongCurveRecords: collector.alongCurveRecords,
    overlayFieldMasks: overlayFieldMasks( collector ),
  }
}


/**
 * Construct the IFC4 model over an eligible 4X3 index, with its masks
 * applied before anything can read an entity.
 *
 * @param buffer Resident source, or undefined with `provider`.
 * @param index The compat index.
 * @param provider Optional windowed provider (store-backed opens).
 * @return {IfcStepModel} The model.
 */
export function ifc4x3CompatModel(
    buffer: Uint8Array | undefined,
    index: Ifc4x3CompatIndex,
    provider?: ConstructorParameters< typeof IfcStepModel >[ 2 ] ): IfcStepModel {

  const model = new IfcStepModel( buffer, index.columns, provider )

  applyIfc4x3CompatDecoding( model, index )

  return model
}


/**
 * Apply what an eligible 4X3 index must be read with to a model built over
 * it: the per-record field masks, and the typed-value fields of the shared
 * overrides. Call before anything reads an entity.
 *
 * @param model The model over the compat index.
 * @param index The compat index.
 */
export function applyIfc4x3CompatDecoding(
    model: IfcStepModel,
    index: Ifc4x3CompatIndex ): void {

  model.setFieldMasks( index.fieldMasks, index.maskedFields )
  model.setTypedValueFields( TYPED_VALUE_FIELDS )

  // Only when there is something foreign to read: an eligible file without
  // alignments keeps exactly the IFC4 pipeline it had.
  model.ifc4x3Overlay = index.foreignTypes.size > 0 || index.alongCurveRecords.size > 0 ?
    new Ifc4x3Overlay( model, index.foreignTypes, index.overlayFieldMasks, index.alongCurveRecords ) :
    void 0
}


/** Default pool for resident compat builds (matches the streamed opens). */
// eslint-disable-next-line no-magic-numbers
export const IFC4X3_COMPAT_POOL_BYTES = 1024 * 1024


const TARGET_EXPLICIT_COUNTS = new Map< EntityTypesIfc, number >(
    Object.entries( IFC4X3_TO_IFC4_TRANSLATIONS ).map( ( [ source, translation ] ) =>
      [ TRANSLATION_TARGET_IDS.get( source )!, translation.targetExplicitCount ] ) )


/**
 * The raw (web-ifc tape) arguments of a masked record: the decoded prefix
 * kept, every later position `null` (what `$` parses to) up to the IFC4
 * type's explicit-attribute count. web-ifc's generated `FromTape` reads its
 * arguments purely by position, so without this a translated
 * IFCFACILITYPART's `IFCROADPARTTYPEENUM(.ROADSEGMENT.)` would land in
 * IfcBuildingStorey's `Elevation`. The typed getters are masked separately
 * by StepModelBase.setFieldMasks; this is the same mask on the raw path.
 *
 * @param args The record's parsed raw arguments.
 * @param typeID The record's IFC4 type.
 * @param decodedFieldCount The record's mask (StepModelBase.fieldMaskOf).
 * @return {any[]} The masked arguments.
 */
export function maskRawArguments(
    args: readonly unknown[],
    typeID: EntityTypesIfc,
    decodedFieldCount: number ): unknown[] {

  const width = Math.max( TARGET_EXPLICIT_COUNTS.get( typeID ) ?? 0, decodedFieldCount )
  const masked = args.slice( 0, decodedFieldCount )

  while ( masked.length < width ) {
    masked.push( null )
  }

  return masked
}


/**
 * @param collector The eligibility collector, after the parse.
 * @return {Map<number, number>} Its field masks less the shared keywords'
 * prefixes (Ifc4x3CompatIndex.overlayFieldMasks).
 */
function overlayFieldMasks( collector: Ifc4x3EligibilityCollector ): Map< number, number > {
  return new Map( [ ...collector.fieldMasks ]
      .filter( ( [ expressID ] ) => !collector.sharedTailRecords.has( expressID ) ) )
}
