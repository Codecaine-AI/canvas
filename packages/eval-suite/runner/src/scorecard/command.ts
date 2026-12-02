import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Console, Effect } from "effect";

import { InvalidInput } from "../lib/files.ts";
import { assembleScorecard } from "./assemble.ts";

const EVAL_SUITE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const RUN_ID_PATTERN = /^(\d{4}-\d{2}-\d{2})-([A-Za-z0-9][A-Za-z0-9._-]*)$/;

function canonicalizeRunId(raw: string): Effect.Effect<string, InvalidInput> {
  const match = raw.match(RUN_ID_PATTERN);
  const [, date, label] = match ?? [];
  if (date === undefined || label === undefined) {
    return Effect.fail(new InvalidInput({ message: "Run id must match <YYYY-MM-DD>-<label> using letters, numbers, ., _, or -." }));
  }
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
    return Effect.fail(new InvalidInput({ message: `Run id has an invalid date: ${date}.` }));
  }
  return Effect.succeed(`${date}-${label.toLowerCase()}`);
}

/** `scorecard --run-id <id> [--previous <run-id>]`: assemble the run's scorecard and print its path. */
export const runScorecardCommand = Effect.fn("runScorecardCommand")(function* (argv: string[]) {
  const args = argv[0] === "scorecard" ? argv.slice(1) : argv;
  let runId: string | undefined;
  let previousRunId: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--run-id") {
      runId = yield* requiredValue(args, ++index, "--run-id");
    } else if (argument === "--previous") {
      previousRunId = yield* requiredValue(args, ++index, "--previous");
    } else {
      return yield* new InvalidInput({ message: `Unknown scorecard argument: ${argument}` });
    }
  }

  if (runId === undefined) {
    return yield* new InvalidInput({
      message: "Usage: scorecard --run-id <YYYY-MM-DD-label> [--previous <run-id>]",
    });
  }

  const result = yield* assembleScorecard({
    runId: yield* canonicalizeRunId(runId),
    ...(previousRunId === undefined ? {} : { previousRunId: yield* canonicalizeRunId(previousRunId) }),
    axesDir: resolve(EVAL_SUITE_DIR, "axes-system"),
  });
  yield* Console.log(result.markdownPath);
  return result;
});

export const runScorecardSubcommand = runScorecardCommand;

function requiredValue(
  args: string[],
  index: number,
  option: string,
): Effect.Effect<string, InvalidInput> {
  const value = args[index];
  if (value === undefined || value.startsWith("--")) {
    return Effect.fail(new InvalidInput({ message: `${option} requires a value` }));
  }
  return Effect.succeed(value);
}
