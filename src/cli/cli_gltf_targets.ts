import type { Argv } from 'yargs'
import { modelChunkUri } from '../core/geometry_convertor'
import { GltfExportTarget } from '../core/gltf_export'


/**
 * What `-g` writes, shared by the IFC and AP214 CLIs so the two take the same
 * flags and name their files the same way.
 *
 * By default one file: `<model>.glb`, Draco-compressed, which is what Share
 * production serves. `--no-draco` writes the same GLB uncompressed (the bytes
 * the CLIs used to write as `<model>_test0.glb`); `--gltf` adds glTF JSON
 * output (`<model>.gltf` + `<model>.bin`), compressed or not by the same
 * flag; `--no-glb` drops the GLB, for glTF alone. A model exported as several
 * chunks names them `<model>`, `<model>_1`, `<model>_2`, ...
 * (GeometryConvertor's `modelChunkUri`).
 *
 * The visual diff and regression tooling pass `--no-draco`: Draco is lossy,
 * so rendering the compressed GLB would move every baseline.
 */
export interface CliGltfFlags {

  /** Write a GLB (default true). */
  readonly glb: boolean

  /** Also write glTF JSON + .bin (default false). */
  readonly gltf: boolean

  /** Draco-compress whatever is written (default true). */
  readonly draco: boolean
}

/**
 * Flags the IFC CLI took before the single-GLB change, and what replaces
 * each. yargs is not strict, so without this check an old command line
 * would be accepted and silently write something else.
 */
const REMOVED_FLAGS: Readonly< Record< string, string > > = {
  'glb-draco': '-g alone now writes a Draco GLB',
  'gltf-draco': 'use --gltf (Draco by default; --no-draco for plain)',
}

/**
 * Declare the export flags on a CLI's yargs builder.
 *
 * @param yargs The command's builder.
 */
export function addGltfExportOptions( yargs: Argv ): void {

  yargs.option( 'glb', {
    describe: 'With -g, write <model>.glb (default; --no-glb to skip)',
    type: 'boolean',
    default: true,
  } )
  yargs.option( 'gltf', {
    describe: 'With -g, also write glTF JSON: <model>.gltf + <model>.bin',
    type: 'boolean',
    default: false,
  } )
  yargs.option( 'draco', {
    describe: 'Draco-compress the output (default; --no-draco for uncompressed)',
    type: 'boolean',
    default: true,
  } )

  // Declared, hidden and without a default, so gltfExportFlags can refuse
  // them. Declared as booleans because an undeclared `--glb-draco model.ifc`
  // makes yargs take the model path as the flag's value, and the run then
  // fails on the missing positional instead of naming the replacement.
  for ( const flag of Object.keys( REMOVED_FLAGS ) ) {
    yargs.option( flag, { type: 'boolean', hidden: true } )
  }
}

/**
 * Read the export flags from parsed arguments.
 *
 * @param argv The parsed arguments.
 * @return The flags, defaults applied.
 * @throws {RangeError} When a removed flag (`--glb-draco`, `--gltf-draco`)
 * is given, naming its replacement; the CLIs report it and exit 1.
 */
export function gltfExportFlags( argv: Record< string, unknown > ): CliGltfFlags {

  for ( const [flag, replacement] of Object.entries( REMOVED_FLAGS ) ) {
    // Absent unless given: the option has no default. `--no-glb-draco`
    // counts too; it is still the old command line.
    if ( argv[ flag ] !== void 0 ) {
      throw new RangeError( `--${flag} was removed: ${replacement}` )
    }
  }

  return {
    glb: ( argv[ 'glb' ] as boolean | undefined ) ?? true,
    gltf: ( argv[ 'gltf' ] as boolean | undefined ) ?? false,
    draco: ( argv[ 'draco' ] as boolean | undefined ) ?? true,
  }
}

/**
 * The export targets the flags ask for, GLB first.
 *
 * @param fileNameNoExtension The model's path without its extension; every
 * output is named from it.
 * @param flags The export flags.
 * @return The targets, possibly none (`--no-glb` without `--gltf`).
 */
export function cliGltfTargets(
    fileNameNoExtension: string,
    flags: CliGltfFlags ): GltfExportTarget[] {

  const targets: GltfExportTarget[] = []

  if ( flags.glb ) {
    targets.push( {
      format: flags.draco ? 'glbDraco' : 'glb',
      fileUri: fileNameNoExtension,
      label: flags.draco ? 'GLB Draco' : 'GLB',
      chunkUri: modelChunkUri,
    } )
  }

  if ( flags.gltf ) {
    targets.push( {
      format: flags.draco ? 'gltfDraco' : 'gltf',
      fileUri: fileNameNoExtension,
      label: flags.draco ? 'Draco GLTF' : 'GLTF',
      chunkUri: modelChunkUri,
    } )
  }

  return targets
}
