/**
 * The failures a caller of text-measure can meet, and the runner of the
 * synchronous public API (measureWidth, wrapText, fitText, wrapRuns).
 */

import { Data, Effect } from "effect";

/**
 * A caller passed a value the public API rejects: a malformed FontSpec, box,
 * run list or option. It extends TypeError, which the API has always thrown
 * (and rejected with) for bad input, so existing `catch` code keeps working.
 */
export class InvalidInput extends TypeError {
  readonly _tag = "InvalidInput";
}

/**
 * Pretext cannot measure through text-measure in this process: another copy
 * of Pretext created its measuring context first, or globalThis.OffscreenCanvas
 * cannot be replaced while text-measure binds it.
 */
export class PretextBindError extends Data.TaggedError("PretextBindError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

/**
 * The runner of the synchronous public API. The API stays synchronous and
 * throwing for existing callers, so a typed failure leaves it here: the
 * effect fails with `error`, and Effect.runSync throws it to the caller unchanged.
 */
export function failSync(error: InvalidInput | PretextBindError): never {
  return Effect.runSync(Effect.fail(error));
}

/** Fails the synchronous public API call with InvalidInput (a TypeError) and `message`. */
export function rejectInput(message: string): never {
  return failSync(new InvalidInput(message));
}
