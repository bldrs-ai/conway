import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { describe, expect, test } from '@jest/globals'

/**
 * Subprocess tests for the exit status of the two exporter CLIs,
 * `ifc_command_line_main.ts` and `ap214_command_line_main.ts`.
 *
 * scripts/visual_diff_report.cjs runs these to export a model's GLBs, and
 * reads a non-zero exit as "this export failed" even when it left GLBs
 * behind (#795). On main before this change both CLIs exited 0 when they
 * couldn't read their input (a bare `exit()` uses `process.exitCode`, which
 * defaults to 0), and the STEP CLI's top-level catch didn't set an exit
 * code at all, where the IFC CLI's has since #713. These spawn the real
 * compiled entry points, the way the script does.
 *
 * Verified as discriminating: against main's build the unreadable-input
 * and failed-write cases below exit 0 for both CLIs. Each CLI also exports
 * a small fixture here and must exit 0 and write its GLB, so a CLI that
 * fails everything can't pass.
 *
 * Not covered: a failed engine initialize, a parse or extraction failure,
 * an unsuccessful GLB/GLTF generation and a buffer/URI count mismatch. No
 * input reaches them, and the owner chose not to add test-only fault
 * injection to the shipped CLIs (#796); they set the exit code the same way.
 */

const REPO_ROOT = process.cwd()
const SUBPROCESS_TIMEOUT_MS = 60000

const CLIS = [
  {
    name: 'IFC CLI',
    entry: path.resolve(REPO_ROOT, 'compiled/src/ifc/ifc_command_line_main.js'),
    fixture: path.resolve(REPO_ROOT, 'data/index.ifc'),
  },
  {
    name: 'STEP CLI',
    entry: path.resolve(REPO_ROOT, 'compiled/src/AP214E3_2010/ap214_command_line_main.js'),
    fixture: path.resolve(REPO_ROOT, 'data/ap214-two-root-parts.step'),
  },
]

for (const { entry } of CLIS) {
  if (!fs.existsSync(entry)) {
    // Loud, not a skip: Jest runs compiled/, so a missing entry point means
    // `yarn build-incremental` didn't run, and every case would misreport.
    throw new Error(`${entry} is missing; run \`yarn build-incremental\` first.`)
  }
}

/**
 * The first GLB a CLI writes for an input: `<name>.glb` next to it
 * (cli/cli_gltf_targets.ts; a second chunk would be `<name>_1.glb`). The
 * good-export case checks the name, so a change to it fails there rather
 * than silently missing the failed-write case.
 *
 * @param input Path of the model being exported.
 * @return {string} Path of the GLB the CLI writes for chunk 0.
 */
function firstGlbFor(input: string): string {
  return path.join(path.dirname(input),
      `${path.basename(input, path.extname(input))}.glb`)
}

/**
 * Whether a GLB's JSON chunk requires Draco.
 *
 * @param glbPath The GLB.
 * @return {boolean} True when KHR_draco_mesh_compression is required.
 */
function isDracoGlb(glbPath: string): boolean {
  const bytes = fs.readFileSync(glbPath)
  // eslint-disable-next-line no-magic-numbers -- GLB header 12 bytes, then the JSON chunk's length and type.
  const jsonLength = bytes.readUInt32LE(12)
  // eslint-disable-next-line no-magic-numbers
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'))

  return (json.extensionsRequired ?? []).includes('KHR_draco_mesh_compression')
}

/**
 * Run a CLI to completion and return its exit code. A signal (the timeout)
 * throws instead, since that's a failure of the test, not an exit status.
 *
 * @param entry Compiled CLI entry point.
 * @param args CLI arguments.
 * @param cwd Working directory for the child.
 * @return {number} The child's exit code.
 */
function exitCodeOf(entry: string, args: string[], cwd: string): number {
  try {
    execFileSync('node', ['--experimental-specifier-resolution=node', entry, ...args], {
      cwd,
      timeout: SUBPROCESS_TIMEOUT_MS,
      stdio: 'pipe',
    })
    return 0
  } catch (err) {
    const status = (err as { status?: number | null }).status

    if (status === undefined || status === null) {
      throw new Error(`${entry} did not exit normally: ${(err as Error).message}`)
    }

    return status
  }
}

describe('exporter CLIs report failure in their exit status', () => {
  for (const { name, entry, fixture } of CLIS) {
    test(`${name}: an unreadable input exits non-zero`, () => {
      const missing = path.join(os.tmpdir(), 'conway-exit-status-missing', 'absent.model')

      expect(exitCodeOf(entry, ['-g', missing], REPO_ROOT)).not.toBe(0)
    }, SUBPROCESS_TIMEOUT_MS)

    test(`${name}: a good export exits 0 and writes a GLB`, () => {
      // The CLIs write their GLBs next to the input, so export a copy in a
      // scratch directory rather than the fixture in data/.
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'conway-exit-status-'))

      try {
        const copy = path.join(scratch, path.basename(fixture))
        fs.copyFileSync(fixture, copy)

        expect(exitCodeOf(entry, ['-g', copy], scratch)).toBe(0)
        expect(fs.statSync(firstGlbFor(copy)).isFile()).toBe(true)

        // One output, Draco-compressed by default: nothing but the copy and
        // its GLB in the directory.
        expect(fs.readdirSync(scratch).sort())
            .toEqual([path.basename(copy), path.basename(firstGlbFor(copy))].sort())
        expect(isDracoGlb(firstGlbFor(copy))).toBe(true)
      } finally {
        fs.rmSync(scratch, { recursive: true, force: true })
      }
    }, SUBPROCESS_TIMEOUT_MS)

    test(`${name}: --no-draco writes the same name uncompressed, --gltf adds glTF`, () => {
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'conway-exit-status-'))

      try {
        const copy = path.join(scratch, path.basename(fixture))
        const stem = path.basename(fixture, path.extname(fixture))

        fs.copyFileSync(fixture, copy)

        expect(exitCodeOf(entry, ['-g', '--no-draco', '--gltf', copy], scratch)).toBe(0)
        expect(fs.readdirSync(scratch).sort()).toEqual(
            [path.basename(copy), `${stem}.bin`, `${stem}.glb`, `${stem}.gltf`].sort())
        expect(isDracoGlb(firstGlbFor(copy))).toBe(false)
      } finally {
        fs.rmSync(scratch, { recursive: true, force: true })
      }
    }, SUBPROCESS_TIMEOUT_MS)

    test(`${name}: a removed flag (--glb-draco) exits non-zero and writes nothing`, () => {
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'conway-exit-status-'))

      try {
        const copy = path.join(scratch, path.basename(fixture))
        fs.copyFileSync(fixture, copy)

        // Flag before the path: undeclared, yargs would take the path as
        // the flag's value and fail on the missing positional instead.
        let stderr = ''

        try {
          execFileSync('node',
              ['--experimental-specifier-resolution=node', entry, '-g', '--glb-draco', copy],
              { cwd: scratch, timeout: SUBPROCESS_TIMEOUT_MS, stdio: 'pipe' })
        } catch (err) {
          expect((err as { status?: number }).status).toBe(1)
          stderr = `${(err as { stderr?: Buffer }).stderr ?? ''}${(err as { stdout?: Buffer }).stdout ?? ''}`
        }

        expect(stderr).toMatch(/--glb-draco was removed/)
        expect(fs.readdirSync(scratch)).toEqual([path.basename(copy)])
      } finally {
        fs.rmSync(scratch, { recursive: true, force: true })
      }
    }, SUBPROCESS_TIMEOUT_MS)

    test(`${name}: a failed GLB write exits non-zero`, () => {
      // A directory where the GLB goes makes its writeFileSync throw
      // (EISDIR), even as root, where a read-only directory wouldn't. The
      // CLI logs it and carries on with the other outputs, so only the exit
      // status says the run failed.
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'conway-exit-status-'))

      try {
        const copy = path.join(scratch, path.basename(fixture))
        fs.copyFileSync(fixture, copy)
        fs.mkdirSync(firstGlbFor(copy))

        expect(exitCodeOf(entry, ['-g', copy], scratch)).not.toBe(0)
      } finally {
        fs.rmSync(scratch, { recursive: true, force: true })
      }
    }, SUBPROCESS_TIMEOUT_MS)
  }
})
