import ModelFormatDetector, {
  ModelFormatType,
  describeUnrecognizedModel,
} from '../../format_detection/model_format_detector'
import ParsingBuffer from '../../parsing/parsing_buffer'
import { Loadersettings } from './ifc_api'
import { IfcApiModelPassthrough } from './ifc_api_model_passthrough'
import { IfcApiProxyAP214 } from './ifc_api_proxy_ap214'
import { IfcApiProxyIfc } from './ifc_api_proxy_ifc'
import Logger from '../../logging/logger'
import {
  StepExternalByteStore,
  StoreNotSynchronousError,
} from '../../step/step_buffer_provider'
import {
  HEADER_PREFIX_RETRY_BYTES,
  assertSidecarDescribesStore,
} from '../../step/step_index_open'
import {
  OpenFailureSink,
  openFailureFromError,
  statusForOpenError,
} from './open_failure'
import { storeOpenRequirement } from './store_open_support'
import {
  IndexSidecarStaleError,
  SidecarSourceIdentity,
  readSidecarSourceIdentity,
} from '../../step/parsing/index_sidecar'

/** Prefix used to sniff FILE_SCHEMA without paging the whole file. */
// eslint-disable-next-line no-magic-numbers
const STORE_DETECT_PREFIX_BYTES = 64 * 1024

/**
 * Give this open attempt its own statistics object before anything can
 * fail, so the failure recorders below never write onto a stale one.
 *
 * Logger's statistics map is module-level and outlives an IfcAPI, while
 * model ids restart at 0 per IfcAPI — so without this, an open that throws
 * before its proxy creates statistics would find (and annotate) an earlier
 * load's object under the same id. The proxy still creates its own as it
 * starts, replacing this one; that is the object a failure is then recorded
 * on, together with whatever status the proxy set before throwing.
 *
 * @param modelID The id the open is attempted under.
 */
function beginOpenStatistics( modelID: number ): void {
  Logger.createStatistics( modelID )
}

/**
 * Record why an open is about to return -1 because conway did not
 * recognise the bytes (conway#741). Logs the same "No type detected"
 * message as before with the reason appended, and leaves status
 * `UNRECOGNIZED_FORMAT` plus the reason on the attempt's statistics, where
 * an embedder can read them under the id it attempted the open with.
 *
 * @param modelID The id the open was attempted under.
 * @param data The bytes (or prefix) detection rejected.
 * @param sink Where the open's caller reads the failure (conway#720).
 */
function recordUnrecognizedFormat(
    modelID: number, data: Uint8Array, sink?: OpenFailureSink ): void {
  const reason = describeUnrecognizedModel( data )
  const statistics = Logger.getStatistics( modelID ) ?? Logger.createStatistics( modelID )

  statistics.setLoadStatus( 'UNRECOGNIZED_FORMAT' )
  statistics.setLoadFailureReason( reason )

  if ( sink !== void 0 ) {
    sink.failure = {
      modelID, status: 'UNRECOGNIZED_FORMAT', refused: false, reason }
  }

  Logger.error( `No type detected when constructing model: ${reason}` )
}

/**
 * Record why an open is about to return -1 because the model constructor
 * threw (conway#741). Keeps any status the proxy already set on the way
 * down (`UNSUPPORTED_SCHEMA`, `PARSE_FAIL`, `HEADER PARSE: ...`) — embedders
 * key on those, Share's 4x3 refusal dialog among them — and otherwise sets
 * `OPEN_FAIL`. The reason is the exception's message.
 *
 * An IFC 4.3 refusal records `UNSUPPORTED_SCHEMA` from the error itself, or
 * `PARSE_FAIL` when its parse stopped short (open_failure.ts); a FILE_SCHEMA
 * spelling of the IFC4X3 family that conway does not know (e.g.
 * IFC4X3_RC5) is refused by selectIfcSchemaKindForHeader during the parse,
 * the refusal that reached Share as a generic crash before conway#741.
 *
 * @param modelID The id the open was attempted under.
 * @param error What the constructor threw.
 * @param sink Where the open's caller reads the failure (conway#720).
 */
function recordOpenFailure( modelID: number, error: unknown, sink?: OpenFailureSink ): void {
  const statistics = Logger.getStatistics( modelID ) ?? Logger.createStatistics( modelID )
  let status: string

  if ( error instanceof StoreNotSynchronousError ) {

    // conway#757: a windowed STEP open over a store with no synchronous
    // read. Not a failure of the file — the same bytes open buffered — so
    // its own status, which an embedder keys its buffered fallback on.
    status = 'STORE_NOT_SYNCHRONOUS'
  } else if ( error instanceof IndexSidecarStaleError ) {

    // conway#756: the index-first open's "this sidecar is for some other
    // file" — the one failure whose remedy is a parse. Its own status, so an
    // embedder can key that fallback on it instead of on a message.
    status = 'INDEX_STALE'
  } else {
    status = statusForOpenError( error, statistics.getLoadStatus() )
  }

  statistics.setLoadStatus( status )
  statistics.setLoadFailureReason( error instanceof Error ? error.message : String( error ) )

  if ( sink !== void 0 ) {
    sink.failure = openFailureFromError( modelID, status, error )
  }
}

/**
 * The factory to construct models.
 */
export class IfcApiModelPassthroughFactory {

  /**
   *
   * @param modelID
   * @param data
   * @param wasmModule
   * @param settings
   * @param sink Where the caller reads the failure, if it fails (conway#720).
   * @return {IfcApiModelPassthrough | undefined}
   */
  public static from(
      modelID: number,
      data: Uint8Array,
      wasmModule: any,
      settings?: Loadersettings,
      sink?: OpenFailureSink ): IfcApiModelPassthrough | undefined {

    beginOpenStatistics( modelID )

    const modelFormat = ModelFormatDetector.detect( new ParsingBuffer( data ) )

    switch ( modelFormat ) {

      // AP203 reuses the AP214 engine — it succeeds often, and this
      // mirrors conway_model_loader's AP203→AP214 fall-through. The
      // standalone adapter lacked this case, so AP203 errored through the
      // shim while loading fine via the native loader. See
      // design/new/web-ifc-compat-surface.md (decision Q3).
      case ModelFormatType.AP203:

        Logger.warning( 'AP203 Step Detected, using AP214 loader' )

        // falls through
      case ModelFormatType.AP242:

        // Interim: AP242 reuses the AP214 engine for the metadata-1.0
        // product-structure/property subset. See
        // design/new/step-metadata-nist.md §"The AP242 wrinkle".
        if ( modelFormat === ModelFormatType.AP242 ) {

          Logger.warning( 'AP242 Step Detected, using AP214 loader (interim)' )
        }

        // falls through
      case ModelFormatType.AP214:

        try {

          return new IfcApiProxyAP214(modelID, data, wasmModule, settings)

        } catch ( e ) {

          if ( e instanceof Error ) {

            // eslint-disable-next-line max-len
            Logger.error( `Error loading AP214 model in passthrough factory ${modelID}:\n${e.message}\n\n${e.stack}`)
          } else {

            Logger.error( `Unknown error loading AP214 model in passthrough factory ${modelID}` )
          }

          recordOpenFailure( modelID, e, sink )
        }

        break

      case ModelFormatType.IFC:

        try {

          return new IfcApiProxyIfc(modelID, data, wasmModule, settings)

        } catch ( e ) {

          if ( e instanceof Error ) {

            // eslint-disable-next-line max-len
            Logger.error( `Error loading IFC model in passthrough factory ${modelID}:\n${e.message}\n\n${e.stack}`)
          } else {

            Logger.error( `Unknown error loading IFC model in passthrough factory ${modelID}` )
          }

          recordOpenFailure( modelID, e, sink )
        }

        break

      default:

        recordUnrecognizedFormat( modelID, data, sink )
    }
  }

  /**
   * Streamed-open twin of fromAsync (used by OpenModelStreamed): IFC
   * models parse through the streaming columnar indexer (no per-record
   * object phase — see IfcApiProxyIfc.createStreamed); everything else
   * behaves like fromAsync. Non-IFC formats and any streamed-open
   * failure fall back to the classic cooperative path, so this never
   * does worse than fromAsync — the safety net behind embedder
   * feature flags.
   *
   * @param modelID
   * @param data
   * @param wasmModule
   * @param settings
   * @param sink Where the caller reads the failure, if it fails (conway#720).
   * @return {Promise<IfcApiModelPassthrough | undefined>}
   */
  public static async fromStreamed(
      modelID: number,
      data: Uint8Array,
      wasmModule: any,
      settings?: Loadersettings,
      sink?: OpenFailureSink ): Promise<IfcApiModelPassthrough | undefined> {

    const modelFormat = ModelFormatDetector.detect( new ParsingBuffer( data ) )

    if ( modelFormat === ModelFormatType.IFC ) {

      try {

        return settings?.DEFER_GEOMETRY === true ?
          await IfcApiProxyIfc.createDeferred(modelID, data, wasmModule, settings) :
          await IfcApiProxyIfc.createStreamed(modelID, data, wasmModule, settings)

      } catch ( e ) {

        const message = e instanceof Error ? e.message : String( e )

        Logger.warning(
            `Streamed open failed for model ${modelID}, ` +
            `falling back to classic open: ${message}`)
      }
    }

    // STEP demand parity: AP214 (and the AP203/AP242 fall-throughs)
    // get the streamed columnar open — index columnar from birth, no
    // per-record object phase — and, with DEFER_GEOMETRY, the deferred
    // assembly-tree unit pump (phase 2), so STEP models stream
    // progressively through ExtractGeometryBatch just like IFC.
    if ( modelFormat === ModelFormatType.AP214 ||
      modelFormat === ModelFormatType.AP203 ||
      modelFormat === ModelFormatType.AP242 ) {

      try {

        return settings?.DEFER_GEOMETRY === true ?
          await IfcApiProxyAP214.createDeferred(modelID, data, wasmModule, settings) :
          await IfcApiProxyAP214.createStreamed(modelID, data, wasmModule, settings)

      } catch ( e ) {

        const message = e instanceof Error ? e.message : String( e )

        Logger.warning(
            `Streamed STEP open failed for model ${modelID}, ` +
            `falling back to classic open: ${message}`)
      }
    }

    return IfcApiModelPassthroughFactory.fromAsync(modelID, data, wasmModule, settings, sink)
  }

  /**
   * Store-backed open (M1b; STEP since conway#757): IFC and AP214-family
   * models parse through a moving window over `store` and stay windowed
   * from birth. An AP214-family model needs a store with `readSync`
   * (otherwise status STORE_NOT_SYNCHRONOUS); other formats are not on
   * this path. Either way the caller falls back to buffering and
   * fromStreamed.
   *
   * @param modelID
   * @param store External store holding the source bytes.
   * @param wasmModule
   * @param settings
   * @param sink Where the caller reads the failure, if it fails (conway#720).
   * @return {Promise<IfcApiModelPassthrough | undefined>}
   */
  public static async fromStore(
      modelID: number,
      store: StepExternalByteStore,
      wasmModule: any,
      settings?: Loadersettings,
      sink?: OpenFailureSink ): Promise<IfcApiModelPassthrough | undefined> {

    const prefixLen = Math.min( store.byteLength, STORE_DETECT_PREFIX_BYTES )
    const prefix = await store.read( 0, prefixLen )
    const modelFormat = ModelFormatDetector.detect( new ParsingBuffer( prefix ) )

    // Before the format branch, so the IFC-only refusal below also leaves
    // this attempt's own (status-less) statistics under `modelID` rather
    // than an earlier IfcAPI's object with a stale UNSUPPORTED_SCHEMA.
    beginOpenStatistics( modelID )

    if ( storeOpenRequirement( modelFormat ) !== void 0 ) {

      try {

        // One store-backed open per engine, the same shape for both
        // (conway#757). The AP214 one needs a store that reads
        // synchronously, and refuses one that cannot with
        // StoreNotSynchronousError (status STORE_NOT_SYNCHRONOUS), so the
        // caller buffers instead — see IfcApiProxyAP214.createFromStore.
        return modelFormat === ModelFormatType.IFC ?
          await IfcApiProxyIfc.createFromStore( modelID, store, wasmModule, settings ) :
          await IfcApiProxyAP214.createFromStore( modelID, store, wasmModule, settings )
      } catch ( e ) {

        const message = e instanceof Error ? e.message : String( e )

        Logger.warning(
            `Store-backed open failed for model ${modelID}: ${message}` )

        recordOpenFailure( modelID, e, sink )
      }
    } else {

      // No UNRECOGNIZED_FORMAT here, unlike from()/fromAsync(): this sniff
      // sees only a 64 KiB prefix, so a long header reads as unrecognised
      // here and opens fine through the buffered path the caller is told to
      // use next (see detectFromStore).

      Logger.warning(
          'Store-backed open covers IFC and STEP (AP214/AP203/AP242); use ' +
          `OpenModelStreamed with a buffer for format ${modelFormat}` )
    }
  }

  /**
   * Sniff a store's format from a bounded prefix, growing the prefix once
   * if the first read was not enough.
   *
   * `ModelFormatDetector` needs `FILE_SCHEMA`, which sits *after*
   * `FILE_DESCRIPTION` — so a long header pushes it past the 64 KiB the
   * detection read covers and the sniff comes back `undefined`. Measured on
   * `data/index.ifc` with an 80 KiB comment injected into its header: the
   * 64 KiB prefix detects `undefined`, a 4 MiB prefix detects IFC. Without
   * the retry `OpenModelFromIndex` returns −1 on a perfectly good model,
   * *before* reaching the header retry inside `openIfcModelFromIndex` —
   * so the engine function would handle the long header and the compat API
   * that advertises it would not (conway#541 review round 2).
   *
   * The second read only happens on the failure path, and is bounded by the
   * same constant the engine open grows to, imported rather than repeated
   * so the two cannot drift.
   *
   * `fromStore` reads its own 64 KiB prefix and has the same limitation —
   * and, separately, makes that read outside its own try, so a rejecting
   * store makes `OpenModelStream` reject rather than return −1. Both are
   * pre-existing on a shipped path rather than introduced here, so neither
   * is changed in this pass; both are tracked in conway#628.
   *
   * @param store The store to sniff.
   * @return {Promise<ModelFormatType | undefined>} The detected format.
   */
  private static async detectFromStore(
      store: StepExternalByteStore ): Promise<ModelFormatType | undefined> {

    const firstLength = Math.min( store.byteLength, STORE_DETECT_PREFIX_BYTES )
    const first = await store.read( 0, firstLength )
    const detected = ModelFormatDetector.detect( new ParsingBuffer( first ) )

    if ( detected !== void 0 || firstLength >= store.byteLength ) {
      return detected
    }

    const retryLength = Math.min( store.byteLength, HEADER_PREFIX_RETRY_BYTES )

    if ( retryLength <= firstLength ) {
      return detected
    }

    return ModelFormatDetector.detect(
        new ParsingBuffer( await store.read( 0, retryLength ) ) )
  }


  /**
   * Index-first open (conway#541): the caller already holds the entity
   * index — a sidecar a coordinator built during its own parse, or one
   * persisted from a previous visit — so there is nothing to parse. IFC
   * and the AP214 family, as `fromStore`; the format is sniffed from the
   * same bounded prefix `fromStore` reads, and the sidecar's schema stamp
   * must match the engine it picks.
   *
   * **No internal fallback.** Anything wrong with the sidecar (wrong
   * version, wrong source length, a header that will not parse) returns
   * `undefined`, so `OpenModelFromIndex` reports `-1` and the caller
   * chooses `OpenModelStream` explicitly. Falling back here would spend a
   * full parse to hide the mismatch that made it necessary.
   *
   * @param modelID
   * @param store External store holding the source bytes.
   * @param sidecar The serialised index.
   * @param wasmModule
   * @param settings
   * @param sink Where the caller reads the failure, if it fails (conway#720).
   * @return {Promise<IfcApiModelPassthrough | undefined>}
   */
  public static async fromIndex(
      modelID: number,
      store: StepExternalByteStore,
      sidecar: Uint8Array,
      wasmModule: any,
      settings?: Loadersettings,
      sink?: OpenFailureSink ): Promise<IfcApiModelPassthrough | undefined> {

    // Detection is INSIDE the guard, and that placement is the contract
    // rather than tidiness. `detectFromStore` reads the store — up to twice
    // on the failure path — and a store read can reject: OPFS handle
    // revoked, file truncated under us, network-backed range read failing.
    // Outside the try that rejection escapes and `OpenModelFromIndex`
    // rejects its promise instead of returning −1, breaking the contract
    // stated above at exactly the moment a caller most needs the explicit
    // `OpenModelStream` fallback (conway#541 review round 3).
    //
    // The attempt's own statistics come first, outside the try, for the same
    // reason as in fromStore: so that neither the IFC-only refusal below nor
    // the catch can leave an earlier IfcAPI's object under this id.
    beginOpenStatistics( modelID )

    try {

      const modelFormat = await IfcApiModelPassthroughFactory.detectFromStore( store )

      if ( storeOpenRequirement( modelFormat ) === void 0 ) {

        // Classify against the sidecar BEFORE refusing the format (codex
        // review of conway#760). A source truncated inside its header, or
        // rewritten so it no longer sniffs as IFC, is stale with respect to
        // a sidecar written for the original file — and `INDEX_STALE` is the
        // status an embedder keys its parse fallback on. Without this, that
        // open ends as a bare -1 with no status at all. A blob too broken to
        // carry an identity falls through to the format refusal, as before.
        let identity: SidecarSourceIdentity | undefined

        try {
          identity = readSidecarSourceIdentity( sidecar )
        } catch {
          identity = void 0
        }

        if ( identity !== void 0 ) {
          await assertSidecarDescribesStore(
              identity, store, settings?.VERIFY_INDEX_SOURCE_HASH ?? false )
        }

        // Deliberately a different message from the catch below: both end in
        // −1, so the log line is the only thing that separates "this is not
        // a STEP file" from "the store would not answer".
        Logger.warning(
            'Index-first open covers IFC and STEP (AP214/AP203/AP242); use ' +
            `OpenModelStreamed with a buffer for format ${modelFormat}` )
        return
      }

      // The sidecar's schema stamp is checked against the engine chosen
      // here (conway#757): an AP214 sidecar handed to an IFC store, or the
      // reverse, is refused as stale before any column is copied.
      return modelFormat === ModelFormatType.IFC ?
        await IfcApiProxyIfc.createFromIndex(
            modelID, store, sidecar, wasmModule, settings ) :
        await IfcApiProxyAP214.createFromIndex(
            modelID, store, sidecar, wasmModule, settings )
    } catch ( e ) {

      const message = e instanceof Error ? e.message : String( e )

      Logger.warning(
          `Index-first open failed for model ${modelID}: ${message}` )

      // A restore or schema-validation throw keeps the status the proxy set
      // (INDEX_RESTORE_FAIL); a store read that rejected becomes OPEN_FAIL.
      recordOpenFailure( modelID, e, sink )
    }
  }

  /**
   * Cooperative twin of from() (used by OpenModelAsync): the data parse
   * runs with periodic event-loop yields so progress UI can repaint
   * (issue #301 §2) for IFC and AP214/AP203/AP242 alike. IFC geometry
   * extraction is cooperative too; AP214's stays synchronous (thunk-tree
   * extraction has no flat product loop yet) and reports as a heartbeat.
   *
   * @param modelID
   * @param data
   * @param wasmModule
   * @param settings
   * @param sink Where the caller reads the failure, if it fails (conway#720).
   * @return {Promise<IfcApiModelPassthrough | undefined>}
   */
  public static async fromAsync(
      modelID: number,
      data: Uint8Array,
      wasmModule: any,
      settings?: Loadersettings,
      sink?: OpenFailureSink ): Promise<IfcApiModelPassthrough | undefined> {

    beginOpenStatistics( modelID )

    const modelFormat = ModelFormatDetector.detect( new ParsingBuffer( data ) )

    try {

      switch ( modelFormat ) {

        case ModelFormatType.AP203:

          Logger.warning( 'AP203 Step Detected, using AP214 loader' )

          // falls through
        case ModelFormatType.AP242:

          if ( modelFormat === ModelFormatType.AP242 ) {

            Logger.warning( 'AP242 Step Detected, using AP214 loader (interim)' )
          }

          // falls through
        case ModelFormatType.AP214:

          return await IfcApiProxyAP214.createAsync(modelID, data, wasmModule, settings)

        case ModelFormatType.IFC:

          return await IfcApiProxyIfc.createAsync(modelID, data, wasmModule, settings)

        default:

          recordUnrecognizedFormat( modelID, data, sink )
          return void 0
      }
    } catch ( e ) {

      if ( e instanceof Error ) {

        // eslint-disable-next-line max-len
        Logger.error( `Error loading model in passthrough factory ${modelID}:\n${e.message}\n\n${e.stack}`)
      } else {

        Logger.error( `Unknown error loading model in passthrough factory ${modelID}` )
      }

      recordOpenFailure( modelID, e, sink )
    }
  }
}
