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
| 2026-12-09, ifc-122 | this branch | 12 | 13 | 61 |
