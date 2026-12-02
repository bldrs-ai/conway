#!/usr/bin/env node
// web-ifc side of the conway vs web-ifc bake-off (see README.md).
//
//   node webifc_runner.mjs <model.ifc> [st|mt]
//
// Opens the model with web-ifc, then streams every mesh the way a viewer
// does: for each placed geometry, GetGeometry, then copy its vertex and
// index buffers out of the wasm heap (GetVertexArray / GetIndexArray both
// slice, i.e. copy, as a viewer's BufferGeometry upload would) and free the
// geometry. Read, parse (OpenModel: header and data) and geometry are timed
// in-process, at the same boundaries as conway_runner.mjs; wasm Init is
// outside all three.
//
// Prints exactly one JSON line on stdout, last, with numbers only. It never
// prints the model's path, header or any entity ID: the driver runs private
// models and conway is a public repo.
//
// Threading: web-ifc 0.0.81 picks its multi-threaded build only when
// `self.crossOriginIsolated` is true (a browser with COOP/COEP). Under Node
// `self` is undefined, so `mt` still loads the single-threaded Node build;
// the mode is accepted for symmetry and echoed in the result as requested,
// alongside `wasmBuild`, which says what actually ran.

import fs from 'node:fs'
import { performance } from 'node:perf_hooks'
import * as WebIFC from 'web-ifc'

const [, , modelPath, mode = 'st'] = process.argv
if (!modelPath || !['st', 'mt'].includes(mode)) {
  console.error('usage: node webifc_runner.mjs <model.ifc> [st|mt]')
  process.exit(2)
}

const MB = 1024 * 1024

const api = new WebIFC.IfcAPI()
await api.Init(undefined, mode === 'st')
// See the threading note above: this is the only build Node can load here.
const wasmBuild = typeof self !== 'undefined' && self.crossOriginIsolated ? 'mt' : 'node-st'

// A Buffer IS a Uint8Array: pass it straight to OpenModel. Wrapping it in
// `new Uint8Array(buffer)` copies the whole file, an allocation conway does
// not make, and it lands in peak RSS (codex review of conway#841, P1).
const readStart = performance.now()
const data = fs.readFileSync(modelPath)
const readMs = performance.now() - readStart

const parseStart = performance.now()
const modelID = api.OpenModel(data)
const parseMs = performance.now() - parseStart
if (modelID < 0) {
  console.log(JSON.stringify({ ok: false, error: 'OpenModel failed', readMs, parseMs }))
  process.exit(1)
}

let meshes = 0
let placed = 0
let vertices = 0
let triangles = 0
let vertexBytes = 0
let indexBytes = 0
// The copied arrays stay reachable until the RSS read at the end, as a
// viewer's BufferGeometry would keep them; conway's runner likewise keeps its
// whole scene until then. One copy per geometryExpressID, since conway also
// holds each geometry once however many times it is placed (and a viewer
// would share it the same way); the other placements are still copied, and
// timed, then dropped.
const retained = new Map()
let retainedBytes = 0

const geomStart = performance.now()
api.StreamAllMeshes(modelID, (mesh) => {
  meshes++
  const pgs = mesh.geometries
  const n = pgs.size()
  for (let i = 0; i < n; i++) {
    const pg = pgs.get(i)
    const geom = api.GetGeometry(modelID, pg.geometryExpressID)
    const verts = api.GetVertexArray(geom.GetVertexData(), geom.GetVertexDataSize())
    const idx = api.GetIndexArray(geom.GetIndexData(), geom.GetIndexDataSize())
    placed++
    // Interleaved position + normal, 6 floats per vertex.
    vertices += verts.length / 6
    triangles += idx.length / 3
    vertexBytes += verts.byteLength
    indexBytes += idx.byteLength
    if (!retained.has(pg.geometryExpressID)) {
      retained.set(pg.geometryExpressID, [verts, idx])
      retainedBytes += verts.byteLength + idx.byteLength
    }
    geom.delete()
  }
})
const geometryMs = performance.now() - geomStart

const heapMB = api.wasmModule?.HEAPU8 ? api.wasmModule.HEAPU8.byteLength / MB : null
api.CloseModel(modelID)

const round = (x) => Math.round(x)
console.log(JSON.stringify({
  ok: true,
  engine: 'web-ifc',
  version: api.GetVersion ? api.GetVersion() : null,
  mode,
  wasmBuild,
  readMs: round(readMs),
  parseMs: round(parseMs),
  geometryMs: round(geometryMs),
  // Same boundaries as conway_runner.mjs: read + parse + geometry.
  totalMs: round(readMs + parseMs + geometryMs),
  meshes,
  placedGeometries: placed,
  vertices,
  triangles,
  copiedMB: +((vertexBytes + indexBytes) / MB).toFixed(1),
  retainedMB: +(retainedBytes / MB).toFixed(1),
  retainedGeometries: retained.size,
  wasmHeapMB: heapMB === null ? null : +heapMB.toFixed(1),
  selfPeakRssMB: +(process.resourceUsage().maxRSS / 1024).toFixed(1),
}))
