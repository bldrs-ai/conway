/**
 * The IFC4X3-only entity keywords an IFC4 parse of an IFC4X3 file may
 * translate to an IFC4 type, and how much of each translated record may be
 * decoded as that IFC4 type. Consumed by `ifc4x3_ifc4_compat.ts` (the
 * eligibility gate and the private index build) and by
 * `ifc4x3_decode_compat_derive.ts` (which re-checks every entry below
 * against the two EXPRESS schemas — see `translationChecks` there, asserted
 * clean by ifc4x3_decode_compat_derive.test.ts).
 *
 * WHAT A NEW ENTRY MUST SATISFY, and why:
 *
 * 1. `target` is a CONCRETE IFC4 entity. The IFC4 model constructs records
 *    from `schema.constructors[typeID]`, which is `undefined` for abstract
 *    types — an abstract target would silently drop every translated record.
 *
 * 2. Attributes [0, `decodedPrefix`) of the IFC4X3 source and the IFC4
 *    target are decode-compatible position by position, under the same rule
 *    the shared-keyword compatibility set uses (ifc4x3_decode_compat_derive.ts).
 *    Only this prefix is ever decoded as the target type.
 *
 * 3. Every target attribute at index >= `decodedPrefix` is OPTIONAL in IFC4.
 *    Those positions are MASKED: the typed getters read them as `$`
 *    (StepModelBase.setFieldMasks / StepEntityBase.getOffsetAndEndCursor),
 *    and the compat surface's `getRawLineData` truncates the raw arguments
 *    to the prefix and pads them with `null` up to `targetExplicitCount`.
 *    `$` is only a legal value for an OPTIONAL attribute, so masking a
 *    required one would present an invalid IFC4 record rather than an
 *    absent value.
 *
 * 4. `targetExplicitCount` is the IFC4 target's explicit-attribute count
 *    (inverses excluded). It sizes the null padding above, so web-ifc's
 *    positional `FromTape` sees exactly the target's layout.
 *
 * Why the mask and not a "longest safe prefix" alone: the tail is where the
 * hazard is. IFC4X3 RC2's IfcFacilityPart carries
 * `IFCROADPARTTYPEENUM(.ROADSEGMENT.)` (a typed select) at index 9, which is
 * IFC4 IfcBuildingStorey's `Elevation` (an IfcLengthMeasure REAL). Decoded
 * unmasked, the storey getter would return null-on-error or throw, and
 * web-ifc's `FromTape` would put the select object into `Elevation`. That
 * mis-typing is how the rejected alias approach corrupted properties.
 *
 * RC2 vs ADD2: files in the wild declare IFC4X3_RC2 (KIT-Simple-Road does),
 * but conway generates, and this table is checked, against IFC4X3_ADD2.
 * The two disagree in the TAILS of these very entities: RC2 IfcRoad has 9
 * attributes and ADD2 adds PredefinedType at index 9; RC2 IfcFacilityPart
 * has 11 (…, CompositionType, then a typed-select PredefinedType such as
 * `IFCROADPARTTYPEENUM(.ROADSEGMENT.)`, then a facility-usage enum such as
 * `.LONGITUDINAL.`), while ADD2 IfcFacilityPart is abstract with 10, index 9
 * being UsageType. The shared prefixes below (IfcSpatialStructureElement's
 * 9 for the spatial pair, IfcElement's 8 for the element pair) are identical
 * in RC2, ADD2 and IFC4. So translation is sound on the prefix, and the
 * mask is exactly what makes the RC2/ADD2 tail differences irrelevant.
 * Phase 2b (generic 4x3 extraction, bldrs-ai/conway#280) should note that
 * the ADD2 module itself mis-decodes an RC2 IfcFacilityPart's index 9.
 *
 * NavTree/properties show the IFC4 target class name (a kerb shows as
 * IfcBuildingElementProxy). That is a documented limitation: carrying the
 * IFC4X3 name through web-ifc's numeric type codes is not contained.
 */
export interface Ifc4x3Translation {

  /** The IFC4 entity name (upper case, as a STEP keyword) decoded as. */
  readonly target: string

  /** Number of leading attributes decoded as `target`; the rest are masked. */
  readonly decodedPrefix: number

  /** IFC4 `target`'s explicit-attribute count (see rule 4 above). */
  readonly targetExplicitCount: number
}


export const IFC4X3_TO_IFC4_TRANSLATIONS: Readonly<Record<string, Ifc4x3Translation>> = {

  // Spatial pair: aggregation (IfcRelAggregates) and containment
  // (IfcRelContainedInSpatialStructure) must resolve to IFC4 spatial
  // structure elements for the spatial tree to build. Prefix 9 is
  // IfcSpatialStructureElement's layout, ending at CompositionType. IFC4
  // IfcBuilding's tail (ElevationOfRefHeight, ElevationOfTerrain,
  // BuildingAddress) and IfcBuildingStorey's (Elevation) are all OPTIONAL,
  // so they read as absent.
  IFCROAD: { target: 'IFCBUILDING', decodedPrefix: 9, targetExplicitCount: 12 },
  IFCFACILITYPART: { target: 'IFCBUILDINGSTOREY', decodedPrefix: 9, targetExplicitCount: 10 },

  // Element pair: IfcElement's 8 attributes, ending at Tag. Index 8 is
  // PredefinedType on both sides, but of different enums
  // (IfcPavementTypeEnum / IfcKerbTypeEnum vs
  // IfcBuildingElementProxyTypeEnum). A value such as `.FLEXIBLE.` has no
  // proxy counterpart, and IFC4's decoder would silently turn it into null
  // (nullOnErrors) or throw (strict). So index 8 is masked: PredefinedType
  // always reads as absent, whatever the file says, including a value that
  // happens to share a name (`.NOTDEFINED.`).
  IFCPAVEMENT: { target: 'IFCBUILDINGELEMENTPROXY', decodedPrefix: 8, targetExplicitCount: 9 },
  IFCKERB: { target: 'IFCBUILDINGELEMENTPROXY', decodedPrefix: 8, targetExplicitCount: 9 },

  // ifc-111: the infrastructure elements that carry alignment-placed
  // bodies (the bSI alignment samples and web-ifc's Viadotto Acerno), on
  // the same element-pair rule. IfcBuiltElement has no PredefinedType at
  // all; for the others index 8 is their own enum, masked as above.
  IFCBUILTELEMENT: { target: 'IFCBUILDINGELEMENTPROXY', decodedPrefix: 8, targetExplicitCount: 9 },
  IFCCOURSE: { target: 'IFCBUILDINGELEMENTPROXY', decodedPrefix: 8, targetExplicitCount: 9 },
  IFCEARTHWORKSFILL: { target: 'IFCBUILDINGELEMENTPROXY', decodedPrefix: 8, targetExplicitCount: 9 },
  IFCBEARING: { target: 'IFCBUILDINGELEMENTPROXY', decodedPrefix: 8, targetExplicitCount: 9 },

  // IfcSignal is an IfcFlowTerminal in ADD2, not a built element. Its IFC4
  // supertype is concrete and ends at Tag, so it translates to that: as a
  // proxy it would fall outside the IfcDistributionFlowElement that
  // IfcRelFlowControlElements and IfcRelConnectsPortToElement declare, and
  // those two would stop decoding identically.
  IFCSIGNAL: { target: 'IFCFLOWTERMINAL', decodedPrefix: 8, targetExplicitCount: 8 },

  // IfcReferent (ADD2: IfcProduct's 7, then an OPTIONAL PredefinedType) is
  // a positioning element: a station or reference marker along an
  // alignment, usually with a Body of its own (bSI's
  // linear-placement-of-signal sample has 23, web-ifc's Viadotto Acerno 89,
  // and web-ifc draws them). It translates on IfcProduct's prefix (7) to a
  // proxy, so its body is drawn where its IfcLinearPlacement puts it. The
  // proxy's Tag and PredefinedType are masked and read as absent.
  IFCREFERENT: { target: 'IFCBUILDINGELEMENTPROXY', decodedPrefix: 7, targetExplicitCount: 9 },

  // ifc-111: the other facilities and their parts, on the spatial-pair
  // rule (prefix 9, IfcSpatialStructureElement's layout). ADD2 IfcRoadPart,
  // IfcBridgePart and IfcRailwayPart are IfcFacilityPart subtypes, so the
  // IFCFACILITYPART reasoning above applies to their tails unchanged.
  IFCBRIDGE: { target: 'IFCBUILDING', decodedPrefix: 9, targetExplicitCount: 12 },
  IFCRAILWAY: { target: 'IFCBUILDING', decodedPrefix: 9, targetExplicitCount: 12 },
  IFCMARINEFACILITY: { target: 'IFCBUILDING', decodedPrefix: 9, targetExplicitCount: 12 },
  IFCROADPART: { target: 'IFCBUILDINGSTOREY', decodedPrefix: 9, targetExplicitCount: 10 },
  IFCBRIDGEPART: { target: 'IFCBUILDINGSTOREY', decodedPrefix: 9, targetExplicitCount: 10 },
  IFCRAILWAYPART: { target: 'IFCBUILDINGSTOREY', decodedPrefix: 9, targetExplicitCount: 10 },
  IFCFACILITYPARTCOMMON: { target: 'IFCBUILDINGSTOREY', decodedPrefix: 9, targetExplicitCount: 10 },

  // ifc-111: the types of the elements above. IfcTypeProduct is IFC4's
  // concrete root of every element type and ends at Tag (8 attributes), so
  // RepresentationMaps, the one attribute geometry reads, is kept.
  // ElementType (index 8) and PredefinedType (index 9, a required enum IFC4
  // has no counterpart for) are past the target's layout and never read.
  IFCBUILTELEMENTTYPE: { target: 'IFCTYPEPRODUCT', decodedPrefix: 8, targetExplicitCount: 8 },
  IFCCOURSETYPE: { target: 'IFCTYPEPRODUCT', decodedPrefix: 8, targetExplicitCount: 8 },
  IFCPAVEMENTTYPE: { target: 'IFCTYPEPRODUCT', decodedPrefix: 8, targetExplicitCount: 8 },
  IFCKERBTYPE: { target: 'IFCTYPEPRODUCT', decodedPrefix: 8, targetExplicitCount: 8 },
  IFCBEARINGTYPE: { target: 'IFCTYPEPRODUCT', decodedPrefix: 8, targetExplicitCount: 8 },
  IFCSIGNALTYPE: { target: 'IFCTYPEPRODUCT', decodedPrefix: 8, targetExplicitCount: 8 },
}


/**
 * IFC4X3-only keywords an eligible file may carry as FOREIGN records
 * (ifc-111): the alignment family, which has no IFC4 counterpart to
 * translate to. The IFC4 parse indexes a foreign record with no IFC4 type
 * (`COLUMN_UNDEFINED_TYPE`), so nothing in the IFC4 pipeline can construct
 * or mis-decode it, and the eligibility collector records its IFC4X3 type
 * by express ID. Geometry reaches it through the IFC4X3 overlay
 * (`ifc4x3_overlay.ts`), a second model over the same index in the
 * generated IFC4X3 schema, from the few IFC4 seams that can refer to one:
 * a product's ObjectPlacement (IfcLinearPlacement) and a shape
 * representation's Items (IfcSectionedSolidHorizontal).
 *
 * An IFC4 record may refer to a foreign one only where IFC4 decodes the
 * reference as absent rather than wrong: an OPTIONAL single reference reads
 * as null, and a reference inside an aggregate is skipped by the readers
 * that are taught to (`representation.Items` through the overlay). The
 * relationships that hold alignments (IfcRelNests, IfcRelAggregates,
 * IfcRelPositions, IfcRelContainedInSpatialStructure) are not read for
 * geometry.
 *
 * Only admitted under a released IFC 4.3 header (IFC4X3, TC1, ADD1, ADD2),
 * each record checked against its version's layout (ifc4x3_versions.ts).
 * The release candidates carry earlier layouts and meanings of several of
 * these entities (RC2's IfcAlignmentHorizontalSegment and IfcCurveSegment
 * differ from ADD2's), and the overlay decodes with ADD2, so a release
 * candidate's file with any of them is refused by name.
 */
export const IFC4X3_FOREIGN_KEYWORDS: ReadonlySet<string> = new Set( [

  // The alignment and its layouts (business logic; never read for
  // geometry, admitted so that a file carrying them can open).
  'IFCALIGNMENT',
  'IFCALIGNMENTHORIZONTAL',
  'IFCALIGNMENTVERTICAL',
  'IFCALIGNMENTCANT',
  'IFCALIGNMENTSEGMENT',
  'IFCALIGNMENTHORIZONTALSEGMENT',
  'IFCALIGNMENTVERTICALSEGMENT',
  'IFCALIGNMENTCANTSEGMENT',
  'IFCRELPOSITIONS',
  'IFCRELADHERESTOELEMENT',

  // The geometric representation: curves, their segments and parents.
  'IFCGRADIENTCURVE',
  'IFCSEGMENTEDREFERENCECURVE',
  'IFCCURVESEGMENT',
  'IFCCLOTHOID',
  'IFCCOSINESPIRAL',
  'IFCSINESPIRAL',
  'IFCSECONDORDERPOLYNOMIALSPIRAL',
  'IFCTHIRDORDERPOLYNOMIALSPIRAL',
  'IFCSEVENTHORDERPOLYNOMIALSPIRAL',
  'IFCPOLYNOMIALCURVE',

  // Placement along a curve, and the solid built along one.
  'IFCPOINTBYDISTANCEEXPRESSION',
  'IFCAXIS2PLACEMENTLINEAR',
  'IFCLINEARPLACEMENT',
  'IFCSECTIONEDSOLIDHORIZONTAL',

  // Built along a curve too (#880): the sectioned surface and its open
  // cross profile, and the sweep whose reference rolls with the directrix.
  'IFCSECTIONEDSURFACE',
  'IFCOPENCROSSPROFILEDEF',
  'IFCDIRECTRIXDERIVEDREFERENCESWEPTAREASOLID',
] )


/**
 * IFC4 entity keywords that do not exist in IFC4X3 ADD2 but may still
 * appear in an eligible IFC4X3 file. There is no ADD2 layout to compare
 * against, so each entry is a deliberate decision, never a blanket
 * allowance. Anything IFC4-only that is not listed here refuses the file.
 *
 * - IFCPRESENTATIONSTYLEASSIGNMENT: an IFC4 type (deprecated there, removed
 *   in ADD2) that exporters still write with IFC4's own layout (a single
 *   `Styles` set) as the IfcStyledItem.Styles indirection. KIT-Simple-Road
 *   routes all 66 of its surface styles through it. Decoding it with IFC4's
 *   definition is exactly how it was written.
 */
export const IFC4_ONLY_KEYWORDS_ALLOWED_IN_IFC4X3: ReadonlySet<string> = new Set( [
  'IFCPRESENTATIONSTYLEASSIGNMENT',
] )


/**
 * How a SHARED keyword whose ADD2 layout differs from IFC4's may still be
 * decoded with IFC4's definition (ifc-111, design/new/core-extractor.md §3
 * and §6 step 1). Each entry lifts one row of the derived table's
 * `incompatible` set, for records the eligibility gate has checked one by
 * one. A keyword listed here is admitted only as the keyword of a simple
 * top-level record; inside a complex instance it still refuses the file.
 *
 * Re-checked against both EXPRESS schemas by
 * `ifc4x3_decode_compat_derive.ts#deriveIfc4x3DecodeCompat`
 * (`overrideChecks`, asserted clean by ifc4x3_decode_compat_derive.test.ts):
 * every position not named below must still be decode-compatible under the
 * shared-keyword rule.
 */
export interface Ifc4x3SharedOverride {

  /**
   * IFC4's explicit-attribute count, when ADD2 appends attributes after it.
   * Every appended attribute must be OPTIONAL in ADD2. The record is masked
   * at this count (the same `setFieldMasks` mechanism as a translation), so
   * the typed getters and the raw (web-ifc tape) arguments both present the
   * IFC4 layout. Omitted when both layouts have the same length.
   */
  readonly decodedPrefix?: number

  /**
   * Positions where IFC4 declares `IfcParameterValue` (a REAL, written
   * bare) and ADD2 declares `IfcCurveMeasureSelect`, a select that must be
   * written typed: `IFCPARAMETERVALUE(0.)` or `IFCLENGTHMEASURE(2.5)`.
   * The gate admits `$`, a bare REAL and `IFCPARAMETERVALUE(<real>)` here,
   * and the model strips the wrapper before IFC4's `extractNumber` reads it
   * (StepModelBase.setTypedValueFields). `IFCLENGTHMEASURE` is a
   * distance along the directrix, not a curve parameter, and IFC4 has no
   * way to say so: under a header that admits foreign records (IFC4X3_ADD2)
   * the field is masked for IFC4, which reads it as `$`, and the record is
   * listed in `Ifc4x3CompatIndex.alongCurveRecords`, so the extractor
   * sweeps it through the IFC4X3 overlay by distance along (ifc-111).
   * Under any other header it refuses the file.
   */
  readonly parameterValueFields?: readonly number[]

  /**
   * Positions OPTIONAL in ADD2 but required in IFC4, with the same type
   * otherwise. The gate admits a record only when every one of them holds
   * a value (is not `$`): such a record is a valid IFC4 record as written.
   */
  readonly presentFields?: readonly number[]
}


export const IFC4X3_SHARED_OVERRIDES: Readonly<Record<string, Ifc4x3SharedOverride>> = {

  // ADD2 appends PredefinedType (OPTIONAL IfcAnnotationTypeEnum) after
  // IfcProduct's 7. It classifies the annotation (ASBUILTAREA, CONTOURLINE,
  // …) and has no bearing on its representation, which is all IFC4's
  // extraction reads.
  IFCANNOTATION: { decodedPrefix: 7 },

  // ADD2 appends TagList (OPTIONAL LIST OF IfcLabel): labels for the points,
  // never part of the geometry. CoordList, the only IFC4 attribute, is
  // unchanged.
  IFCCARTESIANPOINTLIST2D: { decodedPrefix: 1 },
  IFCCARTESIANPOINTLIST3D: { decodedPrefix: 1 },

  // ADD2 moves StartParam/EndParam up to IfcDirectrixCurveSweptAreaSolid and
  // retypes both as IfcCurveMeasureSelect. Positions and meaning are IFC4's
  // when the value is an IfcParameterValue.
  IFCFIXEDREFERENCESWEPTAREASOLID: { parameterValueFields: [ 3, 4 ] },
  IFCSURFACECURVESWEPTAREASOLID: { parameterValueFields: [ 3, 4 ] },

  // ADD2 makes Name OPTIONAL. Georeferenced infrastructure files carry one
  // (the bSI alignment samples name the EPSG code), and with a name the
  // record is IFC4's. Without one the file stays refused.
  IFCPROJECTEDCRS: { presentFields: [ 0 ] },
}
