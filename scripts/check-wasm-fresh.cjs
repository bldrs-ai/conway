#!/usr/bin/env node
/**
 * Report whether the geometry WASM matches the conway-geom source this
 * checkout has. See scripts/wasmProvenance.cjs for the scope, and for what
 * this deliberately does not cover.
 *
 * Exit 1 ONLY when the marker names a different submodule SHA. Every other
 * condition — a dirty tree, an unstamped or unresolved bundle, a stale
 * sibling — prints and exits 0. That asymmetry is the point: four review
 * rounds on conway#717 showed the broader checks rejecting correctly rebuilt
 * trees, and a gate that is wrong about correct work is one people route
 * around.
 *
 * A stale `compiled/Dist` (the copy `yarn bundle-examples` makes, which the
 * bundled tools load) is also fatal when a `compiled/examples/*-bundled.cjs`
 * exists to run from it, a warning otherwise; it is not checked when absent.
 *
 * `--warn-only` never exits non-zero, for call sites that want the notice
 * without the block. `yarn precommit` uses it.
 */
const {inspect, inspectBundleDist} = require('./wasmProvenance.cjs')

const WARN_ONLY = process.argv.includes('--warn-only')
const {status, fatal, message, remedy, warnings} = inspect()

for (const warning of warnings) {
  console.warn(`[wasm-fresh] note: ${warning}`)
}

// compiled/Dist, the copy the esbuild bundles load (conway#836). Checked when
// it or a bundle exists; stale (or missing under a bundle) is fatal when a bundle
// exists to run from it. Reported before the main verdict so neither hides the other.
const bundle = inspectBundleDist()
let bundleBlocks = false

if (bundle.status === 'stale') {
  bundleBlocks = bundle.fatal && !WARN_ONLY
  console.error(`[wasm-fresh] ${bundleBlocks ? 'ERROR' : 'WARNING'}: ${bundle.message}`)
  console.error(`[wasm-fresh] fix: ${bundle.remedy}`)
}

if (status === 'ok') {
  console.log(`[wasm-fresh] ${message}`)
  process.exit(bundleBlocks ? 1 : 0)
}

const blocking = fatal && !WARN_ONLY

console.error(`[wasm-fresh] ${blocking ? 'ERROR' : 'WARNING'}: ${message}`)

if (remedy !== null) {
  console.error(`[wasm-fresh] fix: ${remedy}`)
}

process.exit(blocking || bundleBlocks ? 1 : 0)
