import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, test } from '@jest/globals'
import { createRequire } from 'module'
import { spawnSync } from 'child_process'

/**
 * conway#836: `compiled/Dist` is the wasm copy `yarn bundle-examples` makes for
 * the esbuild bundles, and nothing else refreshes it. `yarn cli` once ran from
 * it, so a pull + `yarn setup` + `yarn wasm-prebuilt --force` left a stale
 * bundle running stale wasm under a green freshness check. These tests pin the
 * check that now covers it, against throwaway directories (no real Dist needed).
 */
const require_ = createRequire(import.meta.url)

const { inspectBundleDist, staleBundleFiles } =
  require_(path.resolve(process.cwd(), 'scripts/wasmProvenance.cjs')) as {
    inspectBundleDist: ( o: { sourceDir: string, bundleDir: string, examplesDir: string } ) =>
      { status: string, fatal: boolean, files: string[], remedy: string | null },
    staleBundleFiles: ( source: string, bundle: string ) => string[],
  }

let root = ''
let source = ''
let bundle = ''
let examples = ''

beforeEach( () => {
  root = fs.mkdtempSync( path.join( os.tmpdir(), 'bundle-dist-' ) )
  source = path.join( root, 'source' )
  bundle = path.join( root, 'bundle' )
  fs.mkdirSync( source )
  fs.mkdirSync( bundle )
  examples = path.join( root, 'examples' )
  fs.mkdirSync( examples )
  fs.writeFileSync( path.join( source, 'ConwayGeomWasmNodeMT.js' ), 'new' )
  fs.writeFileSync( path.join( source, 'ConwayGeomWasmNodeMT.wasm' ), 'new wasm' )
} )

afterEach( () => {
  fs.rmSync( root, { recursive: true, force: true } )
} )

describe( 'compiled/Dist freshness', () => {
  test( 'absent bundle Dist is not an error', () => {
    fs.rmSync( bundle, { recursive: true } )
    expect( inspectBundleDist( { sourceDir: source, bundleDir: bundle, examplesDir: examples } ) )
        .toMatchObject( { status: 'absent', fatal: false } )
  } )

  test( 'a bundle whose Dist is gone (interrupted bundle-examples) is fatal', () => {
    fs.rmSync( bundle, { recursive: true } )
    fs.writeFileSync( path.join( examples, 'cli-bundled.cjs' ), '' )
    const verdict = inspectBundleDist( { sourceDir: source, bundleDir: bundle, examplesDir: examples } )
    expect( verdict ).toMatchObject( { status: 'stale', fatal: true } )
    expect( verdict.remedy ).toContain( 'yarn bundle-examples' )
  } )

  test( 'a partial copy (interrupted cp) is stale: an empty Dist, and half a pair', () => {
    fs.writeFileSync( path.join( examples, 'cli-bundled.cjs' ), '' )
    expect( inspectBundleDist( { sourceDir: source, bundleDir: bundle, examplesDir: examples } ) )
        .toMatchObject( { status: 'stale', fatal: true,
          files: [ 'ConwayGeomWasmNodeMT.js', 'ConwayGeomWasmNodeMT.wasm' ] } )
    fs.writeFileSync( path.join( bundle, 'ConwayGeomWasmNodeMT.js' ), 'new' )
    expect( inspectBundleDist( { sourceDir: source, bundleDir: bundle, examplesDir: examples } ) )
        .toMatchObject( { status: 'stale', fatal: true, files: [ 'ConwayGeomWasmNodeMT.wasm' ] } )
  } )

  test( 'a NodeMT half missing from both source and copy is still stale', () => {
    fs.rmSync( path.join( source, 'ConwayGeomWasmNodeMT.wasm' ) )
    fs.writeFileSync( path.join( bundle, 'ConwayGeomWasmNodeMT.js' ), 'new' )
    fs.writeFileSync( path.join( examples, 'cli-bundled.cjs' ), '' )
    expect( inspectBundleDist( { sourceDir: source, bundleDir: bundle, examplesDir: examples } ) )
        .toMatchObject( { status: 'stale', fatal: true, files: [ 'ConwayGeomWasmNodeMT.wasm' ] } )
  } )

  test( 'an identical copy is ok', () => {
    fs.cpSync( source, bundle, { recursive: true } )
    expect( inspectBundleDist( { sourceDir: source, bundleDir: bundle, examplesDir: examples } ) )
        .toMatchObject( { status: 'ok', fatal: false, files: [] } )
  } )

  test( 'THE DEFECT: with a bundle present, a copy made before the source Dist changed is stale and fatal', () => {
    fs.writeFileSync( path.join( examples, 'cli-bundled.cjs' ), '' )
    fs.writeFileSync( path.join( bundle, 'ConwayGeomWasmNodeMT.js' ), 'new' )
    fs.writeFileSync( path.join( bundle, 'ConwayGeomWasmNodeMT.wasm' ), 'OLD wasm' )
    const verdict = inspectBundleDist( { sourceDir: source, bundleDir: bundle, examplesDir: examples } )
    expect( verdict ).toMatchObject( { status: 'stale', fatal: true, files: [ 'ConwayGeomWasmNodeMT.wasm' ] } )
    expect( verdict.remedy ).toContain( 'yarn bundle-examples' )
  } )

  test( 'the same mismatch with no bundle to run from is a warning, not an error', () => {
    fs.writeFileSync( path.join( bundle, 'ConwayGeomWasmNodeMT.js' ), 'old' )
    expect( inspectBundleDist( { sourceDir: source, bundleDir: bundle, examplesDir: examples } ) )
        .toMatchObject( { status: 'stale', fatal: false } )
  } )

  test( 'a file the source no longer has is stale', () => {
    fs.cpSync( source, bundle, { recursive: true } )
    fs.writeFileSync( path.join( bundle, 'Gone.js' ), 'x' )
    expect( staleBundleFiles( source, bundle ) ).toEqual( [ 'Gone.js' ] )
  } )

  test( 'a variant only the source has, and the provenance marker, are not stale', () => {
    fs.cpSync( source, bundle, { recursive: true } )
    fs.writeFileSync( path.join( source, 'ConwayGeomWasmWeb.js' ), 'later build' )
    fs.writeFileSync( path.join( bundle, '.wasm-provenance.json' ), '{}' )
    expect( staleBundleFiles( source, bundle ) ).toEqual( [] )
  } )
} )

describe( 'check-wasm-fresh script', () => {
  // CONWAY_BUNDLE_ROOT points the bundle check at a temp layout, so this never
  // touches the real compiled/Dist that ifc_direct_parse_schema_gates.test.ts
  // rewrites on every run, and a killed run strands nothing.
  const run = ( layout: string ) => spawnSync( 'node', [ 'scripts/check-wasm-fresh.cjs' ],
      { encoding: 'utf8', env: { ...process.env, CONWAY_BUNDLE_ROOT: layout } } )

  test( 'current matches baseline; stale with a bundle exits 1 naming compiled/Dist; with none only warns', () => {
    const src = path.join( root, 'dependencies', 'conway-geom', 'Dist' )
    const dist = path.join( root, 'compiled', 'Dist' )
    const exDir = path.join( root, 'compiled', 'examples' )
    fs.mkdirSync( src, { recursive: true } )
    fs.mkdirSync( exDir, { recursive: true } )
    fs.writeFileSync( path.join( src, 'ConwayGeomWasmNodeMT.js' ), 'new' )
    fs.writeFileSync( path.join( src, 'ConwayGeomWasmNodeMT.wasm' ), 'new wasm' )
    fs.cpSync( src, dist, { recursive: true } )
    fs.writeFileSync( path.join( exDir, 'cli-bundled.cjs' ), '' )

    // The wasm check of the real checkout is not this test's subject (other
    // suites in the same run touch it), so judge the bundle check against an
    // empty layout's baseline: exit codes are compared to it, and the
    // compiled/Dist verdict is read from the message.
    const emptyRoot = fs.mkdtempSync( path.join( root, 'empty-' ) )
    const baseline = run( emptyRoot )
    expect( baseline.stderr ).not.toContain( 'compiled/Dist' )

    const current = run( root )
    expect( current.stderr ).not.toContain( 'compiled/Dist differs' )
    expect( current.status ).toBe( baseline.status )

    fs.writeFileSync( path.join( dist, 'ConwayGeomWasmNodeMT.js' ), 'old' )
    const stale = run( root )
    expect( stale.stderr ).toContain( 'compiled/Dist differs' )
    expect( stale.status ).toBe( 1 )

    fs.rmSync( path.join( exDir, 'cli-bundled.cjs' ) )
    const noBundle = run( root )
    expect( noBundle.stderr ).toContain( 'WARNING: compiled/Dist differs' )
    expect( noBundle.status ).toBe( baseline.status )
  } )
} )
