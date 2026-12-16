export enum MemoizationCapture {

   
  OPTIMAL  = 0, // Only capture optimal states
   
  FULL     = 1, // Capture temporaries, booleans etc
}

/**
 * Static class of the regression capture states.
 */
export abstract class RegressionCaptureState {

  public static memoization: MemoizationCapture = MemoizationCapture.OPTIMAL

}

/**
 * Environment variable that picks the IFC regression child's capture mode
 * (conway#874). Read by `ifc_regression_main.ts`; the batch runner's children
 * inherit it, so one setting covers a whole corpus pass.
 */
export const REGRESSION_CAPTURE_ENV = 'CONWAY_REGRESSION_CAPTURE'

/**
 * The capture mode's name as it is written into perf rows and snapshot
 * READMEs: the value `REGRESSION_CAPTURE_ENV` accepts for it.
 *
 * @param mode The capture mode.
 * @return {'full' | 'optimal'} Its lower-case name.
 */
export function memoizationCaptureName( mode: MemoizationCapture ): 'full' | 'optimal' {
  return mode === MemoizationCapture.FULL ? 'full' : 'optimal'
}

/**
 * Parse a `REGRESSION_CAPTURE_ENV` value.
 *
 * Unset or blank gives `fallback`. Anything other than `full` or `optimal`
 * (case and surrounding space ignored) throws rather than falling back: a
 * typo would otherwise bless a pass under the mode the caller did not ask
 * for, and the two modes give different digests and memory numbers.
 *
 * @param value The raw environment value.
 * @param fallback The mode to use when the variable is unset.
 * @return {MemoizationCapture} The selected mode.
 */
export function parseMemoizationCapture(
    value: string | undefined,
    fallback: MemoizationCapture ): MemoizationCapture {

  const normalized = value?.trim().toLowerCase() ?? ''

  if ( normalized === '' ) {
    return fallback
  }

  if ( normalized === 'full' ) {
    return MemoizationCapture.FULL
  }

  if ( normalized === 'optimal' ) {
    return MemoizationCapture.OPTIMAL
  }

  throw new Error(
      `${REGRESSION_CAPTURE_ENV}=${value} is not a capture mode; use "full" or "optimal"` )
}
