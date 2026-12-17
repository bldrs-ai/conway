import VERSION_LAYOUTS from './ifc4x3_ifc4_compat_gen/version_layouts.gen'


/**
 * The IFC 4.3 schema versions a file can declare, and how a record written
 * in one of them is read by the IFC4X3 route (bldrs-ai/conway#881).
 *
 * WHY. Conway reads IFC4X3 files against IFC4X3_ADD2: shared keywords with
 * IFC4's layout where the two agree (ifc4x3_ifc4_compat.ts), the alignment
 * family with ADD2's (the overlay, ifc4x3_overlay.ts). Real 4.3 files span
 * four release candidates and four releases, whose layouts differ from
 * ADD2's for a few dozen entities: attributes appended, dropped, reordered
 * or retyped (`IfcRoad` has 9 attributes in RC2 and 10 in ADD2;
 * `IfcTriangulatedFaceSet` puts Closed before Normals in IFC4X3). Read with
 * ADD2's layout, such a record decodes as something else, silently.
 *
 * THE RULE. A file is read as ADD2 record by record. For a version other
 * than ADD2, a record whose keyword has a different layout there is checked
 * against the rules generated for that keyword
 * (ifc4x3_ifc4_compat_gen/version_layouts.gen.ts, from
 * scripts/gen_ifc4x3_version_layouts.py). A record that passes reads the same
 * under ADD2's layout as under its own: the attributes that differ are
 * absent, or the record's own tokens say which layout it was written in. A
 * record that does not pass refuses the file, and the reason names the
 * record, the attribute and the version. That is "normalise to ADD2 where it
 * is provably the same, refuse by name where it is not": there is no
 * per-version reader, and no attribute is ever reinterpreted.
 *
 * The rules, per attribute position (see {@link Ifc4x3VersionRule}):
 *
 *  - `absent`: the two layouts mean different things here and a record
 *    can't say which it holds, so the field must be `$` (or past the
 *    record's end). ADD2's attribute is optional, so `$` reads the same.
 *  - `syntax`: the two layouts expect values with different first tokens (a
 *    list where the other has an enumeration), so a record written in
 *    ADD2's layout shows it. The field must be `$` where ADD2 allows it, or
 *    start with ADD2's token.
 *  - `values`: an enumeration this version has values ADD2 lacks; a record
 *    holding one refuses.
 *  - `keywords`: a select this version lets hold types ADD2's does not
 *    (IfcCurveMeasureSelect's IFCNONNEGATIVELENGTHMEASURE before ADD2); a
 *    record whose value is typed as one refuses.
 *  - `typed`: this version has one member of ADD2's select here, written
 *    untyped; ADD2 needs the type named (`IFCPARAMETERVALUE(0.5)`), so a
 *    bare value refuses.
 *  - `present`: optional here, required in ADD2; `$` refuses.
 *  - `never`: no record of this keyword in this version reads right as ADD2
 *    (a required attribute ADD2 lacks, or retyped with nothing to tell the
 *    two apart).
 *
 * The record's attribute count decides first when the two layouts differ in
 * length: a record with ADD2's count was written in ADD2's layout, and
 * needs no checks; one with neither count refuses. A record shorter than
 * ADD2 is masked at its own length, so ADD2's appended optional attributes
 * read as `$`; one longer is masked at ADD2's length once its extra
 * attributes are known to be `$`.
 *
 * Where a rule is marked `ifc4`, this version agrees with IFC4 at that
 * position, so a record conway decodes with IFC4's schema (any keyword IFC4
 * knows, not a foreign one) reads right whatever ADD2 says, and the rule is
 * skipped for it. That keeps an RC file's `IfcRelAssignsToGroup` with an
 * `IfcObjectTypeEnum` value, which ADD2 strips, open.
 *
 * Pre-release layouts of the alignment family are not admitted at all: a
 * release candidate's foreign records (IFC4X3_FOREIGN_KEYWORDS) are refused
 * by name (`foreignRecords: false`), whatever their layout, because the
 * alignment geometry conway evaluates follows ADD2's definitions, and the
 * candidates' meanings were still moving.
 *
 * SOURCE. buildingSMART publishes the release candidates' EXPRESS only on
 * its standards server. The generator reads the layouts from IfcOpenShell's
 * schema definitions, which are generated from those files; see the script.
 */
export interface Ifc4x3VersionRule {

  /** The attribute position, 0-based. */
  readonly field: number

  readonly rule: 'absent' | 'syntax' | 'values' | 'keywords' | 'typed' | 'present' | 'never'

  /** For `syntax`: ADD2's first token (`(`, `#`, `.`, `'`, `"` or `n`). */
  readonly token?: string

  /** For `syntax`: whether ADD2's attribute is optional. */
  readonly optional?: boolean

  /** For `values` and `keywords`: the values or type keywords that refuse. */
  readonly values?: readonly string[]

  /** Set where this version agrees with IFC4 (see above). */
  readonly ifc4?: boolean

  /** What differs, for the refusal's reason. */
  readonly why: string
}

/** One keyword's layout in a version, against ADD2's. */
export interface Ifc4x3VersionKeyword {

  /** Explicit attributes in this version. */
  readonly fields: number

  /** Explicit attributes in ADD2 (or IFC4, for an IFC4-only keyword). */
  readonly referenceFields: number

  readonly rules: readonly Ifc4x3VersionRule[]

  /** Concrete here, abstract in ADD2: no record of it reads as ADD2. */
  readonly abstractInReference?: boolean
}

/** Generated: keyword layouts per version, ADD2 excluded. */
export type Ifc4x3VersionLayouts =
  Readonly< Record< string, Readonly< Record< string, Ifc4x3VersionKeyword > > > >


/** What conway does with each IFC 4.3 FILE_SCHEMA spelling. */
export interface Ifc4x3Version {

  /** How the version is named in a refusal. */
  readonly label: string

  /** Whether alignment-family (foreign) records are read. */
  readonly foreignRecords: boolean
}


/**
 * Every IFC 4.3 FILE_SCHEMA spelling conway knows. A 4X3-family spelling not
 * listed here (`IFC4X3_RC5`, `IFC4X3_ADD3`) is refused by name
 * (`UnrecognizedIfc4x3SchemaError`), since nothing says what its layouts are.
 */
export const IFC4X3_VERSIONS: Readonly< Record< string, Ifc4x3Version > > = {
  IFC4X3_RC1: { label: 'IFC 4.3 release candidate 1', foreignRecords: false },
  IFC4X3_RC2: { label: 'IFC 4.3 release candidate 2', foreignRecords: false },
  IFC4X3_RC3: { label: 'IFC 4.3 release candidate 3', foreignRecords: false },
  IFC4X3_RC4: { label: 'IFC 4.3 release candidate 4', foreignRecords: false },
  IFC4X3: { label: 'IFC 4.3', foreignRecords: true },
  IFC4X3_TC1: { label: 'IFC 4.3 TC1', foreignRecords: true },
  IFC4X3_ADD1: { label: 'IFC 4.3 ADD1', foreignRecords: true },
  IFC4X3_ADD2: { label: 'IFC 4.3 ADD2', foreignRecords: true },
}


/** The version every other is read as. */
export const IFC4X3_REFERENCE_VERSION = 'IFC4X3_ADD2'


/**
 * The keyword layouts of a version that differ from ADD2's.
 *
 * @param version An {@link IFC4X3_VERSIONS} key.
 * @return {object | undefined} Its keywords, or undefined for ADD2.
 */
export function versionLayouts(
    version: string ): Readonly< Record< string, Ifc4x3VersionKeyword > > | undefined {

  return version === IFC4X3_REFERENCE_VERSION ? void 0 : VERSION_LAYOUTS[ version ]
}


/**
 * The first token of a STEP attribute's text, as a version rule names it:
 * `$`, `*`, `#`, `(`, `.`, `'`, `"`, `n` for a number, or `T` for a typed
 * value (`IFCLABEL('x')`).
 *
 * @param text The attribute's text.
 * @return {string} Its token.
 */
export function attributeToken( text: string ): string {

  const first = text.charAt( 0 )

  if ( /[-0-9+]/.test( first ) ) {
    return 'n'
  }

  if ( /[A-Za-z]/.test( first ) ) {
    return 'T'
  }

  return first
}


/** What checking one record against its version's rules decided. */
export interface Ifc4x3VersionCheck {

  /** Why the record can't be read as ADD2, if it can't. */
  readonly problems: string[]

  /**
   * Fields to decode, when the record's length differs from ADD2's: the
   * rest read as `$` (`StepModelBase.setFieldMasks`).
   */
  readonly mask?: number
}


/**
 * Check one record of a keyword whose layout differs in its version.
 *
 * @param entry The keyword's layout in the version.
 * @param fieldCount The record's attribute count.
 * @param fieldText Reads attribute `i`'s text (undefined past the end).
 * @param options Which rules apply.
 * @param options.before Attributes at or past this are masked anyway (a
 * translated record's decoded prefix).
 * @param options.kept Attributes at or past this are discarded by a shared
 * override (IFC4X3_SHARED_OVERRIDES' `decodedPrefix`): their rules don't
 * apply, but the record's length is still checked and masked.
 * @param options.skip Attributes another check owns (a shared override's
 * IfcParameterValue fields).
 * @param options.ifc4Reader Whether IFC4's schema decodes the record.
 * @return {Ifc4x3VersionCheck} The problems, and the mask to apply.
 */
export function checkVersionRecord(
    entry: Ifc4x3VersionKeyword,
    fieldCount: number,
    fieldText: ( index: number ) => string | undefined,
    options: {
      before?: number,
      kept?: number,
      skip?: readonly number[],
      ifc4Reader: boolean,
    } ):
    Ifc4x3VersionCheck {

  const problems: string[] = []
  const ruled = Math.min( options.before ?? Infinity, options.kept ?? Infinity )

  if ( entry.abstractInReference === true && options.before === void 0 ) {
    return { problems: [ 'is abstract in IFC4X3_ADD2' ] }
  }

  // A translated record (`before` set) is decoded as its IFC4 target up to
  // the translation's prefix and masked past it, so its length says nothing
  // the rules below need.
  if ( entry.fields !== entry.referenceFields && options.before === void 0 ) {

    if ( fieldCount === entry.referenceFields ) {
      // Written in ADD2's layout.
      return { problems }
    }

    if ( fieldCount !== entry.fields ) {
      return { problems: [
        `has ${fieldCount} attributes, where this version has ${entry.fields} ` +
        `and IFC4X3_ADD2 ${entry.referenceFields}` ] }
    }
  }

  for ( const rule of entry.rules ) {

    if ( rule.field >= ruled || options.skip?.includes( rule.field ) === true ||
      ( rule.ifc4 === true && options.ifc4Reader ) ) {
      continue
    }

    const text = fieldText( rule.field )
    const absent = text === void 0 || text === '$'
    let ok: boolean

    switch ( rule.rule ) {
      case 'absent':
        ok = absent
        break
      case 'syntax':
        ok = absent ? rule.optional === true : attributeToken( text! ) === rule.token
        break
      case 'present':
        ok = !absent
        break
      case 'values': {
        const value = /^\.([A-Z0-9_]+)\.$/i.exec( text ?? '' )?.[ 1 ]?.toUpperCase()
        ok = value === void 0 || !rule.values!.includes( value )
        break
      }
      case 'keywords': {
        const keyword = /^[A-Z][A-Z0-9_]*/i.exec( text ?? '' )?.[ 0 ]?.toUpperCase()
        ok = keyword === void 0 || !rule.values!.includes( keyword )
        break
      }
      case 'typed':
        ok = absent || attributeToken( text! ) === 'T'
        break
      default:
        ok = false
    }

    if ( !ok ) {
      problems.push( `attribute ${rule.field} (${rule.why})` )
    }
  }

  const mask = entry.fields !== entry.referenceFields && options.before === void 0 ?
    Math.min( entry.fields, entry.referenceFields ) : void 0

  return { problems, mask }
}
