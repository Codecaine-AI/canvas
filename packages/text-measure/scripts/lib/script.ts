/**
 * The runner and the failure type shared by the scripts. Each script builds
 * one Effect program and hands it to runScript at its entry.
 */

import { readFileSync } from "node:fs";
import { Cause, Data, Effect, Exit, Schema } from "effect";

/** A script step failed: a build, a browser call, a file read, a check that stops the run. */
export class ScriptError extends Data.TaggedError("ScriptError")<{ readonly message: string; readonly cause?: unknown }> {}

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Runs a Promise-returning step; a rejection becomes a ScriptError that names the step. */
export const attempt = <A>(what: string, run: () => PromiseLike<A>): Effect.Effect<A, ScriptError> =>
  Effect.tryPromise({ try: run, catch: (cause) => new ScriptError({ message: `${what}: ${messageOf(cause)}`, cause }) });

/** The accuracy corpus, test/accuracy/corpus.json, decoded at the read. */
const CorpusEntry = Schema.Struct({ id: Schema.String, text: Schema.String });
const Corpus = Schema.Array(CorpusEntry);
type CorpusEntry = typeof CorpusEntry.Type;

/** Reads and decodes a corpus file; returns its bytes too (truth-chromium hashes them). */
export const readCorpus = (path: string | URL): Effect.Effect<{ readonly bytes: Buffer; readonly entries: ReadonlyArray<CorpusEntry> }, ScriptError> =>
  Effect.gen(function* () {
    const bytes = yield* Effect.try({ try: () => readFileSync(path), catch: (cause) => new ScriptError({ message: `reading ${String(path)}: ${messageOf(cause)}`, cause }) });
    const entries = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Corpus))(bytes.toString("utf8")).pipe(
      Effect.mapError((cause) => new ScriptError({ message: `decoding ${String(path)}: ${cause.message}`, cause })),
    );
    return { bytes, entries };
  });

/**
 * The one runner of a script. Runs `program` and exits with the code it
 * returns (0 when it returns nothing). A failure is printed and exits 1.
 */
export function runScript(program: Effect.Effect<number | void, ScriptError>): void {
  void Effect.runPromiseExit(program).then((exit) => {
    if (Exit.isSuccess(exit)) process.exit(exit.value ?? 0);
    console.error(Cause.pretty(exit.cause));
    process.exit(1);
  });
}
