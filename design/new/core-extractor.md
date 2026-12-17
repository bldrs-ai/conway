# A combined IFC/STEP core extractor

Status: design notes, 2026-12-09. Written alongside the first shared slice (plane angle
and conversion-based units, `src/core/named_units.ts`) and as the plan for `ifc-111`.
Roadmap §5 holds the convergence state: what is shared, what the duplication has cost and
which differences stay. This doc covers what that section leaves open. It says what one
extractor has to know to serve every format we read, and the formats we have considered
next to them. It also gives the order in which to build it.

## 1. The decision this serves

`ifc-111` (IFC4X3 as a schema of its own, plus alignment) can be built in two ways:

- as a third copy of the ISO 10303-42 extraction, beside `src/ifc/ifc_geometry_extraction.ts`
  (10.4 k lines) and `src/AP214E3_2010/ap214_geometry_extraction.ts` (8.6 k lines); or
- as the first user of a shared extractor that reads part-42 entities through a
  schema-neutral view.

Recommendation: the second, built incrementally. Do not start with a big-bang merge of the
two existing files. Lift one entity family at a time into `src/core`, with both existing
extractors calling it. IFC4X3 then lands as a third, thin caller. The slices so far show the
shape. Each was a module that both formats call, with a fixture per format:

| Shared module | What moved into it | Callers |
|---|---|---|
| `core/csg_primitives.ts` | sphere, cylinder, cone and pyramid meshes | IFC (STEP's `csg_primitive` select is the next caller) |
| `core/curve_parameter_trim.ts` | parameter-span trims of composite and poly curves | IFC, AP214 |
| `core/unit_direction.ts` | normalising directions with a guard on zero length | IFC, AP214 |
| `core/named_units.ts` | SI prefixes, conversion-based units, conic and plane angle conversion | IFC, AP214 |
| `core/free_bspline_surface.ts` | B-spline surface without a placement | IFC, AP214 |
| conway-geom `SweepWithReference` | frame transport along a directrix (Rodrigues, not re-seeded) | IFC sweeps; AP214 `swept_surface` and IFC4X3 sectioned solids next |
| conway-geom `prism_openings.h` | 2D cut of openings through a prism host | IFC voids; any STEP boolean with the same shape |
| conway-geom `mesh_closure.h` | closure measure and the retry with a grown cutter | every boolean |

Each row went in without a schema-neutral view. The callers pass plain numbers and
natives. That works up to a point: it stops when the shared code has to *walk* entities,
not just compute on values. A curve extractor has to recurse into the basis curve; a
placement reads its axes. Section 3 is the view needed past that point.

## 2. The format family

The formats we read today, with the nearby ones we have discussed. The extractor's view has
to absorb every difference in the third column. Anything in the fourth column is
out of the extractor's scope and lives in the format's adapter.

| Format | Read today as | Part-42 differences the view must absorb | Adapter-only |
|---|---|---|---|
| IFC2X3 | IFC4 generated module (no 2x3 module; `selectIfcSchemaKind('IFC2X3') === 'ifc4'`) | `IfcSIUnit` attribute order (#788, handled in the parser). No tessellated face sets, indexed poly curves or advanced B-rep, so subsets only. `IfcCompositeCurveSegment` has no `IfcCurveSegment` sibling | Spatial structure, `IfcRelVoidsElement` |
| IFC4 (ADD2 TC1) | `src/ifc/ifc4_gen` | Baseline | same |
| IFC4X3 ADD2 | IFC4 generated module, for files whose content decodes as IFC4 once translated (`ifc4x3_ifc4_translation.ts`); refused otherwise | `IfcParameterValue` written as a typed value where IFC4 declares REAL (the swept fixtures' `StartParam`). `IfcCartesianPointList3D` gains `TagList`. `IfcAnnotation` gains an attribute. (All three decoded since ifc-111's first slice, §3.) New: `IfcCurveSegment`, `IfcSegmentedReferenceCurve`, `IfcGradientCurve`, the spirals (`IfcClothoid`, `IfcSine/CosineSpiral`, `IfcSecond/ThirdOrderPolynomialSpiral`, `IfcSeventhOrderPolynomialSpiral`), `IfcPolynomialCurve`, `IfcOffsetCurveByDistances`, `IfcPointByDistanceExpression`, `IfcAxis2PlacementLinear`, `IfcSectionedSolidHorizontal`, `IfcSectionedSurface`, `IfcTriangulatedIrregularNetwork` | `IfcAlignment` nesting, `IfcLinearPlacement` on products, facility types |
| IFC4X3 TC1 / IFC4X4 (near) | Refused (`UnrecognizedIfc4x3SchemaError`) | Small edits over ADD2 as published so far. The adapter should key on the generated attribute table, not on schema name strings, so a corrigendum is a regenerate and not a code change | same |
| IFC5 / IFCX (near) | Not read | Not part 21 and not part 42 at the core: JSON documents composed in layers, with geometry mostly as USD-style meshes and curves. Shares units (metres) and the scene and material model, not the entity extractor | Whole pipeline: a separate decoder that writes `core` scene nodes directly |
| ifcXML / STEP-XML, part 28 (near) | Not read | Same schemas, another encoding. Needs an index that yields the same entity view, not another extractor | Tokenizer and index |
| AP214 ed3 (`AUTOMOTIVE_DESIGN`) | `src/AP214E3_2010` | Baseline for STEP. Units per representation context (§4). `PARAMETER_VALUE` trims in the context's plane angle unit | Product, PDS, NAUO, occurrence paths |
| AP203 ed1 (`CONFIG_CONTROL_DESIGN`) and ed2 | AP214 parser (fall-through, measured at 0.035% unknown instances, none geometric; step-support.md) | Edition 1's own attribute orders on a few product entities, none of them part 42 | same |
| AP242 ed1–3 | AP214 parser by detection alias (#480) | Part-42 geometry is a superset of AP214's. Edition 2 adds tessellation (`tessellated_shell`, `triangulated_face`, `complex_triangulated_surface_set`, `coordinates_list`). These are the same part-42 edition-4 entities as IFC4's `IfcTriangulatedFaceSet` and `IfcCartesianPointList3D`, under STEP names. One tessellation reader should serve both | PMI, the managed model structure |
| AP209 (near) | Not read | Analysis meshes (part 104), not part 42: nodes and elements, with no curves or surfaces to evaluate | Whole decode beside the extractor; feeds the mesh path |
| CIS/2 LPM6 (near) | Not read | Part-42 placements and curves, plus steel section profiles that map onto IFC's parametric `IfcProfileDef` set (I, C, L, T, tube). A CIS/2 adapter would reuse IFC's profile code, which is the case for moving `*_model_profile` into core early | Analysis and design models, joint structure |

What the table says about the core:

1. **Part 42 is the shared vocabulary.** Every row but IFCX and AP209 draws its geometry from
   the same resource schema. The differences inside part 42 are entity names (`IfcTrimmedCurve`
   against `trimmed_curve`), attribute names (`Trim1` against `trim_1`), and a handful of
   order and typing edits between editions. The geometry itself does not differ.
2. **Profiles and sweeps are not IFC-only for long.** CIS/2 sections and IFC4X3 sectioned solids
   both need them. AP242's swept surfaces use the same frame transport as IFC sweeps.
3. **Tessellation is one reader.** IFC4's face sets, IFC4X3's TIN and AP242's tessellated shells
   are one part-42 edition-4 structure.
4. **Units and identity are the adapter's job.** A part-42 value is never in absolute units on
   its own. The view answers "what unit is this in" (§4). Identity (express ID, occurrence path)
   never reaches the extractor; it gets a local ID and hands back geometry.

## 3. The schema-neutral view

The generated trees share no base type, so the view is an adapter per schema. It has to
avoid two costs: a hand-written mirror of 300 entities, and a per-call indirection on hot
paths (the extractors run per face).

**Generated, not hand-written.** The code generator already reads both EXPRESS schemas. It
can emit, per schema, a table from the schema's entity to a neutral kind:

- names matched after normalisation (`IfcTrimmedCurve` → `trimmed_curve`, `Trim1` → `trim_1`);
- attributes by position, with the generator failing the build when two schemas disagree
  on the order or type of a matched attribute, so every divergence is written down as an
  override (the IFC4X3 `IfcParameterValue` typing; AP203 ed1's orders);
- enums by member name. The generated `si_prefix` and `IfcSIPrefix` already agree on names
  and values, which is why `named_units.ts` could take a prefix name and work for both.

The output is a `Part42View` per schema: `kindOf(entity)`, then typed accessors per kind
(`trimmedCurve.basis(entity)`, `trimmedCurve.trim1(entity)`, …). Each accessor is a direct
call to the generated getter, so a JIT inlines it and there is no lookup per field.

**Shared code takes `(view, entity)`.** For example `extractTrimmedCurve(view, entity)`. It
recurses through `view.curve.kindOf(basis)`, and never sees `IfcTrimmedCurve` or
`trimmed_curve`. The existing extractors become thin dispatchers for the entities they
haven't moved yet.

**What the view does not cover.** Product structure, voids, materials, styling and identity
stay in each format's scene builder, per roadmap §5's "differences that stay". The styled-item
walk is already shared (#750) because presentation (part 46) is common too, and is the
model for doing the same with materials once both caches are lifted.

**Cost check before building it.** The plan was to generate the table for IFC4 against
AP214 first, count the matched entities and the overrides, and treat more than a few dozen
overrides as the sign the view is the wrong cut. The first pair measured (ifc-111, 2026-12-09)
is IFC4 against IFC4X3 ADD2, because that is the pair §6 step 1 needs. IFC4 against AP214 is
still to measure, and it is the harder pair: it differs in names, not just in edits.

The count compares explicit attributes, supertypes first, parsed from the two vendored EXPRESS
files with `parseExpressSchema` / `flatLayout` (`src/ifc/ifc4x3_decode_compat_derive.ts`). The
generated modules can't be compared directly, because their reflection lists inverse
attributes as positional fields.

| | Count |
|---|---:|
| Entities, IFC4 / ADD2 | 777 / 876 |
| In both | 760 |
| IFC4 only / ADD2 only | 17 / 116 |
| In both, identical attribute list (name, type, rank, optional) | 714 |
| … of which an enum or select domain differs (mostly wider `PredefinedType` enums) | 94 |
| In both, attribute list differs (added, removed, retyped, renamed) | 46 |
| IFC4 entities the IFC4 extraction names (`ifc_geometry_extraction.ts`, the curve, profile, geometry and material modules, the scene builder, dispatch) | 157 |
| … also in ADD2 | 156 |
| … whose attribute list differs | 14 |

The 32 of the 46 that the extractor doesn't name are mostly renames and property,
relationship and unit entities. The few geometric ones are reached through a supertype or a
representation: the boundary curves, `IfcAnnotation`, and `IfcSweptDiskSolidPolygonal`, whose
`FilletRadius` widens to a non-negative length with the same REAL value. The 14 that the
extractor does name are:

| Entity | ADD2 change | What decoding needs |
|---|---|---|
| `IfcAxis1Placement`, `IfcAxis2Placement2D/3D` (and their abstract `IfcPlacement`) | `Location` widens `IfcCartesianPoint` → `IfcPoint` | Nothing for points IFC4 has. `IfcPointByDistanceExpression` is §6 step 4 |
| `IfcCompositeCurve`, `IfcCompositeCurveOnSurface` (and the boundary curves) | `Segments` widens to `IfcSegment` | Nothing for `IfcCompositeCurveSegment`. `IfcCurveSegment` is §6 step 3 |
| `IfcStyledItem` | `Styles` narrows to `IfcPresentationStyle` | Nothing (IFC4's select is the superset) |
| `IfcProperty` | `Description` renamed `Specification` | Nothing (same position and type) |
| `IfcObjectPlacement` | gains `PlacementRelTo` (abstract; moved up from `IfcLocalPlacement`) | Nothing: `IfcLocalPlacement` keeps its positions |
| `IfcGridPlacement` | inherits `PlacementRelTo` at 0, so its own two attributes shift right | **A positional override**, the only one in the set |
| `IfcCartesianPointList2D/3D` | appends `TagList` | Drop the optional tail |
| `IfcDerivedUnit` | appends `Name` | Drop the optional tail |
| `IfcFixedReferenceSweptAreaSolid`, `IfcSurfaceCurveSweptAreaSolid` | `StartParam`/`EndParam` retyped `IfcParameterValue` → `IfcCurveMeasureSelect` | Unwrap a typed `IFCPARAMETERVALUE`. `IFCLENGTHMEASURE` is a distance along: masked for IFC4 under ADD2 and swept through the overlay (§6, conway#879) |

`IfcAnnotation` appends `PredefinedType`, an optional tail like `TagList`.

The 24 entities that exist only in ADD2 and sit under the geometric roots are all alignment and
linear-referencing work (§6 steps 2–6): `IfcAxis2PlacementLinear`, `IfcLinearPlacement`,
`IfcPointByDistanceExpression`, `IfcSegment`, `IfcCurveSegment`, `IfcSegmentedReferenceCurve`,
`IfcGradientCurve`, `IfcSpiral` and its six subtypes (clothoid, sine and cosine, and the 2nd, 3rd
and 7th order polynomial spirals), `IfcPolynomialCurve`, `IfcOffsetCurve` (now the abstract
supertype of the IFC4 offset curves), `IfcOffsetCurveByDistances`, `IfcDirectrixCurveSweptAreaSolid`
and `IfcDirectrixDerivedReferenceSweptAreaSolid`, `IfcSectionedSolid`,
`IfcSectionedSolidHorizontal`, `IfcSectionedSurface`, `IfcOpenCrossProfileDef` and
`IfcTriangulatedIrregularNetwork`.

**What the numbers decided.** Between the two IFC editions the extractor needs five overrides
(two tails, one retype on two entities, one shift), far below "a few dozen". So the view is
not the wrong cut for IFC4X3. But building it is not the smallest way to read these files
either: none of the five changes what IFC4's extraction computes. ifc-111's first slice
therefore extends the IFC4-compatible route rather than building a 4X3 adapter. It adds a
table of per-keyword overrides (`IFC4X3_SHARED_OVERRIDES` in `ifc4x3_ifc4_translation.ts`), which
the derive module checks against both EXPRESS files the way it checks translations. Records
of those keywords are admitted one at a time by the eligibility gate. Appended optional tails
are masked (`setFieldMasks`), and a typed `IFCPARAMETERVALUE` is unwrapped before IFC4's
`extractNumber` reads it (`StepModelBase.setTypedValueFields`). No third extractor is written,
and the view stays the plan for the AP214 pair and for the ADD2-only entities, which need code
no IFC4 path has. `IfcGridPlacement` and `IfcDerivedUnit` are not in the table yet: no fixture
has needed them.

The count also shows where the route is still narrow. The 94 entities whose only difference
is a wider enum include `IfcWall`, `IfcBeam`, `IfcColumn`, `IfcMember` and `IfcPlate`. The
gate refuses each of them by keyword, although only a value outside IFC4's enum (say
`.RETAININGWALL.`) would decode wrongly. Checking the value per record, as the sweeps'
parameters are checked, would admit most building-element files. That is the next thing to
decide for the route. It doesn't touch the extractor.

## 4. Units, as the core must see them

Part 41 is shared too, and this is where the formats' semantics differ most. The shared
reader is `core/named_units.ts`:

- `NamedUnitView` is either an SI unit (with a prefix name) or a conversion-based unit (a
  factor and the unit it is based on). Each adapter builds the view from its own entities.
- `siBaseUnitsPerUnit(view)` follows conversions to an SI base, with a depth guard of 8
  against cyclic files.
- `conicParameterToDegrees` and `planeAngleToRadians` turn a value written in the model's
  angle unit into what conway-geom reads. Its conic samplers read trim parameters as
  **degrees**, while its other angles are radians. That convention belongs at the core's
  boundary, not in each extractor.

What differs:

| | IFC | STEP |
|---|---|---|
| Where units are declared | One `IfcUnitAssignment` on `IfcProject` | Per `global_unit_assigned_context`, so per representation |
| Mixed units in one file | Not allowed | Allowed. Assemblies of mm and inch parts are common (#308: placements are scaled per relationship) |
| Plane angle default | Radians, unless assigned | Whatever each context declares; MCAD exporters nearly always declare radians |
| Precision | `IfcGeometricRepresentationContext.Precision` | `uncertainty_measure_with_unit` on the context |

Two simplifications are in place and are known gaps:

- **STEP plane angle is read once per model.** `AP214GeometryExtraction.planeAngleRadiansPerUnit`
  takes the first context's unit and logs a warning if another context disagrees. Lengths
  are already per context (`convertToMetres` from the shape's own context). Angles need the
  same: a lookup from a representation item to its representation's context. That is an
  inverse lookup the index doesn't hold, so it costs an index pass. The core's eventual API
  should be `unitsFor(representation)` returning `{metresPerLength, radiansPerAngle,
  tolerance}`. IFC answers with a constant; STEP answers per context.
- **IFC conversion-based lengths.** Fixed in this slice (FOOT was read as metres;
  `ifc_conversion_based_units.test.ts`). IFC conversion-based plane angles were already read.

The fixtures that pin the shared behaviour are `named_units.test.ts` (pure), 
`ap214_plane_angle_unit.test.ts` (a radian and a degree quarter arc must both end at
(0, 2); the radian one failed before) and `ifc_conversion_based_units.test.ts`.

## 5. Fixes that exist in one format only

Moving an entity family into the core should port these on the way. Each is a fix one
format has proved and the other lacks (roadmap §5 lists the first four):

- non-finite placement guard (#592), AP214 only;
- whole-curve trim recovery (#492), AP214 only;
- pcurves on curved basis surfaces (#505), AP214 only;
- staged parallel face tessellation (#356), called only by AP214, so IFC advanced B-reps
  miss it;
- composite curve segment knots under `SameSense` and parent-curve offsets (this branch),
  IFC only, and STEP's `composite_curve` has the same `same_sense` semantics;
- conic trim parameters in the plane angle unit: STEP lacked it until this branch, IFC had it;
- csg primitive meshes: IFC only, while STEP's `csg_solid` / `csg_primitive` is the same
  part-42 select.

## 6. IFC4X3 as the first user

Order, with what each step proves:

1. **Native 4X3 decode for the IFC4 subset.** An adapter over `ifc4x3_gen` for the entities
   IFC4 already extracts. Acceptance: the four fixtures the decode gate refuses today open,
   and the files the translation route takes give the same digests natively. The edits are
   `IfcParameterValue` typing (FixedReference and SurfaceCurve sweeps), `IfcAnnotation`'s
   extra attribute and `IfcCartesianPointList3D.TagList`. The translation route
   (`ifc4x3_ifc4_translation.ts`) is retired after that, not before.

   *First slice (done):* the three edits are decoded through the translation route's
   shared-keyword overrides (§3, "What the numbers decided"). Three of the four refused
   fixtures now open: the annotation one and both sweeps, whose geometry is identical to
   their IFC4 twins. The fourth, the sectioned solid, needs steps 2–5. An adapter over
   `ifc4x3_gen` remains the way to read the ADD2-only entities. Whether it should also
   replace the route for the IFC4 subset is open now that the route covers that subset.
2. **An alignment evaluator in `src/core`**, in TypeScript, as a parametric curve
   (`pointAt(s)`, `frameAt(s)`). It covers line, circular arc, clothoid, the polynomial
   spirals and the sine and cosine spirals (horizontal), plus constant gradient, circular
   and parabolic arcs (vertical). Cant comes later. It feeds conway-geom polylines at a
   chord tolerance taken from the context precision. Pure TypeScript, so it is testable
   without wasm against the published IFC4X3 alignment test cases (buildingSMART's
   alignment validation set). It sits in core because no STEP schema we read has alignment:
   it is IFC-only today, but it does not need IFC classes.
3. **`IfcCurveSegment`, `IfcSegmentedReferenceCurve`, `IfcGradientCurve`** on the evaluator.
   This covers web-ifc's open #2464 (vertical curve on a straight segment), so conformance
   against web-ifc is the cross-check there and the published cases are the truth.
4. **`IfcAxis2PlacementLinear` and `IfcLinearPlacement`**: a frame from the evaluator at a
   distance along, with offsets. web-ifc #1667 is the parity check.
5. **`IfcSectionedSolidHorizontal`**: profiles interpolated along the directrix, swept with
   conway-geom's `SweepWithReference` frames (already transported, not re-seeded, since
   23a6fe9). `IfcSectionedSurface` follows the same path.
6. **`IfcTriangulatedIrregularNetwork`** through the shared tessellation reader. This is
   the step that brings AP242's tessellated shells along.

*Steps 2–5, first slice (ifc-111, conway PR "IFC4X3 alignment geometry"):*

- **Step 2** is `src/core/alignment/alignment_curves.ts`, with its closed-form tests
  (Fresnel series for the clothoid and the R1000→R500 ovoid of web-ifc #2463, the parabolic
  vertical curve on a straight of #2464, circle chords, the spirals' θ against the ADD2
  formulas). It evaluates by arc length; the chord tolerance is the sampler's (1° of turn
  between rings), not the context precision yet. Cant came in the third slice (below).
- **Step 3** reads the curves through an *IFC4X3 overlay* (`src/ifc/ifc4x3_overlay.ts`)
  rather than a native 4X3 adapter. The compat route admits the alignment family as
  FOREIGN records (`IFC4X3_FOREIGN_KEYWORDS`): indexed with no IFC4 type, their 4X3 type
  recorded by express ID. The overlay is a lazily built `Ifc4x3StepModel` over the same
  index rows with the types mapped, so a record has one local ID in both models and nothing
  is parsed twice. `src/ifc/ifc4x3_alignment.ts` reads 4X3 entities into the core curves.
  `IfcSegmentedReferenceCurve` was read as its base curve until the third slice added cant.
- **Step 4** is `IfcLinearPlacement` in `extractProductGeometry`, through the product's
  overlay twin; a curve that can't be read falls back to the record's `CartesianPosition`.
- **Step 5** does not use conway-geom's `SweepWithReference`. A sectioned solid's profile
  moves with the curve's (lateral, up, tangent) frame and is interpolated point by point
  between stations, which is a loft, not a sweep of one profile. It is
  `src/core/alignment/sectioned_solid.ts` (rings in curve-relative coordinates, ear-clipped
  caps from `src/core/polygon_triangulation.ts`), handed to conway-geom as a triangulated
  face set. Profiles come from the IFC4 profile pipeline, so every profile kind it reads is
  available. Tag-matched profiles (`TagList`) and `IfcSectionedSurface` came in the fourth
  slice (below).

*Third slice (conway#879):* cant and reference sweeps by distance along.

- **Cant** is `CantedCurve` in `alignment_curves.ts`: the base frame raised by the deviating
  elevation along `up` and rolled by ψ about the tangent. `ifc4x3_alignment.ts` reads each
  segment's (distance, elevation, Axis) from its placement, and the end values from the next
  segment or `EndPoint`. The transition is the parent curve's curvature normalised to 0..1 over
  the segment (`cantShape`), so the spiral table serves the cant layout too.
- **Reference sweeps along an alignment.** `IfcFixedReferenceSweptAreaSolid` and
  `IfcSurfaceCurveSweptAreaSolid` with an `IfcLengthMeasure` range, or a foreign directrix, are
  swept with conway-geom's `SweepWithReference` as before. Their directrix is the alignment curve
  sampled between the two distances (`sampleDistances`) instead of an IFC4 curve trimmed by
  parameter. An `IfcParameterValue` range on such a directrix is refused rather than guessed.

*Fourth slice (conway#880):* the rest of step 5.

- **One loft for solids and surfaces.** `loftSections` pairs each span's two sections on its own
  (`pairSections`): index for index when they match, by tag where they don't, with the points
  between two tagged anchors paired by their fraction of the length between them. A span ring is
  shared with the next span when both pair the section as its own points, so an untagged loft is
  the mesh it was. `{ open: true }` lofts open polylines with no caps (`IfcSectionedSurface`).
- **Profiles.** `IfcOpenCrossProfileDef` is built in `ifc4x3_alignment.ts` (`openCrossProfile`);
  every other profile comes from the IFC4 pipeline, and tags are matched to its points by
  position from the overlay's `TagList`.
- **Directrices.** `AlignmentCurves.directrix` falls back to the IFC4 curve pipeline's samples as
  a polyline for a curve that is no alignment curve.
- **Directrix-derived reference sweeps** loft one profile along `ReferenceSweepCurve`, whose
  frame is the fixed reference projected normal to the tangent and turned by the directrix's
  change in roll.

*Fifth slice (conway#881):* schema versions and refusals.

- **Every 4.3 spelling.** The four release candidates, IFC4X3, TC1, ADD1 and ADD2 are all read
  as ADD2 record by record (`ifc4x3_versions.ts`). A record whose keyword has another layout in
  its version is checked against generated rules (`version_layouts.gen.ts`, from
  `scripts/gen_ifc4x3_version_layouts.py` over IfcOpenShell's schema definitions): it opens when
  it reads the same under ADD2's layout (the differing attributes are `$`, or its own tokens show
  ADD2's order) and is masked to ADD2's length; otherwise it refuses the file with a reason naming
  the attribute and the version. A release candidate's alignment records are refused by name.
  Any other 4X3 spelling is refused as unknown.
- **One refusal signal.** `IfcAPI.GetLastOpenFailure()` returns the last failed open's status,
  FILE_SCHEMA and reasons, built from what the open threw, and `describeOpenFailure` words it for
  a load report. A 4.3 parse cut short is `PARSE_FAIL`, not `UNSUPPORTED_SCHEMA`.

Steps 1, 5 and 6 use shared code from the start. Steps 2–4 are IFC-only by content but sit
in core, so a later schema with linear referencing (a future AP or IFCX's alignment layer)
reuses them.

## 7. What we decided not to share

- **IFCX.** The entity extractor does not apply. Its decoder writes scene nodes directly and
  shares units, materials and the GLB writer.
- **AP209.** Analysis meshes go to the mesh path, not the extractor.
- **Sharding.** Geometry dispatch keys stay per format until STEP's occurrence-path sharding
  question (roadmap §5.3) is answered.
- **Booleans' choice of kernel.** It is a conway-geom matter, already shared. The Manifold
  experiment and the prism fast path sit below the extractor and serve every format alike.
