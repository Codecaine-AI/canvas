/// <reference types="bun" />

import { expect, it, spyOn } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EvalsPage } from "./index";
import type { EvalRunDetail, EvalRunSummary } from "./types";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it.each([
  ["succeeds", 200],
  ["fails", 500],
] as const)("keeps the selected run's details when the previous request %s late", async (_outcome, status) => {
  const runs: EvalRunSummary[] = ["run-A", "run-B"].map((run_id) => ({
    run_id, status: "complete", started_at: null, finished_at: null,
    scenario_count: 0, has_scorecard: false, mean_score: null,
  }));
  const pending = new Map<string, (response: Response) => void>();
  const http: { fetch(input: RequestInfo | URL): Promise<Response> } = globalThis;
  const fetchStub = spyOn(http, "fetch").mockImplementation(async (input) => {
    const path = String(input);
    if (path === "/api/evals/runs") return Response.json({ runs });
    const run = runs.find(({ run_id }) => path === `/api/evals/runs/${run_id}`);
    if (!run) throw new Error(`Unexpected request: ${path}`);
    return new Promise<Response>((resolve) => pending.set(run.run_id, resolve));
  });
  function respond(run_id: string, status = 200) {
    const resolve = pending.get(run_id);
    if (!resolve) throw new Error(`No outstanding detail request for ${run_id}`);
    pending.delete(run_id);
    resolve(Response.json({
      run_id, status: "complete", progress: null, scorecard: null,
      fingerprint_md: null, scenarios: [], live: null,
    } satisfies EvalRunDetail, { status }));
  }

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<EvalsPage />));
    expect(pending.has("run-A")).toBe(true);
    const selectB = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("run-B"),
    );
    if (!selectB) throw new Error("Missing run-B button");
    await act(async () => selectB.click());
    expect(container.textContent).toContain("Loading run...");
    await act(async () => respond("run-B"));
    expect(container.querySelector("h2")?.textContent).toBe("run-B");

    await act(async () => respond("run-A", status));
    expect(selectB.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("h2")?.textContent).toBe("run-B");

    await act(async () => root.render(<EvalsPage refreshSignal={1} />));
    expect(container.querySelector("h2")?.textContent).toBe("run-B");
    await act(async () => respond("run-B", 500));
    expect(container.textContent).toContain("Could not load this run.");
    expect(container.querySelector("h2")).toBeNull();
  } finally {
    act(() => root.unmount());
    fetchStub.mockRestore();
  }
});
