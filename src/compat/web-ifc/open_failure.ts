import { Ifc4x3IneligibleError } from '../../ifc/ifc4x3_ifc4_compat'
import { IFC4X3_VERSIONS } from '../../ifc/ifc4x3_versions'
import { UnrecognizedIfc4x3SchemaError } from '../../ifc/ifc_schema_selection'
import Logger from '../../logging/logger'


/**
 * Why an open returned -1 (conway#720): what `IfcAPI.GetLastOpenFailure`
 * returns, so an embedder can tell a schema refusal from any other failure
 * for ONE open without reading `globalModelIDCounter` and diffing
 * statistics (Share's `unsupportedSchema.js` did both).
 */
export interface OpenFailure {

  /** The id the open was attempted under (not a model: none was made). */
  readonly modelID: number

  /**
   * The load status: `UNSUPPORTED_SCHEMA` for a schema refusal,
   * `PARSE_FAIL` for an IFC 4.3 file whose parse stopped short (truncated
   * or syntactically broken), `UNRECOGNIZED_FORMAT`, `INDEX_STALE`,
   * `STORE_NOT_SYNCHRONOUS`, `INDEX_RESTORE_FAIL` or `OPEN_FAIL`.
   */
  readonly status: string

  /** Whether this was a refusal on schema (`status === 'UNSUPPORTED_SCHEMA'`). */
  readonly refused: boolean

  /** One line on why, the failure's message. */
  readonly reason: string

  /** The FILE_SCHEMA identifier the refusal is about, when there is one. */
  readonly schema?: string

  /**
   * For an IFC 4.3 file conway can't read: what it can't read, one entry
   * per distinct reason, e.g. `#16: keyword IFCALIGNMENT is unknown to
   * IFC4 and has no IFC4X3 translation`. At most 64.
   */
  readonly reasons?: readonly string[]
}


/** Where an open's failure is left for its caller (one per open). */
export interface OpenFailureSink {
  failure?: OpenFailure
}


/**
 * The status an open's failure records, given what it threw and what the
 * proxy already recorded on its statistics.
 *
 * @param error What the open threw.
 * @param recorded The statistics' status when the error was caught.
 * @return {string} The status: the error's own, else what the proxy
 * recorded, else `OPEN_FAIL`.
 */
export function statusForOpenError( error: unknown, recorded: string | undefined ): string {

  if ( error instanceof Ifc4x3IneligibleError ) {
    // A parse that stopped short was never checked past the stop: the file
    // is damaged, not unsupported.
    return error.incomplete ? 'PARSE_FAIL' : 'UNSUPPORTED_SCHEMA'
  }

  if ( error instanceof UnrecognizedIfc4x3SchemaError ) {
    return 'UNSUPPORTED_SCHEMA'
  }

  return recorded === void 0 || recorded === 'OK' ? 'OPEN_FAIL' : recorded
}


/**
 * Build the failure record for an open that threw.
 *
 * @param modelID The id the open was attempted under.
 * @param status Its load status.
 * @param error What it threw.
 * @return {OpenFailure} The record.
 */
export function openFailureFromError(
    modelID: number, status: string, error: unknown ): OpenFailure {

  const reason = error instanceof Error ? error.message : String( error )
  let schema: string | undefined
  let reasons: readonly string[] | undefined

  if ( error instanceof Ifc4x3IneligibleError ) {
    schema = error.schema
    reasons = error.reasons
  } else if ( error instanceof UnrecognizedIfc4x3SchemaError ) {
    schema = error.fileSchema
  }

  return {
    modelID, status, refused: status === 'UNSUPPORTED_SCHEMA', reason, schema, reasons,
  }
}


/**
 * The failure record for an open that returned no model without throwing
 * (a format a store-backed open does not cover, say): whatever its
 * statistics hold.
 *
 * @param modelID The id the open was attempted under.
 * @return {OpenFailure} The record.
 */
export function openFailureFromStatistics( modelID: number ): OpenFailure {

  const statistics = Logger.getStatistics( modelID )
  const recorded = statistics?.getLoadStatus()
  const status = recorded === void 0 || recorded === 'OK' ? 'OPEN_FAIL' : recorded

  return {
    modelID,
    status,
    refused: status === 'UNSUPPORTED_SCHEMA',
    reason: statistics?.getLoadFailureReason() ?? 'the open returned no model',
  }
}


/**
 * One sentence for a load report on why a model did not open, for each
 * refusal conway names: what a viewer can show the user in place of a
 * generic "could not open".
 *
 * @param failure The open's failure.
 * @return {string} The sentence.
 */
export function describeOpenFailure( failure: OpenFailure ): string {

  const version = failure.schema !== void 0 ?
    IFC4X3_VERSIONS[ failure.schema.toUpperCase() ] : void 0

  switch ( failure.status ) {

    case 'UNSUPPORTED_SCHEMA':

      if ( failure.schema !== void 0 && version === void 0 &&
        failure.schema.toUpperCase().startsWith( 'IFC4X3' ) ) {
        return `${failure.schema} is not an IFC 4.3 version conway knows, so its ` +
          'layouts can\'t be read safely.'
      }

      if ( version !== void 0 ) {
        const first = failure.reasons?.[ 0 ]
        const more = ( failure.reasons?.length ?? 0 ) > 1 ?
          ` (and ${failure.reasons!.length - 1} more)` : ''

        return `This ${version.label} file (${failure.schema}) uses something conway ` +
          `can't read yet${first !== void 0 ? `: ${first}${more}` : ''}.`
      }

      return 'This file\'s IFC schema is not supported yet.'

    case 'PARSE_FAIL':
      return 'The file is damaged or cut short: it stops before its end.'

    case 'UNRECOGNIZED_FORMAT':
      return `This is not a file conway can open: ${failure.reason}.`

    default:
      return `The model could not be opened: ${failure.reason}`
  }
}
