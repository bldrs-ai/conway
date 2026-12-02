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
    inspectBundleDist: ( o: { sourceDir: string, bundleDir: string } ) =>
      { status: string, fatal: boolean, files: string[], remedy: string | null },
    staleBundleFiles: ( source: string, bundle: string ) => string[],
  }

let root = ''
let source = ''
let bundle = ''

beforeEach( () => {
  root = fs.mkdtempSync( path.join( os.tmpdir(), 'bundle-dist-' ) )
  source = path.join( root, 'source' )
  bundle = path.join( root, 'bundle' )
  fs.mkdirSync( source )
  fs.mkdirSync( bundle )
  fs.writeFileSync( path.join( source, 'ConwayGeomWasmNodeMT.js' ), 'new' )
  fs.writeFileSync( path.join( source, 'ConwayGeomWasmNodeMT.wasm' ), 'new wasm' )
} )

afterEach( () => {
  fs.rmSync( root, { recursive: true, force: true } )
} )

describe( 'compiled/Dist freshness', () => {
  test( 'absent bundle Dist is not an error', () => {
    fs.rmSync( bundle, { recursive: true } )
    expect( inspectBundleDist( { sourceDir: source, bundleDir: bundle } ) )
        .toMatchObject( { status: 'absent', fatal: false } )
  } )

  test( 'an identical copy is ok', () => {
    fs.cpSync( source, bundle, { recursive: true } )
    expect( inspectBundleDist( { sourceDir: source, bundleDir: bundle } ) )
        .toMatchObject( { status: 'ok', fatal: false, files: [] } )
  } )

  test( 'THE DEFECT: a copy made before the source Dist changed is stale and fatal', () => {
    fs.writeFileSync( path.join( bundle, 'ConwayGeomWasmNodeMT.js' ), 'new' )
    fs.writeFileSync( path.join( bundle, 'ConwayGeomWasmNodeMT.wasm' ), 'OLD wasm' )
    const verdict = inspectBundleDist( { sourceDir: source, bundleDir: bundle } )
    expect( verdict ).toMatchObject( { status: 'stale', fatal: true, files: [ 'ConwayGeomWasmNodeMT.wasm' ] } )
    expect( verdict.remedy ).toContain( 'yarn bundle-examples' )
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

describe( 'check-wasm-fresh on this checkout', () => {
  test( 'exits 1 naming compiled/Dist when it differs from the source Dist, 0 otherwise', () => {
    const bundleDir = path.resolve( process.cwd(), 'compiled', 'Dist' )
    const sourceDir = path.resolve( process.cwd(), 'dependencies', 'conway-geom', 'Dist' )

    if ( !fs.existsSync( sourceDir ) ) {
      return
    }

    // A real compiled/Dist is some developer's state: park it and put it back.
    const parked = `${bundleDir}.parked-by-test`
    const hadReal = fs.existsSync( bundleDir )

    if ( hadReal ) {
      fs.renameSync( bundleDir, parked )
    }

    try {
      fs.cpSync( sourceDir, bundleDir, { recursive: true } )
      const run = () => spawnSync( 'node', [ 'scripts/check-wasm-fresh.cjs' ], { encoding: 'utf8' } )
      const current = run()
      expect( current.stdout + current.stderr ).not.toContain( 'compiled/Dist differs' )

      const victim = fs.readdirSync( bundleDir ).find( ( f ) => f.endsWith( '.js' ) )!
      fs.appendFileSync( path.join( bundleDir, victim ), '\n// stale\n' )
      const stale = run()
      expect( stale.stderr ).toContain( 'compiled/Dist differs' )
      expect( stale.status ).toBe( 1 )
    } finally {
      fs.rmSync( bundleDir, { recursive: true, force: true } )

      if ( hadReal ) {
        fs.renameSync( parked, bundleDir )
      }
    }
  } )
} )
