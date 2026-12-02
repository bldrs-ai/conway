#!/usr/bin/env node
// conway side of the conway vs web-ifc bake-off (see README.md).
//
//   node conway_runner.mjs <conway-root> <model.ifc>
//
// The same work as `ifc_command_line_main.js -g -n <model>` (open plus full
// geometry, no export), driven through the same compiled modules, but timed
// at the bake-off's phase boundaries rather than the CLI's, so both engines
// are measured over identical intervals:
//
//   readMs      fs.readFileSync of the model
//   parseMs     header parse + data parse (the CLI's `Parse Time` covers the
//               data parse only, and its `Total Time` also includes the read,
//               yargs and statistics bookkeeping)
//   geometryMs  extractIFCGeometryData over every product
//   totalMs     readMs + parseMs + geometryMs
//
// Wasm initialisation is outside all three, as it is in webifc_runner.mjs.
// Mirrors the CLI's geometryExtraction(): CSG depth limit 20, and
// releaseCanonicalTopology on, since -g -n reads only the reified stream.
//
// Prints exactly one JSON line on stdout, last, with numbers only. It never
// prints the model's path, header, project name or any entity ID: the
// driver runs private models and conway is a public repo.

import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'

const [, , conwayRoot, modelPath] = process.argv
if (!conwayRoot || !modelPath) {
  console.error('usage: node conway_runner.mjs <conway-root> <model.ifc>')
  process.exit(2)
}

// The conway arm is NodeMT by definition (README, "Builds"). initialize()
// picks the single-threaded Node build when FORCE_SINGLE_THREAD=true, which a
// shell set up for Jest may export (AGENTS.md), so drop it here and check
// the build initialize() actually chose below.
delete process.env.FORCE_SINGLE_THREAD

const compiled = (rel) => pathToFileURL(path.join(conwayRoot, 'compiled', rel)).href
// Kept as a namespace: wasmType is a live binding set during initialize(),
// so destructuring it here would freeze the empty string.
const conwayGeom = await import(compiled('dependencies/conway-geom/index.js'))
const { ConwayGeometry } = conwayGeom
const { default: IfcStepParser } = await import(compiled('src/ifc/ifc_step_parser.js'))
const { default: ParsingBuffer } = await import(compiled('src/parsing/parsing_buffer.js'))
const { ParseResult } = await import(compiled('src/step/parsing/step_parser.js'))
const { IfcGeometryExtraction } = await import(compiled('src/ifc/ifc_geometry_extraction.js'))
const { ExtractResult } = await import(compiled('src/core/shared_constants.js'))
const { wasmHeapByteLength } = await import(compiled('src/core/wasm_heap.js'))
const { default: Logger, LogLevel } = await import(compiled('src/logging/logger.js'))
const { default: Environment } = await import(compiled('src/utilities/environment.js'))

const MB = 1024 * 1024
const MAX_CSG_DEPTH = 20 // the CLI's default (-d)

// Errors only, on stderr; the driver discards stderr's text either way.
Logger.setSink((_level, message) => process.stderr.write(`${message}\n`))
Logger.setLogLevel(LogLevel.ERROR)

const conwaywasm = new ConwayGeometry()
if (!(await conwaywasm.initialize())) {
  console.log(JSON.stringify({ ok: false, error: 'wasm init failed' }))
  process.exit(1)
}
if (conwayGeom.wasmType !== 'NodeMT') {
  console.log(JSON.stringify({ ok: false, engine: 'conway',
    error: `expected the NodeMT build, got ${conwayGeom.wasmType || 'none'}` }))
  process.exit(1)
}
Environment.checkEnvironment()
Logger.initializeWasmCallbacks()
Logger.createStatistics(0)

const fail = (error, extra = {}) => {
  console.log(JSON.stringify({ ok: false, engine: 'conway', error, ...extra }))
  process.exit(1)
}

const readStart = performance.now()
const buffer = fs.readFileSync(modelPath)
const readMs = performance.now() - readStart

const parser = IfcStepParser.Instance
const parseStart = performance.now()
const input = new ParsingBuffer(buffer)
const [header, headerResult] = parser.parseHeader(input)
if (headerResult !== ParseResult.COMPLETE && headerResult !== ParseResult.INCOMPLETE) {
  fail('header parse failed')
}
const [dataResult, model] = parser.parseDataToModelForHeader(header, input)
const parseMs = performance.now() - parseStart
if (model === undefined) {
  fail('data parse failed', { parseResult: dataResult })
}
model.nullOnErrors = true // the CLI's default (no -s)

const extraction = new IfcGeometryExtraction(conwaywasm, model, true, MAX_CSG_DEPTH)
extraction.releaseCanonicalTopology = true
const geomStart = performance.now()
const [extractResult] = extraction.extractIFCGeometryData()
const geometryMs = performance.now() - geomStart
// Read before model.invalidate() below, which tears down what it counts.
const releasedTopologyViolations = extraction.releasedTopologyViolations

const geometryMB = model.geometry.calculateGeometrySize() / MB
const wasmHeapMB = conwaywasm.wasmModule ? wasmHeapByteLength(conwaywasm.wasmModule) / MB : null
const mem = process.memoryUsage()
model.invalidate(true)

if (extractResult !== ExtractResult.COMPLETE) {
  fail('geometry extraction incomplete', { readMs, parseMs, geometryMs })
}
// releaseCanonicalTopology's contract (ifc_geometry_extraction.ts): the walk
// catches per item, so a read of released topology can still end COMPLETE
// with geometry missing. The CLI fails such a run (exit code
// RELEASED_TOPOLOGY_EXIT_CODE); so does this, or the scene it times is
// incomplete and its time and memory are understated.
if (releasedTopologyViolations !== 0) {
  fail('released canonical topology was read (conway#818)',
    { releasedTopologyViolations, readMs, parseMs, geometryMs })
}

const round = (x) => Math.round(x)
console.log(JSON.stringify({
  ok: true,
  engine: 'conway',
  // The build the CLI's statistics line names, e.g. NodeMT.
  wasmBuild: conwayGeom.wasmType,
  readMs: round(readMs),
  parseMs: round(parseMs),
  geometryMs: round(geometryMs),
  totalMs: round(readMs + parseMs + geometryMs),
  geometryMB: +geometryMB.toFixed(1),
  wasmHeapHighWaterMB: wasmHeapMB === null ? null : +wasmHeapMB.toFixed(1),
  jsHeapUsedMB: +(mem.heapUsed / MB).toFixed(1),
  externalMB: +(mem.external / MB).toFixed(1),
  selfPeakRssMB: +(process.resourceUsage().maxRSS / 1024).toFixed(1),
}))
