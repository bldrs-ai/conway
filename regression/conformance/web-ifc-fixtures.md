# Conway vs web-ifc

Run 2026-12-09: Conway 1.0.0 (this checkout's build), web-ifc 0.0.81, 89 files.

conway-none: 12, ok: 61, extent: 13, both-none: 3

| file | verdict | meshes C / W | tris C / W | open C / W | extent Conway (scaled) | extent web-ifc |
|---|---|---|---|---|---|---|
| `annotation-curve3d/ifc4x3-annotation-curve3d.ifc` | conway-none | 0 / 1 | 0 / 12 | 0 / 0 | - (open refused) | 2 x 3 x 4 |
| `binary/ifc2x3-block.ifc` | ok | 1 / 1 | 12 / 12 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `binary/pixel-texture.ifc` | ok | 1 / 1 | 12 / 12 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `binary/strings-base.ifc` | ok | 1 / 1 | 12 / 12 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `boolean-performance/deep-faceted-difference.ifc` | ok | 1 / 1 | 13158 / 6888 | 1 / 1 | 0.6091 x 4.455 x 13.04 | 0.6091 x 4.455 x 13.04 |
| `boolean-robustness/misaligned-opening-brep.ifc` | ok | 1 / 1 | 108 / 84 | 0 / 0 | 2.927 x 5.67 x 8.926 | 2.927 x 5.67 x 8.926 |
| `boolean-robustness/misaligned-opening-extruded.ifc` | ok | 1 / 1 | 82 / 48 | 0 / 0 | 2.927 x 5.67 x 8.926 | 2.927 x 5.67 x 8.926 |
| `boolean-robustness/misaligned-opening-skin.ifc` | ok | 1 / 1 | 120 / 84 | 0 / 0 | 2.927 x 5.67 x 8.926 | 2.927 x 5.67 x 8.926 |
| `boolean-robustness/noisy-face-opening.ifc` | ok | 1 / 1 | 170 / 128 | 1 / 0 | 0.0125 x 3.3 x 10.08 | 0.0125 x 3.3 x 10.08 |
| `boolean-robustness/wall-openings-1170.ifc` | ok | 1 / 1 | 207 / 68 | 0 / 0 | 0.013 x 2.8 x 4 | 0.013 x 2.8 x 4 |
| `boolean-robustness/wall-openings-2374.ifc` | ok | 1 / 1 | 188 / 112 | 0 / 1 | 3.3 x 4.528 x 6.61 | 3.3 x 4.528 x 6.61 |
| `boolean-robustness/wall-openings-2675.ifc` | ok | 1 / 1 | 192 / 68 | 0 / 0 | 2.8 x 5.532 x 10.74 | 2.8 x 5.532 x 10.74 |
| `boolean-robustness/wall-openings-2825.ifc` | ok | 1 / 1 | 96 / 32 | 0 / 0 | 1.859 x 2.8 x 3.588 | 1.859 x 2.8 x 3.588 |
| `boolean-robustness/wall-openings-2892.ifc` | ok | 1 / 1 | 163 / 40 | 0 / 0 | 2.706 x 3.3 x 11.7 | 2.706 x 3.3 x 11.7 |
| `boolean-robustness/wall-openings-3154.ifc` | ok | 1 / 1 | 176 / 74 | 0 / 0 | 1.189 x 2.8 x 3.827 | 1.189 x 2.8 x 3.827 |
| `boolean-robustness/wall-openings-3396.ifc` | ok | 1 / 1 | 122 / 32 | 1 / 0 | 3.3 x 5.118 x 10.94 | 3.3 x 5.118 x 10.94 |
| `boolean-robustness/wall-openings-3926.ifc` | ok | 1 / 1 | 191 / 60 | 0 / 0 | 2.8 x 5.479 x 6.099 | 2.8 x 5.479 x 6.099 |
| `boolean-robustness/wall-openings-655.ifc` | ok | 1 / 1 | 26 / 28 | 0 / 0 | 0.05 x 2.8 x 4 | 0.05 x 2.8 x 4 |
| `boolean-robustness/wall-openings-895.ifc` | ok | 1 / 1 | 402 / 146 | 0 / 0 | 0.1 x 2.8 x 12 | 0.1 x 2.8 x 12 |
| `circular-seams-and-sphere/ifc2x3-circle-curve.ifc` | ok | 1 / 1 | 88 / 42 | 0 / 0 | 3.981 x 3.991 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc2x3-circle.ifc` | extent | 1 / 1 | 20 / 40 | 0 / 0 | 3.618 x 3.804 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc2x3-ellipse-curve.ifc` | ok | 1 / 1 | 88 / 42 | 0 / 0 | 1.995 x 3.981 x 4 | 1.98 x 3.919 x 4 |
| `circular-seams-and-sphere/ifc2x3-ellipse.ifc` | ok | 1 / 1 | 40 / 40 | 0 / 0 | 1.98 x 3.919 x 4 | 1.98 x 3.919 x 4 |
| `circular-seams-and-sphere/ifc2x3-hollow-circle-curve.ifc` | ok | 1 / 1 | 184 / 92 | 0 / 0 | 3.981 x 3.991 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc2x3-hollow-circle.ifc` | extent | 1 / 1 | 44 / 88 | 0 / 0 | 3.618 x 3.804 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4-circle-curve.ifc` | ok | 1 / 1 | 88 / 42 | 0 / 0 | 3.981 x 3.991 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4-circle.ifc` | extent | 1 / 1 | 20 / 40 | 0 / 0 | 3.618 x 3.804 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4-cylinder.ifc` | ok | 1 / 1 | 48 / 40 | 0 / 0 | 4 x 4 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4-ellipse-curve.ifc` | ok | 1 / 1 | 88 / 42 | 0 / 0 | 1.995 x 3.981 x 4 | 1.98 x 3.919 x 4 |
| `circular-seams-and-sphere/ifc4-ellipse.ifc` | ok | 1 / 1 | 40 / 40 | 0 / 0 | 1.98 x 3.919 x 4 | 1.98 x 3.919 x 4 |
| `circular-seams-and-sphere/ifc4-hollow-circle-curve.ifc` | ok | 1 / 1 | 184 / 92 | 0 / 0 | 3.981 x 3.991 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4-hollow-circle.ifc` | extent | 1 / 1 | 44 / 88 | 0 / 0 | 3.618 x 3.804 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4-sphere.ifc` | ok | 1 / 1 | 120 / 120 | 0 / 0 | 4 x 4 x 4 | 4 x 4 x 4 |
| `circular-seams-and-sphere/ifc4x3_add2-circle-curve.ifc` | ok | 1 / 1 | 88 / 42 | 0 / 0 | 3.981 x 3.991 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4x3_add2-circle.ifc` | extent | 1 / 1 | 20 / 40 | 0 / 0 | 3.618 x 3.804 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4x3_add2-cylinder.ifc` | ok | 1 / 1 | 48 / 40 | 0 / 0 | 4 x 4 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4x3_add2-ellipse-curve.ifc` | ok | 1 / 1 | 88 / 42 | 0 / 0 | 1.995 x 3.981 x 4 | 1.98 x 3.919 x 4 |
| `circular-seams-and-sphere/ifc4x3_add2-ellipse.ifc` | ok | 1 / 1 | 40 / 40 | 0 / 0 | 1.98 x 3.919 x 4 | 1.98 x 3.919 x 4 |
| `circular-seams-and-sphere/ifc4x3_add2-hollow-circle-curve.ifc` | ok | 1 / 1 | 184 / 92 | 0 / 0 | 3.981 x 3.991 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4x3_add2-hollow-circle.ifc` | extent | 1 / 1 | 44 / 88 | 0 / 0 | 3.618 x 3.804 x 4 | 3.919 x 3.959 x 4 |
| `circular-seams-and-sphere/ifc4x3_add2-sphere.ifc` | ok | 1 / 1 | 120 / 120 | 0 / 0 | 4 x 4 x 4 | 4 x 4 x 4 |
| `composite-curve-params/arc-only.ifc` | extent | 1 / 1 | 572 / 264 | 1 / 0 | 0.001959 x 0.07099 x 0.121 | 0.01959 x 0.2106 x 0.2106 |
| `composite-curve-params/end-rounding.ifc` | ok | 1 / 1 | 572 / 308 | 1 / 0 | 0.01959 x 0.7099 x 1.21 | 0.01959 x 0.7099 x 1.21 |
| `composite-curve-params/full-range.ifc` | ok | 1 / 1 | 572 / 308 | 1 / 0 | 0.01959 x 0.7099 x 1.21 | 0.01959 x 0.7099 x 1.21 |
| `composite-curve-params/indexed-polycurve-arc-full.ifc` | ok | 1 / 1 | 220 / 330 | 1 / 0 | 0.01959 x 0.4198 x 1.21 | 0.01959 x 0.4198 x 1.21 |
| `composite-curve-params/indexed-polycurve-arc-half.ifc` | extent | 1 / 1 | 220 / 88 | 1 / 0 | 0.01959 x 0.4198 x 1.21 | 0.01959 x 0.03009 x 1.066 |
| `composite-curve-params/indexed-polycurve-end-rounding.ifc` | ok | 1 / 1 | 44 / 66 | 1 / 0 | 0.01959 x 0.5099 x 1.01 | 0.01959 x 0.5099 x 1.01 |
| `composite-curve-params/partial.ifc` | extent | 1 / 1 | 572 / 176 | 1 / 0 | 0.01959 x 0.7099 x 1.21 | 0.01959 x 0.07584 x 0.6481 |
| `composite-curve-params/polyline-end-rounding.ifc` | ok | 1 / 1 | 44 / 66 | 1 / 0 | 0.01959 x 0.5099 x 1.01 | 0.01959 x 0.5099 x 1.01 |
| `composite-curve-params/polyline-partial.ifc` | extent | 1 / 1 | 44 / 66 | 1 / 0 | 0.01959 x 0.5099 x 1.01 | 0.01959 x 0.2599 x 0.5099 |
| `derived-profile/ifc4-derived-hole.ifc` | conway-none | 1 / 1 | 0 / 32 | 0 / 0 | - | 2 x 2 x 4 |
| `direction-normalization/extruded-area-solid.ifc` | extent | 1 / 1 | 12 / 12 | 0 / 0 | 2 x 2 x 6 | 2 x 2 x 3 |
| `direction-normalization/swept-disk-line.ifc` | extent | 1 / 1 | 22 / 44 | 1 / 0 | 0.9797 x 0.9898 x 6 | 0.9797 x 0.9898 x 3 |
| `face-surface/ifc4-surface-bspline.ifc` | conway-none | 1 / 1 | 0 / 128 | 0 / 1 | - | 0 x 3.998 x 3.999 |
| `fixed-reference-swept/fixed_reference_swept_ifc4.ifc` | conway-none | 0 / 1 | 0 / 92 | 0 / 0 | - | 0.2 x 2.053 x 2.053 |
| `fixed-reference-swept/fixed_reference_swept_ifc4x3.ifc` | conway-none | 0 / 1 | 0 / 92 | 0 / 0 | - (open refused) | 0.2 x 2.053 x 2.053 |
| `hollow-rectangle/ifc4-rectangle-hollow.ifc` | ok | 1 / 1 | 16 / 32 | 0 / 0 | 3 x 4 x 4 | 3 x 4 x 4 |
| `integers/strings-base.ifc` | ok | 1 / 1 | 12 / 12 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `intersection/ifc4-boolean-intersection.ifc` | ok | 1 / 1 | 24 / 12 | 0 / 0 | 1 x 3 x 4 | 1 x 3 x 4 |
| `issue65/test_energieausweis_abstractBIM.ifc` | ok | 32 / 32 | 1172 / 724 | 0 / 0 | 5.849 x 7.3 x 7.74 | 5.849 x 7.3 x 7.74 |
| `malformed-input/cyclic-placement.ifc` | conway-none | 0 / 1 | 0 / 12 | 0 / 0 | - | 2 x 3 x 4 |
| `malformed-input/invalid-index.ifc` | both-none | 1 / 0 | 0 / 0 | 0 / 0 | - | - |
| `malformed-input/missing-placement.ifc` | conway-none | 0 / 1 | 0 / 12 | 0 / 0 | - | 2 x 3 x 4 |
| `malformed-input/unterminated-comment.ifc` | both-none | 0 / 0 | 0 / 0 | 0 / 0 | - (open refused) | - (open refused) |
| `malformed-input/unterminated-string.ifc` | both-none | 0 / 0 | 0 / 0 | 0 / 0 | - (open refused) | - (open refused) |
| `primitives-and-voids/ifc2x3-block.ifc` | ok | 1 / 1 | 12 / 12 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `primitives-and-voids/ifc2x3-brep-void.ifc` | ok | 1 / 1 | 24 / 24 | 0 / 0 | 4 x 4 x 4 | 4 x 4 x 4 |
| `primitives-and-voids/ifc2x3-cone.ifc` | ok | 1 / 1 | 24 / 24 | 0 / 0 | 4 x 4 x 4 | 4 x 4 x 4 |
| `primitives-and-voids/ifc2x3-pyramid.ifc` | ok | 1 / 1 | 6 / 6 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `primitives-and-voids/ifc4-block.ifc` | ok | 1 / 1 | 12 / 12 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `primitives-and-voids/ifc4-brep-void.ifc` | ok | 1 / 1 | 24 / 24 | 0 / 0 | 4 x 4 x 4 | 4 x 4 x 4 |
| `primitives-and-voids/ifc4-circle.ifc` | extent | 1 / 1 | 20 / 40 | 0 / 0 | 3.618 x 3.804 x 4 | 3.919 x 3.959 x 4 |
| `primitives-and-voids/ifc4-cone.ifc` | ok | 1 / 1 | 24 / 24 | 0 / 0 | 4 x 4 x 4 | 4 x 4 x 4 |
| `primitives-and-voids/ifc4-pyramid.ifc` | ok | 1 / 1 | 6 / 6 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `primitives-and-voids/ifc4x3_add2-block.ifc` | ok | 1 / 1 | 12 / 12 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `primitives-and-voids/ifc4x3_add2-brep-void.ifc` | ok | 1 / 1 | 24 / 24 | 0 / 0 | 4 x 4 x 4 | 4 x 4 x 4 |
| `primitives-and-voids/ifc4x3_add2-cone.ifc` | ok | 1 / 1 | 24 / 24 | 0 / 0 | 4 x 4 x 4 | 4 x 4 x 4 |
| `primitives-and-voids/ifc4x3_add2-pyramid.ifc` | ok | 1 / 1 | 6 / 6 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `revolved-solids/ifc4-revolve-1.57.ifc` | conway-none | 1 / 1 | 0 / 28 | 0 / 0 | - | 1 x 4 x 4 |
| `revolved-solids/ifc4-revolve-6.28.ifc` | conway-none | 1 / 1 | 0 / 96 | 0 / 0 | - | 1 x 8 x 8 |
| `schema-aliases/strings-base.ifc` | ok | 1 / 1 | 12 / 12 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `sectioned-solid/ifc4x3_add2-sectioned-horizontal.ifc` | conway-none | 0 / 1 | 0 / 12 | 0 / 0 | - (open refused) | 2 x 3 x 10 |
| `step-text/strings-base.ifc` | ok | 1 / 1 | 12 / 12 | 0 / 0 | 2 x 3 x 4 | 2 x 3 x 4 |
| `surface-curve-swept/surface_curve_swept_ifc4.ifc` | conway-none | 0 / 1 | 0 / 92 | 0 / 0 | - | 0.1 x 2.107 x 2.107 |
| `surface-curve-swept/surface_curve_swept_ifc4x3.ifc` | conway-none | 0 / 1 | 0 / 92 | 0 / 0 | - (open refused) | 0.1 x 2.107 x 2.107 |
| `swept-disk/ifc4-swept-disk-hollow.ifc` | ok | 1 / 1 | 22 / 88 | 1 / 0 | 1.959 x 1.98 x 5 | 1.959 x 1.98 x 5 |
| `t-profile/ifc4-t-profile.ifc` | ok | 1 / 1 | 28 / 28 | 0 / 0 | 3 x 4 x 4 | 3 x 4 x 4 |
| `tapered-extrusion/ifc4-tapered-hole.ifc` | ok | 1 / 1 | 32 / 32 | 0 / 0 | 3 x 4 x 4 | 3 x 4 x 4 |
| `tapered-extrusion/ifc4-tapered.ifc` | ok | 1 / 1 | 12 / 12 | 0 / 0 | 3 x 4 x 4 | 3 x 4 x 4 |
