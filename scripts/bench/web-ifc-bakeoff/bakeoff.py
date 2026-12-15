#!/usr/bin/env python3
"""Conway vs web-ifc bake-off driver. See README.md in this directory.

Runs each model in web-ifc and then conway, one engine process at a time,
each in a fresh Node process, and records read, parse, geometry, total time
(the same boundaries for both runners) and the process's peak RSS as JSON
lines.

PRIVACY: conway is a public repo. Models are named by shard code only
(regression/shards/). The code -> path mapping is read at runtime from the
private corpus checkout and a path is never printed or written. Each
runner prints one JSON line of numbers; the rest of its output is
discarded unread, because engine logs and errors can carry header fields
and entity IDs.
"""

import argparse
import datetime
import fcntl
import json
import os
import statistics
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONWAY_ROOT_DEFAULT = HERE.parents[2]
DEFAULT_CODES = ['PSB900', 'AHMAC555', 'DOWA418', 'D3D224', 'ILNA250']
CLK_TCK = os.sysconf('SC_CLK_TCK')


def resolve_codes(models_dir, codes):
    """Map shard codes to model paths via the private corpus's own table.

    Format (regression/shard_codes.txt in test-models-private):
    `<CODE> <path relative to that repo's root>`, '#' comments, the path
    may contain spaces.
    """
    table = Path(models_dir) / 'regression' / 'shard_codes.txt'
    if not table.is_file():
        sys.exit(f'error: no regression/shard_codes.txt under --models-dir ({table})')
    mapping = {}
    for line in table.read_text().splitlines():
        line = line.split('#', 1)[0].strip()
        if not line:
            continue
        parts = line.split(None, 1)
        if len(parts) == 2:
            mapping[parts[0]] = Path(models_dir) / parts[1].strip()
    out = {}
    for code in codes:
        path = mapping.get(code)
        if path is None:
            sys.exit(f'error: shard code {code} is not in shard_codes.txt')
        if not path.is_file():
            sys.exit(f'error: the model for {code} is missing from the corpus checkout')
        with open(path, 'rb') as f:
            head = f.read(64)
        if head.startswith(b'version https://git-lfs'):
            sys.exit(f'error: the model for {code} is an LFS pointer; run git lfs pull')
        out[code] = path
    return out


def cpu_busy_jiffies():
    with open('/proc/stat') as f:
        fields = [int(x) for x in f.readline().split()[1:]]
    # user nice system idle iowait irq softirq steal ...
    user, nice, system, _idle, _iowait, irq, softirq, steal = fields[:8]
    return user + nice + system + irq + softirq + steal


def loadavg():
    with open('/proc/loadavg') as f:
        a = f.read().split()
    return [float(a[0]), float(a[1]), float(a[2])]


def mem_available_mb():
    with open('/proc/meminfo') as f:
        for line in f:
            if line.startswith('MemAvailable:'):
                return int(line.split()[1]) // 1024
    return None


@contextmanager
def bench_lock(path):
    """flock(2) on `path`, the same lock `flock(1)` takes, so runs from this
    driver and from shell benches sharing the file never overlap."""
    if not path:
        yield 0.0
        return
    with open(path, 'a') as f:
        t0 = time.monotonic()
        fcntl.flock(f, fcntl.LOCK_EX)
        try:
            yield time.monotonic() - t0
        finally:
            fcntl.flock(f, fcntl.LOCK_UN)


def popen_wait4(cmd, cwd, timeout_s):
    """Run `cmd`; return its measurements and stdout. Reaped with os.wait4,
    so ru_maxrss is this engine process's own kernel high-water mark, not a
    max over every child the driver has run. otherBusyCores is the CPU the
    rest of the machine used meanwhile, in cores: the contention signal."""
    busy0 = cpu_busy_jiffies()
    t0 = time.monotonic()
    # An unnamed temp file rather than a pipe: nothing has to drain it while
    # the driver polls wait4, and it vanishes on close. stderr is merged so
    # an engine that logs a lot can never block on a full pipe.
    with tempfile.TemporaryFile('w+') as out_f:
        proc = subprocess.Popen(cmd, cwd=cwd, stdout=out_f, stderr=subprocess.STDOUT)
        timed_out = False
        deadline = t0 + timeout_s
        while True:
            pid, status, ru = os.wait4(proc.pid, os.WNOHANG)
            if pid == proc.pid:
                break
            if time.monotonic() > deadline and not timed_out:
                proc.kill()
                timed_out = True
            time.sleep(0.05)
        proc.returncode = os.waitstatus_to_exitcode(status)
        wall = time.monotonic() - t0
        busy1 = cpu_busy_jiffies()
        out_f.seek(0)
        out = out_f.read()
    child_cpu = ru.ru_utime + ru.ru_stime
    other_busy = max(0.0, (busy1 - busy0) / CLK_TCK - child_cpu) / wall if wall > 0 else 0.0
    return {
        'exit': proc.returncode,
        'timedOut': timed_out,
        'wallS': round(wall, 2),
        'peakRssMB': round(ru.ru_maxrss / 1024, 1),
        'cpuS': round(child_cpu, 1),
        'otherBusyCores': round(other_busy, 2),
    }, out


def parse_result(out):
    for candidate in reversed(out.splitlines()):
        candidate = candidate.strip()
        if candidate.startswith('{'):
            try:
                return json.loads(candidate)
            except json.JSONDecodeError:
                pass
    return {'ok': False, 'error': 'no JSON result line'}


def engine_cmd(engine, args, model_path):
    node = [args.node] + args.node_flag
    if engine == 'web-ifc':
        return node + [str(HERE / 'webifc_runner.mjs'), str(model_path), args.webifc_mode], HERE
    if engine == 'ifcopenshell':
        # -I: isolated mode, so nothing next to the model or in the cwd is
        # importable (the driver runs it on checkouts of other repos).
        cmd = [args.python, '-I', str(HERE / 'ifcopenshell_runner.py'), str(model_path)]
        if args.ifcopenshell_threads:
            cmd.append(str(args.ifcopenshell_threads))
        return cmd, HERE
    # The work of the CLI's `-g -n` (open + full geometry, no export), timed
    # at the same phase boundaries as the web-ifc runner; see its header.
    return node + [str(HERE / 'conway_runner.mjs'), str(args.conway_root),
                   str(model_path)], HERE


def run_one(engine, code, run, model_path, args):
    cmd, cwd = engine_cmd(engine, args, model_path)
    with bench_lock(args.lock) as waited:
        before = {'loadavg': loadavg(), 'memAvailableMB': mem_available_mb()}
        meas, out = popen_wait4(cmd, cwd, args.timeout)
    parsed = parse_result(out)
    del out  # never persisted (see module docstring)
    rec = {
        'ts': datetime.datetime.now().isoformat(timespec='seconds'),
        'shard': code,
        'engine': engine,
        'run': run,
        'lockWaitS': round(waited, 1),
        **before,
        **meas,
        **parsed,
    }
    if meas['exit'] != 0 or meas['timedOut']:
        rec['ok'] = False
    rec['contended'] = is_contended(rec, args)
    return rec


def is_contended(rec, args):
    # otherBusyCores is the real signal. The load average is a backstop for
    # contention that started before the run, set well above 1 because the
    # bench's OWN previous run (conway's NodeMT build keeps ~1.4 cores busy)
    # is still in the 1-minute average when the next run starts.
    return (rec['loadavg'][0] > args.contended_load
            or rec['otherBusyCores'] > args.contended_cores)


def fmt_s(ms):
    return '—' if ms is None else f'{ms / 1000:.1f}'


def fmt_gb(mb):
    return '—' if mb is None else f'{mb / 1024:.2f}'


def median_or_none(xs):
    xs = [x for x in xs if x is not None]
    return statistics.median(xs) if xs else None


def summarize(records, args):
    """Per (shard, engine): the median of each field over ok runs."""
    groups = {}
    for r in records:
        groups.setdefault((r['shard'], r['engine']), []).append(r)
    rows = {}
    for key, rs in groups.items():
        ok = [r for r in rs if r.get('ok')]
        rows[key] = {
            'runs': len(rs),
            'okRuns': len(ok),
            'readMs': median_or_none([r.get('readMs') for r in ok]),
            'parseMs': median_or_none([r.get('parseMs') for r in ok]),
            'geometryMs': median_or_none([r.get('geometryMs') for r in ok]),
            'totalMs': median_or_none([r.get('totalMs') for r in ok]),
            'peakRssMB': median_or_none([r.get('peakRssMB') for r in ok]),
            'triangles': median_or_none([r.get('triangles') for r in ok]),
            # conway: the git rev, since a checkout's package.json says 1.0.0.
            'version': next((r.get('conwayRev') or r.get('version') for r in ok
                             if r.get('conwayRev') or r.get('version')), None),
            'contendedRuns': sum(1 for r in rs if is_contended(r, args)),
        }
    return rows


def print_table(records, args):
    rows = summarize(records, args)
    shards = list(dict.fromkeys(r['shard'] for r in records))
    print('| Shard | Engine | Runs | Read s | Parse s | Geometry s | Total s | Peak RSS GiB | Contended runs |')
    print('|---|---|---|---|---|---|---|---|---|')
    for s in shards:
        for e in ('web-ifc', 'ifcopenshell', 'conway'):
            r = rows.get((s, e))
            if not r:
                continue
            runs = f"{r['okRuns']}/{r['runs']}"
            print(f"| {s} | {e} {r['version'] or ''} | {runs} | {fmt_s(r['readMs'])} | "
                  f"{fmt_s(r['parseMs'])} | "
                  f"{fmt_s(r['geometryMs'])} | {fmt_s(r['totalMs'])} | "
                  f"{fmt_gb(r['peakRssMB'])} | {r['contendedRuns']} |")


def check_conway_build(root, build=True):
    """Refuse to measure a conway build that isn't the checkout's code.

    The results are stamped with the checkout's HEAD, so a `compiled/` or a
    NodeMT wasm left over from an earlier build would put this commit's name
    on another commit's numbers. Two checks, both fatal:
    - `scripts/check-compiled-fresh.cjs`: every source tsc compiles has an
      output (it does not compare content);
    - `scripts/wasmProvenance.cjs#inspect`, the check behind
      `yarn check-wasm-fresh`: the NodeMT wasm the runner loads was built from this
      checkout's conway-geom submodule;
    and, before both, `yarn build-incremental` unless --no-build: output
    CONTENT is current only by tsc's say (its buildinfo hashes source text,
    so an mtime comparison flags a touched-but-unchanged file that tsc will
    never re-emit). Up to date, it costs ~10 s.
    """
    if not (root / 'compiled').is_dir():
        sys.exit('error: conway is not built; run `yarn build` (or yarn setup) first')
    if build:
        r = subprocess.run(['yarn', '-s', 'build-incremental'], cwd=root,
                           capture_output=True, text=True)
        if r.returncode != 0:
            sys.stderr.write(r.stdout + r.stderr)
            sys.exit(f'error: yarn build-incremental failed in {root}')
    r = subprocess.run(['node', str(root / 'scripts' / 'check-compiled-fresh.cjs')],
                       cwd=root, capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write(r.stdout + r.stderr)
        sys.exit(f'error: check-compiled-fresh failed in {root}; '
                 'run `yarn build-incremental` before measuring')
    # wasmProvenance's inspect() rather than check-wasm-fresh.cjs, scoped to
    # GATED_TARGET (NodeMT) like the repo's other NodeMT-only consumers: the
    # script also fails on a stale compiled/Dist (the copy the esbuild bundles
    # load) and a stale single-thread Node build (Jest's), and
    # conway_runner.mjs loads neither.
    r = subprocess.run(
        ['node', '-e',
         'const p = require("./scripts/wasmProvenance.cjs");'
         'const r = p.inspect({targets: [p.GATED_TARGET]});'
         'console.log(JSON.stringify({status: r.status, fatal: r.fatal,'
         ' message: r.message, remedy: r.remedy}))'],
        cwd=root, capture_output=True, text=True)
    try:
        wasm = json.loads(r.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        sys.stderr.write(r.stdout + r.stderr)
        sys.exit(f'error: could not check the wasm build in {root}')
    if wasm['fatal']:
        sys.exit(f"error: {wasm['message']}; fix: {wasm['remedy']}")


def main():
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    p.add_argument('codes', nargs='*', default=DEFAULT_CODES,
                   help='shard codes (default: the five headline IFCs)')
    p.add_argument('--models-dir', default=os.environ.get('TEST_MODELS_PRIVATE'),
                   help='bldrs-ai/test-models-private checkout (or $TEST_MODELS_PRIVATE)')
    p.add_argument('--conway-root', default=str(CONWAY_ROOT_DEFAULT),
                   help='built conway checkout (default: this repo)')
    p.add_argument('--public', action='append', default=[], metavar='PATH',
                   help='a PUBLIC model (e.g. from bldrs-ai/test-models) to run '
                        'as well, labelled by its file name; repeatable. Never '
                        'pass a private model here: its name would be printed')
    p.add_argument('--engines', default='web-ifc,conway')
    p.add_argument('--runs', type=int, default=3, help='runs per engine per model')
    p.add_argument('--long-run-s', type=float, default=120,
                   help='an engine whose first run on a model exceeds this many '
                        'seconds gets that one run only')
    p.add_argument('--lock', default=os.environ.get('BAKEOFF_LOCK'),
                   help='file to flock around each engine run (or $BAKEOFF_LOCK)')
    p.add_argument('--timeout', type=float, default=3600, help='per-run timeout, s')
    p.add_argument('--node', default='node')
    p.add_argument('--node-flag', action='append', default=None,
                   help='flag passed to node for both engines '
                        '(default: --max-old-space-size=16000)')
    p.add_argument('--webifc-mode', default='st', choices=['st', 'mt'])
    p.add_argument('--python', default=sys.executable,
                   help='interpreter with ifcopenshell installed, for --engines ifcopenshell')
    p.add_argument('--ifcopenshell-threads', type=int, default=None,
                   help="IfcOpenShell iterator threads (default: the runner's, every core)")
    p.add_argument('--contended-load', type=float, default=0.75 * os.cpu_count(),
                   help='1-min load average before a run above which it is flagged')
    p.add_argument('--contended-cores', type=float, default=0.5,
                   help='other processes\' average busy cores during a run above '
                        'which it is flagged')
    p.add_argument('--no-build', action='store_true',
                   help="don't run `yarn build-incremental` in --conway-root first "
                        '(the freshness checks still run)')
    p.add_argument('--out', help='JSON lines file (default: results/<timestamp>.jsonl)')
    p.add_argument('--summarize', metavar='JSONL',
                   help='print the table for an existing results file and exit')
    args = p.parse_args()

    if args.summarize:
        with open(args.summarize) as f:
            print_table([json.loads(line) for line in f if line.strip()], args)
        return

    if args.node_flag is None:
        args.node_flag = ['--max-old-space-size=16000']
    # Absolute once, here: it is both a subprocess cwd (the build checks) and
    # an argument to conway_runner.mjs, which runs with cwd=HERE, so a
    # relative path would mean two different directories.
    args.conway_root = str(Path(args.conway_root).resolve())
    if args.public and not any(a in sys.argv[1:] for a in args.codes):
        # Only --public given: don't fall back to the private headline codes.
        args.codes = []
    if args.codes and not args.models_dir:
        sys.exit('error: pass --models-dir or set TEST_MODELS_PRIVATE')
    engines = [e.strip() for e in args.engines.split(',') if e.strip()]
    for e in engines:
        if e not in ('web-ifc', 'conway', 'ifcopenshell'):
            sys.exit(f'error: unknown engine {e}')
    if 'web-ifc' in engines and not (HERE / 'node_modules' / 'web-ifc').is_dir():
        sys.exit(f'error: web-ifc is not installed; run `npm ci` in {HERE}')
    if 'ifcopenshell' in engines:
        r = subprocess.run([args.python, '-I', '-c', 'import ifcopenshell.geom'],
                           capture_output=True, text=True)
        if r.returncode != 0:
            sys.exit(f'error: {args.python} cannot import ifcopenshell; '
                     'run `python3 -m pip install ifcopenshell`')
    if 'conway' in engines:
        check_conway_build(Path(args.conway_root), build=not args.no_build)

    paths = resolve_codes(args.models_dir, args.codes) if args.codes else {}
    for pub in args.public:
        label = Path(pub).name
        # Rows and summaries are keyed by label, so two public models with
        # one basename would merge, and the second path would replace the
        # first. Refuse rather than measure the wrong file.
        if label in paths:
            sys.exit(f'error: --public {pub}: label {label!r} is already used; '
                     'rename or link one of the files so the basenames differ')
        paths[label] = Path(pub).resolve()
        args.codes.append(label)
    conway_rev = None
    if 'conway' in engines:
        try:
            conway_rev = subprocess.run(
                ['git', '-C', args.conway_root, 'rev-parse', '--short=8', 'HEAD'],
                capture_output=True, text=True, check=True).stdout.strip()
            # A dirty tree is measured too (that is how a change gets measured
            # before it is committed), but the record must not claim HEAD.
            # Untracked files count: build-incremental compiles a new source.
            dirty = subprocess.run(
                ['git', '-C', args.conway_root, 'status', '--porcelain',
                 '--untracked-files=all', '--', 'src', 'dependencies'],
                capture_output=True, text=True, check=True).stdout.strip()
            if dirty:
                conway_rev += '+dirty'
        except (OSError, subprocess.CalledProcessError):
            pass
    out_path = Path(args.out) if args.out else (
        HERE / 'results' / (datetime.datetime.now().strftime('%Y%m%dT%H%M%S') + '.jsonl'))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    print(f'results -> {out_path}', file=sys.stderr)

    records = []
    with open(out_path, 'a') as out_f:
        for code in args.codes:
            single = set()
            for run in range(1, args.runs + 1):
                for engine in engines:
                    if engine in single:
                        continue
                    rec = run_one(engine, code, run, paths[code], args)
                    if engine == 'conway':
                        # The CLI's own version is package.json's, which is
                        # only stamped at publish (1.0.0 in a checkout).
                        rec['conwayRev'] = conway_rev
                    records.append(rec)
                    out_f.write(json.dumps(rec) + '\n')
                    out_f.flush()
                    print(f"{code} {engine} run {run}: ok={rec.get('ok')} "
                          f"total={fmt_s(rec.get('totalMs'))}s wall={rec['wallS']}s "
                          f"peakRSS={fmt_gb(rec['peakRssMB'])}GB "
                          f"load={rec['loadavg'][0]} other={rec['otherBusyCores']}"
                          + (' CONTENDED' if rec['contended'] else ''),
                          file=sys.stderr)
                    if run == 1 and rec['wallS'] > args.long_run_s:
                        single.add(engine)
    print_table(records, args)


if __name__ == '__main__':
    main()
