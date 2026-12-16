#!/usr/bin/env node

'use strict';

/**
 * Turn the rc-regression run's perf.csv into a blessed benchmark snapshot,
 * and diff it against the previous blessed snapshot.
 *
 * The rc-regression `rebless` job already captures steady per-model timings
 * (`ifc_regression_batch_main --perf`, `--concurrency 1`) but only uploads
 * them as a run artifact, which expires. The blessed baselines it commits
 * therefore had no perf history to compare against — a release's numbers were
 * gone 90 days later, and no delta was ever produced. This writes the run into
 * the model repo under the same `benchmarks/<engine>_<repo>/` convention the
 * committed snapshots already use, then reuses scripts/gen_delta_csv.cjs to
 * emit `<engine1>_<engine2-short>_delta.csv` against the newest snapshot
 * already committed there.
 *
 * TWO COLUMN SETS ARE IN PLAY, and they are not the same file:
 *
 *   perf.csv (input, written by src/ifc/ifc_regression_main.ts)
 *     file,status,writer,capture,parseTimeMs,geometryTimeMs,totalTimeMs,
 *     parsePlusGeometryMs,geometryMemoryMb,
 *     peakWasmHeapMb,rssMb,peakRssMb,heapUsedMb,heapTotalMb,externalMb,
 *     arrayBuffersMb,retainedRssMb,retainedHeapUsedMb,retainedExternalMb
 *
 *   performance-detail.csv (output, the committed convention)
 *     timestamp,loadStatus,writer,capture,uname,engine,filename,schemaVersion,
 *     parseTimeMs,geometryTimeMs,totalTimeMs,parsePlusGeometryMs,
 *     geometryMemoryMb,peakWasmHeapMb,rssMb,
 *     peakRssMb,heapUsedMb,heapTotalMb,externalMb,arrayBuffersMb,
 *     retainedRssMb,retainedHeapUsedMb,retainedExternalMb,
 *     preprocessorVersion,originatingSystem
 *
 * The three columns perf.csv does not carry (schemaVersion,
 * preprocessorVersion, originatingSystem) are written as N/A rather than
 * omitted, so the file keeps a fixed column shape every existing consumer and
 * GitHub's CSV viewer expect. None of the three reaches the delta:
 * preprocessorVersion/originatingSystem are not in its column set, and
 * schemaVersion is carried through as a label.
 *
 * WHICH PIPELINE PRODUCED THE ROW (conway#555). `writer` names it, and it is
 * not decoration: `geometryMemoryMb` and the three retention columns mean
 * different things per pipeline, so a delta that joins a CLI-produced
 * snapshot against a regression-produced one reports a ~30% geometry-memory
 * change that is pure methodology. Rows written here carry whatever the
 * child reported; rows from an older snapshot have no `writer` at all, and
 * gen_delta_csv.cjs treats an unknown writer as comparable rather than
 * refusing every historical delta.
 *
 * WHICH CAPTURE MODE (conway#874). `capture` is
 * `RegressionCaptureState.memoization` for the row, `optimal` or `full`.
 * Until #874 the IFC regression child always ran at FULL, which keeps CSG
 * temporaries in the map `calculateGeometrySize()` sums (MB-Khaya 22.3 vs
 * 16.8 MB) and turns off #871's per-product release, so every memory column
 * of a FULL row overstates what a user's load holds on a boolean-heavy
 * model. The child now runs OPTIMAL unless `CONWAY_REGRESSION_CAPTURE=full`
 * says otherwise. Rows from an older snapshot carry no `capture`;
 * gen_delta_csv.cjs reads those as their writer's historical mode.
 *
 * TOTAL IS A WALL CLOCK (conway#562). `totalTimeMs` used to be
 * `parseTimeMs + geometryTimeMs` by construction on the regression children
 * — verified at 0-5 ms of slack across all 46 OK rows of the blessed 1.451
 * snapshot — while meaning a real file-read-through-teardown wall clock on
 * the loader path. It is the wall clock on both now, and `parsePlusGeometryMs`
 * carries the sum. The `totalTimeMs` column therefore MOVES ONCE, upward, on
 * regression-produced rows; older snapshots difference against it as a
 * change of methodology, not of the engine.
 *
 * PEAK vs INSTANT (conway#552). `peakRssMb` is the child process's kernel
 * high-water mark; `rssMb`/`heapUsedMb`/`heapTotalMb`/`externalMb`/
 * `arrayBuffersMb` are single samples taken at the end of the load with no GC
 * first. They are not interchangeable, `arrayBuffersMb` is a subset of
 * `externalMb`, and no JS-side sum of them sees the wasm heap. `peakWasmHeapMb`
 * is the column that does: emscripten's linear memory is grow-only, so a
 * single reading of it is already the high-water mark. It is a THIRD quantity,
 * distinct from `geometryMemoryMb` (the vertex+index payload) by an order of
 * magnitude — see the column-by-column note on writePerfCsvIfRequested in
 * src/ifc/ifc_regression_main.ts.
 *
 * PEAK vs DELTA (conway#554). `retainedRssMb`/`retainedHeapUsedMb`/
 * `retainedExternalMb` are none of the above: each is a settled sample taken
 * after the model was torn down minus a settled sample taken before the load
 * began, so they answer "do we leak?" where every other memory column answers
 * "does this survive?". They are signed, and `N/A` wherever the child ran
 * without `--expose-gc` to settle with. There is no `retainedWasmHeapMb`
 * because the wasm heap is grow-only and would just restate the peak.
 *
 * OLD SNAPSHOTS LACK the #554 retention columns as well as
 * `peakWasmHeapMb`/`peakRssMb`/`externalMb`/
 * `arrayBuffersMb`, and
 * `geometryMemoryMb` was N/A on every
 * conway-native snapshot before #552. gen_delta_csv.cjs propagates an absent
 * measurement instead of coercing it to 0, so those deltas read N/A rather
 * than a number. That guard is why baselines do not need re-blessing here.
 * Coercion is not a hypothetical: it produced a fabricated
 * `geometryMemoryMbDelta = -185.836` for SKYLARK250 — the entire baseline
 * allocation reported as a memory win (#548).
 *
 * HARNESS BOUNDARY. The committed `conway<version>-ci_*` snapshots to date
 * were produced by scripts/benchmark.cjs driving headless-three, i.e. conway
 * loading inside a three.js host. This produces conway-native CLI numbers.
 * parse/geometry/total are conway's own stage timings in both cases and are
 * broadly comparable on the same runner class, but the memory columns are
 * not: `rssMb` here excludes a GL context and a three.js scene graph, and
 * `geometryMemoryMb`, while measured on both sides now, counts only conway's
 * own vertex+index payload — the three.js host's copy of the same geometry is
 * not in it. The README written alongside the snapshot records which harness
 * produced it so nobody differences across the boundary without seeing it.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const { csvRow, parseCsv } = require('./csv_rfc4180.cjs');
const { generateDeltaCSV } = require('./gen_delta_csv.cjs');

// Ordering lives in version_order.cjs, shared with run_gen_deltas.cjs so the
// two tools agree about which snapshot is newer. This used to be a local
// `split('.').map(Number)` with each component guarded by `|| 0`. `version`
// here comes straight off the rc-* tag, so since conway#533 it can be
// `1.1556.546-g3eae7637` — and `Number('546-g3eae7637')` is NaN, which `|| 0`
// coerced to 0. The gate in findPreviousSnapshot() stayed an ordinary number
// throughout; what broke is that the version being blessed READ AS `1.1556.0`,
// so a legitimate predecessor like `1.1556.100` failed the "strictly below"
// bound and was silently discarded — leaving an older snapshot, or none, as
// the predecessor. (Nothing could be wrongly ADMITTED as a predecessor: a
// bound that reads as .0 only ever rejects too much.)
const { versionCompare } = require('./version_order.cjs');

const DETAIL_COLUMNS = [
  'timestamp', 'loadStatus', 'writer', 'capture', 'uname', 'engine', 'filename',
  'schemaVersion',
  'parseTimeMs', 'geometryTimeMs', 'totalTimeMs', 'parsePlusGeometryMs',
  'geometryMemoryMb',
  'peakWasmHeapMb', 'rssMb', 'peakRssMb', 'heapUsedMb', 'heapTotalMb',
  'externalMb', 'arrayBuffersMb', 'retainedRssMb', 'retainedHeapUsedMb',
  'retainedExternalMb', 'preprocessorVersion', 'originatingSystem',
];

/** Columns perf.csv does not measure; written as N/A to keep a fixed column shape. */
const UNMEASURED = 'N/A';

/**
 * Read perf.csv into row objects keyed by its own header.
 *
 * @param {string} perfPath Path to the run's perf.csv.
 * @return {Array<Object>} One object per measured model.
 */
function readPerfCsv(perfPath) {
  const records = parseCsv(fs.readFileSync(perfPath, 'utf8'));

  if (records.length < 2) {
    return [];
  }

  const headers = records[0].map((h) => h.trim());

  return records.slice(1).map((row) => {
    const entry = {};
    headers.forEach((header, index) => {
      entry[header] = row[index] !== undefined ? row[index].trim() : '';
    });
    return entry;
  });
}

/**
 * Write the run as a performance-detail.csv.
 *
 * @param {Array<Object>} rows perf.csv row objects.
 * @param {string} outPath Destination performance-detail.csv.
 * @param {string} engine Engine label for the `engine` column.
 * @param {string} timestamp Run timestamp, YYYYMMDDHHMMSS.
 * @return {number} Number of model rows written.
 */
function writeDetailCsv(rows, outPath, engine, timestamp) {
  const lines = [csvRow(DETAIL_COLUMNS)];

  for (const row of rows) {
    lines.push(csvRow([
      timestamp,
      row.status || UNMEASURED,
      // Absent from every perf.csv written before #555. Read from the row
      // rather than hard-coded here: this script blesses whatever the batch
      // aggregated, and a mixed IFC/STEP corpus carries two writers.
      row.writer || UNMEASURED,
      // Absent from every perf.csv written before conway#874, where the IFC
      // child was always FULL. Not filled in from the writer here: a guess
      // and a statement should stay distinguishable, and gen_delta_csv.cjs
      // makes the same inference only where it has to.
      row.capture || UNMEASURED,
      os.arch(),
      engine,
      // The committed snapshots URL-encode the filename, and the delta joins
      // on it — an unencoded name would not match the baseline's row.
      encodeURIComponent(row.file || ''),
      UNMEASURED,
      row.parseTimeMs || UNMEASURED,
      row.geometryTimeMs || UNMEASURED,
      row.totalTimeMs || UNMEASURED,
      // Absent before #562, where totalTimeMs stopped being this sum.
      row.parsePlusGeometryMs || UNMEASURED,
      // Absent from every perf.csv written before #552, and from FAIL rows,
      // which is why this reads the column instead of assuming it.
      row.geometryMemoryMb || UNMEASURED,
      row.peakWasmHeapMb || UNMEASURED,
      row.rssMb || UNMEASURED,
      row.peakRssMb || UNMEASURED,
      row.heapUsedMb || UNMEASURED,
      row.heapTotalMb || UNMEASURED,
      row.externalMb || UNMEASURED,
      row.arrayBuffersMb || UNMEASURED,
      // Absent from every perf.csv written before #554, and N/A in any run
      // whose children had no --expose-gc to settle with.
      row.retainedRssMb || UNMEASURED,
      row.retainedHeapUsedMb || UNMEASURED,
      row.retainedExternalMb || UNMEASURED,
      UNMEASURED,
      UNMEASURED,
    ]));
  }

  fs.writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');
  return rows.length;
}

/**
 * Find the newest already-committed snapshot that PRECEDES this version.
 *
 * Only `conway<version>_<repo>` / `conway<version>-<suffix>_<repo>` names are
 * considered, and a candidate must sort strictly below `version`.
 *
 * The strict upper bound is the point. Excluding only the directory being
 * written is not enough: re-running an older `rc-*` tag after a newer release
 * has been blessed would find the newer directory eligible, take it as the
 * maximum, and write `conway1.600.1600-ci_1.543.1513_delta.csv` into the OLDER
 * release's own record — a delta claiming that release changed relative to its
 * own future. Bounding by version also subsumes the self-exclusion (a
 * directory cannot sort strictly below its own version), but `selfDirName` is
 * still passed and skipped so a same-version directory under a different name
 * cannot be picked either.
 *
 * Comparison is versionCompare, i.e. numeric per component. Lexicographic
 * order is wrong here and has bitten this repo before (#533): `1.394.1504`
 * sorts BELOW `1.530.1503` numerically but ABOVE it as a string, and both
 * spellings exist in the corpus.
 *
 * @param {string} benchmarksDir The repo's benchmarks/ directory.
 * @param {string} selfDirName Name of the directory this run is writing.
 * @param {string} version Version being blessed, e.g. '1.543.1513'.
 * @return {{name: string, version: string, engine: string} | null} Newest
 *   snapshot strictly below `version`, or null when there is none.
 */
function findPreviousSnapshot(benchmarksDir, selfDirName, version) {
  if (!fs.existsSync(benchmarksDir)) {
    return null;
  }

  const candidates = [];

  for (const entry of fs.readdirSync(benchmarksDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === selfDirName) {
      continue;
    }

    const match = entry.name.match(/^conway(\d+(?:\.\d+)*)(-[^_]+)?_/);
    if (!match) {
      continue;
    }

    // Strictly below, so a newer blessed release can never be reported as the
    // predecessor of an older one.
    if (versionCompare(match[1], version) >= 0) {
      continue;
    }

    if (!fs.existsSync(path.join(benchmarksDir, entry.name, 'performance-detail.csv'))) {
      continue;
    }

    candidates.push({
      name: entry.name,
      version: match[1],
      engine: `conway${match[1]}${match[2] || ''}`,
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => versionCompare(a.version, b.version));
  return candidates[candidates.length - 1];
}

/**
 * Is `name` a chronological conway-to-conway delta for THIS release?
 *
 * Matches `conway<engine1>_<version>_delta.csv`, i.e. the naming convention
 * `main` writes, with this release's own version on the right-hand side.
 *
 * Deliberately narrow, because this predicate authorises deletion:
 *
 *   conway0.22.921_0.23.940_delta.csv        -> true  for 0.23.940
 *   conway1.451.1357-ci_1.543.1513_delta.csv -> true  for 1.543.1513
 *   webifc0.0.67_conway0.23.940_delta.csv    -> FALSE, does not start `conway`
 *   performance-detail.csv / performance.csv -> false
 *   README.md / index.html / 00-*.log.txt    -> false
 *   conway0.22.921_0.23.940_delta.csv        -> FALSE for 1.543.1513
 *
 * The webifc case is the one that matters: a release directory legitimately
 * holds one chronological delta AND one cross-engine delta per web-ifc version
 * — conway0.23.940_test-models/ ships all three today — and those are a
 * different comparison that this script does not own and must not touch.
 *
 * @param {string} name A directory entry name.
 * @param {string} version Version being blessed, e.g. '1.543.1513'.
 * @return {boolean} True when the file is this release's chronological delta.
 */
function isChronologicalDelta(name, version) {
  const match = name.match(/^conway([^_]+)_(.+)_delta\.csv$/);

  return match !== null && match[2] === version;
}

/**
 * Remove this release's chronological delta(s) before writing the new one.
 *
 * The predecessor is not fixed for a given release: re-running an already
 * blessed rc after an intermediate older snapshot has been backfilled selects
 * a different predecessor and writes a differently NAMED file. Without this,
 * the old one survives — the workflow stages the whole `benchmarks` directory
 * — and the release ends up permanently carrying two deltas against different
 * predecessors, while its regenerated README names only one of them. Whichever
 * a reader opened would look authoritative.
 *
 * @param {string} outDir This release's snapshot directory.
 * @param {string} version Version being blessed.
 * @return {Array<string>} Names removed, for logging.
 */
function removeStaleDeltas(outDir, version) {
  const removed = [];

  for (const name of fs.readdirSync(outDir)) {
    if (!isChronologicalDelta(name, version)) {
      continue;
    }

    fs.rmSync(path.join(outDir, name), { force: true });
    removed.push(name);
  }

  return removed;
}

/**
 * README recording which harness produced the snapshot.
 *
 * @param {Object} info Snapshot description.
 * @param {string} info.engine Engine label.
 * @param {string} info.repoName Model repo directory name.
 * @param {number} info.modelCount Models measured.
 * @param {number} info.retentionCount Rows carrying a measured retention
 *   figure, i.e. rows whose child had `--expose-gc` to settle with. Reported
 *   on the snapshot's own face so a directory full of `N/A` retention says
 *   why without anyone having to find this script.
 * @param {Object<string, number>} [info.captureCounts] Rows per `capture`
 *   value (`optimal`, `full`, or `N/A` for a row that states none), so the
 *   snapshot says on its face which memoization mode its numbers come from
 *   (conway#874).
 * @param {string} info.deltaName Delta filename, or '' when none was produced.
 * @param {string} info.previousName Previous snapshot directory, or ''.
 * @return {string} README body.
 */
function renderReadme(info) {
  const deltaLine = info.deltaName !== '' ?
    `\`${info.deltaName}\` diffs this run against \`../${info.previousName}/\`.` :
    'No previous snapshot was committed in this repo, so no delta was produced.';

  // Which condition of the rc job's two-pass A/B produced this directory.
  // Always the settle-on pass — the control pass is never blessed — but a
  // snapshot whose retention columns are all N/A needs to say so itself,
  // rather than leaving a reader to guess between "no leak" and "not
  // measured".
  const retentionLine = info.retentionCount > 0 ?
    [
      `Retention is measured on ${info.retentionCount} of ${info.modelCount}`,
      'rows here, so the settle ran. conway\'s `rc-regression` job runs the',
      'corpus **twice** in one job — this blessed pass in the shipped',
      'configuration, then a control pass with `CONWAY_PERF_EXPOSE_GC=0` whose',
      'only purpose is to check that the settle does not perturb the timing',
      'columns. The control pass is never blessed and none of its numbers are',
      'in this directory; its comparison is in that run\'s job summary and',
      '`perf-serial-*` artifact.',
    ].join('\n') :
    [
      'Retention is `N/A` on every row here: this run\'s children had no',
      '`--expose-gc`, so the settle could not run. Read that as *not',
      'measured*, not as *nothing retained*.',
    ].join('\n');

  return `# ${info.engine} — ${info.repoName}, rc-regression baseline

Steady per-model load timings captured by the \`rebless\` job of conway's
\`rc-regression\` workflow, over the full corpus at \`--concurrency 1\`.

${info.modelCount} models measured. ${deltaLine}

${renderCaptureLine(info.captureCounts ?? {})}

## Harness

Produced by \`ifc_regression_batch_main --perf\` — conway loading in a plain
node process. This is **not** the same harness as the older
\`conway<version>-ci_*\` snapshots, which ran \`scripts/benchmark.cjs\` against
headless-three, i.e. conway inside a three.js host.

\`parseTimeMs\` / \`geometryTimeMs\` / \`totalTimeMs\` are conway's own stage
timings in both harnesses and are broadly comparable on the same runner class.
The memory columns are not: \`rssMb\` here excludes a GL context and a three.js
scene graph, and \`geometryMemoryMb\` counts only conway's own vertex+index
payload, without the host's copy of the same geometry. \`schemaVersion\`,
\`preprocessorVersion\` and \`originatingSystem\` are \`N/A\` — the conway-native
perf writer does not capture them. Every other column is measured, with two
exceptions. A row whose \`loadStatus\` is not \`OK\` carries \`N/A\` for the
stages the load never reached. And the three retention columns carry \`N/A\`
whenever the run had no \`--expose-gc\` to settle with, on an \`OK\` row as
much as a failed one — see below.

**"Comparable on the same runner class" is doing real work in that sentence.**
Two conway CI regression jobs an hour apart, on near-identical code, came out
with every model faster in the later run by a median 1.55x (conway#554). A
timing delta between two releases carries that factor as well as any change in
conway, so treat a cross-version timing move as a lead rather than a
measurement unless it is far larger than 1.5x.

\`parseTimeMs\` additionally is **not** comparable across the conway#554
boundary. From #554 on, a forced collection settles the heap immediately
before the parse clock starts, so the parse runs from a collected floor
instead of collecting engine-init garbage inside the timed window. **That is
an absolute cost, not a percentage.** Measured locally over 12 interleaved
pairs it was 9-12 ms per load on two 2.5 MB models — 13-16% only because
their parse takes about 60 ms — and it is not resolvable at all against
MB-Khaya's 578 ms parse. So it tilts a fast model's parse in the direction of
the newer snapshot looking faster with nothing in the parser having changed,
and leaves a slow model's alone.

\`peakRssMb\` is the load's high-water mark (the kernel's, via
\`resourceUsage().maxRSS\`); \`rssMb\`, \`heapUsedMb\`, \`heapTotalMb\`,
\`externalMb\` and \`arrayBuffersMb\` are single samples taken at the end of the
load with no GC first. Do not read the instants as peaks, or \`heapUsedMb\` as a
live set — it includes garbage GC has not collected.

\`externalMb\` is off-heap memory V8 knows about and \`arrayBuffersMb\` is its
ArrayBuffer subset — that is where the source buffer and the parse structures
live, invisible to \`heapUsedMb\`. Neither sees the wasm heap, so
\`heapUsedMb + externalMb\` is not a substitute for RSS: on a 31 MB model it
reads 284 MB against an RSS of 510 MB.

\`retainedRssMb\`, \`retainedHeapUsedMb\` and \`retainedExternalMb\` are the only
columns here that answer *do we leak?* rather than *does this survive?*: each
is a settled sample taken after the model was torn down minus a settled sample
taken before the load began, so it is what one full load/teardown cycle left
behind. They are signed — a cycle can end below its baseline — and they read
\`N/A\` wherever the run had no \`--expose-gc\` to settle with, because an
unsettled difference is GC timing rather than retention.

**They are not a pure leak metric**, and this is the column most likely to be
misread. Teardown is exactly \`model.invalidate(true)\`: it drops the vtable
builder, the descriptor cache, the scratch parsing buffer and lazy entity
fields, and it does **not** drop \`geometry\`, \`voidGeometry\`, \`curves\`,
\`profiles\`, \`materials\` or the source buffer — the digest iterates all of
those after it runs, so it cannot. A retention figure is therefore *the
still-live model plus anything genuinely leaked*, and a change that makes the
live model bigger moves it in the same direction a leak does. Read a movement
alongside \`geometryMemoryMb\`, against this corpus's own history. It is a good
regression signal for a fixed model; it is not a number to quote on its own.

${retentionLine}

\`peakWasmHeapMb\` is the wasm linear memory conway's geometry engine runs in,
which nothing else here can see. It is grow-only, so one reading is the
high-water mark. Do not read it as \`geometryMemoryMb\`: that column is the
vertex+index payload a consumer would copy out, and the heap around it also
holds allocator overhead, fragmentation and boolean intermediates — 8 MB of
payload under an 85 MB heap on one model in this corpus. A **third** native
quantity exists and is deliberately not a column here: the native's own live
allocation (\`getAllocationSize\`), which is what a residency budget governs.
The three differ by an order of magnitude and none of them converts into
another.

**The memory columns are comparable only within one capture mode, which is
why every row now carries a \`capture\` column**
([conway#874](https://github.com/bldrs-ai/conway/issues/874)). It is
\`RegressionCaptureState.memoization\` for the load. \`full\` keeps every CSG
intermediate and boolean operand in the map \`calculateGeometrySize()\` sums
and turns off the per-product release of those temporaries (conway#871);
\`optimal\` is what every shipped loader runs. Until conway#874 the IFC
regression child always ran at \`full\`, so every IFC row of an older
snapshot is a \`full\` row even though it has no \`capture\` cell. On the
public corpus the switch moves MB-Khaya's \`geometryMemoryMb\` from 22.3 to
16.8 MB (the whole of the CLI gap
[conway#555](https://github.com/bldrs-ai/conway/issues/555) named) and one
model's \`peakWasmHeapMb\` from 70.6 to 58.8 MB, but it RAISES
\`peakRssMb\` / \`heapUsedMb\` by about 55-65 MB on two boolean-heavy models:
the release's own bookkeeping, on the V8 heap. \`gen_delta_csv.cjs\` reads
\`capture\` (or the writer's historical mode where a row has none) and
reports \`N/A\` rather than a number when it differences a memory column
across two modes, so the first delta after the switch carries no memory
deltas for the IFC rows.

**\`geometryMemoryMb\` and the retention columns are also comparable only
within one writer**, which is what the \`writer\` column is for: a regression
child, a CLI and the three.js loader hold different things resident.
\`gen_delta_csv.cjs\` reads \`writer\` too and withholds the measurement
columns across harnesses.

**\`totalTimeMs\` is the load's wall clock — and it was not always**
([conway#562](https://github.com/bldrs-ai/conway/issues/562)). On the
regression children it used to be \`geomEndMs - parseStartMs\`, with
\`geomStartMs\` taken on the line after \`parseEndMs\`, so it was
\`parseTimeMs + geometryTimeMs\` by construction and excluded the file read,
the wasm init and the teardown. It now runs from before the file read to
after \`model.invalidate(true)\`, and \`parsePlusGeometryMs\` carries the old
sum. So **\`totalTimeMs\` steps up once at this boundary** and a delta across
it is a change of methodology, not of the engine — read
\`parsePlusGeometryMs\` for continuity, which works between two
regression-produced snapshots. Neither column is time-to-first-mesh: these
rows come from a resident, fully-extracted open, not the windowed deferred
pump Share drives (conway#562 §2).

**Do not read that as "the loader writes the same thing".** It does not, and
this is the one caveat most likely to be acted on by mistake, because both
now answer to the word "total". \`ConwayModelLoader\` opens its clock and
THEN builds and initialises a per-load \`ConwayGeometry\`; a regression child
initialises before its clock starts. Engine init — about 195 ms — is inside
one window and outside the other, which is 120% of \`index.ifc\`'s own total,
24% of \`haus.ifc\`'s and 4.3% of \`MB-Khaya\`'s. \`parsePlusGeometryMs\` is
not a way round it either: the loader emits no such column at all, and the
stage clocks it would sum are not the same intervals (the child's parse
clock includes \`parseHeader\` and its geometry clock includes constructing
\`IfcGeometryExtraction\`, where the loader excludes both).

So **\`gen_delta_csv.cjs\` withholds EVERY measurement column when the two
rows come from different harnesses** — every timing column, every memory
column, \`geometryMemoryMb\` and \`peakWasmHeapMb\` included. What survives
such a join is \`filename\`, \`loadStatus\`, \`uname\`, \`schemaVersion\` and
\`engine\`: identity, not data. The row says so on its face — a
**\`comparability\`** column reading \`crossHarness\`, so a page of \`N/A\` is
distinguishable from "not measured" and from "absent from that older
snapshot". Whether a single file should mix harnesses at all is
[conway#572](https://github.com/bldrs-ai/conway/issues/572).

**The retention columns carried a second, unrelated split until conway#557
([conway#557](https://github.com/bldrs-ai/conway/issues/557)).** The IFC
regression child used to build a *second* \`ConwayGeometry\` inside
\`geometryExtraction\`, so that engine's linear memory was allocated inside
the retention window and never released while the engine \`main()\` had
initialised sat idle. It measured as a ~55-60 MB constant on every IFC row
regardless of model size, plus its \`initialize()\` inside \`geometryTimeMs\`.
From #557 on both regression children extract on the single engine they
initialised before the baseline, so their retention columns are the same shape
and an IFC row here no longer carries a term a STEP row cannot. What does NOT
survive that boundary is a comparison with an older snapshot: IFC \`retainedRssMb\`,
\`peakRssMb\` and \`geometryTimeMs\` all step down once at #557 on unchanged
geometry — MB-Khaya's \`retainedRssMb\` 379-389 to 326-333, \`index.ifc\` 58.96
to 2.38, \`IfcOpenHouse_IFC4\`'s \`geometryTimeMs\` 156 to 70 ms, with digests
byte-identical throughout. The one cross-pipeline split left is the loader
path, which brings up a \`ConwayGeometry\` per load inside its own timed
region; nothing in this file comes from there.

Snapshots blessed before conway#552 carry none of \`peakWasmHeapMb\`,
\`peakRssMb\`, \`externalMb\` or \`arrayBuffersMb\`, nor a measured
\`geometryMemoryMb\`, and nothing blessed before conway#554 carries the three
retention columns, so those columns come out \`N/A\` in a delta against them. That is a missing
measurement, not a zero: do not read it as "no change". A snapshot blessed
before conway#557 carries those columns but populated differently on its IFC
rows; see the #557 note above before differencing one.

## Regenerating

Push an \`rc-*\` tag.

To re-run without cutting a tag: Actions → *RC regression (full corpus +
baseline bless)* → Run workflow, and in **"Use workflow from"** pick the
\`rc-*\` **tag**, not a branch. The snapshot step gates on the ref being an
\`rc-*\` tag — it takes the version from the tag name and has nothing to name the
directory after otherwise — so dispatching from \`main\` runs the digest
regression and **silently skips the perf snapshot**, finishing green having
regenerated nothing. It says so in the job log:

    ::notice::Ref 'main' is not an rc-* tag; skipping the blessed perf snapshot.

If this directory is what you came to regenerate, that notice is the thing to
check for.
`;
}

/**
 * The README's line naming the capture mode the snapshot was measured in.
 *
 * Counted from the rows rather than assumed from the workflow, for the same
 * reason as the retention count: the script blesses whatever perf.csv it is
 * handed, and an override (`CONWAY_REGRESSION_CAPTURE=full`) or a perf.csv
 * from before conway#874 must be visible on the snapshot's face.
 *
 * @param {Object<string, number>} counts Rows per `capture` value.
 * @return {string} One paragraph of markdown.
 */
function renderCaptureLine(counts) {
  const entries = Object.entries(counts).filter(([, n]) => n > 0);
  const label = (value) => (value === UNMEASURED ?
    '`N/A` (a perf.csv from before conway#874: an IFC row is `full`)' :
    `\`${value}\``);

  if (entries.length === 0) {
    return 'Memoization capture: no rows to report.';
  }

  if (entries.length === 1) {
    return `Memoization capture: ${label(entries[0][0])} on every row. ` +
      'See *Harness* below for what the mode changes.';
  }

  const parts = entries
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([value, n]) => `${label(value)} on ${n}`);

  return `Memoization capture is **mixed**: ${parts.join(', ')} rows. ` +
    'The memory columns of rows in different modes are not comparable; see ' +
    '*Harness* below.';
}

/**
 * Rows per `capture` value, `N/A` for a row that states none.
 *
 * @param {Array<Object>} rows perf.csv row objects.
 * @return {Object<string, number>} Counts.
 */
function countCaptures(rows) {
  const counts = {};

  for (const row of rows) {
    const value = row.capture || UNMEASURED;

    counts[value] = (counts[value] ?? 0) + 1;
  }

  return counts;
}

/** Entry point. */
function main() {
  const [, , perfPath, modelsRoot, version, repoName] = process.argv;

  if (!perfPath || !modelsRoot || !version || !repoName) {
    console.error(
      `Usage: node ${path.basename(process.argv[1])} ` +
      '<perf.csv> <models-checkout-root> <conway-version> <repo-name>');
    process.exit(1);
  }

  if (!fs.existsSync(perfPath)) {
    console.warn(`No perf CSV at ${perfPath}; nothing to bless.`);
    return;
  }

  const rows = readPerfCsv(perfPath);
  if (rows.length === 0) {
    console.warn(`${perfPath} has no model rows; nothing to bless.`);
    return;
  }

  const engine = `conway${version}-ci`;
  const dirName = `${engine}_${repoName}`;
  const benchmarksDir = path.join(modelsRoot, 'benchmarks');
  const outDir = path.join(benchmarksDir, dirName);

  fs.mkdirSync(outDir, { recursive: true });

  const timestamp =
    new Date().toISOString().replace(/[-:T]/g, '').split('.')[0];
  const detailPath = path.join(outDir, 'performance-detail.csv');
  const modelCount = writeDetailCsv(rows, detailPath, engine, timestamp);
  console.log(`Wrote ${modelCount} rows to ${detailPath}`);

  // Before choosing a predecessor, not after: the new delta may be named
  // differently from the committed one, so writing first and cleaning second
  // would delete the file just written.
  const removed = removeStaleDeltas(outDir, version);
  if (removed.length > 0) {
    console.log(`Removed superseded delta(s): ${removed.join(', ')}`);
  }

  const previous = findPreviousSnapshot(benchmarksDir, dirName, version);
  let deltaName = '';

  if (previous === null) {
    // Correct, not a fallback: the first blessed release in a repo, or a
    // re-run of the oldest one, genuinely has no predecessor. Emitting no
    // delta is right; reaching for the nearest snapshot in either direction
    // would manufacture a comparison nobody asked for.
    console.warn(
      `No snapshot below ${version} in ${benchmarksDir}; delta not generated.`);
  } else {
    // Convention from the committed deltas, e.g.
    // conway0.22.921_0.23.940_delta.csv — engine1 in full, engine2 as the
    // bare version.
    deltaName = `${previous.engine}_${version}_delta.csv`;
    const deltaPath = path.join(outDir, deltaName);
    const previousDetail =
      path.join(benchmarksDir, previous.name, 'performance-detail.csv');

    // A delta failure must not lose the snapshot itself: the perf rows are
    // the run's only durable record once the artifact expires, and they are
    // already on disk by this point.
    try {
      generateDeltaCSV(previousDetail, detailPath, deltaPath);
      console.log(
        `Wrote delta ${deltaPath} (${previous.name} -> ${dirName})`);
    } catch (e) {
      console.warn(`Failed to generate delta: ${e.message}`);
      deltaName = '';
    }
  }

  fs.writeFileSync(
    path.join(outDir, 'README.md'),
    renderReadme({
      engine,
      repoName,
      modelCount,
      // Counted from the input rows rather than assumed from the workflow:
      // the same script blesses a run whose children had no --expose-gc, and
      // that snapshot's README must say so on its own face.
      retentionCount: rows.filter(
        (row) => (row.retainedRssMb || UNMEASURED) !== UNMEASURED).length,
      captureCounts: countCaptures(rows),
      deltaName,
      previousName: previous !== null ? previous.name : '',
    }),
    'utf8');
}

if (require.main === module) {
  main();
}

module.exports = {
  DETAIL_COLUMNS,
  countCaptures,
  findPreviousSnapshot,
  isChronologicalDelta,
  removeStaleDeltas,
  readPerfCsv,
  renderReadme,
  versionCompare,
  writeDetailCsv,
};
