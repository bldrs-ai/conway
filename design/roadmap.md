# Conway Roadmap

**Status:** Draft v0.2, first record plus the CSG findings in `ifc-t101`. The 100-band entries are retrospective.
**Date:** 2026-12-08
**Owner:** Pablo

This doc owns Conway's epic and track list, their IDs and their status at a glance. It covers
both repositories: [conway](https://github.com/bldrs-ai/conway) (TypeScript) and
[conway-geom](https://github.com/bldrs-ai/conway-geom) (C++/wasm). It follows the shape of
[Share's roadmap](https://github.com/bldrs-ai/Share/blob/main/design/roadmap.md) and its
[tracks rubric](https://github.com/bldrs-ai/Share/blob/main/design/tracks/tracks-rubric.md).
No epic or track here has a tracking issue yet; until one does, this doc is the record. Issues
are cited as `#123` for conway and `geom#45` for conway-geom.

## 1. Approach

- **Epic:** something a library user can do. The users are Share, someone at the command line,
  and anyone who installs the npm package. Most epics are schema or entity support: "open an
  IFC4X3 file", "get meshes for swept solids", "read property sets". ID `<group>-<band><nn>`.
- **Track:** implementation work that several epics depend on: the parser, the memory model, a
  kernel, the regression corpus. ID `<group>-t<band><nn>`.
- **Groups:** `ifc`, `step`, and `core` for work that serves both formats.
- **Bands:** everything already built is in the 100 band, and so is the work in §4, which
  completes 100-band epics. An epic that completes another takes the next number after it
  (`ifc-111` completes `ifc-110`). Later bands are not defined yet.
- **IFC and STEP converge.** The two formats share ISO 10303-21 files, EXPRESS schemas and the
  ISO 10303-42 geometry entities. New work lands for both or names the follow-up for the other.
  One implementation serves both wherever the specs allow, and a difference that stays is
  written down with the spec reason. §5 holds the current state, with the cost of each
  duplicate and the cost of removing it.
- **Evidence.** A retrospective entry cites the issues and PRs that built it. A new entry is
  done when a regression fixture that can fail covers it, and the fixture is named.

## 2. Status legend

| Symbol | Meaning |
|---|---|
| ✔ | Done and on by default. "(gaps)" means named pieces are missing; they are listed. |
| 🟡 | Partly built, or built with open defects that a user meets. |
| ⬜ | Defined, not started. |

## 3. Status overview

### 3.1 IFC

What a library user gets from an IFC file, and the IFC-specific work under it. `ifc-111`, `ifc-121`, `ifc-122`, `ifc-131` and `ifc-t105` are new work and are described in §4.

#### Epics

| ID | Name | Status | Evidence (key issues/PRs) | Docs |
|---|---|---|---|---|
| `ifc-100` | Open IFC2x3 and IFC4 files | ✔ | conway#4, #5, #13, #186, #489, #788 | `src/ifc/ifc_schema_selection.ts`, wiki "IFC Parser Quirks" |
| `ifc-110` | Open IFC4X3 files | 🟡 | #280, #713, #718, #716, #720, #765 | `src/ifc/ifc4x3_ifc4_compat.ts` header comment |
| `ifc-120` | Swept solids, profiles and curves | ✔ (gaps) | #19–#36 (geom), #190, #191, #221, #293, #294, #483, geom#152 | — |
| `ifc-130` | B-reps, advanced B-reps and NURBS | ✔ | #58, #68, #141, #295, #479, geom#66, geom#82 | `model-diagnostics.md` |
| `ifc-140` | Openings, booleans and half-spaces | 🟡 | #178–#183, #211, #212, #220, #282, #481, #801, #812, #829 | — |
| `ifc-150` | Tessellated face sets and mapped items | ✔ | #39, #89, #94, #180, #212, #303, geom#72, geom#174 | — |
| `ifc-160` | Placement and world position | 🟡 | #435, #501, #504, #520, #680, #702, #828 | `coordination-frame.md` |
| `ifc-170` | Colours, styles and materials | ✔ (gaps) | #28, #40, #94, #284, #482, #684, #704, #750 | — |
| `ifc-180` | Properties and spatial structure | ✔ | #31, #373, #752, #753, #761, #763 | `web-ifc-compat-surface.md` §§ conway#761, #763 |
| `ifc-190` | The web-ifc-compatible `IfcAPI` and the IFC CLI | ✔ | #121, #329, #330, #331, #337, #417, #828 | `web-ifc-compat-surface.md` |

**`ifc-100`.** A file whose `FILE_SCHEMA` names IFC2X3, IFC4 or anything outside the 4X3 family is read with the generated IFC4 schema module (`src/ifc/ifc4_gen`, 1,180 files). There is no IFC2x3 module: IFC2x3 files go through IFC4's definitions, and the schema-selection test pins that (`selectIfcSchemaKind('IFC2X3') === 'ifc4'`). Lenient parsing exists for known exporter faults (two permissive flags in `ifc_parser_quirks.ts`, #186), typed enum members inside selects (#489), and IfcSIUnit attribute order (#788). The CLI (`yarn cli`, `ifc_command_line_main.ts`) is listed under `ifc-190`.

**`ifc-110`.** The IFC4X3_ADD2 schema is generated (`src/ifc/ifc4x3_gen`, 1,316 files) and selected from `FILE_SCHEMA` (#713). The four release candidates, `IFC4X3`, TC1, ADD1 and ADD2 are recognised and read as ADD2 record by record; a record whose layout differs in its version opens only where it reads the same, and otherwise refuses the file by name (#881, `ifc4x3_versions.ts`). Any other 4X3 spelling is refused with `UnrecognizedIfc4x3SchemaError` rather than read under IFC4's ordinals. Geometry is never extracted with the 4X3 module. A 4X3 file opens only through the IFC4-compatible route (#718). The whole file is indexed privately first. It is eligible if every keyword it uses is either in the derived decode-compatible set (`ifc4x3_ifc4_compat_gen/decode_compat.gen.ts`) or in a four-entry translation table: IfcRoad→IfcBuilding, IfcFacilityPart→IfcBuildingStorey, IfcPavement and IfcKerb→IfcBuildingElementProxy. An eligible file runs through the IFC4 pipeline with no progressive preview. Any other file is refused with "IFC4X3 file is not eligible for IFC4-compatible decoding, and geometry extraction is not yet implemented for the IFC4X3 schema itself". Alignments, linear placement, spirals and sectioned solids are all refused. The full-support plan (generic dispatch, then alignment curves and spirals in conway-geom, then sectioned solids, then RC handling) is #716 phase 2b.

**`ifc-120`.** Extruded and revolved area solids, swept disk solids, and the parametric profiles (rectangle, circle, the hollow profiles, I/L/T/U/C/Z, ellipse, rounded rectangle), plus arbitrary, composite and derived profiles. Curves: polyline, indexed poly curve (2D and 3D), composite, trimmed, line, circle, ellipse and B-spline. Missing from the representation-item dispatch: IfcSurfaceCurveSweptAreaSolid (#690) and IfcFixedReferenceSweptAreaSolid. The taper of IfcExtrudedAreaSolidTapered and IfcRevolvedAreaSolidTapered is not handled: they are subtypes, so they reach the untapered arm (inferred). CSG primitives other than IfcBlock (#292), such as IfcSphere, are not handled; the IfcSphere refusal (Sentry SHARE-1QZ) has no conway issue yet (#794).

**`ifc-130`.** IfcFacetedBrep (with voids), shell- and face-based surface models, IfcAdvancedBrep, and IfcFaceSurface faces inside connected face sets (#295). Supported surfaces: planes, cylinders, B-spline surfaces including rational ones, surfaces of revolution and surfaces of linear extrusion. The curved-surface tessellator in conway-geom is shared with STEP, so most 2026 fidelity work (geom#150–#214) landed for both formats. #479 (1,249 faces silently dropped across 19 models) was the last large IFC B-rep drop.

**`ifc-140`.** Openings are cut through IfcRelVoidsElement, including on mapped items and on the roots of aggregates (#211, #212). IfcBooleanResult, IfcBooleanClippingResult, half-space and polygonal-bounded half-space solids are supported. IfcVoidingFeature cutters are hidden like openings (#812). The depth budget from #282 drops the innermost cuts of long chains. #801 exempts clipping results from it, but #800 counts about 22,900 subtractions still silently dropped on one headline model. Another open bug (#825): an item shared by several voided products renders with the last product's openings.

**`ifc-150`.** IfcTriangulatedFaceSet and IfcPolygonalFaceSet (with voids), including a packed-index fast path (geom#174). IfcMappedItem instancing works, with the mapping transform, material inheritance and voids (#39, #94, #180, #303).

**`ifc-160`.** Local placement and IfcGridPlacement both work. Grid placement was a silent no-op until #504/#520 (2026-08). Grid axes are exposed as line data (#828). A far-from-origin model is recentred in float64 (#435) onto a 1 km snapped grid (#501), so the anchor no longer depends on element order. The applied frame is reported to the consumer (#702). Still open: #87 (the 2023 model-zero-offset request), spatial imposters at world scale (#681), and two loads in one `IfcAPI` placing geometry differently (#537, #782).

**`ifc-170`.** Material extraction covers IfcMaterial, layer sets and their usages, lists, profiles and profile sets, and constituents. Presentation styles are read from IfcStyledItem, from IfcSurfaceStyleShading-only styles (#684), and from materials inherited from type objects (#704). Known gap: the material-association dispatch has no IfcMaterialProfileSetUsage arm, even though `extractMaterial` does, so those materials log "Material type not supported" (#692). No textures.

**`ifc-180`.** Property sets are read with web-ifc's `GetLine` shape. Recursive reads work over windowed sources (#761). A set written as IfcPropertySetDefinitionSet keeps all its members (#763). Spatial structure has a cheap 'names' mode (#373) and a file-order walk (#753). Open: raw-line attribute shifts (#764) and `0.E0` reals (#767).

**`ifc-190`.** Share consumes `@bldrs-ai/conway/web-ifc`. The surface was vendored from the old adapter in 2026-06 (#331). Its type tables mirror web-ifc@0.0.35 behind a parity test (#337). It has streamed, async and from-index opens, and `GetGridAxes`. The same `IfcAPI` also fronts STEP (`ifc_api_proxy_ap214.ts`). The CLI dumps types, properties, spaces and geometry, with a strict mode and a `csgdepth` limit. Open: the properties-layer reshape (decision (b) in the doc), `LoadAllGeometry` defects (#705, #662) and empty `.bin` files from `.gltf` export (#811).

#### Tracks

| ID | Name | Status | Evidence | Docs | Unblocks |
|---|---|---|---|---|---|
| `ifc-t100` | conway-geom: from web-ifc fork to own kernel | 🟡 | conway#60, #61, #172, #177; geom#1, #65, #88, #92, #119, #120 | `conway-geom/Decoupling.md` | all geometry epics |
| `ifc-t101` | CSG kernel and boolean budgets | 🟡 | #84, #220, #282, #801, #829; geom#111, #114, #115, #117 | — | `ifc-140` |
| `ifc-t102` | Schema code generation and lenient parse | ✔ | #11, #13, #124, #186, #217, #489, #713 | `ifc4x3_decode_compat_derive.ts` | `ifc-100`, `ifc-110` |
| `ifc-t103` | IFC regression corpus and digests | ✔ | #169, #171, #187, #288, #467, #486, #559 | `regression/README.md`, `ci-regression-cost.md` | every epic's evidence |
| `ifc-t104` | Diagnostics and the silent-drop burndown | 🟡 | #478–#485, #506, #740, #741, #794 | `model-diagnostics.md` | `ifc-120`–`ifc-170` triage |

**`ifc-t100`.** conway-geom began in 2023 as a fork of web-ifc's C++. Decoupling.md's goal was to separate parsing from geometry and add a query layer. Conway reached parity with web-ifc 0.0.44 (#60, #61, closed 2023-10) and took one more upstream upgrade (#177, 2024-05). After that the kernel diverged: the geometry base refactor (geom#119, #120), its own CSG, and its own CDT tessellators. The wasm targets build only `conway_geometry/`. The fork's original `geometry/`, `parsing/`, `schema/` and `web-ifc-api.cpp` are still in the tree, built only by the native `webifc_native` project. Removing that residue, and publishing or refreshing the forked submodules (geom#91), would end the track.

**`ifc-t101`.** In-house mesh CSG (`conway_geometry/csg`, "conway-bools", #220, 2024-11) replaced the earlier boolean libraries. Fuzzy-bools and csgjs are still submodules, and manifold is linked (its use is inferred). Chain cost is bounded by the depth budget (#282) and by freeing replaced void results (#829). The end state is #800: flatten chains and batch cutters instead of using a depth budget.

Found on 2026-12-08, by reading the kernel and running web-ifc's boolean fixtures:

- The operator of an `IfcBooleanResult` is dropped at the wasm boundary, so `UNION` and `INTERSECTION` are computed as `DIFFERENCE` (geom#228).
- The mesher's retry after an intersecting-constraint error tests the second edge against the wrong points (geom#229).
- A boolean result is not checked for open edges, so an open result is returned like a closed one. A check is the precondition for any reserve below, and for counting open chains on the corpus. The check landed in geom#231 (`--boolean-diagnostics`), and the 16 boolean fixtures are gated on it in `coverage-1` (`regression/boolean_closure.csv`, `regression/shards/README.md` §"Boolean closure gate"). At the gate's first run, 4 of the 14 `boolean-robustness` wall openings came back open from closed operands (`wall-openings-1170`, `-2892`, `-3396`, `-3926`), and `deep-faceted-difference` had 17 of its 19 compositions open on input. The four were closed on 2026-12-09 (conway-geom#232, `runCsg`): a difference that comes back open from closed operands is retried once with the cutter grown by 1e-6 about its centre, and the retry is kept only if it is closed. In each of the four, the openings lie within about 1e-8 of their size from holes the wall already models, which the zero-tolerance kernel resolved as slivers it could not mesh. Extents still match web-ifc, and `kernel_open` is 0 across the 16 fixtures. The open-input chains (`deep-faceted-difference`, `noisy-face-opening`) are untouched: the retry needs closed operands.
- Manifold was linked but never called (`operations/manifold_utils.h` holds CDT tessellation). It is now callable as an experiment, off by default (conway-geom#232, `operations/manifold_boolean.h`, `--manifold-booleans`): a non-halfspace operation is tried in Manifold first and falls back to the in-house kernel when Manifold refuses an operand. Over the 50 public IFC files in `coverage-1` and `coverage-2` on 2026-12-09 it was used 94 times and refused twice (`bath-csg-solid`, `noisy-face-opening`, both non-manifold input). Closure matched the in-house kernel on every file but AC20-FZK-Haus, where Manifold closed the 2 compositions the kernel leaves open. But on MB-Khaya it corrupted the wasm heap ("memory access out of bounds" at #5232) and then stalled with no CPU use until killed. The operands are narrowed to float on the way in, which drops geometry far from the origin below precision; whether that or Manifold's threading inside the pool caused the fault is not known yet. Not fit to enable until MB-Khaya runs clean.
- A 2D fast path for openings through prism hosts (conway-geom#232, `operations/prism_openings.h`, on by default, `--no-prism-openings` to turn off): an opening that is a prism along the host's own prism axis, spanning its whole depth, inside its outline and clear of its edges and of the other openings, is cut as a hole in the host's caps plus walls. That is exact and needs no 3D boolean; anything else goes to the kernel. On the 50 public files it fired on 3 models (7 hosts in House Aarburg, 1 each in AC20-FZK-Haus and MB-Khaya), with identical closure totals, geometry time within noise, and per-product volume equal to 1e-6. Why it fires so rarely on that set has not been broken down by refusal reason yet; that, and a run over the private headline shards, come next.

Reserve kernels, kept in the toolkit and not scheduled. Either would run only on a chain the check finds open:

- **Manifold** takes meshes, so it fits the existing operand form. It requires manifold input, which the open chains often are not, so it needs a repair step in front.
- **SMLib** (`@classcad/smlibwasm`, already a dev dependency for [kernel-compare-smlib.md](new/kernel-compare-smlib.md)) is an exact B-rep kernel. Its operands would be built from the IFC definition (profile and extrusion, primitive, half-space), not from meshes. In a synthetic run on 2026-12-08 with 0.2.3, a wall minus 10, 50 and 200 through-boxes came back valid with the exact volume in 0.1 s, 0.4 s and 4.7 s. It was not run on IFC operands. It adds a 6.2 MB wasm module, which authoring would share if Create adopts it.

**`ifc-t102`.** `ifc-gen` produces the per-schema entity classes, reflection and type enums. Its dependency on an external generator was removed in #217. In 2026 the 4X3 module and a schema-derived decode-compatibility table were added (#713, #718). The quirks flags cover what exporters actually write.

**`ifc-t103`.** `ifc_regression_main` writes per-model SHA1 digests of curves, profiles, meshes, materials and boolean operands, plus `errors.csv`. CI runs it at four tiers: public shards on a ready PR; seven private headline shards on merge; the full corpus on `rc-*` tags; then perf. `zero_geometry_allowlist.txt` (24 entries) lists models expected to render nothing. Gaps: `errors.csv` does not gate CI (#577), and basename collisions skew results (#633).

**`ifc-t104`.** The August 2026 pass applied the rule "a spec gap that renders wrong with no diagnostic is a bug" (#506). It fixed #479–#483, made zero-geometry loads fail loudly (#478), and added `DATA_DEFECT` routing so Share reports only engine gaps to Sentry (#794). `OpenModel -1` no longer collapses every cause into one number: `GetLastOpenFailure` names the status, schema and reasons of the last failed open (#741, #720). Statistics are still thin (#740).

#### Not binned, open

- **`ifc-110`:** #716 (full 4X3 geometry), #765 (IfcPropertySetDefinitionSet refuses a 4X3 file), #758 (sidecar v3 for 4X3), #280 (umbrella).
- **`ifc-120`:** #690 IfcSurfaceCurveSweptAreaSolid. IfcSphere has no issue yet (Sentry SHARE-1QZ, #794 "no owner"). Other CSG primitives and tapered solids have no issue (inferred).
- **`ifc-130`:** #691 IfcFaceSurface. Re-triage it: #295 added that arm, so the issue's grep may be stale. Also #688 (degenerate outer bound), #687 (faces contributing no geometry), #686 (CDT failure in revolution unwrap), #439 (coincident interfaces).
- **`ifc-140` / `ifc-t101`:** #800 (deep chains drop cuts), #825 (shared items voided with the last product's openings). "bool aborted due to empty first operand" has no issue (#794).
- **`ifc-160`:** #87, #681, #537, #782, #527 (early spatial plates on Revit exports).
- **`ifc-170`:** #692 IfcMaterialProfileSetUsage association, #695 IfcMaterialDefinitionRepresentation, #693 null IfcReflectanceMethodEnum.
- **`ifc-180` / `ifc-190`:** #764, #767, #705, #662, #811, #65 (property editing).
- **`ifc-t103` / `ifc-t104`:** #577, #633, #634, #719, #740, #741, #699 (coincident duplicate bodies as a health signal).

### 3.2 STEP

History in one line: the AP214 tree, parser and first B-rep geometry were built from Dec 2023 to Apr 2024 (conway#111–#164) and wired into Share through the web-ifc shim (conway#155–#160). A second stage followed in 2025 (conway#300, conway-geom#134) and AP203 routing in Nov 2025 (conway#304). From Jun 2026 there was a sustained burn-down: product structure and occurrence identity (Jun–Jul), curved-surface fidelity (Jul–Sep, mostly in conway-geom), and reference-kernel comparison (Oct).

#### Epics

| ID | Name | Status | Evidence (key issues/PRs) | Docs |
|---|---|---|---|---|
| `step-100` | Open AP214, AP203 and AP242 files | 🟡 | conway#151/#153, #304, #311, #339, #480, #503, #673, #521 | step-support.md |
| `step-110` | Analytic B-rep faces (plane, cylinder, cone, sphere, torus, revolution, extrusion) | 🟡 | conway#144, #432, #444, #461, #463, #595, #644; conway-geom#150–#154, #160, #169, #187, #191 | step-support.md §"field notes" |
| `step-120` | NURBS / B-spline faces and trimmed curves | 🟡 | conway#139, #148, #379, #492, #505, #594, #599, #641, #648; conway-geom#143, #178, #185, #186, #188, #190, #196, #201, #207 | step-support.md |
| `step-130` | Tessellation that meets a deflection target | 🟡 | conway#564, #608, #642; conway-geom#183, #208, #211, #214 (certificate), #213, #215, #218–#221 | conway-geom `operations/deflection_certificate.h` |
| `step-140` | Surface models, tessellated (AP242) geometry, wireframe | 🟡 | conway#673, #521, #737; GEOMETRIC_SET unsupported | step-support.md |
| `step-150` | Assemblies and placement | 🟡 | conway#308/#309/#334, #386, #458/#460, #532, #725, #851, #92 | step-regression.md, step-nonproduct-semantics.md |
| `step-160` | Product tree, occurrence identity and properties | ✔ (product level) / 🟡 (below product) | conway#345, #349, #353, #376, #389, #588, #597, #683, #721, #723; open #387, #851 | step-metadata-nist.md, step-nonproduct-semantics.md |
| `step-170` | Colours and styles | 🟡 | conway#444, #704, #750; open #732, #749 | — |
| `step-180` | PMI (semantic and graphical) | ⬜ | step-metadata-nist.md Phases 5–6; conway#694, #733 | step-metadata-nist.md |
| `step-190` | STEP command line (`yarn step`) | ✔ | conway#123, #133, #333, #837 | AGENTS.md |

**step-100.** The format detector reads `FILE_SCHEMA` and returns AP214 (`AUTOMOTIVE_DESIGN`), AP203 (`CONFIG_CONTROL_DESIGN` and the AP203e2 MIM long form) or AP242. All three are parsed by the one generated AP214E3_2010 tree, 1,111 generated files. AP203 on that tree was measured in Aug 2026 (conway#503): 76 of 214,437 instances (0.035%) name a type the AP214 vtable lacks. None of them carry geometry, and no geometry is lost. The open hazard is edition 1's `DATED_EFFECTIVITY` attribute order, which this corpus never uses (conway#524). AP242 is a superset: 8.9% of its instances don't resolve on the AP214 tree (19,610 of 220,215). The parser drops those instances without a diagnostic (conway#522). AP242 tessellated part geometry works through a hand-written four-entity "shadow schema" (conway#673, `ap214_tessellated_types.ts`). There is no AP242 generated tree (step-support.md Phase 5).

**step-110.** Each analytic surface is triangulated on a trimmed unwrap with CDT (conway-geom#150–#154). Several conventions are settled: closed edges span their whole curve (conway#502), a degenerate bound means full coverage (conway-geom#160, #169, #187), and face sense comes from handedness, not noise (conway#463). Known-missing: single-loop spherical faces come out as the complementary cap (conway#735, #650). Some cone, torus and cylinder faces come out at several times their true area (conway#736). Antipodal revolution bounds tie (conway-geom#173).

**step-120.** B-spline faces are evaluated as rational (conway#379) over real knot ranges (conway-geom#143). Boundaries are inverse-solved onto the surface. The solve is seeded from the previous point (conway-geom#186), re-seeded from the loop's own tail at a closed trim's head (conway-geom#194/#195), and recovered from a wrong sheet (conway-geom#196). Pcurves now cover non-planar bases (conway#505). Threads, ribbons and springs render after the monotone-sweep and v-monotone decomposition work (conway-geom#190, #201; conway#641 epic). Still open: the solve clamps u at the domain floor (conway#710), `BEZIER_SURFACE` tessellates with an empty knot vector (conway#147), and `offset_surface` is not dispatched (inferred from `ap214_geometry_extraction.ts`).

**step-130.** Deflection is relative to the feature's extent, with a floor at 1e-5 of the representation's extent (conway-geom#183, conway#564). Since 2026-09-22 a Bernstein upper bound certifies each chord along its whole length, where before it was sampled at three points (conway-geom#214). Faces are not watertight: neighbours discretize a shared edge independently, leaving 1,243 unpaired edges on Right_Hand (conway-geom#215). conway#722's seam census classifies those edges as winding, gap or overlap (conway-geom#218–#220). Thread and spring strips can miss their target by 38–298× (conway#608).

**step-140.** `SHELL_BASED_SURFACE_MODEL`, `FACE_BASED_SURFACE_MODEL`, faceted and advanced breps, and AP242 `TESSELLATED_SOLID` / `COMPLEX_TRIANGULATED_FACE` extract. `GEOMETRIC_SET` logs "Unsupported type" (step-support.md, AP203 measurement), and wireframe representations are skipped on purpose. The void shells of `BREP_WITH_VOIDS` are never extracted (conway#737).

**step-150.** Assemblies are walked through NAUO and `CONTEXT_DEPENDENT_SHAPE_REPRESENTATION`, with each edge oriented by its NAUO (conway#386), and through mapped items. Mixed-unit assembly transforms scale only the basis (conway#334, the #308 cluster bug), and the root unit scale is no longer inverted (conway#460). Open: geometry paths diverge from the tree for complex, reversed, mapped or chained representation relationships, including a cycle (conway#851). The deferred pump places 21 of 101 instances on supercap (conway#532). Nested PDS chains are not followed (conway#725). External-file assemblies, open since 2023 (conway#92).

**step-160.** `getSpatialStructure` returns the product/PD/NAUO tree, and `getItemProperties` / `getPropertySets` return `general_property` chains (conway#345). Each geometry instance carries its occurrence path (conway#353), which Share uses for NavTree↔scene selection. Multibody parts get an ephemeral solid layer, and one decision (`identityBearingSolidExpressIDs`) serves both the tree and the scene (conway#376, #683). Open: identity for anonymous below-product geometry (conway#387), and the walk disagreement in conway#851.

**step-170.** Colour reads `STYLED_ITEM` / `OVER_RIDING_STYLED_ITEM`, `COLOUR_RGB` and predefined colours. The styled-item walk is now shared with IFC (conway#750). Open: over-riding targets are emitted as standalone geometry (conway#732), and AP214 `query` lists aren't subtype closures (conway#749). Presentation layers are skipped, not exposed (inferred from the skip list in `ap214_geometry_extraction.ts`).

**step-180.** No PMI. `DRAUGHTING_MODEL` and annotation occurrences are skipped. AP242 saved views are wrongly re-emitted as part geometry (conway#733).

**step-190.** The `step` bin parses a file, answers queries by ID, type or field, and writes OBJ, glTF or GLB. It runs the compiled mains (conway#837).

#### Tracks

| ID | Name | Status | Evidence | Docs | Unblocks |
|---|---|---|---|---|---|
| `step-t100` | AP214 generated schema and STEP-specific parse fixes | 🟡 | conway#102–#108, #117, #480 (LOGICAL token), #493, #500 (INF recovery), #850; open #100, #101, #522 | step-support.md | step-100, 140, 170, 180 |
| `step-t101` | STEP regression | 🟡 | conway#357, #596, #626, #799; open #583 / PR #587, #584, #585 | step-regression.md, regression/README.md | every STEP epic |
| `step-t102` | Reference-kernel comparison (OCCT, SMLib) | ✔ (first run) | conway#730, #738; defects #731–#737 | kernel-compare-smlib.md | step-110–150 |
| `step-t103` | Fail-soft extraction and error accounting | ✔ | conway#490, #495/#496, #671, #708/#712; conway-geom#158, #166 | step-support.md §"Error accounting" | step-100, 150 |

**step-t100.** The AP214 tree is generated by IFC-gen-internal, the same generator that produces IFC's trees. The fixes went into the generator, so both trees gained them. One example is the `LOGICAL` token fix, which regenerated 8 AP214 files and 3 IFC4 files (conway#480). The parser's INF recovery no longer re-stamps indexed elements (conway#500). Left open: EXPRESS mixins and derived attributes (conway#100/#101), the unresolved-type tally (conway#522), and slow decoding of huge exponents (conway#850).

**step-t101.** `ap214_regression_main.ts` runs inside the IFC batch, which picks it by file extension (`.stp` / `.step`), on the smoke corpus since conway#357 (2026-07-03). It is **not** the design in step-regression.md. That design hashes the assembled geometry after transforms. The code hashes per definition with no placement, so a placement regression passes (conway#583; the fix is PR #587, still open). An unaccounted-face count goes alongside the digest (conway#596). Staged tessellation is nondeterministic, which is latent today (conway#584). nist_ctc_01 churns on every PR (conway#799). The hermetic mixed-unit fixture was never authored (conway#338).

**step-t102.** First full run 2026-10-13/14 at conway `2d6ff58`, over 48 authored blends, 6 smoke models, 55 files under 50 MiB and 10 scale files. conway's median area is within 0.01–1% of SMLib's on every tier. conway opened 9 of the 10 scale files, SMLib 5. conway's limit is machine RAM at about 12–13× file size. The run found the reader defects conway#731–#737. Decision: OCCT stays the read-from-STEP oracle. SMLib serves only as the reference for fixtures it authored, because its reader is wrong on 13 of 51 T2 files.

**step-t103.** A dangling or mistyped reference is skipped, counted and reported, never thrown (conway#712). A face that throws no longer costs the whole product (conway-geom#166). Errors keep their message constant and pass the express ID separately (conway#496).

#### Not binned, open

- step-100: AP242 generated tree (step-support Phase 5); conway#524 edition-1 dates; conway#522 unresolved types.
- step-110/120: conway#147, #650, #686 (CDT exception in revolution, Sentry), #710, #735, #736; conway-geom#173, #182, #184, #197, #209.
- step-130: conway#608, #619, #625, #700 (duplicate triangles 5–10×); conway-geom#213, #215, #218–#221.
- step-140: conway#737; GEOMETRIC_SET; conway#694 (AP242 trimmed curve and measure items).
- step-150/160: conway#851, #532, #725, #387, #92, #663 (`getFlatMesh` key mismatch).
- step-170: conway#732, #749; layers.
- step-t101: conway#583/#587, #584, #585 (no harness for the STEP preview path), #799, #338, #406.
- Depends on `core`: #775 (one preview pipeline), #746 (stream-all no-op for deferred AP214), #768, #805/#846 (lexer speed), #843 (DSA2 memo retention).

### 3.3 Core

Work that serves both pipelines. An epic here is something a library user does with either format.

#### Epics

| ID | Name | Status | Evidence | Docs |
|---|---|---|---|---|
| `core-100` | Open a model larger than memory through a windowed source, and reopen it from an index | 🟡 | conway#374, #383, #398–#404, #409, #623, #760, #769, #785, #789; open: #390, #410, #758 | memory-residency.md, streaming-federated-loader.md |
| `core-110` | Export a model to glTF/GLB (Draco or plain) from the CLI and library | ✔ (large-model limits 🟡) | conway#296, #297, #674, #796, #809, #835, #839, #840; conway-geom#200, #223, #227; open: #833, #838, #811 | glb-snapshot-goldens.md, glb-native-export.md |
| `core-120` | See first meshes while the model is still parsing (preview and demand-driven geometry) | 🟡 | conway#403, #414, #415, #422, #425, #427, #428, #772, #777; open: #775, #779 | streaming-federated-loader.md |
| `core-130` | The CLI and embedder report load stages, health and failures coherently | ✔ (diagnostics 🟡) | conway#99/#103/#112, #301, #381, #447, #478, #496, #740; open: #794, #544 | model-diagnostics.md, scripts/debug/README.md |

**core-100.** A library user can open a 100 MB to 1 GB IFC or STEP file without holding the whole source resident: a windowed `StepBufferProvider` over OPFS or a Blob store (#374), a streaming index build (#398, #409), and a versioned index sidecar (#404, #623) from which an engine reopens without rescanning. IFC and AP214 both use the sidecar: AP214 got its own schema stamp and windowed open in #757/#769, and `step_index_sidecar_export.ts` serves both (#760). Not done: a cheap remote identity handshake (#410, M4b), sidecar v3 with the IFC4X3 field-mask table (#758), and the epic's M3 exit gate (#390, "bounded wasm high-water in the durable pump", #394), which had not moved as of the #390 status of 2026-11-03.

**core-110.** `ifc_command_line_main` and `ap214_command_line_main` both write one `<model>.glb` (Draco default; `--no-draco`, `--gltf`) via `core/gltf_export.ts` and the native `GltfOutput`. Analytic shading normals ship in the GLB (conway-geom#200). The recent work is heap limits on the largest models: the writer no longer holds seven copies of a chunk (conway-geom#223, conway#809) and reads buffers through zero-copy views (conway-geom#227, conway#835). Still open: a single ~1.34 GB chunk can fail (#833), the CLI `.gltf` writes empty `.bin` files (#811), and a shared streaming writer replacing glTF-SDK is proposed (#838). The in-engine "full GLB with navtree and properties" exporter was shelved (glb-native-export.md; conway#328): Share builds that GLB from its scene graph.

**core-120.** The streamed open emits first meshes from the parse (preview channel #425, #772, #777) and a demand queue/pump with a tile pool extracts per product (#403, #414, #415). IFC has the full path (`ifc_tile_extractor.ts`). STEP/AP214 has the streamed open, a schema-parametric preview channel (#427, #428, #772) and demand-unit costing/slicing (`ap214_demand_unit_*`) but no tile extractor (inferred from the absence of an AP214 counterpart in `src/`). Unifying the two preview pipelines is #775 (open).

**core-130.** One normalized load log (#381), progress through `core/progress_log`, zero-geometry loads reported as failures (#478), and the offline `scripts/debug/model_report.mjs` harness (#447). Gaps: engine failures seen in production (#794), preview-yield surfaced to embedders (#544), per-open diagnostic context for interleaved opens (#744).

#### Tracks

| ID | Name | Status | Evidence | Docs | Unblocks |
|---|---|---|---|---|---|
| `core-t100` | STEP parse substrate (lexer, index, field decode) | 🟡 | #7, #409, #820, #849; open #846, #850, #805/#815 (wasm spike) | step-support.md | `core-100`, `ifc-*`, `step-*` |
| `core-t101` | Memory model: AFTP arenas, emsdk 6, `core/mem`, residency | 🟡 | #359, #360, #371, #408, #508, #822, #826, #847; conway-geom#136, #139, #224, #225; open #818, #816, #842 | emsdk-upgrade-scalable-allocator.md, memory-residency.md, geometry-memory-coverage.md | `core-100`, `core-110` |
| `core-t102` | Parallel geometry: shard placement and MT wasm | 🟡 | #255, #356, #421, #531, #536, #541, #571, #624; open #631, #726 | parallel-load-pipeline.md | `core-120` |
| `core-t103` | Load-performance measurement | ✔ (living) | #110, #235, #324, #447, #658, #697; #552's rule | load-performance-ledger.md, perf-measurement.md, browser-memory-analysis.md | all tracks |
| `core-t104` | Regression and CI tiers | ✔ | #194, #202, #258, #325, #424, #467, #793; open #664, #799, #834 | ci-regression-cost.md, regression/README.md, step-regression.md | all epics |
| `core-t105` | Build environment and release | ✔ | #239, #352, #173, #359, #728, #836; conway-geom#87, #138 | web-build-environment.md, AGENTS.md | all |
| `core-t106` | Logger and statistics plumbing | ✔ | #99, #103, #466, #472, #496; conway-geom#75, #163 | model-diagnostics.md | `core-130` |
| `core-t107` | Curved-surface triangulation kernel (conway-geom) | 🟡 | conway-geom#136, #150–#154, #178–#221 | deflection_certificate.h, step-support.md | step-110, 120, 130 |

**core-t100.** The shared substrate is `src/step/parsing` plus `src/step` (`StepParser`, `ColumnarIndex`, `step_deserialization_functions`, `step_field_decoder`). Both IFC and AP214 generated schemas call it. #849 (merged 2026-12-03) replaced per-number `ParsingBuffer` allocation with byte-class tables and straight-line readers; it is a speed change, with peak RSS unchanged within noise (its description). #805/#815 asks whether lexing and indexing should move to wasm; open, a spike. #850 (real decode on huge exponents) is open.

**core-t101.** End state: phase-bounded scratch on AFTP arenas, demand-bounded residents in a fixed-chunk pool (`src/core/mem`, #408), entity memos released per product (#822/#826/#847). The emsdk 6.0.2 upgrade (#359) and AFTP phase 2 (#360, conway-geom#139: −67% allocations, parallel path about 1.57x faster, 2026-07-09). Remaining named waste: geometry stored twice in wasm (#818), orphaned natives (#816), descriptor release (#842). The ledger (§0) records a 213.6 MB IFC4 load at 9.82x file size peak heap, with geometry 89.92% of load time; it is the reason memory, not parse time, is the priority.

**core-t102.** `geometryDispatchKey` (`src/ifc/geometry_dispatch.ts`) places products on shards from attributes alone, so PSB geometry went 40.5 s to 7.4 s across 4 Node workers (#536). The browser measured the opposite: MT 1.45x slower than single-thread on PSB (#571, 2026-07-23) and the pool 3.0x slower before open-from-index (#541, 2026-08-19). The ledger §11 records the later efficiency analysis. IFC-only today (see Convergence).

**core-t103.** Method as artifact: `--enable-precise-memory-info` rule and four-bucket attribution (browser-memory-analysis.md), the perf bench and its field-change rule (perf-measurement.md), blessed snapshots in `benchmarks/`.

**core-t104.** Pyramid A (fixtures, hard gate) / B (public shards on PRs) / B' (seven private headline shards on merge and `rc-*`) / C (full corpus and perf on `rc-*` tags), per ci-regression-cost.md. Perf benchmarks were moved to `rc-*` in #424. The visual-diff job renders GLBs from both engines (#793).

**core-t105.** Classic yarn plus setup script (web-build-environment.md; Berry reverted), prebuilt wasm fetch (#352), npmjs publish (#239), `rc-*` tags for blessed points. Jest runs the single-thread wasm, the CLI and benchmarks run NodeMT (AGENTS.md). Open: `check-wasm-fresh` and the stale-bundle class (#728, #836 closed).

**core-t106.** TypeScript logger with wasm callbacks (conway-geom#75), pool-thread log delivery (#466, conway-geom#163), logs carrying their record (#496), `diagnostic_tally`, `statistics`.

**core-t107.** The end state is trimmed (u,v) or (θ,z) charts with CDT. Boundaries are inverse-solved with seeding and wrong-basin recovery, and chords are certified against the deflection target. This was proved per family against OCCT area ratios: box-fillet-r8 started at 79.3% of OCCT's area (conway-geom#171), and torus coverage was halved (conway#461). The kernel serves IFC advanced breps too. Open: watertight shared edges (conway-geom#215), winding and gaps (#218–#221), and anisotropic ceilings (#213). It was built for STEP and serves IFC advanced B-reps through the same entry points, so it is listed here.

#### Not binned, open

- Extends core-100: #410 (sidecar identity v2), #758 (sidecar v3), #390 (epic tracker), #755 (first property read pulls ~1.9 GB of windows).
- Extends core-110: #833, #811, #838, #664 (CI checkout depends on gitlab.com for draco).
- Extends core-120/t102: #775, #779, #631 (shard pool lifecycle), #682 (closed: replicated demand prep), #726 (NodeMT pool leak).
- Extends core-t101: #818, #816, #842, #843, #770 (Jest worker hits 2 GB).
- Extends core-t100: #846, #850, #805.
- Extends core-t104: #799 (a model reads digest-changed on every PR), #834.
- Extends core-130: #794, #544, #744.

## 4. Closing the gaps against web-ifc

This section is new work. Published Conway `1.1683.849` and web-ifc `0.0.81` were run over the 89 IFC files in web-ifc's
`tests/functional/fixtures` (web-ifc commit `e376471`) through the same web-ifc API
(`@bldrs-ai/conway/web-ifc` on Conway's side). The comparison was mesh count, triangle count and
bounding-box extent per file, after allowing for the two APIs' different up-axis and unit scaling.
It does not test watertightness or normals. The epics below are the result, grouped by functional
area. Each is proven by the same evidence: the named fixtures imported into test-models, a Conway
regression golden for each, and the differential run (`ifc-t105`) showing extents agree.

| ID | Name | Status | Fixture result | Conway today |
|---|---|---|---|---|
| `ifc-122` | CSG primitives and solids with voids | ✔ | 12 files with no geometry; 3 with half the triangles | `IfcCsgSolid`, `IfcSphere`, `IfcRightCircularCone`, `IfcRightCircularCylinder`, `IfcRectangularPyramid` are logged `Unsupported type` and skipped. `IfcBlock` renders as a direct item (#292) but not under `IfcCsgSolid`. `IfcSphere` refusals are also seen in production (#794). `IfcFacetedBrepWithVoids` gave its outer shell only in this run. STEP's `BREP_WITH_VOIDS` has the same gap (#737). |
| `ifc-121` | Swept solids, complete | ✔ | 5 files with no geometry; 11 with wrong extent | Done 2026-12-09 for IFC4; the two IFC4X3 sweep fixtures wait on `ifc-111`'s decode gate. See below. |
| `ifc-111` | IFC4X3 as a schema of its own, and alignment geometry | 🟡 | 4 files refused at open | First slice done (conway PR "IFC4X3 alignment geometry"): horizontal and vertical alignment curves, `IfcLinearPlacement` and `IfcSectionedSolidHorizontal` on the IFC4-compatible route, as foreign records read through an IFC4X3 overlay. Second slice (conway#878): ADD2's widened enums, `IfcPropertySetDefinitionSet` and alignment records on the compat line lists. Third (conway#879): cant, and the reference sweeps along an alignment by distance. Fourth (conway#880): `IfcSectionedSurface` and `IfcOpenCrossProfileDef`, tag-matched sections, a 3D directrix, `IfcDirectrixDerivedReferenceSweptAreaSolid`. See below. |
| `ifc-131` | Surface faces, curve and annotation geometry | 🟡 | 1 file with no triangles; 1 refused (counted in `ifc-111`) | Surface faces done 2026-12-09: an `IfcFaceSurface` bounded by an `IfcPolyLoop` parsed the loop's references as coordinates and was dropped. Curve and annotation geometry remain, see below. |
| `ifc-t105` | Differential conformance against web-ifc | 🟡 | 89 fixtures | `scripts/conformance/web_ifc_compare.mjs`; latest report in `regression/conformance/`. The web-ifc issue models are not imported yet. |

**`ifc-122` CSG primitives and solids with voids.** A library user opens a model built from
`IfcCsgPrimitive3D` solids and gets meshes. Done 2026-12-09: the four missing primitives are meshed by
`src/core/csg_primitives.ts`, which is format-neutral so STEP's Part 42 primitives can share it;
`IfcCsgSolid` renders its tree root; `IfcFacetedBrepWithVoids` adds its void shells as written
(no call reverses winding, so they are not reoriented); and an `IfcRevolvedAreaSolid` or
`IfcSweptDiskSolid` boolean operand, which was silently dropped, now reaches its boolean.
All primitive fixtures agree with web-ifc in extent. Known-missing today: everything in the table. The
void shells of `IfcFacetedBrepWithVoids` do not change what a viewer shows, but they change volume
and section cuts.

**`ifc-121` Swept solids, complete.** A library user gets every `IfcSweptAreaSolid` and
`IfcSweptDiskSolid` subtype with the extent the file states. Done 2026-12-09 (conway-geom#232 and
the conway PR that pins it). Every IFC4 sweep fixture now agrees with web-ifc, and the full fixture
set went from 61 to 78 in agreement. The fixes:

- A non-unit `IfcDirection` is normalized (`core/unit_direction.ts`).
- `IfcRevolvedAreaSolid` rotates the profile instead of sweeping along an arc.
- `IfcFixedReferenceSweptAreaSolid` and `IfcSurfaceCurveSweptAreaSolid` have a path, through
  conway-geom's `SweepWithReference`.
- `IfcSweptDiskSolid` honours `StartParam`/`EndParam` (`core/curve_parameter_trim.ts`) and
  `InnerRadius`, and is capped.
- A parameter-trimmed 3D `IfcCircle` is no longer mirrored.
- `IfcDerivedProfileDef` transforms its holes.
- The `IfcRectangleHollowProfileDef` wall is the stated thickness.
- **The project's plane angle unit is read.** Conic trims were always taken as degrees and
  revolve angles as radians, so one of the two was wrong in every model. A model that declares
  no unit keeps the old reading.

Left over:

- The IFC4X3 encodings of the two reference sweeps (`ifc-111`): a distance along is read since
  conway#879; an `IfcParameterValue` on an alignment directrix is still refused.
- `IfcExtrudedAreaSolidTapered` is not shown to use its end profile.
- Conversion-based length units (feet, inches) are still not read: `extractLinearScalingFactor`
  has a TODO there.
- One recorded difference from web-ifc on `IfcIndexedPolyCurve` parameters
  (`regression/conformance/README.md`).

**`ifc-111` IFC4X3 and alignment.** A library user opens any IFC4X3 file, including infrastructure
models. This is the largest of the four. Three open web-ifc issues carry small public test files
for the curve maths (web-ifc #2463 clothoid with non-zero start curvature, #2464 vertical curve on a
straight segment, #1667 alignment placement).

Done in the first slice (design/new/core-extractor.md §6 steps 2–5):

- The alignment evaluator in `src/core/alignment/`: line, circle, clothoid, the second-, third- and
  seventh-order polynomial spirals, sine and cosine spirals, `IfcPolynomialCurve`, curve segments,
  horizontal and gradient curves, the curve frame, `IfcPointByDistanceExpression` and the
  `IfcAxis2PlacementLinear` matrix. Checked against closed forms, not against web-ifc: the Fresnel
  series for the clothoid and #2463's R1000→R500 ovoid, #2464's parabolic vertical curve, circle
  chords, and each spiral's heading against the ADD2 formula.
- The alignment family is admitted on the IFC4-compatible route as foreign records under an
  IFC4X3_ADD2 header (`IFC4X3_FOREIGN_KEYWORDS`), and read through an IFC4X3 overlay over the same
  index (`src/ifc/ifc4x3_overlay.ts`). It is not a third copy of the extractor: the overlay only
  reads the alignment entities, and everything else stays on the IFC4 extractor.
- `IfcLinearPlacement` as a product's placement, falling back to its `CartesianPosition`.
- `IfcSectionedSolidHorizontal`, lofted in core (`sectioned_solid.ts`) from profiles the IFC4
  pipeline extracts.
- Infrastructure element, facility and type keywords translated to IFC4 targets (`IfcBuiltElement`,
  `IfcCourse`, `IfcBearing`, `IfcEarthworksFill`, `IfcSignal`, `IfcBridge`, `IfcRailway`, their parts
  and types), and `IfcProjectedCRS` admitted when it has a name.

Done in the second slice (conway#878, files refused only by how they decode):

- Shared keywords whose ADD2 enumerations widen IFC4's (`IfcBeam`, `IfcSlab`, `IfcWall`, … with
  infrastructure `PredefinedType` values, `IfcSurfaceStyleRendering`'s `PHYSICAL`) are admitted
  record by record (rule (e) of the deriver, `DECODE_COMPAT.widenedEnums`). A record holding an
  ADD2-only value has that field masked: the IFC4 getter reads `$` (null where IFC4 makes it
  optional, a throw where IFC4 requires it), never a different value; the raw web-ifc line keeps the
  value as written. web-ifc's Viadotto Acerno and bSI's signal sample now open.
- `IfcPropertySetDefinitionSet` decodes (conway#765): a defined type whose value is an aggregate of
  entities is compared as one attribute.
- Alignment entities are in the web-ifc compat API's line lists (`GetLine`, `GetRawLineData`,
  `GetLineIDsWithType`, `GetAllLines`, `properties.getIfcType`) with their ADD2 layouts and web-ifc
  type codes (`src/compat/web-ifc/ifc4x3_foreign_lines.ts`).
- `IfcReferent` is translated to `IfcBuildingElementProxy` rather than read as a foreign record, so
  a referent with a body is drawn (web-ifc draws them too).
- Geometry from foreign items (sectioned solids) is keyed by its own express ID on the compat stream;
  before, every foreign item read back one shared geometry.

Left over:

- An ADD2-only enumeration value at a position IFC4 requires (`IfcSurfaceStyleRendering.
  ReflectanceMethod = PHYSICAL`) reads as a throw in the IFC4 getter; extraction treats it as
  `NOTDEFINED`, with an error logged.
- A widened keyword inside a complex (multi-entity) instance refuses the file: the per-record check
  reads simple top-level records only.
- Foreign records are on the synchronous line APIs only, not on the file-order visitors.
- An `IfcParameterValue` range on a reference sweep whose directrix is an alignment curve is
  refused with a warning: ADD2 leaves its scale to the curve.
- A cant segment whose parent curve's curvature varies but ends where it started (a full sine
  wave, say) has no transition shape and refuses its curve.
- Tags on a profile under an `IfcDerivedProfileDef` (or any profile whose points the IFC4
  pipeline moves) are not matched: the sections pair index for index, or are refused when their
  counts differ. Guide curves named by a tag (ADD2's interpolation along a string line) are not
  read; tagged points move linearly between sections.
- An `IfcDirectrixDerivedReferenceSweptAreaSolid` with an `IfcParameterValue` range is refused.
- An alignment's own `Axis` curve is not drawn: Conway has no line channel (`ifc-131`).
- RC2 files with alignments stay refused: the overlay decodes with ADD2's layouts. So does an RC2
  sweep with an `IfcLengthMeasure` range.

Done in the third slice (conway#879, frames along an alignment):

- Cant. An `IfcSegmentedReferenceCurve` raises its base curve's frame by the deviating elevation
  and rolls it by ψ = atan(D/b), read from each segment's placement (Location (distance,
  elevation), Axis (0, sin ψ, cos ψ)) and the next one's, or the curve's `EndPoint`. The transition
  between them is the parent curve's normalised curvature: a cosine spiral gives ADD2's
  COSINECURVE ½(1 − cos πξ), a clothoid the linear one, a line or circle linear
  (`core/alignment` `CantedCurve`, `cantShape`). bSI's segmented-reference-curve sample agrees to
  1e-16 with D_R(s) = 0.16(1 − ½(1 − cos πs/100)) on b = 1.5; the sampler adds rings where `up`
  turns as well as the tangent.
- `IfcFixedReferenceSweptAreaSolid` and `IfcSurfaceCurveSweptAreaSolid` along an alignment: an
  `IFCLENGTHMEASURE` range is admitted under ADD2 (masked for IFC4, listed in
  `Ifc4x3CompatIndex.alongCurveRecords`), and a sweep with that range or a foreign directrix is
  swept along the alignment sampled between the two distances. bSI's fixed-reference sample opens:
  2699.95 m³ for its 9 m² deck over ~300 m, and its referent at its `CartesianPosition`.
- `IfcCartesianTransformationOperator2D` derives a missing axis as the schema's `IfcBaseAxis`
  does (the orthogonal complement), not a fixed (0, 1): an operator with only Axis1 = (0, −1)
  collapsed the profile it turned. It is not IFC4X3-specific.
- #690 (the IFC4 surface-curve sweep) was covered by `ifc-121`; its fixtures are `ok` in
  conformance.

Done in the fourth slice (conway#880, the rest of the sectioned and directrix solids):

- `IfcSectionedSurface` of `IfcOpenCrossProfileDef` (or open arbitrary) sections, lofted to the
  surface between them. An open cross profile runs from its `OffsetPoint` at each slope (from
  profile +X, the directrix's left, towards +Y) for its width, horizontal or along the slope.
- Tag-matched sections: points that carry the same tag (`IfcOpenCrossProfileDef.Tags`, or an
  indexed poly curve's `IfcCartesianPointList2D.TagList`) pair across a span, and the points
  between two such anchors pair by their fraction of the length between them, so consecutive
  sections may differ in point count (ADD2's branching string lines). The IFC4X3 overlay now
  reads a shared keyword's ADD2 tail (`Ifc4x3CompatIndex.overlayFieldMasks`), which is how it
  sees `TagList`.
- A closed section written in the opposite winding to the one before it is reversed and started
  at the point nearest the other's first, not lofted as a twist.
- A directrix that is no alignment curve (a 3D `IfcIndexedPolyCurve`, …) is sampled by the IFC4
  curve pipeline and read as a polyline (`AlignmentCurves.directrix`).
- `IfcDirectrixDerivedReferenceSweptAreaSolid`: the fixed reference turned about the tangent by
  the directrix's change in roll since its start (`ReferenceSweepCurve`), lofted from StartParam to
  EndParam. Without cant it is a fixed-reference sweep. `IfcSectionedSolid` and
  `IfcDirectrixCurveSweptAreaSolid` are abstract.

**`ifc-131` Surface faces, curves, annotations.** A library user sees space-boundary and
surface-model faces on curved surfaces, and the curve and text items a model carries outside
`Body`. Faces are done (2026-12-09, `src/ifc/ifc_face_surface.test.ts`). What's left needs an output
Conway doesn't have: its geometry is triangles only, so `IfcGeometricCurveSet`, `IfcGeometricSet`,
3D annotation curves and `IfcTextLiteral` need a line (and text) channel through `GeometryObject`, the
scene walk, the GLB writer and Share's batch builder before any extraction is worth writing. The
fixture for 3D curves is IFC4X3, so it also waits on `ifc-111`. `IfcTriangulatedIrregularNetwork` is
an IFC4X3 subtype of `IfcTriangulatedFaceSet` and comes with `ifc-111`.

**`ifc-t105` Differential conformance (track).** End state: web-ifc's fixtures and the issue models
below are in test-models; a script runs both engines through the web-ifc API over a named set and
reports per-file mesh count, triangle count, extent and closed-edge count; the report is checked
in with its date and both versions. It is also how a published comparison stays reproducible.
Unblocks `ifc-122` to `ifc-131`.

### Not gaps

- All 15 boolean fixtures agree in extent. On `deep-faceted-difference.ifc` (53 nested
  differences) Conway took 1.5 s and web-ifc 12.0 s.
- `malformed-input/missing-placement.ifc`: web-ifc renders the product whose placement reference
  dangles; Conway logs the error and skips the product. `malformed-input/cyclic-placement.ifc`
  also renders in web-ifc and returns nothing in Conway; the cause was not looked at. Whether to
  render a product with a broken placement is a policy choice, not a missing feature. Both
  engines reject the two unterminated-token files.

### Models to bring into test-models

- web-ifc `tests/functional/fixtures` (94 files, 4.2 MB, MPL-2.0): imported on 2026-12-08 to test-models `ifc/thatopen/fixtures/`, on branch `ccr-d0289dbc-c0ab7u`. Its README maps each directory to an epic here.
- web-ifc `tests/ifcfiles/public`: 28 of 30 are in test-models; missing
  `LTU_A-House_redesign.ifczip` and `Viadotto Acerno.ifc`.
- web-ifc issues with a public attachment, by area (URLs to be checked at import; each model's
  licence is its reporter's): booleans #2444, #2062, #927, #1225, #1144, #2301, #1206; B-rep and
  NURBS #2395, #2376, #1666, #1028, #2083; sweeps, profiles and revolves #1995, #2090, #2203,
  #1544; alignment and georeferencing #2464, #2463, #1404, #84; memory #2262.

## 5. IFC and STEP convergence

The parser, the columnar index, the index sidecar, the windowed source, the code generator, the
`core` scene and GLB export, and the whole C++ tessellator are shared today. Extraction is not:
`src/ifc` and `src/AP214E3_2010` each hold their own copy of the code that reads ISO 10303-42
entities, over generated class trees that have no common base type. IFC4X3 extraction (`ifc-111`)
would be a third copy.

What the duplication has cost so far is fixes that reached one format only. The non-finite
placement guard (#592), whole-curve trim recovery (#492) and pcurves on curved basis surfaces
(#505) exist only for STEP. Staged parallel face tessellation (#356) is called only by STEP, so
IFC advanced B-reps do not get it. Generated `query` lists are subtype closures only for IFC
(#749). Void shells are dropped in both formats, by separate code (`ifc-122`, #737).

Candidates, cheapest first:

| Step | Cost | Benefit |
|---|---|---|
| Merge `*_model_curves` and `*_step_external_mapping` | Small: 12 and 3 differing lines | Little by itself; sets the pattern for a shared module with a per-schema adapter |
| Port the one-format fixes above to the other format | Small each, with a fixture per fix | Removes known wrong output; each is a fix the other format already proved |
| One regression digest for both formats (#583, PR #587) | Medium: re-blesses the STEP corpus | A STEP placement regression can fail CI, which it cannot today |
| One preview pipeline (#775) | Medium | One path to measure and fix for first-mesh time |
| Merge material cache, profile and scene builder | Medium to large: 97, 39 and 921 differing lines | Fewer places for a styling or structure fix |
| One ISO 10303-42 extractor over a schema-neutral view | Large: the two extraction files are 10,424 and 8,551 lines | Every later geometry fix lands once, and IFC4X3 gets its extraction (#716's "generic dispatch") without a third copy |
| Sharded geometry for STEP | Unknown: whether STEP can shard by assembly occurrence is unanswered | Parallel extraction for STEP |

The large step and `ifc-111` are the same decision: IFC4X3 can be built as a third copy or as
the first user of the shared extractor. [design/new/core-extractor.md](new/core-extractor.md) recommends the second,
built one entity family at a time, and says what the view has to absorb for every format we read
and the near ones. Its first slice, plane angle and conversion-based units in
`core/named_units.ts`, fixed a conic trim bug on the STEP side (radian quarter arcs came out about
1.6° long) and conversion-based lengths on the IFC side (a FOOT model read as metres).

Differences that stay, each from the specs:

- **Identity.** IFC has express IDs and GlobalIds. A STEP occurrence has no object of its own:
  it is a chain of assembly usages plus a body id, so its key is an occurrence path.
- **Structure.** IFC uses objectified relationships (`IfcRelAggregates`, `IfcRelVoidsElement`,
  `IfcRelAssociatesMaterial`). STEP uses product, product definition and assembly usage, with
  placements on `CONTEXT_DEPENDENT_SHAPE_REPRESENTATION`.
- **Units.** IFC has one unit assignment per project. A STEP assembly can mix length units per
  representation context, so its placements are scaled per relationship.
- **Geometry mix.** Parametric profiles, swept solids, grid placement and alignment are IFC
  only. STEP is B-rep first, and AP203 edition 1 has its own attribute orders.

### 5.1 As seen from the IFC code

- **Already shared:**
  - the STEP tokenizer and columnar index (`step/parsing`);
  - `StepModelBase`, `StepBufferProvider` and `step_external_mapping`;
  - the index sidecar (IFC delegates to `exportStepIndexSidecar`);
  - the styled-item walk (#750);
  - `core/` canonical mesh, material and profile types, and `csg_operations`;
  - the whole C++ tessellator (`ConwayGeometryProcessor`; the C++ still names types `IfcGeometry`/`IfcCurve` for both formats).
- **Private copies.** Normalized line diffs, measured for this note:
  - `*_model_curves` 42/42 lines, 12 differ; `*_step_external_mapping` 3 differ. Near-identical; cheap to merge.
  - `*_material_cache` 206/181 lines, 97 differ; `*_model_profile` 84/49, 39 differ.
  - `*_scene_builder` 1,170/799 lines, 921 differ.
  - `*_geometry_extraction` 10,424/8,551 lines. Both re-implement ISO 10303-42 placement, curve, B-spline and surface extraction over different generated classes. This is the expensive one.
- **The cost is real:** fixes land in one copy only.
  - The non-finite placement guard (#592) exists only in AP214 (11 sites; 0 in IFC).
  - The whole-curve trim recovery (#492) is AP214-only.
  - Pcurve basis surfaces (#505) are AP214-only.
  - A shared part-42 extractor over a schema-neutral view would also deliver #716's "generic dispatch" for 4X3.
- **Open shared work:** one preview pipeline for both formats (#775).
- **Differences that must stay, each from the spec:**
  - IFC's objectified relationships (IfcRelVoidsElement, IfcRelAggregates, IfcRelAssociatesMaterial) against STEP's product structure (NAUO, occurrence paths).
  - Express ID and GlobalId against occurrence-path identity.
  - Parametric IfcProfileDef and IfcGridPlacement, which are IFC-only.
  - Units: one IfcUnitAssignment per project in IFC, per representation context in STEP.

### 5.2 As seen from the STEP code

- **Shared already.** The parser substrate in `src/step/` (`StepParser<T>`, `StepModelBase<T>`, columnar index, windowed byte source, index sidecar: STEP reopens from a sidecar since conway#769). The code generator. `src/core` scene, aggregator and glTF export. The conway-geom entry points both formats call: `IfcSurface`, `getBSplineCurve`, `getLoop`, `addFaceToGeometry`, `getBooleanResult`, `getExtrudedAreaSolid`, `getIfcLine`. The styled-item walk (conway#750). The `StreamedPreviewChannel` with a per-format adapter. The web-ifc compat surface.
- **Private copies of the same thing.** `ap214_model_curves/geometry/profile.ts` vs the `ifc_*` versions: the curves files differ by 26 diff lines once names are normalised, so merging them is cheap. `ap214_material_cache.ts` vs `ifc_material_cache.ts`. The two scene builders. The two `*_step_external_mapping.ts`. The two regression mains, whose digests now differ in shape, not by design. Both 8–10 k-line geometry extractions dispatch the same ISO 10303-42 resource entities (b-spline curve and surface, trimmed curve, advanced face, boolean result) through separate generated classes. Merging those is expensive, because the generated trees share no base type (inferred). Staged parallel face tessellation (`stageFaceToGeometry`, conway#356) is used **only** by AP214, so IFC advanced breps miss it. Preview: IFC's windowed path has its own `StorePreviewChannel` (conway#775). Generated `query` lists are subtype closures for IFC but not for AP214 (conway#749). That is a generator difference, not a spec one, and should be fixed toward IFC's behaviour.
- **Must stay (spec).** Identity: a STEP occurrence has no object of its own. It is a NAUO chain, plus a body id below the product, so selection keys are occurrence paths. IFC has express IDs and GlobalIds. Structure: product/PDS/NAUO with `CONTEXT_DEPENDENT_SHAPE_REPRESENTATION` placements, against IFC's spatial `IfcRelAggregates`. Units: a STEP assembly can mix length units per representation context, so placements are unit-scaled per relationship (the #308 class). Geometry mix: MCAD exports are B-rep-heavy, while IFC's parametric profiles and swept solids are IFC-only (the IFC-only conway-geom calls such as `getIShapeCurve` and `getSweptDiskSolid`). AP203 edition-1 attribute orders.

### 5.3 As seen from the shared code

- Shared today: STEP parser, columnar index, sidecar format (schema slot per format), `StepBufferProvider`, field decoder (#849), progress log, GLB writer and CLI export, `core/mem` pools, demand queue and pump, regression runner.
- IFC-only core facilities: geometry sharding and dispatch key (`src/ifc/geometry_dispatch.ts`; AP214 "cannot shard" per `IfcAPI` doc, because STEP demand worklists are not partitionable by product reference); tile extractor (`ifc_tile_extractor.ts`; no AP214 equivalent found). Whether STEP can shard by assembly occurrence is unanswered. This is the largest convergence gap.
- Two preview pipelines exist (IFC and STEP); #775 proposes one.
- Differences that stay: IFC keys by express ID with inverse relationships (voids, materials) that force the parse-to-geometry barrier (parallel-load-pipeline.md §0), STEP by occurrence path.
- The web-ifc compat shim carries both formats' surface; it is slated for retirement, so new APIs go in `/stream`, `/demand`, `/mem` plane modules (#419).

## 6. Open questions

Scoping choices made in this draft, each for the owner to confirm or change:

1. **The `core` group** was added for work that serves both formats. The curved-surface
   triangulation kernel is `core-t107` for that reason, although STEP work built it.
2. **The web-ifc-compatible `IfcAPI`** is `ifc-190`, although it also fronts STEP, because its
   shape is web-ifc's.
3. **The CSG kernel** is `ifc-t101`, because nearly all of its load comes from IFC.
4. **Regression** is three tracks (`ifc-t103`, `step-t101`, `core-t104`). One may be enough once
   the digests agree.
5. **Surface fidelity** is three STEP epics (`step-110`, `step-120`, `step-130`) over one
   kernel track. It could be one epic.
6. **IFC2x3** has no schema module of its own and is read with IFC4's. It is inside `ifc-100`.
7. **Parallel load** is a track (`core-t102`). No evidence was found that it is on by default.

Decisions the retrospective surfaced:

8. **AP242:** keep the hand-written shadow schema, or generate an AP242 tree. PMI (`step-180`)
   depends on the answer.
9. **`ifc-t100`:** whether it ends with deleting the web-ifc sources that only the native
   `webifc_native` project still builds.
10. **Broken placements:** whether a product whose placement reference dangles is skipped, as
    now, or rendered at its parent, as web-ifc does.

Corrections other docs need, not made here:

- `step-regression.md` describes a digest of assembled geometry. The shipped digest is per
  definition with no placement (#583; the fix is PR #587, open).
- `step-support.md`'s Phase 2 and Phase 3 checklists predate the regression main, which exists
  and runs in CI.
- `step-nonproduct-semantics.md` cites #628 for the solid layer. #628 is an unrelated open issue.
- #691 (`IfcFaceSurface`) may be partly stale: #295 added that arm, and the 2026-12-08 run in §4
  still found a B-spline `IfcFaceSurface` that produced no geometry.

## 7. Doc maintenance

- A new epic or track gets a row here in the PR that starts it, and a tracking issue once it
  has more than one work item. The row then links the issue, and status moves to the issue.
- A measurement is quoted with its date and the versions measured.
- The per-group "Not binned, open" lists are a snapshot of 2026-12-08, not a backlog. An issue
  leaves the list when an epic or track takes it.
