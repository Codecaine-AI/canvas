import { placeAttrs } from "@codecaine-ai/design-system/place";
import { Badge } from "@codecaine-ai/canvas/ui/badge";
import type { Html } from "@effect/ui/html";
import type { EvalRunSummary } from "../../types";
import { formatDate, formatScore, statusBadgeVariant } from "../../utils";

export type RunListProps<M> = {
  runs: ReadonlyArray<EvalRunSummary>;
  runsState: "loading" | "idle" | "error";
  selectedRunId: string | null;
  onSelect: (runId: string) => M;
};

export const RunList = <M>(h: Html.H<M>, { runs, runsState, selectedRunId, onSelect }: RunListProps<M>) =>
  h.section
    .attr("aria-label", "Eval runs")
    .class("studio-evals-runs w-72 shrink-0 overflow-y-auto border-r border-border p-3")
    .children(
      runsState === "loading" && runs.length === 0
        ? h.p.class("p-2 text-ui-lg text-muted-foreground").children("Loading runs...")
        : runsState === "error"
        ? h.p.class("p-2 text-ui-lg text-destructive").children(
          "Could not load eval runs. Is the studio server running with dev pages?",
        )
        : runs.length === 0
        ? h.p.class("p-2 text-ui-lg text-muted-foreground").children("No eval runs yet.")
        : h.ul.class("flex flex-col gap-1").children(
          runs.map((run) =>
            h.li.key(run.run_id).children(
              h.button
                .attr("type", "button")
                .attrs(placeAttrs("eval-run", run.run_id))
                .on("click", onSelect(run.run_id))
                .attr("aria-pressed", run.run_id === selectedRunId ? "true" : "false")
                .class(
                  `w-full rounded border px-3 py-2 text-left transition-colors ${
                    run.run_id === selectedRunId ? "border-border bg-muted" : "border-transparent hover:bg-muted/50"
                  }`,
                )
                .children(
                  h.span.class("block truncate font-mono text-ui-xs font-medium").children(run.run_id),
                  h.span.class("mt-1.5 flex items-center gap-1.5").children(
                    Badge(h, { variant: statusBadgeVariant(run.status) }).children(run.status),
                    run.mean_score !== null && Badge(h, { variant: "secondary" }).children(`mean ${formatScore(run.mean_score)}`),
                  ),
                  h.span.class("mt-1 block text-ui-2xs text-muted-foreground").children(
                    `${formatDate(run.started_at)} · ${run.scenario_count} scenario${run.scenario_count === 1 ? "" : "s"}${
                      run.has_scorecard ? "" : " · no scorecard"
                    }`,
                  ),
                ),
            )
          ),
        ),
    );
