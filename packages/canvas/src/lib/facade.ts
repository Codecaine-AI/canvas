import { Effect } from "effect";

/**
 * The canvas package's one runner for its sync and Promise facades: the old
 * exported functions that callers (the React app, canvas-mcp, tests) still
 * call. A typed failure or a defect is rethrown as the error instance itself
 * (Effect's squash), so a facade caller catches exactly what it caught before
 * the port, by `instanceof` and by message.
 */
export function runSyncFacade<A, E>(effect: Effect.Effect<A, E>): A {
  return Effect.runSync(effect);
}

/** Promise twin of `runSyncFacade`: rejects with the typed error or the defect itself. */
export function runPromiseFacade<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
  return Effect.runPromise(effect);
}
