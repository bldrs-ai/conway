"""Boolean closure gate: open boolean results on a fixed set of fixtures.

The digest batch says whether a boolean result CHANGED, not whether it is
a solid. conway-geom's closed-mesh check (conway-geom#231,
operations/mesh_closure.h) counts, per model, the boolean compositions
whose result has open or non-manifold edges; `ifc_regression_main
--boolean-diagnostics` prints those totals as one line. This script runs
that over the models listed in an expectation CSV
(regression/boolean_closure.csv) and fails when a gated count differs
from the one recorded there.

Gated, both directions (a ratchet: an improvement fails too, so the PR
that makes it also lowers the expectation, and a later change cannot
slide back up to the old number unnoticed):

- `kernel_open`: results that came back open although every operand went
  in closed. This is the kernel's own failure count, the one to compare
  engines and kernels by (roadmap ifc-t101).
- `compositions`: how many boolean compositions ran. A drop means cuts
  were skipped (a depth budget, an unsupported operand), which the
  closure counts alone would read as an improvement.

Reported, not gated: `open_operands`, `open`, `open_edges`,
`non_manifold_edges`. An open operand is input quality, and edge counts
move with tessellation changes that are not closure changes.

Usage:
  boolean_closure.py run   --expect CSV --root CORPUS [--out CSV] [--write]
  boolean_closure.py compare --expect CSV --actual CSV

`run` digests each listed model in a scratch directory (the corpus's own
regression/test_models is left alone, so this can follow the shard's
batch in the same job). `--write` rewrites the expectation from the run
instead of comparing: the way to update it after a deliberate change.
"""
import argparse
import csv
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

FIELDS = ['model', 'compositions', 'open_operands', 'open', 'kernel_open',
          'open_edges', 'non_manifold_edges']
GATED = ['compositions', 'kernel_open']
COUNTS = FIELDS[1:]

# ifc_regression_main's line, e.g.
# [boolean-diagnostics] m.ifc: compositions=3 open-operands=0 open=1
#   kernel-open=1 open-edges=12 non-manifold-edges=0
LINE = re.compile(
    r'^\[boolean-diagnostics\] .*?: '
    r'compositions=(\d+) open-operands=(\d+) open=(\d+) kernel-open=(\d+) '
    r'open-edges=(\d+) non-manifold-edges=(\d+)\s*$')
UNAVAILABLE = '[boolean-diagnostics] not available in this wasm build'

MAIN = './compiled/src/ifc/ifc_regression_main.js'
TIMEOUT_S = 600


def parse_output(stdout: str) -> dict[str, int] | None:
    """The totals from a run's stdout, or None if it printed no line.

    Raises when the wasm build has no closure check: an expectation
    compared against nothing would pass every model.
    """
    for line in stdout.splitlines():
        if line.strip() == UNAVAILABLE:
            raise RuntimeError(
                'This conway-geom build has no closed-mesh check '
                '(setBooleanDiagnostics, conway-geom#231); rebuild the wasm.')
        m = LINE.match(line.strip())
        if m:
            return dict(zip(COUNTS, (int(g) for g in m.groups())))
    return None


def read_csv(path: str) -> dict[str, dict[str, int]]:
    rows: dict[str, dict[str, int]] = {}
    with open(path, newline='', encoding='utf-8') as fh:
        for row in csv.DictReader(
                line for line in fh if not line.startswith('#')):
            rows[row['model']] = {k: int(row[k]) for k in COUNTS}
    return rows


def write_csv(path: str, rows: dict[str, dict[str, int]],
              header: str = '') -> None:
    with open(path, 'w', newline='', encoding='utf-8') as fh:
        fh.write(header)
        w = csv.writer(fh, lineterminator='\n')
        w.writerow(FIELDS)
        for model in sorted(rows):
            w.writerow([model] + [rows[model][k] for k in COUNTS])


def leading_comments(path: str) -> str:
    """The expectation's `#` header, kept when --write rewrites it."""
    out = []
    with open(path, encoding='utf-8') as fh:
        for line in fh:
            if not line.startswith('#'):
                break
            out.append(line)
    return ''.join(out)


def compare(expected: dict[str, dict[str, int]],
            actual: dict[str, dict[str, int] | None]) -> list[str]:
    """One error per gated difference; empty when the run matches.

    `actual[model]` is None for a model whose run printed no totals
    (crashed, timed out, or failed to open).
    """
    errors = []
    for model in sorted(expected):
        want = expected[model]
        got = actual.get(model)
        if got is None:
            errors.append(f'{model}: no boolean totals (the run failed or '
                          'never reached geometry; see the log above).')
            continue
        for key in GATED:
            if got[key] == want[key]:
                continue
            if key == 'kernel_open' and got[key] < want[key]:
                why = ('fewer open results than recorded: lower the '
                       'expectation in this PR (boolean_closure.py run '
                       '--write) so the gain is kept.')
            elif key == 'kernel_open':
                why = ('more boolean results came back open from closed '
                       'operands: a CSG kernel regression.')
            elif got[key] < want[key]:
                why = ('fewer boolean compositions ran: cuts were skipped, '
                       'which the closure counts would hide.')
            else:
                why = ('more boolean compositions ran: if that is intended, '
                       'update the expectation (run --write).')
            errors.append(f'{model}: {key} {want[key]} -> {got[key]}; {why}')
    return errors


def report(expected: dict[str, dict[str, int]],
           actual: dict[str, dict[str, int] | None]) -> str:
    """A markdown table of every count, expected -> actual where it moved."""
    lines = ['| model | ' + ' | '.join(COUNTS) + ' |',
             '|---|' + '---:|' * len(COUNTS)]
    for model in sorted(expected):
        got = actual.get(model)
        cells = []
        for k in COUNTS:
            want = expected[model][k]
            if got is None:
                cells.append(f'{want} -> ?')
            elif got[k] == want:
                cells.append(str(want))
            else:
                cells.append(f'**{want} -> {got[k]}**')
        lines.append(f'| `{os.path.basename(model)}` | ' +
                     ' | '.join(cells) + ' |')
    return '\n'.join(lines) + '\n'


def run_model(root: Path, model: str, scratch: Path) -> dict[str, int] | None:
    out = scratch / Path(model).stem
    cmd = ['node', '--experimental-specifier-resolution=node', MAIN, '-d',
           '--boolean-diagnostics', str(root / model), str(out)]
    print(f'Boolean closure: {model}', flush=True)
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True,
                              timeout=TIMEOUT_S)
    except subprocess.TimeoutExpired:
        print(f'::error::{model}: timed out after {TIMEOUT_S} s')
        return None
    totals = parse_output(proc.stdout)
    if totals is None:
        sys.stdout.write(proc.stdout[-4000:])
        sys.stderr.write(proc.stderr[-4000:])
    return totals


def cmd_run(args: argparse.Namespace) -> int:
    expected = read_csv(args.expect)
    root = Path(args.root)
    actual: dict[str, dict[str, int] | None] = {}
    with tempfile.TemporaryDirectory(prefix='boolean-closure-') as tmp:
        for model in sorted(expected):
            actual[model] = run_model(root, model, Path(tmp))
    if args.out:
        write_csv(args.out, {m: r for m, r in actual.items() if r})
    if args.write:
        missing = [m for m, r in actual.items() if r is None]
        if missing:
            print('::error::not rewriting the expectation; no totals for: ' +
                  ', '.join(missing))
            return 1
        write_csv(args.expect, actual, leading_comments(args.expect))
        print(f'Rewrote {args.expect}')
        return 0
    return finish(expected, actual, args.summary)


def cmd_compare(args: argparse.Namespace) -> int:
    return finish(read_csv(args.expect), read_csv(args.actual), args.summary)


def finish(expected, actual, summary_path: str | None) -> int:
    errors = compare(expected, actual)
    table = report(expected, actual)
    print(table)
    if summary_path:
        with open(summary_path, 'a', encoding='utf-8') as fh:
            fh.write('### Boolean closure\n\n' + table + '\n')
    for e in errors:
        print(f'::error::{e}')
    if not errors:
        print(f'Boolean closure: {len(expected)} model(s) match the expectation.')
    return 1 if errors else 0


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    sub = p.add_subparsers(dest='cmd', required=True)
    r = sub.add_parser('run')
    r.add_argument('--expect', required=True)
    r.add_argument('--root', required=True)
    r.add_argument('--out')
    r.add_argument('--write', action='store_true')
    r.add_argument('--summary', default=os.environ.get('GITHUB_STEP_SUMMARY'))
    c = sub.add_parser('compare')
    c.add_argument('--expect', required=True)
    c.add_argument('--actual', required=True)
    c.add_argument('--summary', default=os.environ.get('GITHUB_STEP_SUMMARY'))
    args = p.parse_args()
    sys.exit(cmd_run(args) if args.cmd == 'run' else cmd_compare(args))


if __name__ == '__main__':
    main()
