/// <reference types="bun" />

import { expect, it } from "bun:test";
import { checkPlaceIds, type PlaceTestElement } from "@codecaine-ai/design-system/place";
import { HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";

import { EvalsPageMessage, EvalsPageNoDeps, LoadEvalRun, LoadEvalRuns } from "./index.ts";
import type { EvalRunDetail, EvalRunSummary } from "./types";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const summary = (run_id: string, status = "complete"): EvalRunSummary => ({
  run_id,
  status,
  started_at: null,
  finished_at: null,
  scenario_count: 0,
  has_scorecard: false,
  mean_score: null,
});

const detail = (run_id: string, status = "complete"): EvalRunDetail => ({
  run_id,
  status,
  progress: null,
  scorecard: null,
  fingerprint_md: null,
  scenarios: [],
  live: null,
});

const load = (runId: string, request: number, silent = false) => LoadEvalRun.make({ runId, request, silent });

it.each([
  ["succeeds", true],
  ["fails", false],
] as const)("story: keeps the selected run's details when the previous request %s late", (_outcome, succeeds) =>
  run(Effect.gen(function* () {
    const s = yield* Story.make(EvalsPageNoDeps, { refreshSignal: 0 });
    s.resolve(LoadEvalRuns, EvalsPageMessage.SucceededLoadEvalRuns({ runs: [summary("run-A"), summary("run-B")] }));
    // The first run is selected and its detail requested.
    expect(s.model.selectedRunId).toBe("run-A");
    s.keepPending(load("run-A", 0));
    s.send(EvalsPageMessage.ClickedRun({ runId: "run-B" }));
    expect(s.model.detailState).toBe("loading");
    expect(s.model.detail).toBeNull();
    s.resolve(load("run-B", 1), EvalsPageMessage.SucceededLoadEvalRun({ request: 1, detail: detail("run-B") }));
    expect(s.model.detail?.run_id).toBe("run-B");

    // run-A answers late: it no longer counts.
    s.resolve(
      load("run-A", 0),
      succeeds
        ? EvalsPageMessage.SucceededLoadEvalRun({ request: 0, detail: detail("run-A") })
        : EvalsPageMessage.FailedLoadEvalRun({ request: 0, silent: false }),
    );
    expect(s.model.selectedRunId).toBe("run-B");
    expect(s.model.detail?.run_id).toBe("run-B");

    // A refresh reloads the runs and the selected run, keeping its detail on screen meanwhile.
    s.props({ refreshSignal: 1 });
    s.send(EvalsPageMessage.ChangedRefreshSignal({ signal: 1 }));
    expect(s.model.detail?.run_id).toBe("run-B");
    s.resolve(LoadEvalRuns, EvalsPageMessage.SucceededLoadEvalRuns({ runs: [summary("run-A"), summary("run-B")] }));
    s.resolve(load("run-B", 2), EvalsPageMessage.FailedLoadEvalRun({ request: 2, silent: false }));
    expect(s.model.detailState).toBe("error");
    expect(s.model.detail).toBeNull();
  })));

it.each(["manual refresh", "request deadline"] as const)("story: recovers from a pending poll after %s", (recovery) =>
  run(Effect.gen(function* () {
    const s = yield* Story.make(EvalsPageNoDeps, { refreshSignal: 0 });
    s.resolve(LoadEvalRuns, EvalsPageMessage.SucceededLoadEvalRuns({ runs: [summary("run-A", "running")] }));
    s.resolve(load("run-A", 0), EvalsPageMessage.SucceededLoadEvalRun({ request: 0, detail: detail("run-A", "running") }));
    expect(s.model.detail?.status).toBe("running");

    // A poll while the run executes.
    s.send(EvalsPageMessage.TickedPoll());
    expect(s.model.pendingRequest).toBe(1);
    s.keepPending(load("run-A", 1, true));
    // A second poll waits for the pending one.
    s.send(EvalsPageMessage.TickedPoll());
    expect(s.model.pendingRequest).toBe(1);

    if (recovery === "request deadline") {
      // The stuck poll fails at its deadline, so the next poll goes out.
      s.resolve(load("run-A", 1, true), EvalsPageMessage.FailedLoadEvalRun({ request: 1, silent: true }));
      expect(s.model.detail?.status).toBe("running");
      s.send(EvalsPageMessage.TickedPoll());
      s.resolve(load("run-A", 2, true), EvalsPageMessage.SucceededLoadEvalRun({ request: 2, detail: detail("run-A", "completed") }));
      expect(s.model.detail?.status).toBe("completed");
    } else {
      // A refresh supersedes the stuck poll.
      s.props({ refreshSignal: 1 });
      s.send(EvalsPageMessage.ChangedRefreshSignal({ signal: 1 }));
      s.resolve(LoadEvalRuns, EvalsPageMessage.SucceededLoadEvalRuns({ runs: [summary("run-A", "running")] }));
      s.resolve(load("run-A", 2), EvalsPageMessage.SucceededLoadEvalRun({ request: 2, detail: detail("run-A", "completed") }));
      expect(s.model.detail?.status).toBe("completed");
      // The superseded poll answers last: it no longer counts.
      s.resolve(load("run-A", 1, true), EvalsPageMessage.SucceededLoadEvalRun({ request: 1, detail: detail("run-A", "running") }));
      expect(s.model.detail?.status).toBe("completed");
    }
  })));

it("story: the lightbox opens from a render and closes on Escape or a click", () =>
  run(Effect.gen(function* () {
    const s = yield* Story.make(EvalsPageNoDeps, { refreshSignal: 0 });
    s.resolve(LoadEvalRuns, EvalsPageMessage.SucceededLoadEvalRuns({ runs: [] }));
    const lightbox = { src: "/api/evals/runs/r/files/s/final.png", caption: "r · s · final" };
    s.send(EvalsPageMessage.ClickedRender({ lightbox }));
    expect(s.model.lightbox).toEqual(lightbox);
    s.send(EvalsPageMessage.PressedEscape());
    expect(s.model.lightbox).toBeNull();
    s.send(EvalsPageMessage.ClickedRender({ lightbox }));
    s.send(EvalsPageMessage.ClickedLightbox());
    expect(s.model.lightbox).toBeNull();
  })));

it("scene: each run row and the open run name their eval run to a screen capture", () =>
  run(Effect.gen(function* () {
    const s = yield* HtmlScene.make(EvalsPageNoDeps, { refreshSignal: 0 });
    s.resolve(LoadEvalRuns, EvalsPageMessage.SucceededLoadEvalRuns({ runs: [summary("run-0042"), summary("run-0043")] }))
      .resolve(load("run-0042", 0), EvalsPageMessage.SucceededLoadEvalRun({ request: 0, detail: detail("run-0042") }));
    expect(s.all(Locator.attr("aria-pressed")).map((row) => row.attrs?.id)).toEqual(["eval-run:run-0042", "eval-run:run-0043"]);
    // The open run's detail pane carries the same place as its row.
    expect(s.all(Locator.attr("id", "eval-run:run-0042")).length).toBe(2);
    expect(checkPlaceIds(s.root as PlaceTestElement)).toEqual([]);
  })));
