import { promises as fs, type Dirent, type Stats } from "node:fs";
import { Data, Effect, Semaphore } from "effect";

/**
 * node:fs/promises as Effects. The server runs under Vite on Bun and inside
 * the Electron main (Node, bundled to CJS), so it uses plain node:fs rather
 * than a platform layer.
 */

/** A failed file operation. `message` is the Node error's message, which the API answers verbatim. */
export class FileSystemError extends Data.TaggedError("FileSystemError")<{
  readonly operation: string;
  readonly path: string;
  readonly code: string | undefined;
  readonly message: string;
  readonly cause: unknown;
}> {}

function errnoCode(cause: unknown): string | undefined {
  if (typeof cause !== "object" || cause === null || !("code" in cause)) return undefined;
  return typeof cause.code === "string" ? cause.code : undefined;
}

function attempt<A>(operation: string, path: string, run: () => Promise<A>): Effect.Effect<A, FileSystemError> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new FileSystemError({
        operation,
        path,
        code: errnoCode(cause),
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      }),
  });
}

export const readFile = (path: string): Effect.Effect<Buffer, FileSystemError> =>
  attempt("readFile", path, () => fs.readFile(path));

export const readFileUtf8 = (path: string): Effect.Effect<string, FileSystemError> =>
  attempt("readFile", path, () => fs.readFile(path, "utf8"));

const writeFile = (path: string, contents: string): Effect.Effect<void, FileSystemError> =>
  attempt("writeFile", path, () => fs.writeFile(path, contents));

const rename = (from: string, to: string): Effect.Effect<void, FileSystemError> =>
  attempt("rename", from, () => fs.rename(from, to));

export const unlink = (path: string): Effect.Effect<void, FileSystemError> =>
  attempt("unlink", path, () => fs.unlink(path));

export const stat = (path: string): Effect.Effect<Stats, FileSystemError> =>
  attempt("stat", path, () => fs.stat(path));

/** True when the path exists (existsSync semantics: any failure reads as absent). */
export const pathExists = (path: string): Effect.Effect<boolean> =>
  attempt("access", path, () => fs.access(path)).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

export const realpath = (path: string): Effect.Effect<string, FileSystemError> =>
  attempt("realpath", path, () => fs.realpath(path));

export const mkdirp = (path: string): Effect.Effect<void, FileSystemError> =>
  attempt("mkdir", path, () => fs.mkdir(path, { recursive: true }).then(() => undefined));

export const readdirNames = (path: string): Effect.Effect<string[], FileSystemError> =>
  attempt("readdir", path, () => fs.readdir(path));

export const readdirEntries = (path: string): Effect.Effect<Dirent[], FileSystemError> =>
  attempt("readdir", path, () => fs.readdir(path, { withFileTypes: true }));

/**
 * Write via a temp file in the same directory plus rename — atomic on the
 * same filesystem, so a crash mid-write can never leave a half-written
 * file behind.
 */
export const writeFileAtomic = Effect.fn("writeFileAtomic")(function* (filePath: string, contents: string) {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  yield* writeFile(tempPath, contents);
  yield* rename(tempPath, filePath).pipe(Effect.tapError(() => Effect.ignore(unlink(tempPath))));
});

/** One single-permit semaphore per file path, kept only while some write holds or waits for it. */
const fileLocks = new Map<string, { readonly semaphore: Semaphore.Semaphore; users: number }>();

/**
 * Runs `effect` alone for `filePath`: each Studio file's revision check and
 * write run together, in arrival order, across handler instances.
 */
export const withFileWrite =
  (filePath: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      let lock = fileLocks.get(filePath);
      if (!lock) {
        lock = { semaphore: Semaphore.makeUnsafe(1), users: 0 };
        fileLocks.set(filePath, lock);
      }
      const held = lock;
      held.users += 1;
      return held.semaphore.withPermits(1)(effect).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            held.users -= 1;
            if (held.users === 0 && fileLocks.get(filePath) === held) fileLocks.delete(filePath);
          }),
        ),
      );
    });
