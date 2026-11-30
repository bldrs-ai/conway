# C20-Institute-Var-2.ifc — baseline drift, visual diff for re-bless

Public model `ifc/thatopen/ifcfiles/C20-Institute-Var-2.ifc` from
`bldrs-ai/test-models@4c3fd543`. Assets only (orphan branch); nothing here is
merged anywhere. **No baseline was changed.**

## Which baseline

PR CI diffs against **`bldrs-ai/test-models/regression/test_models/C20-Institute-Var-2.csv`**
(sha1 `6123a15209a8…`, 3043 lines), blessed in test-models `0a4b2e8`
(conway rc-1.558.1533 @ `4c0d768b`, 2026-08-22) and left unchanged by the two
main re-blesses since (`c3fd14f` @ conway `b6c567af`, `ede512c` @ `d75428ac`).

The copy inside conway (`regression/test_models/C20-Institute-Var-2.csv`, sha1
`99f624110edb…`, 2799 lines, and its `changes.csv` "130/130") is a legacy
file last really changed in conway `8dc23dc4` (2025-01-15). It shows up as
"last changed at ccc2db49" only because a shallow clone grafts history at
`ccc2db49`. CI does not read it.

## Bisect (digest CLI, published npm engines)

| npm version | commit | C20 digest sha1 | lines |
| --- | --- | --- | --- |
| 1.1594.682 | ccc2db49 (#696) | 6123a15209a8 = baseline | 3043 |
| 1.1653.793 | d75428ac | 6123a15209a8 | 3043 |
| 1.1656.798 | ac3a6af9 | 6123a15209a8 | 3043 |
| 1.1657.707 | a5b07cce | 6123a15209a8 | 3043 |
| **1.1658.801** | **b7b6568a (#801)** | **c28b5ded5176** | 3038 |
| 1.1661.806 | a5bafc0a (main) | c28b5ded5176 | 3038 |

a5b07cce → b7b6568a is a single commit, so the cause is
**#801 "IFC CSG: keep half-space clips under the depth budget, skip repeated clips"**.
#806 (welder) does not move C20.

## What changed in the CSV

15 lines out, 10 in, covering 3 walls. In each wall, ArchiCAD wrote the same
roof-trim half-space twice in a row (`(A − H) − H`). #801 now passes the
repeat through instead of re-cutting a coplanar face:

| wall (product) | repeated clip | baseline row(s) gone | result rows with new hashes |
| --- | --- | --- | --- |
| `Wand-010` #228278 | #228255 repeats #228228's PBHS (#228254 ≡ #228227) | #228252 IFCPOLYLINE, #228254 IFCPOLYGONALBOUNDEDHALFSPACE, one dup #228255 row | #228255 |
| `Wand-006` #230389 | #230258 repeats #230231's PBHS (#230257 ≡ #230230) | #230255 IFCPOLYLINE, #230257 IFCPOLYGONALBOUNDEDHALFSPACE | #230258, and the four clips stacked on it: #230285, #230312, #230339, #230366 |
| `Wand-004` #230647 | #230624 repeats #230614's half-space (#230623 ≡ #230613) | #230623 IFCHALFSPACESOLID | #230624 |

The repeated cutter is no longer evaluated, so its own rows (curve and half-space) are gone.

Per item (regression `-v` OBJs, local coordinates):

| item | tris before → after | verts before → after | surface area before / after | bbox |
| --- | --- | --- | --- | --- |
| #228255 (Wand-010) | 84 → 64 | 99 → 84 | 65.753013 / 65.753013 | identical (0,−0.3,0)–(42,0,1.3336) |
| #230258 | 56 → 48 | 79 → 71 | 64.570052 / 64.570052 | identical |
| #230285 | 70 → 66 | 97 → 98 | 63.640125 / 63.640125 | identical |
| #230312 | 122 → 114 | 149 → 140 | 62.912281 / 62.912281 | identical |
| #230339 | 114 → 106 | 144 → 135 | 61.364688 / 61.364688 | identical |
| #230366 (Wand-006) | 92 → 84 | 109 → 100 | 61.204074 / 61.204074 | identical (0.3,−0.3,0)–(11.7,0,2.6693) |
| #230624 (Wand-004) | 32 → 24 | 43 → 36 | 19.089604 / 19.089603 | identical (0,−0.3,0)–(6,0,1.3336) |

So the surface, the area (to 1e-6 m²) and the bounds are all unchanged. Only
the triangles on the trimmed end differ: the old coplanar re-cut left extra
fan triangles, including zero-area slivers (#228255 had 6, now 0; #230624 had
2, now 0). It is a re-triangulation of the same surface.

## Full model, shared camera (CI harness)

`scripts/visual_diff_report.cjs` run locally with base = 1.1594.682-gccc2db49 and
cand = 1.1661.806-ga5bafc0a, both installed as `.github/actions/visual-diff-engines`
does. Result: **0.00% (Δmax 0)**. The 640 px renders are byte-identical, and so
are renders at 2048 px (`render_glb.cjs --pair --size 2048`).

| before (#696 engine) | after (main) | pixel diff (red = changed; none) |
| --- | --- | --- |
| ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/full-before.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/full-after.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/full-diff.png) |

2048 px: [before](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/full2048-before.png) · [after](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/full2048-after.png) · [diff](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/full2048-diff.png)

## Close-ups of the three walls (mesh edges drawn)

These use the same shading as render_glb plus every triangle edge, so the
re-triangulation shows (hidden faces' edges are drawn too). In the diff image,
**red** marks edges only in the baseline and **green** edges only on main.
The rest is the baseline, faded. No shaded pixel differs. Only edge lines do.

| wall | before | after | diff |
| --- | --- | --- | --- |
| Wand-010 #228255, whole | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand010-full-before.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand010-full-after.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand010-full-diff.png) |
| Wand-010, zoom on changed tris | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand010-zoom-before.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand010-zoom-after.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand010-zoom-diff.png) |
| Wand-006 #230366, whole | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand006-full-before.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand006-full-after.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand006-full-diff.png) |
| Wand-006, zoom | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand006-zoom-before.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand006-zoom-after.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand006-zoom-diff.png) |
| Wand-004 #230624, whole | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand004-full-before.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand004-full-after.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand004-full-diff.png) |
| Wand-004, zoom | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand004-zoom-before.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand004-zoom-after.png) | ![](https://raw.githubusercontent.com/bldrs-ai/conway/visual-diff-assets-public/c20/img/wand004-zoom-diff.png) |

## Read

This is the change #801 meant to make, not a regression. Its second bullet
passes `(A − H) − H` through as `A − H` to remove coplanar re-cuts. On C20
that drops the redundant cutter rows and re-triangulates the clipped end of
three walls, with surface, area and bounds unchanged. Nothing is visible at
model scale. **Re-blessing is safe.**
