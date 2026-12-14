# web-ifc bake-off

Times conway against [web-ifc](https://github.com/ThatOpen/engine_web-ifc)
on the same IFC models: read, parse, geometry, total, and the engine process's
peak RSS. It answers "where do we stand against web-ifc", on the private
headline models, after a change that should move speed or memory.

- `webifc_runner.mjs` — the web-ifc side: one model, one process, one JSON
  line of numbers.
- `conway_runner.mjs` — the conway side, the same shape: the work of the
  CLI's `-g -n` through the same compiled modules, timed at the same phase
  boundaries as the web-ifc runner.
- `bakeoff.py` — the driver: resolves shard codes to models, runs each
  engine in a fresh Node process one at a time, records JSON lines, prints
  a table.
- `ifcopenshell_runner.py` — the IfcOpenShell side, the same shape: open the
  model, then triangulate every product with `ifcopenshell.geom.iterator`
  (`--engines ifcopenshell`; needs `python3 -m pip install ifcopenshell`, and
  records the version it ran).
- `package.json` — pins web-ifc at **0.0.81**.

## Why web-ifc is installed here and not at the root

conway ships a `compat/web-ifc` shim. A real `web-ifc` resolvable from
conway's root `node_modules` could shadow it, so web-ifc is never a root
dependency. This directory has its own `package.json` and lockfile, outside
the root yarn install; Node resolves `web-ifc` from here for the runner only.

## Running it

```sh
# conway, built (conway_runner.mjs loads it from compiled/):
yarn setup            # or `yarn build` where emsdk is available

# web-ifc, once:
cd scripts/bench/web-ifc-bakeoff && npm ci

# the five headline IFCs, 3 runs per engine per model:
python3 bakeoff.py --models-dir /path/to/test-models-private \
  --lock /path/to/bench.lock

# or pick shard codes, engines and run count:
python3 bakeoff.py DOWA418 --engines conway --runs 5 --models-dir ...

# all three engines, on public models too (labelled by file name; never pass a
# private model with --public). With --public and no codes on the command line
# only the public models run, so name the headline codes to keep them:
python3 bakeoff.py PSB900 AHMAC555 DOWA418 D3D224 ILNA250 \
  --engines web-ifc,ifcopenshell,conway \
  --public ../test-models/ifc/sp/sp-231MB.ifc --models-dir ...

# re-print the table for an earlier run:
python3 bakeoff.py --summarize results/<timestamp>.jsonl
```

Before it measures conway, the driver runs `yarn build-incremental` in
`--conway-root` (skip with `--no-build`), then refuses a build that isn't the
checkout's: `check-compiled-fresh`, and the wasm-provenance check behind
`yarn check-wasm-fresh`, scoped to the NodeMT wasm the runner loads. The runner
also clears `FORCE_SINGLE_THREAD` and fails a run whose build is not NodeMT. Records carry
`conwayRev`, the checkout's HEAD, with `+dirty` when `src/` or
`dependencies/` has uncommitted changes.

`--models-dir` (or `$TEST_MODELS_PRIVATE`) is a checkout of
`bldrs-ai/test-models-private` with LFS pulled. `--lock` (or
`$BAKEOFF_LOCK`) is a file the driver `flock`s around every engine run, the
same lock `flock(1)` takes, so it never overlaps another benchmark sharing
the file. `--conway-root` points at a different built conway checkout.

### Privacy

conway is public. The driver takes **shard codes** (`regression/shards/`),
resolves them through `regression/shard_codes.txt` in the private checkout
at runtime, and labels every result by code. It never prints or writes a
model's path. Each runner prints one JSON line of numbers; everything else
an engine writes is discarded unread, because logs and errors can carry
header fields, the project name and entity IDs. `results/` is gitignored. When you quote
results in a PR or issue, quote codes and numbers only.

## What is measured

Each engine run is a fresh `node --max-old-space-size=16000` process
(`--node-flag` to change), so no JIT, heap or wasm state carries over.

Both runners time the same three phases, back to back, in-process, and
nothing else. Wasm initialisation and Node start-up are outside them
(`wallS` has those).

| Field | web-ifc | conway |
|---|---|---|
| `readMs` | `fs.readFileSync` of the model | same |
| `parseMs` | `OpenModel` on that Buffer, passed as is (header + data) | `parseHeader` + `parseDataToModelForHeader` |
| `geometryMs` | `StreamAllMeshes`, pulling every placed geometry's vertex and index buffer out of the wasm heap (`GetVertexArray`/`GetIndexArray` copy, as a viewer's upload does), then `delete()` | `extractIFCGeometryData` over every product, as the CLI's `-g -n` does (CSG depth 20, canonical topology released per product) |
| `totalMs` | read + parse + geometry | same |
| `peakRssMB` | kernel max RSS of the process (`wait4`) | same |
| `wallS` | process wall clock, Node and wasm start-up included | same |

Why not the CLI's own timers: its `Parse Time` covers the data parse only
(not the header), and its `Total Time` starts before argument parsing and
the file read and ends after statistics bookkeeping, so neither lines up
with web-ifc's. The runner mirrors the CLI's `geometryExtraction()` instead
of changing what the CLI reports.

The model is read once into a Buffer and handed to each engine without
another copy. Wrapping it in `new Uint8Array(...)` first would add a
model-sized allocation to one side's peak RSS that the other side doesn't
make.

conway uses the multi-threaded Node build (`NodeMT`);
web-ifc 0.0.81 under Node always loads its single-threaded build, because it
picks the threaded one only when `self.crossOriginIsolated` (a browser), so
the runner's `mt` mode is recorded but runs the same code. `cpuS` (user +
system) shows how much of conway's time is on other threads.

conway also records `wasmHeapHighWaterMB`, `geometryMB` (vertex + index
payload kept), and `jsHeapUsedMB` / `externalMB` at the end of geometry, which
split a peak RSS into wasm, JS heap and the rest.

web-ifc records `triangles`, `vertices` and `placedGeometries` (counted per
placement, so an instanced geometry counts once per instance). The conway
runner does not count triangles, so there is no cross-engine triangle check.

## Run policy and contention

Models run strictly one at a time, and per model the runs interleave
web-ifc then conway, so slow drift on a shared machine hits both. `--runs`
(default 3) per engine per model; an engine whose first run on a model takes
longer than `--long-run-s` (default 120 s) gets that one run only — web-ifc
takes minutes on some headline models.

Every record carries the 1-minute load average before the run, available
memory, the time spent waiting for the lock, and `otherBusyCores`: the CPU
the rest of the machine used during the run, in cores (from `/proc/stat`
minus the engine's own rusage). A run is flagged `contended` when the load
average exceeded `--contended-load` (default 0.75 × CPUs) or
`otherBusyCores` exceeded `--contended-cores` (0.5); the table recomputes the
flag from the stored fields with the thresholds you pass. `otherBusyCores` is
the one to trust: the 1-minute load average still holds the bench's own
previous run (conway keeps ~1.4 cores busy), which is why its threshold sits
well above 1. Re-run contended numbers before quoting them.

## Reading the output

`results/<timestamp>.jsonl` holds one record per engine run. The table at
the end gives, per shard and engine, the **median of each field over the
successful runs** (`ok/total` runs). A failed run (non-zero exit, timeout,
incomplete conway geometry extraction, a read of released canonical topology
(`releasedTopologyViolations`, the same failure the CLI exits on), or no
result line) is kept with
`ok: false` and left out of the medians.

Peak RSS is the whole process: Node, V8 heap, wasm memory and the model's
bytes. web-ifc records `wasmHeapMB` at the end of geometry; conway's
breakdown fields are described above.
