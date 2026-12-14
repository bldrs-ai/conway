# Differential conformance against web-ifc

Roadmap track `ifc-t105`. `web-ifc-fixtures.md` (with `.csv`) is the latest run
of [`scripts/conformance/web_ifc_compare.mjs`](../../scripts/conformance/web_ifc_compare.mjs)
over web-ifc's functional fixtures (test-models `ifc/thatopen/fixtures/`). Its
first line gives the date and both versions. Re-run it, and commit the result,
in any PR that changes what one of the fixtures produces:

```
npm i --prefix /tmp/webifc web-ifc@0.0.81
F=../test-models/ifc/thatopen/fixtures
node scripts/conformance/web_ifc_compare.mjs --webifc /tmp/webifc --base $F \
  --out regression/conformance/web-ifc-fixtures.md \
  --csv regression/conformance/web-ifc-fixtures.csv $F
```

Each engine runs in its own process per file, through the same web-ifc API
calls. The verdict compares the placed bounding boxes' sorted sides, within 3%
of the largest side after one global power-of-ten scale. Triangle counts are
reported but not judged, because the engines tessellate curves differently on
purpose. The `open` column counts placed geometries with a boundary edge after
welding positions. It is a quick watertightness signal, not a topology proof.

A verdict is evidence that the two engines disagree, not that Conway is wrong.
Where web-ifc is the less accurate of the two, the row says `extent` all the
same; the PR that leaves such a row explains it.

| Run | Conway | no geometry in Conway | extent differs | agree |
|---|---|---:|---:|---:|
| 2026-12-08 (one-off script, roadmap §4) | 1.1683.849 | 24 | 11 | 51 |
| 2026-12-09, ifc-122 | conway#854 | 12 | 13 | 61 |
| 2026-12-09, ifc-121 + ifc-131 faces | conway#855 | 9 | 1 | 79 |
| 2026-12-09, ifc-111 shared-keyword overrides | conway#856 | 6 | 1 | 82 |
| 2026-12-14, ifc-111 alignment, first slice | this branch | 3 | 1 | 85 |

The `no geometry` column counts both `conway-none` and `both-none`. The three
left are malformed files neither engine opens. Of the three that moved to
`agree` in the 2026-12-14 run, the IFC4X3 sectioned solid is this slice's
(ifc-111); the two `malformed-input/` placement files (cyclic and missing) were
already fixed on main by conway#859, which landed after the previous run. The
triangle counts of four `boolean-robustness/` rows changed with the
conway-geom bumps in between; their extents did not.

## Recorded differences

- `composite-curve-params/indexed-polycurve-arc-half.ifc` (`extent`): an
  IfcSweptDiskSolid on an IfcIndexedPolyCurve with StartParam..EndParam
  0..0.5. Conway reads the indexed polycurve's parameter as 1 per segment
  (line or arc), as it reads a polyline's, and keeps half of the first line
  (0.5 m). web-ifc keeps about 1.07 m, half the curve's length. Its `-full`
  sibling, 0..182, is consistent with a 1-per-line, degrees-per-arc reading,
  which would also make 0..0.5 half the first line. So web-ifc's two results
  don't share one reading, and Conway keeps the per-segment one.
- `surface-curve-swept` (`ok` on extent, orientation unjudged): the profile's
  X axis is the reference surface's normal (ISO 10303-42 axis1), as in
  web-ifc. The fixture's README notes that IfcOpenShell turns the profile
  90 degrees from that.
