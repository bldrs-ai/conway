#!/usr/bin/env node
/**
 * Render before/after images for models whose regression digests changed.
 *
 * Driven by the run-ifc-regression job: it git-diffs the regenerated digest
 * CSVs against the pinned test-models commit and hands the list of changed
 * models here. For each model this script exports GLBs with TWO conway
 * builds — "base" (what main ships today, normally the latest published
 * @bldrs-ai/conway) and "candidate" (this PR's tarball) — and renders both
 * through scripts/render_glb.cjs with a shared camera, so a reviewer sees
 * the actual geometric consequence of a digest change instead of a hash.
 *
 * Usage:
 *   visual_diff_report.cjs --models <changed_models.txt> \
 *     --base <package root> --cand <package root> --out <dir> [--max N] \
 *     [--base-label <text>] [--cand-label <text>] [--export-timeout <seconds>]
 *     [--quiet-child-stderr true] [--serial-over-mb <MB>]
 *
 * <changed_models.txt>: one absolute model path per line, optionally
 * followed by a tab and `new` for models whose digest has no committed
 * baseline yet (first appearance in the smoke subset) — their rows are
 * always shown, never threshold-suppressed. So are rows whose export on
 * either side failed or was killed, with the reason, even when that export
 * still left GLBs that render identically.
 * <package root>: a directory containing compiled/src/... (an unpacked npm
 * package or a built working tree).
 *
 * --quiet-child-stderr true: never echo a failed child's stderr into this
 * process's stderr (the CI job log). For PRIVATE models, whose engine
 * errors describe model internals in a public log; the one-line
 * diagnostic still goes into report.md, which a private caller keeps
 * private.
 * --serial-over-mb <MB>: export base and candidate one after the other,
 * not side by side, for a model file larger than this. A large model
 * peaks at many times its file size in RAM, and two at once can exceed
 * the runner's memory (seen as a kill, which reads as an export failure).
 *
 * Outputs into --out: <slug>-before.png / <slug>-after.png per model plus
 * report.md, a markdown table body with RAW_URL_BASE placeholders the
 * workflow substitutes once it knows the assets commit SHA.
 */
'use strict'

const { execFile, execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
// The renderer the report shells out to; required only for its chunk order.
const { sortChunkPaths } = require('./render_glb.cjs')

function parseArgs() {
  const args = process.argv.slice(2)
  const opts = { max: 16 }
  for (let i = 0; i < args.length; i += 2) {
    opts[args[i].replace(/^--/, '')] = args[i + 1]
  }
  opts.max = parseInt(opts.max, 10)
  // Column headings. The per-PR job keeps the defaults; rc-regression names
  // its base as the engine of the last blessed baseline, not main.
  opts.baseLabel = opts['base-label'] || 'base (main)'
  // Per-export kill timeout. The default keeps the per-PR job's 10 minutes;
  // rc-regression passes a tighter one, since a model that loads in about a
  // minute but has not exported in a few is hung, not slow (conway#792: a
  // GLB writer that hit bad_alloc and never exited ate a whole 10 minutes).
  opts.exportTimeoutMs = (opts['export-timeout'] !== undefined ?
    parseFloat(opts['export-timeout']) : 600) * 1000
  opts.candLabel = opts['cand-label'] || 'candidate (this PR)'
  opts.quietChildStderr = opts['quiet-child-stderr'] === 'true'
  opts.serialOverBytes = opts['serial-over-mb'] !== undefined ?
    parseFloat(opts['serial-over-mb']) * 1024 * 1024 : Infinity
  // Minimum fraction of pixels that must differ between the before/after
  // render for a row to be shown. The digest gate and the visual-diff base
  // (published npm) use different baselines, so a flagged model can render
  // identically here — this drops those no-op rows. Default 0.05% (~205px
  // at 640^2); tune via --diff-threshold.
  opts.diffThreshold = opts['diff-threshold'] !== undefined ?
    parseFloat(opts['diff-threshold']) : 0.0005
  // The exporter children run with cwd set to a scratch dir, so a relative
  // --base/--cand (as the workflow passes) would make Node resolve the CLI
  // entry point against the scratch dir and die with ERR_MODULE_NOT_FOUND.
  for (const key of ['models', 'base', 'cand', 'out']) {
    if (opts[key]) {
      opts[key] = path.resolve(opts[key])
    }
  }
  return opts
}

/**
 * Parse render_glb.cjs's pair diff metric (a single JSON line on stdout).
 * Returns null when no parseable metric is present — an older render, or a
 * crash — so the caller falls back to SHOWING the row: a metrics glitch
 * must never silently hide a real diff.
 *
 * @param {string} stdout render_glb.cjs --pair stdout
 * @return {{changedFraction:number,maxDelta:number}|null}
 */
function parseMetric(stdout) {
  const lines = String(stdout).trim().split('\n').filter(Boolean)
  for (let i = lines.length - 1; i >= 0; --i) {
    const line = lines[i].trim()
    if (!line.startsWith('{')) {
      continue
    }
    try {
      const parsed = JSON.parse(line)
      if (typeof parsed.changedFraction === 'number') {
        return parsed
      }
    } catch {
      // Not the metric line; keep scanning older output.
    }
  }
  return null
}

/** Model file → the CLI entry point (relative to a package root) for it. */
function cliFor(modelPath) {
  const ext = path.extname(modelPath).toLowerCase()
  if (ext === '.ifc') {
    return 'compiled/src/ifc/ifc_command_line_main.js'
  }
  return 'compiled/src/AP214E3_2010/ap214_command_line_main.js'
}

/**
 * Export a model to GLB with one engine. Runs the CLI in a scratch cwd
 * (the exporter writes output files into cwd) and resolves to ALL
 * uncompressed GLB chunk paths (large models export as several chunk files that only
 * form the whole model together — rendering just one silently drops the
 * rest), or an empty list if the export produced nothing.
 *
 * Asynchronous so the base and candidate exports of one model run side by
 * side: the export is most of a model's cost, and the two are independent.
 * Each is its own process with its own scratch dir; measured digest-pass
 * memory (~1.3 GB on the rc runner) leaves room for two.
 *
 * @return {Promise<{glbs: string[], diagnostic: string, seconds: number}>}
 */
function exportGlb(packageRoot, modelPath, scratchDir, timeoutMs) {
  fs.mkdirSync(scratchDir, { recursive: true })
  const cli = path.join(packageRoot, cliFor(modelPath))
  const started = Date.now()
  return new Promise((resolve) => {
    execFile(
        process.execPath,
        // --no-draco: -g now writes one Draco GLB (cli/cli_gltf_targets.ts), and
        // Draco is lossy, so rendering it would move every baseline. An
        // engine from before that change has no such flag, ignores it (yargs
        // is not strict) and writes its four outputs as it always did; the
        // filter below then picks its plain `<model>_test<N>.glb` chunks,
        // and the new engine's `<model>.glb` / `<model>_<N>.glb`. Both are
        // the same bytes for the same geometry.
        ['--experimental-specifier-resolution=node', cli, '-g', '--no-draco', modelPath],
        // maxBuffer well above the CLI's chatter: execFile kills a child that
        // overflows it, which would read as an export failure. SIGKILL, not
        // the default SIGTERM, for the same reason the batch runner uses it
        // (ifc_regression_batch_main.ts): a child wedged in wasm can ignore
        // SIGTERM, and execFile waits for the exit before calling back.
        { cwd: scratchDir, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024,
          killSignal: 'SIGKILL' },
        (err, stdout, stderr) => {
          // Fall through to the GLB scan on error: some models exit non-zero
          // after still writing usable geometry (per-element extraction errors).
          let diagnostic = ''
          if (err) {
            err.stderr = stderr
            diagnostic = childFailureDiagnostic(err,
                `exporter (${path.basename(String(modelPath))})`)
            if (err.killed) {
              diagnostic = `killed after ${Math.round(timeoutMs / 1000)}s export timeout` +
                  (diagnostic ? `; ${diagnostic}` : '')
            }
          }
          // Natural order, not lexical: `model_10.glb` after `model_2.glb`.
          // render_glb re-sorts the same way, so this is for the report's
          // own consistency; see compareChunkPaths.
          const glbs = sortChunkPaths(fs.readdirSync(scratchDir)
              .filter((f) => f.endsWith('.glb') && !f.includes('draco'))
              .map((f) => path.join(scratchDir, f)))
          resolve({ glbs, diagnostic, seconds: (Date.now() - started) / 1000 })
        },
    )
  })
}

/**
 * One meaningful line from a failed child's stderr — prefer the first
 * error-ish line over the last line, which for an uncaught exception is
 * just the "Node.js vX.Y.Z" crash footer. Also echoes the full child
 * stderr into our own stderr so the CI job log has the complete stack.
 */
let quietChildStderr = false

function childFailureDiagnostic(err, label) {
  const stderr = (err.stderr || '').toString().trim()
  if (stderr && !quietChildStderr) {
    process.stderr.write(`--- ${label} stderr ---\n${stderr}\n---\n`)
  } else if (stderr) {
    process.stderr.write(`--- ${label} failed; stderr withheld (--quiet-child-stderr) ---\n`)
  }
  const lines = stderr.split('\n').filter(Boolean)
  return lines.find((l) => /error|cannot|not found|bad option|unexpected/i.test(l)) ||
      lines.pop() || String(err.code || err.signal || '')
}

function slugify(name) {
  return name.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '_')
}

async function main() {
  const opts = parseArgs()
  quietChildStderr = opts.quietChildStderr
  // Each line is `<model path>` or `<model path>\tnew` — the workflow marks
  // models whose digest CSV is untracked (first appearance in the smoke
  // subset, no committed baseline). New models bypass the below-threshold
  // suppression: a first-time model must be eyeballed before its digest is
  // blessed, even when both engines render it identically.
  const models = fs.readFileSync(opts.models, 'utf8')
      .split('\n').map((l) => l.trim()).filter(Boolean)
      .map((line) => {
        const [file, marker] = line.split('\t')
        return { file, isNew: marker === 'new' }
      })
  fs.mkdirSync(opts.out, { recursive: true })

  const renderScript = path.join(__dirname, 'render_glb.cjs')
  const rows = []
  // Models whose shared-camera render differed below the threshold — shown
  // as a tally, not rows, so the comment carries only reviewable diffs.
  const unchanged = []
  const skipped = models.length > opts.max ? models.slice(opts.max) : []
  const selected = models.slice(0, opts.max)

  /**
   * Write report.md from the rows so far. Called after every model as well
   * as at the end, so a run that is killed part-way (rc-regression caps the
   * render step) still leaves the rows it finished, with a line saying how
   * far it got, instead of no report at all.
   *
   * @param {number|null} done models processed so far, or null when finished
   */
  const writeReport = (done) => {
    let report = `| model | ${opts.baseLabel} | ${opts.candLabel} | Δ pixels |\n` +
        '| --- | --- | --- | --- |\n'
    report += rows.join('\n') + '\n'
    if (unchanged.length > 0) {
      report += `\n_${unchanged.length} digest-changed model(s) rendered below the ` +
          `${(opts.diffThreshold * 100).toFixed(2)}% pixel-diff threshold ` +
          `(no visible change vs the base engine; not shown): ` +
          `${unchanged.join(', ')}_\n`
    }
    if (skipped.length > 0) {
      report += `\n_${skipped.length} more changed model(s) not rendered ` +
          `(cap ${opts.max}): ${skipped.map((m) => path.basename(m.file)).join(', ')}_\n`
    }
    if (done !== null) {
      report += `\n_Stopped after ${done} of ${selected.length} model(s); ` +
          `the rest were not rendered._\n`
    }
    fs.writeFileSync(path.join(opts.out, 'report.md'), report)
  }

  let processed = 0
  for (const { file: model, isNew } of selected) {
    writeReport(processed++)
    const name = path.basename(model)
    const nameCell = isNew ? `\`${name}\` _(new)_` : `\`${name}\``
    const slug = slugify(name)
    const work = fs.mkdtempSync(path.join(os.tmpdir(), `vdiff-${slug}-`))
    process.stderr.write(`visual-diff: ${name}\n`)

    const exportBase = () =>
      exportGlb(opts.base, model, path.join(work, 'base'), opts.exportTimeoutMs)
    const exportCand = () =>
      exportGlb(opts.cand, model, path.join(work, 'cand'), opts.exportTimeoutMs)
    let modelBytes = 0
    try {
      modelBytes = fs.statSync(model).size
    } catch {
      // Missing model: the exports below report it.
    }
    const [base, cand] = modelBytes > opts.serialOverBytes ?
      [await exportBase(), await exportCand()] :
      await Promise.all([exportBase(), exportCand()])
    // Timings in the job log, so the next look at where a render's time
    // went does not have to reconstruct them from line timestamps.
    process.stderr.write(`visual-diff: ${name} exports base ${base.seconds.toFixed(1)}s, ` +
        `cand ${cand.seconds.toFixed(1)}s\n`)
    // An export that failed or was killed can still have written its GLBs
    // first (conway#792: the base engine wrote BLSN_007's, then hung until
    // the timeout killed it). Its pair can then render below the threshold,
    // so the failure has to keep the row and ride in it, or the report reads
    // as a clean no-op. A side with no GLBs already says why in its own
    // cell, so the note carries only the failures that left GLBs behind.
    const exportNote = [
      base.glbs.length > 0 && base.diagnostic && `base: ${base.diagnostic}`,
      cand.glbs.length > 0 && cand.diagnostic && `candidate: ${cand.diagnostic}`,
    ].filter(Boolean).join('; ').replace(/\|/g, '\\|').slice(0, 200)
    const noteSuffix = exportNote ? `<br>_export: \`${exportNote}\`_` : ''

    if (base.glbs.length === 0 && cand.glbs.length === 0) {
      const why = (base.diagnostic || cand.diagnostic || '')
          .replace(/\|/g, '\\|').slice(0, 200)
      rows.push(`| ${nameCell} | _no geometry from both engines_` +
          `${why ? ` — \`${why}\`` : ''} | | — |`)
      fs.rmSync(work, { recursive: true, force: true })
      continue
    }

    /**
     * Render one side alone (auto-framed on itself). Returns the markdown
     * cell: an image on success, the failure reason otherwise.
     */
    const renderSingle = (side, sideName, suffix) => {
      if (side.glbs.length === 0) {
        const why = (side.diagnostic || '').replace(/\|/g, '\\|').slice(0, 200)
        return `_no geometry from ${sideName} engine_${why ? ` — \`${why}\`` : ''}`
      }
      try {
        execFileSync(process.execPath, [
          renderScript, JSON.stringify(side.glbs),
          path.join(opts.out, `${slug}-${suffix}.png`),
        ], { stdio: 'pipe', timeout: 5 * 60 * 1000 })
        return `![${suffix}](RAW_URL_BASE/${slug}-${suffix}.png)`
      } catch (err) {
        const why = childFailureDiagnostic(err, `render ${suffix} (${name})`)
            .replace(/\|/g, '\\|').slice(0, 200)
        return `_render failed_${why ? ` — \`${why}\`` : ''}`
      }
    }

    if (base.glbs.length > 0 && cand.glbs.length > 0) {
      try {
        const renderOut = execFileSync(process.execPath, [
          renderScript, '--pair',
          JSON.stringify(base.glbs), JSON.stringify(cand.glbs),
          path.join(opts.out, slug),
        ], { stdio: 'pipe', timeout: 5 * 60 * 1000 })

        const metric = parseMetric(renderOut.toString())
        // Suppress no-op rows: the render base is the published package, so
        // a digest-flagged model can render identically here (the change
        // already shipped). A missing/garbled metric (older render, crash)
        // falls back to SHOWING the row — never hide a real diff on a glitch.
        // New smoke models are never suppressed (see the models parse above).
        if (!isNew && !exportNote && metric &&
            metric.changedFraction < opts.diffThreshold) {
          fs.rmSync(path.join(opts.out, `${slug}-before.png`), { force: true })
          fs.rmSync(path.join(opts.out, `${slug}-after.png`), { force: true })
          unchanged.push(name)
        } else {
          const badge = metric ?
            `${(metric.changedFraction * 100).toFixed(2)}% (Δmax ${metric.maxDelta})` : 'n/a'
          rows.push(
              `| ${nameCell} ` +
              `| ![before](RAW_URL_BASE/${slug}-before.png) ` +
              `| ![after](RAW_URL_BASE/${slug}-after.png) ` +
              `| ${badge}${noteSuffix} |`)
        }
        fs.rmSync(work, { recursive: true, force: true })
        continue
      } catch (err) {
        // One side's GLB can be unloadable (seen in practice: conway's GLB
        // writer used to emit truncated JSON for partial-geometry models —
        // supercap*, nist_ftc_08). Fall through and render each side on its
        // own so the healthy build still gets a picture; the cameras are no
        // longer shared, so the pair loses scale comparability.
        childFailureDiagnostic(err, `pair render (${name})`)
      }
    }

    // Independently-framed fallback (pair render failed): the two cameras
    // are no longer shared, so the images aren't pixel-comparable and the
    // threshold doesn't apply — always shown.
    rows.push(
        `| ${nameCell} ` +
        `| ${renderSingle(base, 'base', 'before')} ` +
        `| ${renderSingle(cand, 'candidate', 'after')} | n/a${noteSuffix} |`)
    fs.rmSync(work, { recursive: true, force: true })
  }

  writeReport(null)
  process.stderr.write(
      `visual-diff: wrote ${rows.length} row(s), ` +
      `${unchanged.length} below threshold\n`)
}

// Run as a CLI, but stay require()-able so parseMetric can be unit-tested
// without executing main().
if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`visual-diff: ${err && err.stack ? err.stack : err}\n`)
    process.exit(1)
  })
}

module.exports = { parseMetric }
