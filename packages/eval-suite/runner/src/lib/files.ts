/**
 * The runner's tagged errors and its file reads and writes. Every message is
 * the text the runner printed before the port, so the CLI output stays the same.
 */
import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Data, Effect } from "effect";

/** The message of a thrown value. */
export const messageOf = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause);

/** A flag, an id, a run file or a config that does not hold what the runner needs. The message says what. */
export class InvalidInput extends Data.TaggedError("InvalidInput")<{ readonly message: string }> {}

/** A file or folder the runner needs is not there. */
export class MissingPath extends Data.TaggedError("MissingPath")<{ readonly message: string }> {}

/** A file system call failed. The message is the system's own. */
export class IoFailed extends Data.TaggedError("IoFailed")<{ readonly path: string; readonly cause: unknown }> {
  override get message(): string {
    return messageOf(this.cause);
  }
}

const io = <A>(path: string, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new IoFailed({ path, cause }) });

export const readText = (path: string) => io(path, () => readFile(path, "utf8"));
export const readBytes = (path: string) => io(path, () => readFile(path));
export const readDir = (path: string) => io(path, () => readdir(path));
export const writeText = (path: string, text: string) => io(path, () => writeFile(path, text, "utf8"));
export const writeBytes = (path: string, bytes: Uint8Array) => io(path, () => writeFile(path, bytes));
export const makeDir = (path: string) => io(path, () => mkdir(path, { recursive: true })).pipe(Effect.asVoid);
export const copyTree = (from: string, to: string) => io(from, () => cp(from, to, { recursive: true }));
export const removeTree = (path: string) => io(path, () => rm(path, { recursive: true, force: true }));

/** Write through a temp file in the same folder, then rename it over the target. */
export const atomicWrite = Effect.fn("atomicWrite")(function* (path: string, contents: string) {
  const temporary = resolve(dirname(path), `.${randomUUID()}.tmp`);
  yield* writeText(temporary, contents);
  yield* io(path, () => rename(temporary, path));
});

/** Parse JSON text read from `path`. Bad JSON fails with "Invalid JSON at <path>: <reason>". */
export const parseJson = (text: string, path: string): Effect.Effect<unknown, InvalidInput> =>
  Effect.try({
    try: (): unknown => JSON.parse(text),
    catch: (cause) => new InvalidInput({ message: `Invalid JSON at ${path}: ${messageOf(cause)}` }),
  });

/** Parse JSON text. Bad JSON fails with the parser's own message. */
export const parseJsonRaw = (text: string): Effect.Effect<unknown, InvalidInput> =>
  Effect.try({
    try: (): unknown => JSON.parse(text),
    catch: (cause) => new InvalidInput({ message: messageOf(cause) }),
  });

export type JsonRecord = Record<string, unknown>;

/** `value` as a JSON object, or a failure that names `source`. */
export const asRecord = (value: unknown, source: string): Effect.Effect<JsonRecord, InvalidInput> =>
  value === null || typeof value !== "object" || Array.isArray(value)
    ? Effect.fail(new InvalidInput({ message: `${source} must contain a JSON object` }))
    : Effect.succeed(value as JsonRecord);

/** True when the failed read found no file (ENOENT). */
export const isNotFound = (error: IoFailed): boolean =>
  (error.cause as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

/** The command printed its own report and must exit 1. The runner prints nothing more. */
export class CommandFailed extends Data.TaggedError("CommandFailed")<{ readonly reason: string }> {}
