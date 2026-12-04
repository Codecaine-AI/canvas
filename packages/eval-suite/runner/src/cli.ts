import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Cause, Console, Effect } from "effect";
import type { ReasoningEffort } from "./contract.ts";
import { climbCommand } from "./climb/command.ts";
import { reconcileJudgeProgress } from "./judge/progress.ts";
import {
  createJudgeRunner,
  type JudgeClientConfig,
} from "./judge/run_judges.ts";
import { CommandFailed, InvalidInput, MissingPath, parseJsonRaw, readText } from "./lib/files.ts";
import { runScorecardSubcommand } from "./scorecard/command.ts";

const RUNNER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RUNS_ROOT = resolve(RUNNER_ROOT, "..", "runs");
const EFFORTS = new Set<ReasoningEffort>([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]);

interface JudgeArgs {
  runId: string;
  scenario: string | undefined;
  concurrency: number;
  client: JudgeClientConfig;
}

function usage(): string {
  return [
    "Usage:",
    "  bun run src/cli.ts judge --run-id <id> [--scenario <name>] [--judge-concurrency 30] [--judge-model <id>] [--judge-base-url <url>] [--judge-effort low]",
    "  bun run src/cli.ts scorecard --run-id <id> [--previous <run-id>]",
    "  bun run src/cli.ts climb draw --round <n> [--set climb|heldOut|all] [--briefs a,b] [--draws 1] [--parallel 16] [--timeout-min 45] [--settings <claude settings.json>]",
    "  bun run src/cli.ts climb render --round <n> [--lint-root <canvas checkout>]",
    "  bun run src/cli.ts climb score --round <n> --stage 1|2|3 [--climb-root <dir>] [--sets <sets.json>]",
    "  bun run src/cli.ts climb frozen freeze --round <n> --out <set dir> [--climb-root <dir>]",
    "  bun run src/cli.ts climb frozen render --from <round, set or board dir> --out <dir> [--canvas-root <canvas checkout>]",
    "  bun run src/cli.ts climb frozen tighten --from <round, set or board dir> --out <dir> --old-root <canvas checkout> [--new-root <canvas checkout>]",
    "  bun run src/cli.ts climb pairs --before <render dir> --after <render dir> --out <pairs dir> [--before-sub <name>] [--after-sub <name>] [--redraw]",
    "  bun run src/cli.ts climb tally --dir <pairs dir>",
  ].join("\n");
}

function valueAfter(argv: string[], index: number, flag: string): Effect.Effect<string, InvalidInput> {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) return Effect.fail(new InvalidInput({ message: `${flag} requires a value` }));
  return Effect.succeed(value);
}

function positiveInteger(value: string, flag: string): Effect.Effect<number, InvalidInput> {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return Effect.fail(new InvalidInput({ message: `${flag} must be a positive integer` }));
  return Effect.succeed(parsed);
}

const parseJudgeArgs = Effect.fn("parseJudgeArgs")(function* (argv: string[]) {
  let runId: string | undefined;
  let scenario: string | undefined;
  let concurrency = 30;
  const client: JudgeClientConfig = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] ?? "";
    if (flag === "--run-id") {
      runId = yield* valueAfter(argv, index, flag);
      index += 1;
    } else if (flag === "--scenario") {
      scenario = yield* valueAfter(argv, index, flag);
      index += 1;
    } else if (flag === "--judge-concurrency") {
      concurrency = yield* positiveInteger(yield* valueAfter(argv, index, flag), flag);
      index += 1;
    } else if (flag === "--judge-model") {
      client.model = yield* valueAfter(argv, index, flag);
      index += 1;
    } else if (flag === "--judge-base-url") {
      client.baseUrl = yield* valueAfter(argv, index, flag);
      index += 1;
    } else if (flag === "--judge-effort") {
      const effort = (yield* valueAfter(argv, index, flag)) as ReasoningEffort;
      if (!EFFORTS.has(effort)) return yield* new InvalidInput({ message: `Unsupported judge effort: ${effort}` });
      client.effort = effort;
      index += 1;
    } else {
      return yield* new InvalidInput({ message: `Unknown judge argument: ${flag}` });
    }
  }
  if (!runId) return yield* new InvalidInput({ message: `Missing --run-id\n\n${usage()}` });
  if (!/^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9._-]*$/.test(runId)) {
    return yield* new InvalidInput({ message: `Invalid run id: ${runId}` });
  }
  const args: JudgeArgs = { runId, scenario, concurrency, client };
  return args;
});

const scenariosForRun = Effect.fn("scenariosForRun")(function* (runId: string, requested?: string) {
  const runDir = resolve(RUNS_ROOT, runId);
  if (!existsSync(runDir)) return yield* new MissingPath({ message: `Run directory does not exist: ${runDir}` });
  const progressPath = resolve(runDir, "run_progress.json");
  const progress = (yield* parseJsonRaw(yield* readText(progressPath))) as {
    run_id?: unknown;
    scenarios?: unknown;
  };
  if (progress.run_id !== runId) {
    return yield* new InvalidInput({
      message: `${progressPath} has run_id ${JSON.stringify(progress.run_id)}, expected ${runId}`,
    });
  }
  if (
    progress.scenarios === null ||
    typeof progress.scenarios !== "object" ||
    Array.isArray(progress.scenarios)
  ) {
    return yield* new InvalidInput({ message: `${progressPath} has no scenario records` });
  }
  const recordedScenarios = Object.keys(progress.scenarios);
  if (requested) {
    if (!recordedScenarios.includes(requested)) {
      return yield* new InvalidInput({ message: `Scenario ${requested} is not recorded in ${progressPath}` });
    }
    recordedScenarios.splice(0, recordedScenarios.length, requested);
  }
  for (const scenario of recordedScenarios) {
    const scenarioDir = resolve(runDir, scenario);
    if (dirname(scenarioDir) !== runDir || !existsSync(scenarioDir)) {
      return yield* new MissingPath({ message: `Scenario directory does not exist: ${scenarioDir}` });
    }
  }
  return recordedScenarios;
});

const runJudgeCommand = Effect.fn("runJudgeCommand")(function* (argv: string[]) {
  const args = yield* parseJudgeArgs(argv);
  const scenarios = yield* scenariosForRun(args.runId, args.scenario);
  if (scenarios.length === 0) return yield* new MissingPath({ message: `No scenario directories found for ${args.runId}` });
  const runner = yield* createJudgeRunner({
    concurrency: args.concurrency,
    client: args.client,
  });
  const results = yield* Effect.forEach(
    scenarios,
    (scenario) => runner.runScenario({ runId: args.runId, scenario }),
    { concurrency: "unbounded" },
  );
  yield* reconcileJudgeProgress({
    runDir: resolve(RUNS_ROOT, args.runId),
    runId: args.runId,
    scenarios,
  });
  for (const envelopes of results) {
    const summary = envelopes
      .map((envelope) => `${envelope.axis.toUpperCase()}=${envelope.score ?? "SKIPPED"}`)
      .join(" ");
    yield* Console.log(`${envelopes[0]?.scenario ?? "unknown"} ${summary}`);
  }
});

/** The runner's commands: `judge`, `scorecard`, `climb` and `--help`. */
export const main = Effect.fn("main")(function* (argv: string[]) {
  const [subcommand, ...rest] = argv;
  if (subcommand === "judge") return yield* runJudgeCommand(rest);
  if (subcommand === "scorecard") return yield* Effect.asVoid(runScorecardSubcommand(rest));
  if (subcommand === "climb") return yield* climbCommand(rest);
  if (subcommand === "--help" || subcommand === "-h") return yield* Console.log(usage());
  return yield* new InvalidInput({ message: usage() });
});

/** The one place that turns a failure into what a person sees: its message on stderr, then exit 1. */
const report = (cause: Cause.Cause<unknown>) => {
  if (Cause.hasInterruptsOnly(cause)) return Effect.void;
  const error = Cause.squash(cause);
  if (error instanceof CommandFailed) return Effect.void;
  return Console.error(error instanceof Error ? error.message : String(error));
};

if (import.meta.main) {
  main(process.argv.slice(2)).pipe(
    Effect.tapCause(report),
    Effect.provide(BunServices.layer),
    BunRuntime.runMain({ disableErrorReporting: true }),
  );
}
