import { Duration, Effect } from "effect";
import { fetchJson, StudioHttpError } from "@/shared/http";
import type { EvalRunDetail, EvalRunSummary } from "./types";

const DETAIL_REQUEST_TIMEOUT = Duration.seconds(30);

export const fetchEvalRuns: Effect.Effect<EvalRunSummary[], StudioHttpError> = Effect.map(
  fetchJson<{ runs: EvalRunSummary[] }>("/api/evals/runs"),
  (result) => result.runs,
);

/** One run's detail; a request still open after 30 s fails, so a stuck poll frees the next one. */
export const fetchEvalRun = (runId: string): Effect.Effect<EvalRunDetail, StudioHttpError> =>
  fetchJson<EvalRunDetail>(`/api/evals/runs/${encodeURIComponent(runId)}`).pipe(
    Effect.timeoutOrElse({
      duration: DETAIL_REQUEST_TIMEOUT,
      orElse: () => Effect.fail(new StudioHttpError({ message: "The run detail request timed out." })),
    }),
  );
