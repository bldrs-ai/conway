#!/usr/bin/env node
/**
 * Differential conformance against web-ifc (roadmap `ifc-t105`).
 *
 * Runs Conway (through its web-ifc compat API, `compiled/src/compat/web-ifc`)
 * and a real web-ifc over the same IFC files, through the same calls
 * (`OpenModel`, `StreamAllMeshes`, `GetGeometry`, `GetVertexArray`,
 * `GetIndexArray`), and reports per file:
 *
 * - `meshes`: FlatMeshes streamed (one per product with geometry);
 * - `tris`: triangles over every placed geometry;
 * - `extent`: the placed bounding box's three side lengths, sorted, in the
 *   engine's own output units;
 * - `open`: placed geometries with a boundary edge after welding positions
 *   (a quick watertightness signal, not a topology proof).
 *
 * Each engine runs in its own child process per file, so a crash or a hang
 * in one costs one row and not the run.
 *
 * Verdicts. `extent` decides: the two boxes must agree within 3% of the largest side
 * after one global scale (a power of ten, for the two APIs' unit handling).
 * The sorted sides are compared, so up-axis differences don't count.
 * Triangle counts are reported but not judged: the two engines tessellate
 * curves differently on purpose.
 *
 *   ok          both produced geometry; extents agree
 *   extent      both produced geometry; extents disagree
 *   conway-none web-ifc produced geometry, Conway none (or failed to open)
 *   webifc-none the reverse
 *   both-none   neither produced geometry
 *
 * Usage:
 *   node scripts/conformance/web_ifc_compare.mjs --webifc <dir> \
 *     [--out <report.md>] [--csv <rows.csv>] <file-or-dir>...
 *
 * `--webifc` is a directory holding `node_modules/web-ifc` (any version;
 * the report records it). Not a dependency of this repo: Conway's
 * devDependency is pinned to 0.0.35 for the constants parity test, and the
 * comparison wants a current web-ifc. Install one aside, e.g.
 *   npm i --prefix /tmp/webifc web-ifc@0.0.81
 *
 * Build Conway first (`yarn setup` / `yarn build-incremental`).
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const TIMEOUT_MS = 300_000
// 3% of the largest side. Two engines that tessellate a circle at different
// phases disagree by up to 1 - cos(pi / n) of the diameter (2% at 12
// segments): Conway's cylinder spans the exact 4 and web-ifc's 3.92. A real
// fault is larger: the coarse circle profile is off by 8%.
const EXTENT_TOLERANCE = 0.03

// ---------------------------------------------------------------- measure

/**
 * Weld positions on a grid relative to the geometry's own size and count
 * the placed geometry as open if any undirected edge is used once.
 */
function isOpen(vertices, indices, stride) {
  if (indices.length === 0) return false
  let min = Infinity, max = -Infinity
  for (let i = 0; i < vertices.length; i += stride) {
    for (let k = 0; k < 3; ++k) {
      const v = vertices[i + k]
      if (v < min) min = v
      if (v > max) max = v
    }
  }
  const quantum = Math.max(max - min, 1e-9) * 1e-6
  const ids = new Map()
  const weld = new Int32Array(vertices.length / stride)
  for (let i = 0; i < weld.length; ++i) {
    const key = `${Math.round(vertices[i * stride] / quantum)},` +
      `${Math.round(vertices[i * stride + 1] / quantum)},` +
      `${Math.round(vertices[i * stride + 2] / quantum)}`
    let id = ids.get(key)
    if (id === undefined) {
      id = ids.size
      ids.set(key, id)
    }
    weld[i] = id
  }
  const edges = new Map()
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = weld[indices[t]], b = weld[indices[t + 1]], c = weld[indices[t + 2]]
    if (a === b || b === c || a === c) continue
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const key = p < q ? `${p},${q}` : `${q},${p}`
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  }
  for (const n of edges.values()) {
    if (n === 1) return true
  }
  return false
}

async function measure(engine, webifcDir, file) {
  let api
  if (engine === 'conway') {
    const mod = await import(pathToFileURL(
        path.join(ROOT, 'compiled/src/compat/web-ifc/index.js')).href)
    api = new mod.IfcAPI()
  } else {
    const require = createRequire(path.join(path.resolve(webifcDir), 'x.js'))
    const mod = require('web-ifc')
    api = new mod.IfcAPI()
  }
  await api.Init()
  const data = new Uint8Array(fs.readFileSync(file))
  const modelID = api.OpenModel(data, { COORDINATE_TO_ORIGIN: false })
  const row = { meshes: 0, placed: 0, tris: 0, open: 0, min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity] }
  if (modelID < 0) {
    row.error = 'open refused'
    return row
  }
  api.StreamAllMeshes(modelID, (mesh) => {
    ++row.meshes
    const n = mesh.geometries.size()
    for (let g = 0; g < n; ++g) {
      const placed = mesh.geometries.get(g)
      const geometry = api.GetGeometry(modelID, placed.geometryExpressID)
      const vertices = api.GetVertexArray(
          geometry.GetVertexData(), geometry.GetVertexDataSize())
      const indices = api.GetIndexArray(
          geometry.GetIndexData(), geometry.GetIndexDataSize())
      ++row.placed
      row.tris += indices.length / 3
      if (indices.length === 0) continue
      const m = placed.flatTransformation
      for (let i = 0; i < vertices.length; i += 6) {
        const x = vertices[i], y = vertices[i + 1], z = vertices[i + 2]
        const p = [
          m[0] * x + m[4] * y + m[8] * z + m[12],
          m[1] * x + m[5] * y + m[9] * z + m[13],
          m[2] * x + m[6] * y + m[10] * z + m[14],
        ]
        for (let k = 0; k < 3; ++k) {
          if (p[k] < row.min[k]) row.min[k] = p[k]
          if (p[k] > row.max[k]) row.max[k] = p[k]
        }
      }
      if (isOpen(vertices, indices, 6)) ++row.open
      geometry.delete?.()
    }
  })
  try {
    api.CloseModel(modelID)
  } catch { /* closing is not measured */ }
  return row
}

// ---------------------------------------------------------------- compare

function extentOf(row) {
  if (!row || row.error || row.tris === 0 || !Number.isFinite(row.min[0])) return null
  return row.max.map((v, k) => v - row.min[k]).sort((a, b) => a - b)
}

/** Verdict and the scale used, for two measured rows. */
export function verdict(conway, webifc) {
  const c = extentOf(conway)
  const w = extentOf(webifc)
  if (!c && !w) return { verdict: 'both-none' }
  if (!c) return { verdict: 'conway-none' }
  if (!w) return { verdict: 'webifc-none' }
  const big = Math.max(...c)
  const scale = big > 0 ? 10 ** Math.round(Math.log10(Math.max(...w) / big)) : 1
  const agree = c.every((side, k) => {
    const a = side * scale
    const b = w[k]
    const tol = EXTENT_TOLERANCE * Math.max(w[2], 1e-9)
    return Math.abs(a - b) <= tol
  })
  return { verdict: agree ? 'ok' : 'extent', scale }
}

// ------------------------------------------------------------------ driver

function listFiles(args) {
  const out = []
  for (const a of args) {
    const st = fs.statSync(a)
    if (st.isDirectory()) {
      for (const e of fs.readdirSync(a, { recursive: true })) {
        if (/\.ifc$/i.test(e)) out.push(path.join(a, e))
      }
    } else {
      out.push(a)
    }
  }
  return out.sort()
}

function runChild(engine, webifcDir, file) {
  const r = spawnSync(process.execPath, [
    '--experimental-specifier-resolution=node', fileURLToPath(import.meta.url),
    '--child', engine, '--webifc', webifcDir, file,
  ], { encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: 64 << 20 })
  const last = (r.stdout ?? '').trim().split('\n').pop()
  try {
    return JSON.parse(last)
  } catch {
    return { error: r.error ? 'timeout' : `exit ${r.status}`, tris: 0, meshes: 0, open: 0 }
  }
}

function fmtExtent(row, scale = 1) {
  const e = extentOf(row)
  return e ? e.map((v) => +(v * scale).toPrecision(4)).join(' x ') : '-'
}

function versionOf(webifcDir) {
  const p = path.join(webifcDir, 'node_modules/web-ifc/package.json')
  const conway = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version
  return { webifc: JSON.parse(fs.readFileSync(p, 'utf8')).version, conway }
}

async function main(argv) {
  const opts = { files: [] }
  for (let i = 0; i < argv.length; ++i) {
    const a = argv[i]
    if (a === '--child') opts.child = argv[++i]
    else if (a === '--webifc') opts.webifc = argv[++i]
    else if (a === '--out') opts.out = argv[++i]
    else if (a === '--csv') opts.csv = argv[++i]
    else if (a === '--base') opts.base = argv[++i]
    else opts.files.push(a)
  }
  if (!opts.webifc) throw new Error('--webifc <dir> is required')

  if (opts.child) {
    // Engine logs go to stdout too, so the row is the LAST line.
    const row = await measure(opts.child, opts.webifc, opts.files[0])
    process.stdout.write(`\n${JSON.stringify(row)}\n`)
    process.exit(0)
  }

  const files = listFiles(opts.files)
  const base = opts.base ?? (opts.files.length === 1 ? opts.files[0] : process.cwd())
  const rows = []
  for (const file of files) {
    const conway = runChild('conway', opts.webifc, file)
    const webifc = runChild('webifc', opts.webifc, file)
    const v = verdict(conway, webifc)
    const name = path.relative(base, file)
    rows.push({ name, conway, webifc, ...v })
    process.stderr.write(`${v.verdict.padEnd(12)} ${name}\n`)
  }

  const versions = versionOf(opts.webifc)
  const counts = {}
  for (const r of rows) counts[r.verdict] = (counts[r.verdict] ?? 0) + 1
  const lines = [
    `# Conway vs web-ifc`,
    '',
    `Run ${new Date().toISOString().slice(0, 10)}: Conway ${versions.conway} ` +
      `(this checkout's build), web-ifc ${versions.webifc}, ${rows.length} files.`,
    '',
    Object.entries(counts).map(([k, n]) => `${k}: ${n}`).join(', '),
    '',
    '| file | verdict | meshes C / W | tris C / W | open C / W | extent Conway (scaled) | extent web-ifc |',
    '|---|---|---|---|---|---|---|',
  ]
  for (const r of rows) {
    const err = (row) => row.error ? ` (${row.error})` : ''
    lines.push(`| \`${r.name}\` | ${r.verdict} | ${r.conway.meshes} / ${r.webifc.meshes} | ` +
      `${r.conway.tris} / ${r.webifc.tris} | ${r.conway.open} / ${r.webifc.open} | ` +
      `${fmtExtent(r.conway, r.scale ?? 1)}${err(r.conway)} | ${fmtExtent(r.webifc)}${err(r.webifc)} |`)
  }
  const md = lines.join('\n') + '\n'
  if (opts.out) fs.writeFileSync(opts.out, md)
  else process.stdout.write(md)
  if (opts.csv) {
    const csv = ['file,verdict,conway_meshes,webifc_meshes,conway_tris,webifc_tris,conway_open,webifc_open']
    for (const r of rows) {
      csv.push([JSON.stringify(r.name), r.verdict, r.conway.meshes, r.webifc.meshes,
        r.conway.tris, r.webifc.tris, r.conway.open, r.webifc.open].join(','))
    }
    fs.writeFileSync(opts.csv, csv.join('\n') + '\n')
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
