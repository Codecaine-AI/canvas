import { fileURLToPath } from "node:url";
import { Data, Effect } from "effect";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
const PACKAGE_ROOT = fileURLToPath(new URL("../", import.meta.url));

export interface FixtureOptions {
  /** Run with the happy-dom preload (browser-ish globals, as canvas/bunfig.toml does for tests). */
  happyDom?: boolean;
  env?: Record<string, string>;
  /** Interpreter: "bun" (default) or "node". */
  runtime?: "bun" | "node";
}

/** A fixture process failed or printed no JSON; the test that ran it fails with this. */
class FixtureFailed extends Data.TaggedError("FixtureFailed")<{ readonly message: string }> {}

/**
 * Runs test/fixtures/<name> in a fresh process, so process-wide state (the
 * Pretext binding, globals) starts clean, and parses the last stdout line as JSON.
 */
export function runFixture<T = Record<string, unknown>>(name: string, options: FixtureOptions = {}): T {
  const runtime = options.runtime ?? "bun";
  const cmd =
    runtime === "node"
      ? ["node", "--no-warnings", `${FIXTURES}${name}`]
      : [process.execPath, ...(options.happyDom ? ["--preload", `${FIXTURES}happy-dom.ts`] : []), `${FIXTURES}${name}`];
  const result = Bun.spawnSync({ cmd, cwd: PACKAGE_ROOT, env: { ...process.env, ...options.env }, stdout: "pipe", stderr: "pipe" });
  const stdout = result.stdout.toString().trim();
  const output = (what: string) => `fixture ${name} ${what}\nstdout: ${stdout}\nstderr: ${result.stderr.toString()}`;
  // The test's runner: a failed fixture throws its FixtureFailed into the test.
  return Effect.runSync(
    result.exitCode !== 0
      ? Effect.fail(new FixtureFailed({ message: output(`exited ${result.exitCode}`) }))
      : Effect.try({
          // The fixture is this package's own code, so its JSON line is the shape the test names.
          try: () => JSON.parse(stdout.split("\n").at(-1) ?? "") as T,
          catch: () => new FixtureFailed({ message: output("printed no JSON") }),
        }),
  );
}

export function hasNode(): boolean {
  try {
    return Bun.spawnSync({ cmd: ["node", "--version"], stdout: "pipe", stderr: "pipe" }).exitCode === 0;
  } catch {
    return false;
  }
}
