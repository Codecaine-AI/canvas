import { spawnSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Cause, Console, Effect } from "effect";

import { CommandFailed, copyTree, IoFailed, readBytes, removeTree } from "../src/lib/files.ts";
import { assembleScorecard } from "../src/scorecard/assemble.ts";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(scriptDir, "fixtures", "scorecard");
const runId = "2026-07-23-system-scorecard-smoke";

/** A temp folder for the run, removed when the smoke ends. */
const temporaryDir = Effect.acquireRelease(
  Effect.tryPromise({
    try: () => mkdtemp(join(tmpdir(), "canvas-scorecard-smoke-")),
    catch: (cause) => new IoFailed({ path: tmpdir(), cause }),
  }),
  (dir) => removeTree(dir).pipe(Effect.ignore),
);

const program = Effect.gen(function* () {
  const runsDir = join(yield* temporaryDir, "runs");
  yield* copyTree(join(fixtureDir, "runs"), runsDir);
  const scorecard = yield* assembleScorecard({
    runId,
    runsDir,
    axesDir: resolve(scriptDir, "../../axes-system"),
  });

  const expectedPath = join(fixtureDir, "expected-scorecard.md");
  const [expected, actual] = yield* Effect.all([
    readBytes(expectedPath),
    readBytes(scorecard.markdownPath),
  ], { concurrency: "unbounded" });
  if (!expected.equals(actual)) {
    const diff = spawnSync("diff", ["-u", expectedPath, scorecard.markdownPath], {
      encoding: "utf8",
    });
    yield* Console.error((diff.stdout || diff.stderr || "scorecard bytes differ\n").replace(/\n$/, ""));
    return yield* new CommandFailed({ reason: "the scorecard bytes differ" });
  }
  yield* Console.log("scorecard smoke: ok");
});

program.pipe(
  Effect.scoped,
  Effect.tapCause((cause) => {
    const error = Cause.squash(cause);
    if (Cause.hasInterruptsOnly(cause) || error instanceof CommandFailed) return Effect.void;
    return Console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  }),
  Effect.provide(BunServices.layer),
  BunRuntime.runMain({ disableErrorReporting: true }),
);
