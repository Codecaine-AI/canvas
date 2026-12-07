import { placeAttrs } from "@codecaine-ai/design-system/place";
import { Badge } from "@codecaine-ai/canvas/ui/badge";
import type { Html } from "@effect/ui/html";
import type { EvalRunDetail, Lightbox, ScorecardScenario } from "../../types";
import { fingerprintSummary, runFileUrl, statusBadgeVariant } from "../../utils";
import { ScenarioCard } from "./_components/ScenarioCard";

export type RunDetailProps<M> = {
  detail: EvalRunDetail;
  /** Each card's picked stage, by `<run id>:<scenario id>`. */
  pickedStages: Readonly<Record<string, string>>;
  onPickStage: (cardKey: string, stage: string) => M;
  onOpenLightbox: (lightbox: Lightbox) => M;
};

/** A scenario card's key: its picked stage belongs to this run's card only. */
const scenarioCardKey = (runId: string, scenarioId: string): string => `${runId}:${scenarioId}`;

export const RunDetail = <M>(h: Html.H<M>, { detail, pickedStages, onPickStage, onOpenLightbox }: RunDetailProps<M>) => {
  const scorecard = detail.scorecard;
  const fingerprint = fingerprintSummary(detail);
  const sessions = scorecard?.sessions;
  const runFlags = scorecard?.means?.flags ?? [];
  const axisOrder = (scorecard?.axes ?? [])
    .slice()
    .sort((a, b) => a.order - b.order)
    .map(({ code }) => code);
  const scorecardById = new Map<string, ScorecardScenario>();
  for (const scenario of scorecard?.scenarios ?? []) scorecardById.set(scenario.id, scenario);
  // Scenario directories on disk first, then scorecard-only rows (a scenario
  // the scorecard tracks but the runner never got to write).
  const scenarioIds = detail.scenarios.map(({ scenario }) => scenario);
  const seen = new Set(scenarioIds);
  for (const scenario of scorecard?.scenarios ?? []) {
    if (!seen.has(scenario.id)) scenarioIds.push(scenario.id);
  }

  return h.div.attrs(placeAttrs("eval-run", detail.run_id, "group")).class("flex flex-col gap-5").children(
    h.section.class("flex flex-col gap-2 rounded border border-border bg-card p-4").children(
      h.div.class("flex flex-wrap items-center gap-2").children(
        h.h2.class("font-mono text-ui-lg font-semibold text-ink").children(detail.run_id),
        Badge(h, { variant: statusBadgeVariant(detail.status) }).key("status").children(detail.status),
        runFlags.map((flag) => Badge(h, { variant: "destructive" }).key(`flag:${flag}`).children(flag)),
        detail.live &&
          Badge(h, { variant: detail.live.available ? "secondary" : "ghost" })
            .key("live")
            .children(detail.live.available ? "live boards up" : "live boards down"),
      ),
      fingerprint && h.p.class("font-mono text-ui-xs text-muted-foreground").children(fingerprint),
      h.div.class("flex flex-wrap items-center gap-x-4 gap-y-1 text-ui-xs text-muted-foreground").children(
        sessions &&
          h.span.children(
            `sessions: ${sessions.ok ?? 0} ok / ${sessions.rejected ?? 0} rejected / ${sessions.abandoned ?? 0} abandoned / ${
              sessions.invalidInfra ?? 0
            } infra`,
          ),
        h.a
          .key("fingerprint")
          .class("underline underline-offset-2 hover:text-foreground")
          .attr("href", runFileUrl(detail.run_id, "fingerprint.md"))
          .attr("target", "_blank")
          .attr("rel", "noreferrer")
          .children("fingerprint.md"),
        h.a
          .key("scorecard")
          .class("underline underline-offset-2 hover:text-foreground")
          .attr("href", runFileUrl(detail.run_id, "scorecard.md"))
          .attr("target", "_blank")
          .attr("rel", "noreferrer")
          .children("scorecard.md"),
      ),
    ),
    h.div
      .class("grid gap-4")
      // A track never wider than the pane, so a narrow window does not scroll sideways.
      .style({ gridTemplateColumns: "repeat(auto-fill, minmax(min(340px, 100%), 1fr))" })
      .children(
        scenarioIds.map((scenarioId) => {
          const cardKey = scenarioCardKey(detail.run_id, scenarioId);
          return ScenarioCard(h, {
            detail,
            scenarioId,
            axisOrder,
            scorecardScenario: scorecardById.get(scenarioId) ?? null,
            pickedStage: pickedStages[cardKey],
            onPickStage: (stage) => onPickStage(cardKey, stage),
            onOpenLightbox,
          }).key(cardKey);
        }),
      ),
  );
};
