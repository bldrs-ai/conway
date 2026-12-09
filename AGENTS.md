# AGENTS.md

Conway — IFC/STEP CAD engine: a TypeScript schema/extraction layer over
the [conway-geom](https://github.com/bldrs-ai/conway-geom) C++/wasm core,
consumed by [Share](https://github.com/bldrs-ai/Share).

## Build and test

Use `yarn setup` as the common entry point in local development, CI and
cloud environments. It is safe to repeat in an existing checkout: dependency
installation uses the frozen lockfile, submodules stay at their recorded
revisions, TypeScript builds incrementally, and populated WASM is reused.
Setup ends with compiled-output and WASM freshness checks; a mismatched
geometry revision fails with instructions to rebuild. These are readiness
checks, not a substitute for `yarn test` after code changes.

Do not assume setup has already run based on the checkout's location.
Missing `glm` / `tinynurbs` or `dependencies/wasm/dependencies.zip` means
the setup prerequisites are incomplete; use the same entry point rather
than hand-rolling its steps. Cloud tasks already have isolated checkouts;
use those rather than creating a worktree for setup.

Fresh WASM installs default to the latest green published release. Repeated
setup reuses the installed bundle so it stays fast and preserves native
builds. To explicitly refresh, run `yarn wasm-prebuilt --force`, then
`yarn check-wasm-fresh`. To select a particular release, run
`CONWAY_PREBUILT_WASM_VERSION=<version> yarn wasm-prebuilt --force`, then
the same freshness check. A pin does not override compatibility with the
checked-out conway-geom revision.

### Conway's own tools

After a pull, `yarn setup` leaves them ready; use them in sessions rather than
ad-hoc scripts (they are the paths the regression suite exercises).

```
yarn cli  [-g] [--maxchunk <MiB>] model.ifc    # IFC CLI  (ifc_command_line_main)
yarn step [-g] [--maxchunk <MiB>] model.step   # STEP CLI (ap214_command_line_main)
node scripts/debug/model_report.mjs model.step # see scripts/debug/README.md
```

`yarn cli` / `yarn step` run the unbundled `compiled/` mains. The esbuild
bundles (`yarn browser`, `yarn validator`, the published `bin`) come only from
`yarn bundle-examples`, which also copies the wasm to `compiled/Dist`;
`yarn check-wasm-fresh` errors when that copy differs and a bundle exists
(conway#836), so re-run `yarn bundle-examples` before using a bundled tool.

To build, run `yarn build-codex-node`. To test, run `yarn test`. If only
making changes to the TypeScript code in conway, you can run `yarn
build-incremental`. If making changes to conway-geom, you need to run a
full `yarn build-codex-node`. It builds both the single-thread variant
(`ConwayGeomWasmNode`, which Jest loads) and `ConwayGeomWasmNodeMT` (which
the CLI, regression runs and benchmarks load); `yarn build-codex-MT` builds
only the second, so after it Jest would still be running the previous
single-thread engine.

Run `chmod +x` on `scripts/build-codex.sh` before trying to call `yarn
build-codex-node`.

`yarn test` runs Jest on the **single-thread** wasm
(`ConwayGeomWasmNode.js`): `jest.single-thread.setup.js` sets
`FORCE_SINGLE_THREAD=true` inside each test context. The MT build spawns
a pthread pool on every `initialize()` and never terminates it, so the full
suite with coverage grew past the machine's memory (#724; real fix in #726).
Everything outside Jest, the CLI, regression, Tier A goldens and every
benchmark, still loads NodeMT, and `src/scripts/jest_wasm_thread_mode.test.ts`
pins both halves. To run the suite on MT anyway:
`FORCE_SINGLE_THREAD=false yarn test`. Because Jest loads the Node variant,
`yarn check-wasm-fresh` (run by `precommit`) checks both `ConwayGeomWasmNode`
and `ConwayGeomWasmNodeMT` and reports the worse of the two, naming Jest for a
stale Node and the CLI/probes/benchmarks for a stale NodeMT (both if both). An
absent target is not skipped: after `yarn build-MT` / `build-node-MT` (which
`clean` Dist and restore only NodeMT) the unscoped check reports `missing`
for `ConwayGeomWasmNode.js` (nonfatal, like a wholly empty Dist; `stale`
outranks it), never `ok`, because the next `yarn test` could not import it.
`yarn wasm-prebuilt` likewise skips only when BOTH `ConwayGeomWasmNode.js`
and `ConwayGeomWasmNodeMT.js` are present, so it repopulates a Dist that
holds just one (it replaces the whole Dist with the last published bundle).
The debug probes (`scripts/debug/wasmFreshness.mjs`) gate on NodeMT alone via
`inspect({targets: [GATED_TARGET]})`, so a stale Node, which only Jest loads, does not
make them exit 3 after a NodeMT-only `build-codex-MT`. CI builds all
four variants (`yarn build-GHA-all`), so it always tests a fresh Node.

`yarn precommit` — what the husky hook runs — rebuilds before it lints and
tests, and that ordering is load-bearing rather than tidy. Jest runs over
`compiled/`, so on a tree whose build is older than its sources the run
does not fail, it silently omits whatever was never compiled: merging #566
(which adds a 443-line test file) reported an unchanged
*102 suites / 698 tests* until `yarn build-incremental` produced the true
*103 / 701*. `yarn check-compiled-fresh` is the second opinion — it names
any source with no output under `compiled/` and exits non-zero, so the
failure is loud even if the rebuild is skipped or its buildinfo lies.

Only `git commit` fires the hook. `githooks(5)` defines `pre-commit` as
a `git commit` hook, so every other commit-producing command lands
ungated: `merge`, `cherry-pick`, `revert`, `rebase`, `am` — all verified
on git 2.43, where the hook prints on `git commit` and on none of them.
The one you will actually hit is the routine "merge `main` into my
branch" before pushing a rework (bldrs-ai/Share#1769). Nothing local has
checked such a commit, so the first real signal is CI, and because the
regression and visual-diff jobs are draft-gated here, on a draft PR that
means the flip to ready. To force the gate on one, `git commit --amend
--no-edit` — that is a `git commit`, so `pre-commit` fires.

`yarn build-codex-node` takes roughly three minutes (two variants, about 90 s each). When iterating on
conway-geom, stage a set of edits and evaluate them in one build rather
than rebuilding per edit.

This repo uses yarn 1.22.22.

## PR lifecycle

Several PRs are usually in flight at once. The paid 150 GB runners
are a shared, capped resource (4 concurrent jobs) — `build`,
`perf-three-*`, and rc-regression sit there. `run-ifc-regression` and
`visual-diff` use free public `ubuntu-24.04` and do not count against
that cap, but a PR that runs them on every draft push still burns
LFS bandwidth and stacks batch jobs. So work moves through these
five steps, in order:

1. **Open the PR as a draft.** Not "open it and mark it draft" —
   `create_pull_request` takes `draft: true`. Heavy CI is gated on
   draft state (see below), so a draft costs a build, not a full
   regression pass.
2. **Leave it in draft until review has run and every finding is
   handled.** Handled means fixed, or answered in the PR thread with
   why it is not a defect. Do not flip to ready with open findings.
   Review means codex — see the next section for how that works.
3. **Flip it out of draft** (`update_pull_request` with
   `draft: false`). That fires `ready_for_review`, which is what
   triggers the gated jobs — this is the point where CI actually runs.
4. **Drive CI to green.** If fixing CI changed the diff in any way
   beyond a trivial revert, request review again — the reviewed diff is
   not the merged diff otherwise.
5. **Then land it:** bring the PR description up to date with what the
   change actually became, merge, and close or narrow the issues it
   resolves. An issue that is only partly addressed gets a comment
   saying what is left, not a close.

### Review: codex first, sub-agent on timeout

Sub-agents do not review their own code, and the coordinator does not
review theirs. Review comes from **codex** — usually automatic on
`ready_for_review`; otherwise request it with an `@codex review`
comment on the PR.

**Docs-only changes skip review by default.** There is no code to
attack, and a review round on a paragraph costs more than it finds.
The exception is a doc that *is* the policy — a change to how we
review, dispatch or release is worth having codex read, precisely
because it is the thing codex will be held to. (This section is one:
it was reviewed.)

Three rules keep review from becoming either a bottleneck or a rubber
stamp.

**Timeout.** If codex has not responded ~10 minutes after the request,
dispatch a **sub-agent review** and treat that as the round rather
than waiting. A late codex finding still counts — fold it in when it
arrives, even if a sub-agent round has already run.

**A substituting reviewer needs to be pointed at the hazards.** A
generic "review this diff" comes back clean on exactly the changes
that most need scrutiny, because the risky part of a good fix is
usually an invariant the diff does not mention. Hand the reviewer the
issue as well as the diff, and name the specific claims to attack —
the order-preservation argument behind a zero-digest-churn claim, the
state that has to stay stable across a demand pump, whatever the
change is actually betting on. A clean review that never engaged with
the load-bearing claim has not reviewed it.

**Cap the rounds.** A few rounds, not an open-ended dialogue. If
findings are still arriving after ~3, or the review turns into a long
back-and-forth, pause it and escalate to the coordinator — that
pattern usually means the change needs a design decision, not more
review turns.

One caution from experience: codex has reversed itself on an identical
commit more than once, clean on one pass and not on the next. A single
clean pass is not by itself a merge signal. Read what it said.

This mirrors Share's
[`design/new/agent-workflow.md`](https://github.com/bldrs-ai/Share/blob/main/design/new/agent-workflow.md)
§"Review", which is the fuller version and the source of record; keep
the two in step when either changes.

### What the draft gate covers

| Job | Draft PR | Ready PR |
|---|---|---|
| `build` (compile + unit tests) | runs | runs |
| `resolve-models` (pins one corpus commit) | **skipped** | runs |
| `regression-pack` (npm tarball for perf jobs) | **skipped** | runs |
| `regression-shard` (3 public coverage shards) | **skipped** | runs |
| `regression-shard-private` (7 private headline shards) | **skipped** | **skipped** — merge, rc, or an opt-in manual dispatch; only the codes an `alsocheck:` line names |
| `regression-alsocheck` (models `alsocheck:` names outside the shards) | **skipped** | runs only when `alsocheck:` names them |
| `run-ifc-regression` (aggregator + PR comment) | **skipped** | runs |
| `visual-diff` | **skipped** | runs (when digests changed, or `alsocheck:` names public models) |
| `visual-diff-private` | **skipped** | runs only when `alsocheck:` names private codes |

`build` is deliberately left ungated: it is the cheap compile and
unit-test signal you want while a draft is still moving.

`regression-shard-private` is gated on the *run's scope*, not on draft
state: on a `pull_request` it runs only the headline codes the PR's
`alsocheck:` line names (see [alsocheck](#alsocheck-ci-on-the-models-a-fix-is-for)),
and otherwise not at all. Its seven headline models cannot be cached on
a public repo, so each run re-pulls ~2.6 GB of private LFS — paid per
landed change instead of per push. A headline regression therefore
surfaces at merge, not at review, unless the PR asked for it. To
exercise all seven before a merge, run the workflow manually with
`run_private_shards` on, and `run_perf` off unless you also want
benchmarks: it defaults to on, and `perf-three-*` costs ~40 paid
runner-minutes plus a second private clone. See
[regression/shards/README.md](regression/shards/README.md).

Mechanics worth knowing before you edit `.github/workflows/build.yml`
— each of these is load-bearing, so don't prune the list to make it
tidier:

- The gate is a **job-level `if:`**, not a trigger filter. A
  skipped-by-if job reports a conclusion and satisfies a required
  status check; a workflow that never triggers reports nothing and
  leaves the PR waiting forever. This is the same trap the
  `paths-ignore` note in that file warns about.
- `ready_for_review` and `converted_to_draft` must stay in the
  `pull_request` `types:` list. Without the first, flipping a draft to
  ready fires no event at all and step 3 above silently does nothing.
  The second is what lets pulling a PR *back* to draft cancel a
  regression that is already mid-flight, via the workflow's
  `cancel-in-progress` group — otherwise it runs to completion for a PR
  you have explicitly withdrawn. Note the replacement run re-runs
  `build` (which is ungated) before stopping — cheap on a wasm cache
  hit, but a full emcc compile if you withdraw *during* a cold-cache
  build, since `actions/cache` saves in a post-job step the cancelled
  job never reaches. Free in Share, where every job is gated.
- The `github.event_name != 'pull_request' ||` clause in each gate is
  defensive, not load-bearing: Actions coerces mismatched `==` operands
  to numbers, so `null == false` is already true on push and
  `workflow_dispatch`. Keep it anyway — merges (and `auto-publish`,
  which needs the regression) should not hinge on that coercion.
  **The exception is `regression-shard-private`**, whose gate
  (`needs.resolve-models.outputs.private_expected == 'true'`) is the
  whole mechanism keeping the private corpus off pull requests, not a
  belt-and-braces clause. Pruning it as "defensive" would put ~2.6 GB
  of private LFS back on every ready-PR push. Under an alsocheck
  selection the job runs and its unselected entries stop at their first
  step (`select`). That step is just as load-bearing, and so is
  `run-ifc-regression`'s artifact check (`alsocheck.py
  verify-artifacts`), which catches an entry that ran without being
  asked, or skipped when it was asked.
- **A job below `run-ifc-regression` must name a status function.** An
  `if:` without one gets an implicit `success()`, and GitHub applies it
  to the whole dependency chain, not just `needs`: a skipped ancestor
  skips the job. `regression-shard-private` is skipped on most pull
  requests, so from #707 on, `visual-diff` never ran on a PR (conway#801
  showed `visual_diff_count=1` and a skipped `visual-diff`), and a plain
  dispatch skipped `perf-three-*`. Each downstream job now says
  `!cancelled() && needs.run-ifc-regression.result == 'success' && ...`.
  `run-ifc-regression` is the gate, so its success already means every
  shard came out as expected. A new job down there needs the same.

The same lifecycle and the same gate shape apply in
[Share](https://github.com/bldrs-ai/Share) — see its `AGENTS.md` for
which jobs are gated there.

### alsocheck: CI on the models a fix is for

**Use it on any PR that fixes an error reported on particular models.**
The fixed shards are a sample, and the model in the bug report is
usually not in it: no private headline model runs on a PR otherwise. Put
one line in the PR description:

```
alsocheck: ILNA250, ifc/foo/bar.ifc
```

The key is any case and starts its own line. Separate entries with
commas or spaces, at most 5. Each entry is one of:

- **A private model, by its shard code only**: capitals then its size in
  MB, e.g. `ILNA250`. The map is `regression/shard_codes.txt` in
  `bldrs-ai/test-models-private`. **Never write a private path or
  filename**, here or anywhere else in this repo: it is public, and a
  name in a PR description stays published. CI rejects an entry that
  looks like one, without repeating it.
- **A public model, by its path in `bldrs-ai/test-models`**, e.g.
  `ifc/foo/bar.ifc`. Only `.ifc`, `.step` and `.stp`, relative, no `..`.
  Double-quote a path that has spaces. It must exist at the run's pinned
  corpus commit.

A bad entry fails `resolve-models`, naming the entry's position and the
reason, never any part of the entry. A line GitHub hides or shows as
code is ignored: HTML comments (an unclosed `<!--` hides the rest of the
body), `<pre>`/`<code>` and similar, fenced blocks, and anything indented
four spaces or by a tab. So writing the syntax down in a PR inside a code
block (as this file does) selects nothing.

CI then runs regression on exactly those models (the shards' own
failed.csv and zero-geometry gates) and renders them before/after even
if their digest did not move. The PR comment reports them in an
**alsocheck** section. Public renders appear in the visual-diff comment.
**Private renders go only to the `visual-diff-assets` branch of
`bldrs-ai/test-models-private`**, under `conway/pr-<N>/<run id>/`, and
the PR gets a comment that links them by code, never embeds them. Those
links open only for people with access to that repo. A private model
that a PR names outside the seven headline shards runs its regression on
code-named hard links, so its filename never reaches a public log or
artifact either.

That push uses the same `TEST_MODELS_PRIVATE_TOKEN` repo secret the
private shards read with, so that token must have **Contents: read and
write** on `test-models-private`; a read-only token makes the push, and
the job, fail. **This is an accepted risk, decided by the maintainer:** a
`pull_request` run uses the branch's own workflow file, so anyone who can
push a branch here can read that secret by editing `build.yml`, and with
it write to `test-models-private`; and every job that carries it carries
write access. That is acceptable only while the people with push access
here are the people trusted with write access there. A ruleset protecting
`main` on `test-models-private` keeps a leaked token off the corpus. To
tighten further, give the push its own token in a GitHub Environment with
required reviewers. Within the render job, PR code runs only between the
corpus checkout and the final bare-git push, and never sees the token;
that narrows the exposure but is not a sandbox.

A fork PR's private entries are skipped with a note, since a fork has no
secrets. So are those of a PR whose run has no
`TEST_MODELS_PRIVATE_TOKEN`, such as Dependabot's. A fork PR also gets
no public visual diff and no regression comment, because its read-only
token can do neither; the report is in `run-ifc-regression`'s job
summary.

**It runs once the PR is ready.** Draft PRs skip regression, alsocheck
included. Write the line while the PR is a draft; flipping it to ready
(step 3 above) is what reads it. Editing the description alone starts
no run: the workflow does not listen for `edited`, and the comment on
`types:` in `build.yml` says why. After an edit, push or use "Re-run all
jobs": the description is read live when the run starts. For a one-off
without a PR, the manual dispatch has an `alsocheck` input with the same
syntax. Details:
[regression/shards/README.md](regression/shards/README.md#alsocheck).

## Issue-queue burndowns: sub-agents and the rubric

Sizeable issue queues (triage passes, bug burndowns) are worked by a
coordinator session that plans, defines issues and manages the queue,
dispatching one sub-agent per issue for the hands-on work — issue
handling, PR authoring, review and release lifecycle. Use a
Fable-class model for the coordinator and Opus-class for the
sub-agents. This is the org direction, not a one-repo experiment;
Share carries the same guidance
([design/new/agent-workflow.md](https://github.com/bldrs-ai/Share/blob/main/design/new/agent-workflow.md)).
Sequence agents that share a branch or files; parallelize only across
disjoint trees.

A dispatch brief must carry: the branch and its current state, the
verification bar as numbers (the suite/test/lint counts the tree meets
today), the issue's full context — and an instruction to read the live
issue thread before coding, with explicit license to stop and report
if the thread has retracted the premise. Premises rot; never assert an
issue's triage state in a brief without having read its comments. (The
Aug 2026 burndown lost one dispatch exactly this way, and the agent
that refused to ship against the dead premise was right.)

The rubric every sub-agent is held to — written after reviewing a PR
that failed most of these (#508), then applied across
#485/#504/#505/#503:

1. **Read the thread first.** If comments retract the premise, stop
   and report rather than ship.
2. **Path evidence before claim.** A fix for a specific failure must
   show the failing path reaches the changed code — entity chain,
   stack, or captured diagnostic. "Consistent with" is not "caused
   by".
3. **Claim discipline.** State what the change establishes vs. what it
   hopes. No closing keywords, and no `(#N)` in a title, for unproven
   fixes of flaky or statistical bugs — auto-close has burned #485
   twice.
4. **Description ≡ diff.** PR and commit text describe the code as it
   is, not an earlier draft's intent.
5. **No speculative defenses.** Every guard corresponds to a state
   something can actually produce; cite what can throw.
6. **Tests pin the change, not the language.** Prove it: run the new
   tests against a stash/revert of the source change and show them
   fail.
7. **Verify environment assumptions empirically.** Emscripten flags,
   glue behaviour, schema revisions — read the built artifact or the
   pinned source, never memory of a different configuration.
8. **Diagnosis before defense** on silent-corruption and flaky bugs. A
   change that makes a symptom vanish without establishing mechanism
   closes an issue while keeping the bug.
9. **Digest discipline.** Byte-identical output for every model the
   change shouldn't touch, and a precise enumeration of the models it
   legitimately changes — those baselines need re-blessing.
10. **Report honestly.** Exact counts, verified vs. unverified,
    confounders named (LFS stubs, wasm-prebuilt drift, upstream
    fixes already landed).

Reviewers hold the same bar, in this order: verify claims against the
diff (not the description), against repo history, then against the
actual failure path — and grade findings by evidence, not
plausibility.

### Traps that make a check look green when it never ran

Same shape as the stale `compiled/` and the worktree `yarn setup` above,
and worth naming together: none of them announces itself, and each turns
"I did not observe a problem" into "there is no problem".

- **Reverting for rubric 6: commit or stash FIRST. That is what makes it
  safe — not which command you revert with.** Both of the obvious ones
  have bitten us in one day. `git checkout <sha> -- <path>` stages the
  file it restores, so the next commit carries the revert silently; that
  backed an entire feature out of `ifc_geometry_extraction.ts`, and the
  pre-commit gate passed because `compiled/` had been built from the
  correct working tree. `git restore --worktree --source=<sha> --
  <path>` does not stage — but it overwrites the working tree
  unconditionally, and run over files still holding uncommitted review
  fixes it destroyed them. Note the second incident came from an agent
  following this very note when it said only "prefer `restore`": advice
  that looks like it makes you safe is the recurring shape here, not a
  one-off. The sequence:

  1. commit (or `git stash`) everything you are not reverting,
  2. `git restore --worktree --source=<sha> -- <path>`,
  3. `git diff --stat` — did you revert what you meant to, and nothing
     else,
  4. **undo the revert first: `git restore --worktree --source=HEAD --
     <path>`.** Step 2 left that path modified against `HEAD`, so `git
     stash pop` — the obvious way to resume — refuses outright with
     *"Your local changes to the following files would be overwritten by
     merge"*, keeps the stash, and leaves the reverted content sitting in
     your tree, one `git commit -a` away from the first trap above. Ran
     end to end: without this line the pop aborts; with it the pop
     applies and `git stash list` comes back empty. The same command is
     what restores the tree if you committed at step 1 instead.
  5. `git stash pop` (or carry on from the commit), re-run the gate,
     and `git show --stat` before pushing.
- **Unauthenticated `curl` against `api.github.com` fails silently
  here.** The proxy answers `403 GitHub access is not enabled for this
  session`, and the usual `|| true` turns that into an empty result set
  — so "no events" reads exactly like "still running" and a polling loop
  runs to its timeout while CI has been green for twenty minutes. Poll
  through the authenticated MCP tools (`pull_request_read` with
  `get_check_runs`, `actions_get`), never `curl`.

## Debugging a bad model

When a model renders wrong — spikes, missing parts, exploded assemblies —
**start with `scripts/debug/model_report.mjs`, not with a new tracer.** It
loads the model through the normal loader with probes at four levels of
the geometry pipeline, and names the entities responsible:

```
node scripts/debug/model_report.mjs Right_Hand.step
```

Full guide, a worked example against a real defect
(`EDGE_CURVE.same_sense`, conway#444), and how to read the numbers:
[scripts/debug/README.md](scripts/debug/README.md).

Two rules from that page are worth repeating here, because ignoring them
is what made that investigation slow:

- **A probe that never fires looks exactly like a clean model.** Validate
  any new instrumentation against a case you know is non-zero before
  believing a null result from it.
- **Never hold a `HEAPF32` view across extraction.** Wasm memory growth
  detaches the buffer and the held view silently reads zeroes. Read
  vertices via `getPoint()` and curve points via `get3d()`.

Check `scripts/` before building tooling — see
[scripts/README.md](scripts/README.md) for what is already there.

## Where to read more

| Topic | Doc |
|---|---|
| Epics (what a library user can do: schema and entity support per format) and tracks (the cross-cutting work under them), their IDs (`ifc-1xx`, `step-1xx`, `core-1xx`, `-t1xx` for tracks) and status; the retrospective record of IFC, STEP and shared work with its issues; the gaps measured against web-ifc's fixtures and the epics that close them (§4); where IFC and STEP share code, where they hold separate copies, and what merging each would cost (§5) | [design/roadmap.md](design/roadmap.md) |
| Debugging one model's geometry; render and diff tooling | [scripts/debug/README.md](scripts/debug/README.md) |
| What is in `scripts/`, and performance testing | [scripts/README.md](scripts/README.md) |
| Geometry-quality signals, and which ones Share should surface to users | [design/new/model-diagnostics.md](design/new/model-diagnostics.md) |
| Regression corpus, digest CSVs, smoke subset vs RC pass; every model that doesn't load correctly needs an open corpus issue linked to its engine issue (§"Models that don't load correctly") | [regression/README.md](regression/README.md), [design/new/step-regression.md](design/new/step-regression.md) |
| CI tiering, cost rationale, rc/re-bless/LFS runbook | [design/new/ci-regression-cost.md](design/new/ci-regression-cost.md) |
| STEP support: schemas, coverage, known gaps | [design/new/step-support.md](design/new/step-support.md) |
| Sharing ISO 10303-42 extraction between IFC and STEP: the formats we read and the near ones (IFC2X3/4/4X3, TC1, IFCX, part 28, AP203/214/242, AP209, CIS/2) and what each asks of one extractor, the generated schema-neutral view, units per project vs per context (`core/named_units.ts`, conway-geom's degree conic trims), one-format fixes to port, and `ifc-111` built as its first user (alignment evaluator in core, sectioned solids on `SweepWithReference`) | [design/new/core-extractor.md](design/new/core-extractor.md) |
| STEP product structure and metadata (the AP242 wrinkle, NIST) | [design/new/step-metadata-nist.md](design/new/step-metadata-nist.md) |
| Side-by-side against SMLib (NVIDIA's open NURBS kernel, via `@classcad/smlibwasm`) and OCCT: scale wall, area/bbox fidelity, G2/G3 blend round trip, and whether SMLib can replace the borrowed OCCT ground truth — plan, graded predictions and first-run results: SMLib-JS's two size walls (V8 string limit, 4 GiB wasm32 heap reported as a geometry error), conway's RAM wall at ~12–13× file size, and the conway/SMLib reader defects the run found. Harness in `scripts/kernel_compare/` | [design/new/kernel-compare-smlib.md](design/new/kernel-compare-smlib.md) |
| Why a STEP click selects the wrong thing (or everything): what an occurrence path is made of, the one decision the tree and the scene must agree on, and the inverted-relationship shape that re-places a whole model once per free representation | [design/new/step-nonproduct-semantics.md](design/new/step-nonproduct-semantics.md) |
| Native GLB export from the CLI | [design/new/glb-native-export.md](design/new/glb-native-export.md) |
| What the perf bench measures and why: peak vs retention, the three distinct native quantities, why `heapUsed + external` is not a stand-in for RSS, GC settling, the two-pass gc A/B the rc job runs and why a between-run comparison is invalid, and the rule for changing recorded fields | [design/new/perf-measurement.md](design/new/perf-measurement.md) |
| Memory residency, streaming and federated loading | [design/new/memory-residency.md](design/new/memory-residency.md), [design/new/streaming-federated-loader.md](design/new/streaming-federated-loader.md) |
| What a load is actually made of, and what parallelising it can and cannot buy: the measured phase decomposition (PSB/D3D/MB-Khaya), why the parse→geometry barrier is essential, the byte-identical sharded index build, and why #616's aggregate pager outranks all of it on D3D-shaped models | [design/new/parallel-load-pipeline.md](design/new/parallel-load-pipeline.md) |
| Was the M3 complexity worth it, and what to build next: the first production D3D load (geometry 90% / parse 8%), the added-lines vs shipped-gain ledger, why parse parallelism caps at 1.09× on D3D-shaped models, the peak-heap wall at 9.8× file size that decides whether a 2–3 GB model opens at all, and what that peak is made of — JS/wasm split, the 1.2 GB of V8 objects attributed by allocation site and by clear-and-collect, and why a heap snapshot cannot be taken at that size | [design/new/load-performance-ledger.md](design/new/load-performance-ledger.md) |
| How to measure browser memory on a real load — the `--enable-precise-memory-info` latch that makes every heap number a lie, why a heap snapshot OOMs above a few hundred MB, the two instruments that do work (sampling profiler for allocation site, `queryObjects` + `.clear()` for causal retention), and how to split V8 / ArrayBuffer / wasm / RSS | [design/new/browser-memory-analysis.md](design/new/browser-memory-analysis.md) |
| emsdk version, wasm build environment | [design/new/web-build-environment.md](design/new/web-build-environment.md), [design/new/emsdk-upgrade-scalable-allocator.md](design/new/emsdk-upgrade-scalable-allocator.md) |
| Where a model lands in world space: `COORDINATE_TO_ORIGIN`, why the recentre snaps to a grid, why two exports of one object used to land 76m apart, what a frame change costs in re-blessing and saved cameras | [design/new/coordination-frame.md](design/new/coordination-frame.md) |
| Which memory machinery (scratch arena, geometry budget/residency, adaptive source-window residency) actually covers which geometry path — audited matrix for STEP and IFC, corrected site counts, the stated policy for new tessellation entry points, and D3D's measured per-path allocation profile in absolute counts (CSG composition 43.2 M allocator calls; the path conway#637 item 3 named, 2,464) | [design/new/geometry-memory-coverage.md](design/new/geometry-memory-coverage.md) |
| What the AFTP allocation instrument can and cannot answer, and why every byte figure it once printed was retracted — allocation ownership, the `died`/`escaped` lifetime split that makes arena sizing answerable, the load-wide denominator, the report's columns and its five identities, the two `unowned` states and their opposite remedies, and the per-retraction now-measurable verdicts. **Read before quoting any byte or share number from it**: the denominator is not reproducible on small models, `escaped` does not mean "output". D3D's re-run on it (conway#679: CSG is 84.2 % of load-wide allocations, 93 % of compositions' died bytes fit in 4 MiB, no `unowned`) is §"The D3D re-run, measured" | [design/new/geometry-memory-coverage.md](design/new/geometry-memory-coverage.md) §"Verdict on each named retraction" onward |

Add a row here when you write a doc future assistants should find — this
table is the index, not the filesystem.
