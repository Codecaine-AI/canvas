/**
 * The failures a caller of text-measure can meet. lib/sync-facade.ts runs the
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

/** Fails with InvalidInput (a TypeError) and `message`. */
export function invalidInput(message: string): Effect.Effect<never, InvalidInput> {
  return Effect.fail(new InvalidInput(message));
}
