/**
 * The studio's one HTTP edge: fetch as an Effect, with every failure a
 * StudioHttpError the caller must handle. `fetch` is read when a request
 * starts, so a test that swaps it sees its own.
 */
import { Data, Effect } from "effect";

/** A request that did not reach the server, or an answer the caller cannot use. */
export class StudioHttpError extends Data.TaggedError("StudioHttpError")<{
  readonly message: string;
  /** The HTTP status, when the server answered. */
  readonly status?: number | undefined;
}> {}

export const request = (input: string, init?: RequestInit): Effect.Effect<Response, StudioHttpError> =>
  Effect.tryPromise({
    try: (signal) => fetch(input, init?.signal ? init : { ...init, signal }),
    catch: (cause) =>
      new StudioHttpError({ message: cause instanceof Error ? cause.message : "The request failed." }),
  });

/** The JSON body, or a StudioHttpError when it does not parse. */
export const readJson = <T>(response: Response): Effect.Effect<T, StudioHttpError> =>
  Effect.tryPromise({
    // The caller names the shape the server sends; the API is the studio's own.
    try: () => response.json() as Promise<T>,
    catch: () => new StudioHttpError({ message: "The server sent a body that is not JSON.", status: response.status }),
  });

/** The JSON body, or `fallback` when it is missing or does not parse. */
export const readJsonOr = <T>(response: Response, fallback: T): Effect.Effect<T> =>
  readJson<T>(response).pipe(Effect.orElseSucceed(() => fallback));

/** `<status> <statusText>`, the failure a non-2xx answer gives. */
export const statusError = (response: Response): StudioHttpError =>
  new StudioHttpError({ message: `${response.status} ${response.statusText}`, status: response.status });

/** GET (or `init`) and the JSON body of a 2xx answer. */
export const fetchJson = <T>(input: string, init?: RequestInit): Effect.Effect<T, StudioHttpError> =>
  Effect.flatMap(request(input, init), (response) =>
    response.ok ? readJson<T>(response) : Effect.fail(statusError(response)));
