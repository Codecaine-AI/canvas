import { resolve } from "node:path";
import { Effect } from "effect";

import { AXIS_CODES } from "../contract.ts";
import { atomicWrite, InvalidInput, isNotFound, parseJsonRaw, readText } from "../lib/files.ts";

type JsonRecord = Record<string, unknown>;

export interface JudgeProgressResult {
  gradedScenarios: string[];
  runStatus: string;
}

/**
 * Mark each failed scenario whose six verdicts are now complete as graded, and the run as completed
 * when no scenario is failed or pending. Writes run_progress.json only when something changed.
 */
export const reconcileJudgeProgress = Effect.fn("reconcileJudgeProgress")(function* (options: {
  runDir: string;
  runId: string;
  scenarios: string[];
}) {
  const progressPath = resolve(options.runDir, "run_progress.json");
  const source = yield* readText(progressPath);
  const progress = yield* asRecord(yield* parseJsonRaw(source), progressPath);
  if (progress.run_id !== options.runId) {
    return yield* new InvalidInput({
      message: `${progressPath} has run_id ${JSON.stringify(progress.run_id)}, expected ${options.runId}`,
    });
  }
  const scenarios = yield* asRecord(progress.scenarios, `${progressPath} scenarios`);
  const originalRunStatus = progress.status;
  const gradedScenarios: string[] = [];

  for (const scenario of options.scenarios) {
    const scenarioProgress = yield* asRecord(
      scenarios[scenario],
      `${progressPath} scenario ${scenario}`,
    );
    if (
      scenarioProgress.status === "failed" &&
      (yield* hasCompleteVerdictSet(options.runDir, options.runId, scenario))
    ) {
      scenarioProgress.status = "graded";
      gradedScenarios.push(scenario);
    }
  }

  const remainingStatuses: unknown[] = [];
  for (const value of Object.values(scenarios)) {
    remainingStatuses.push((yield* asRecord(value, `${progressPath} scenario`)).status);
  }
  if (
    !remainingStatuses.some((status) =>
      status === "failed" || status === "pending"
    )
  ) {
    progress.status = "completed";
  }

  if (gradedScenarios.length > 0 || progress.status !== originalRunStatus) {
    yield* atomicWrite(progressPath, `${JSON.stringify(progress, null, 2)}\n`);
  }

  const result: JudgeProgressResult = {
    gradedScenarios,
    runStatus: typeof progress.status === "string" ? progress.status : "unknown",
  };
  return result;
});

/** One axis verdict is complete when its file is this run's, this scenario's and this axis's, with no ERROR flag. */
const hasVerdict = Effect.fn("hasVerdict")(function* (runDir: string, runId: string, scenario: string, axis: string) {
  const path = resolve(runDir, scenario, `judge-${axis}.json`);
  const source = yield* readText(path).pipe(
    Effect.catchTag("IoFailed", (error) => isNotFound(error) ? Effect.succeed(null) : Effect.fail(error)),
  );
  if (source === null) return false;
  const parsed = yield* parseJsonRaw(source).pipe(Effect.orElseSucceed(() => null));
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return false;
  }
  const envelope = parsed as JsonRecord;
  const flags = envelope.flags;
  return envelope.run_id === runId &&
    envelope.scenario === scenario &&
    envelope.axis === axis &&
    Array.isArray(flags) &&
    flags.every((flag) =>
      typeof flag === "string" && !/^ERROR(?:\b|\()/i.test(flag.trim())
    );
});

const hasCompleteVerdictSet = (runDir: string, runId: string, scenario: string) =>
  Effect.forEach(AXIS_CODES, (axis) => hasVerdict(runDir, runId, scenario, axis), { concurrency: "unbounded" })
    .pipe(Effect.map((complete) => complete.every(Boolean)));

function asRecord(value: unknown, source: string): Effect.Effect<JsonRecord, InvalidInput> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return Effect.fail(new InvalidInput({ message: `${source} must contain a JSON object` }));
  }
  return Effect.succeed(value as JsonRecord);
}
