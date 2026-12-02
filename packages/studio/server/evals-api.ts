import { get as httpGet } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, resolve, sep } from "node:path";
import { Data, Effect, Option, Schema } from "effect";
import { access, readdirEntries, readdirNames, readFileUtf8, realpath, stat } from "./node-fs";
import { jsonReply, runMiddleware, type HttpReply } from "./send-json";

/**
 * Eval-runs read API for the dev-gated Evals page. Serves the historical run
 * artifacts the eval-suite runner writes under packages/eval-suite/runs/:
 *
 *   /api/evals/runs                     run listing, newest first
 *   /api/evals/runs/:id                 progress + scorecard + scenario manifest
 *   /api/evals/runs/:id/files/<path>    raw artifact files (png/json/md/log)
 *
 * Read-only by design — a suite run may be writing these directories while
 * studio reads them, so every file is re-read per request (no caching) and
 * partial/missing artifacts degrade to nulls instead of errors.
 */

const RUN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const FILE_SEGMENT_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const STAGE_FILE_PATTERN = /^(stage0|e\d+)\.(png|json)$/;
const JUDGE_FILE_PATTERN = /^judge-([a-z0-9]+)\.json$/;

/**
 * The eval file API that serves live boards while a suite run is active. The
 * runner spawns it per run on an ephemeral port and records the origin in
 * `services/identity.json`; this constant is only the fallback for older runs
 * recorded before that file existed.
 */
const LIVE_EVAL_API_ORIGIN = "http://127.0.0.1:4010";
const LIVE_PROBE_TIMEOUT_MS = 400;
const LOOPBACK_ORIGIN_PATTERN = /^http:\/\/127\.0\.0\.1:\d{1,5}$/;

const FILE_CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".json": "application/json; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
};

const EvalRunSummary = Schema.Struct({
  run_id: Schema.mutableKey(Schema.String),
  status: Schema.mutableKey(Schema.String),
  started_at: Schema.mutableKey(Schema.NullOr(Schema.String)),
  finished_at: Schema.mutableKey(Schema.NullOr(Schema.String)),
  scenario_count: Schema.mutableKey(Schema.Number),
  has_scorecard: Schema.mutableKey(Schema.Boolean),
  mean_score: Schema.mutableKey(Schema.NullOr(Schema.Number))
})
type EvalRunSummary = typeof EvalRunSummary.Type

const EvalStage = Schema.Struct({
  name: Schema.mutableKey(Schema.String),
  png: Schema.mutableKey(Schema.Boolean)
})
type EvalStage = typeof EvalStage.Type

const EvalJudge = Schema.Struct({
  axis: Schema.mutableKey(Schema.String),
  score: Schema.mutableKey(Schema.NullOr(Schema.Number)),
  flags: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String)))
})
type EvalJudge = typeof EvalJudge.Type

const EvalScenarioManifest = Schema.Struct({
  scenario: Schema.mutableKey(Schema.String),
  stages: Schema.mutableKey(Schema.mutable(Schema.Array(EvalStage))),
  judges: Schema.mutableKey(Schema.mutable(Schema.Array(EvalJudge)))
})
type EvalScenarioManifest = typeof EvalScenarioManifest.Type

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** A request URL with a malformed escape. Answered 400 with the message. */
class BadRequest extends Data.TaggedError("BadRequest")<{ readonly message: string }> {}

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** A run artifact's JSON, or null when it is missing, unreadable, or malformed. */
const readJsonFile = (filePath: string): Effect.Effect<unknown> =>
  readFileUtf8(filePath).pipe(
    Effect.flatMap((raw) => decodeJson(raw)),
    Effect.orElseSucceed((): unknown => null),
  );

const readTextFile = (filePath: string): Effect.Effect<string | null> =>
  readFileUtf8(filePath).pipe(Effect.orElseSucceed((): string | null => null));

const fileExists = (filePath: string): Effect.Effect<boolean> =>
  stat(filePath).pipe(
    Effect.map((fileStat) => fileStat.isFile()),
    Effect.orElseSucceed(() => false),
  );

const canAccess = (filePath: string): Effect.Effect<boolean> =>
  access(filePath).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** Mean of the per-axis mean scores in scorecard.json, or null when empty. */
function scorecardMeanScore(scorecard: unknown): number | null {
  if (!isRecord(scorecard) || !isRecord(scorecard.means)) return null;
  const scores = scorecard.means.scores;
  if (!isRecord(scores)) return null;
  const values = Object.values(scores).filter(
    (value): value is number => typeof value === "number" && Number.isFinite(value),
  );
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function stageSortKey(name: string): number {
  return name === "stage0" ? -1 : Number.parseInt(name.slice(1), 10);
}

const listScenarioDirs = Effect.fn("listScenarioDirs")(function* (runDir: string) {
  const entries = yield* readdirEntries(runDir).pipe(Effect.option);
  if (Option.isNone(entries)) return [];
  // A scenario directory is recognized structurally — by the artifacts the
  // runner writes into it — so any scenario naming scheme works.
  const names: string[] = [];
  for (const entry of entries.value) {
    if (!entry.isDirectory() || !FILE_SEGMENT_PATTERN.test(entry.name)) continue;
    const markers = ["scenario_result.json", "scenario.log", "sessions.md"];
    const present = yield* Effect.forEach(markers, (marker) => canAccess(join(runDir, entry.name, marker)), {
      concurrency: "unbounded",
    });
    if (present.some(Boolean)) names.push(entry.name);
  }
  return names.sort((a, b) => a.localeCompare(b));
});

const scenarioManifest = Effect.fn("scenarioManifest")(function* (runDir: string, scenario: string) {
  // A scenario directory can vanish or be unreadable mid-run; report it empty.
  const entries = yield* readdirNames(resolve(runDir, scenario)).pipe(Effect.orElseSucceed((): string[] => []));

  const stagesByName = new Map<string, EvalStage>();
  for (const entry of entries) {
    const [, name, extension] = entry.match(STAGE_FILE_PATTERN) ?? [];
    if (name === undefined) continue;
    const stage = stagesByName.get(name) ?? { name, png: false };
    if (extension === "png") stage.png = true;
    stagesByName.set(name, stage);
  }
  const stages = [...stagesByName.values()].sort(
    (a, b) => stageSortKey(a.name) - stageSortKey(b.name),
  );

  const judges: EvalJudge[] = [];
  for (const entry of entries.sort()) {
    const [, axis] = entry.match(JUDGE_FILE_PATTERN) ?? [];
    if (axis === undefined) continue;
    const parsed = yield* readJsonFile(resolve(runDir, scenario, entry));
    judges.push({
      axis,
      score:
        isRecord(parsed) && typeof parsed.score === "number" ? parsed.score : null,
      flags:
        isRecord(parsed) && Array.isArray(parsed.flags)
          ? parsed.flags.filter((flag): flag is string => typeof flag === "string")
          : [],
    });
  }

  const manifest: EvalScenarioManifest = { scenario, stages, judges };
  return manifest;
});

const summarizeRun = Effect.fn("summarizeRun")(function* (runsDir: string, runId: string) {
  const runDir = resolve(runsDir, runId);
  const progress = yield* readJsonFile(resolve(runDir, "run_progress.json"));
  const hasScorecard = yield* fileExists(resolve(runDir, "scorecard.json"));
  const scorecard = hasScorecard
    ? yield* readJsonFile(resolve(runDir, "scorecard.json"))
    : null;
  const scenarios = yield* listScenarioDirs(runDir);

  const progressRecord = isRecord(progress) ? progress : null;
  const summary: EvalRunSummary = {
    run_id: runId,
    status: stringOrNull(progressRecord?.status) ?? "unknown",
    started_at: stringOrNull(progressRecord?.started_at),
    finished_at: stringOrNull(progressRecord?.finished_at),
    scenario_count: scenarios.length,
    has_scorecard: hasScorecard,
    mean_score: scorecardMeanScore(scorecard),
  };
  return summary;
});

/** The run's own eval file API origin, when it recorded one. */
const recordedLiveEvalApiOrigin = Effect.fn("recordedLiveEvalApiOrigin")(function* (runDir: string) {
  const identity = yield* readJsonFile(resolve(runDir, "services", "identity.json"));
  if (!isRecord(identity) || !Array.isArray(identity.services)) return null;
  for (const service of identity.services) {
    if (!isRecord(service) || service.name !== "eval file API") continue;
    const origin = service.origin;
    if (typeof origin === "string" && LOOPBACK_ORIGIN_PATTERN.test(origin)) {
      return origin;
    }
  }
  return null;
});

/** True when the live eval file API answers within the timeout. */
const probeLiveEvalApi = (origin: string): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    const request = httpGet(
      origin,
      { timeout: LIVE_PROBE_TIMEOUT_MS },
      (response) => {
        response.resume();
        resume(Effect.succeed(true));
      },
    );
    request.on("timeout", () => request.destroy());
    request.on("error", () => resume(Effect.succeed(false)));
    return Effect.sync(() => request.destroy());
  });

const handleListRuns = Effect.fn("handleListRuns")(function* (runsDir: string) {
  const entries = yield* readdirEntries(runsDir).pipe(Effect.option);
  if (Option.isNone(entries)) return jsonReply(200, { runs: [] });

  const runs: (EvalRunSummary & { sort_key: string })[] = [];
  for (const entry of entries.value) {
    if (!entry.isDirectory() || !RUN_ID_PATTERN.test(entry.name)) continue;
    const summary = yield* summarizeRun(runsDir, entry.name);
    // Sort keyless runs last; the listing itself should still include them.
    const mtime = yield* stat(resolve(runsDir, entry.name)).pipe(
      Effect.map((runStat) => runStat.mtime.toISOString()),
      Effect.orElseSucceed(() => ""),
    );
    runs.push({ ...summary, sort_key: summary.started_at ?? mtime });
  }
  runs.sort((a, b) => b.sort_key.localeCompare(a.sort_key));
  return jsonReply(200, {
    runs: runs.map(({ sort_key: _sortKey, ...summary }) => summary),
  });
});

const handleRunDetail = Effect.fn("handleRunDetail")(function* (runsDir: string, runId: string) {
  const runDir = resolve(runsDir, runId);
  const isRunDir = yield* stat(runDir).pipe(
    Effect.map((runStat) => runStat.isDirectory()),
    Effect.orElseSucceed(() => false),
  );
  if (!isRunDir) return jsonReply(404, { error: "Run not found." });

  const progress = yield* readJsonFile(resolve(runDir, "run_progress.json"));
  const scorecard = yield* readJsonFile(resolve(runDir, "scorecard.json"));
  const fingerprintMd = yield* readTextFile(resolve(runDir, "fingerprint.md"));
  const scenarioIds = yield* listScenarioDirs(runDir);
  const scenarios: EvalScenarioManifest[] = [];
  for (const scenario of scenarioIds) {
    scenarios.push(yield* scenarioManifest(runDir, scenario));
  }

  const progressRecord = isRecord(progress) ? progress : null;
  const status = stringOrNull(progressRecord?.status) ?? "unknown";
  let live: { available: boolean; origin: string } | null = null;
  if (status === "running") {
    const origin = (yield* recordedLiveEvalApiOrigin(runDir)) ?? LIVE_EVAL_API_ORIGIN;
    live = { available: yield* probeLiveEvalApi(origin), origin };
  }

  return jsonReply(200, {
    run_id: runId,
    status,
    progress: progressRecord,
    scorecard: isRecord(scorecard) ? scorecard : null,
    fingerprint_md: fingerprintMd,
    scenarios,
    live,
  });
});

const NOT_FOUND = jsonReply(404, { error: "Not found." });

const handleRunFile = Effect.fn("handleRunFile")(function* (
  runsDir: string,
  runId: string,
  segments: string[],
) {
  const extension = segments.at(-1)?.match(/(\.[a-z0-9]+)$/)?.[1] ?? "";
  const contentType = FILE_CONTENT_TYPES[extension];
  if (
    segments.length === 0 ||
    !segments.every((segment) => FILE_SEGMENT_PATTERN.test(segment)) ||
    !contentType
  ) {
    return NOT_FOUND;
  }

  const runDir = resolve(runsDir, runId);
  const filePath = resolve(runDir, ...segments);
  const confinedRoot = runDir.endsWith(sep) ? runDir : `${runDir}${sep}`;
  if (!filePath.startsWith(confinedRoot)) {
    return NOT_FOUND;
  }

  // realpath resolves symlinks, so a link pointing outside the run directory
  // fails this containment check even though the literal path passed above.
  const reply = Effect.gen(function* () {
    const realPath = yield* realpath(filePath);
    const realRoot = `${yield* realpath(runDir)}${sep}`;
    if (!realPath.startsWith(realRoot)) return NOT_FOUND;
    const fileStat = yield* stat(realPath);
    if (!fileStat.isFile()) return NOT_FOUND;
    const streamed: HttpReply = {
      status: 200,
      headers: [
        ["content-type", contentType],
        ["content-length", fileStat.size],
        ["cache-control", "no-cache"],
      ],
      file: realPath,
      onError: jsonReply(500, { error: "Read failed." }),
    };
    return streamed;
  });
  return yield* reply.pipe(Effect.orElseSucceed(() => NOT_FOUND));
});

const decodeSegment = (segment: string) =>
  Effect.try({
    try: () => decodeURIComponent(segment),
    catch: (cause) => new BadRequest({ message: cause instanceof Error ? cause.message : String(cause) }),
  });

const handleEvalsRequest = Effect.fn("handleEvalsRequest")(function* (
  req: IncomingMessage,
  requestUrl: string,
  runsDir: string,
) {
  const url = new URL(requestUrl, "http://studio.local");
  const parts = yield* Effect.forEach(url.pathname.split("/").filter(Boolean), decodeSegment);

  if (parts[0] !== "api" || parts[1] !== "evals" || parts[2] !== "runs") {
    return NOT_FOUND;
  }
  if (req.method !== "GET") {
    return jsonReply(405, { error: "Method not allowed." });
  }

  if (parts.length === 3) {
    return yield* handleListRuns(runsDir);
  }

  const runId = parts[3];
  if (runId === undefined || !RUN_ID_PATTERN.test(runId)) {
    return NOT_FOUND;
  }

  if (parts.length === 4) {
    return yield* handleRunDetail(runsDir, runId);
  }

  if (parts[4] === "files" && parts.length > 5) {
    return yield* handleRunFile(runsDir, runId, parts.slice(5));
  }

  return NOT_FOUND;
});

export function createEvalsApiHandler(options: {
  runsDir: string;
}): (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
) => void {
  const { runsDir } = options;

  return (req, res, next) => {
    const requestUrl = req.url;
    if (requestUrl === undefined || !requestUrl.startsWith("/api/evals")) {
      next();
      return;
    }
    runMiddleware(res, handleEvalsRequest(req, requestUrl, runsDir));
  };
}
