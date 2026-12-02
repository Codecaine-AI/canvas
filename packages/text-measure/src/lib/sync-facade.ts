// The one boundary where text-measure's synchronous public API meets its
// Effect core. preset/gate.json excludes this module, with a reason, as the
// one place besides invariant() that may throw.
import { Cause, Effect, Exit } from "effect";

/**
 * Runs `effect` synchronously and returns its value. On failure it rethrows
 * the original error object (an InvalidInput or PretextBindError, or a
 * defect's thrown value), so callers of the synchronous API see the same
 * error class and message as before the port.
 */
export function runSyncFacade<A, E>(effect: Effect.Effect<A, E>): A {
  const exit = Effect.runSyncExit(effect);
  if (Exit.isSuccess(exit)) return exit.value;
  throw Cause.squash(exit.cause);
}
