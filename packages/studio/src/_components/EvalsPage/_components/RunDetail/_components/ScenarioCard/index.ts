import { Badge } from "@codecaine-ai/canvas/ui/badge";
import type { Html } from "@effect/ui/html";
import type { EvalRunDetail, Lightbox, ScorecardScenario } from "../../../../types";
import { formatScore, runFileUrl, statusBadgeVariant } from "../../../../utils";

export type ScenarioCardProps<M> = {
  detail: EvalRunDetail;
  scenarioId: string;
  axisOrder: ReadonlyArray<string>;
  scorecardScenario: ScorecardScenario | null;
  /** The stage the user picked on this card, if any. */
  pickedStage: string | undefined;
  onPickStage: (stage: string) => M;
  onOpenLightbox: (lightbox: Lightbox) => M;
};

export const ScenarioCard = <M>(h: Html.H<M>, props: ScenarioCardProps<M>) => {
  const { detail, scenarioId, axisOrder, scorecardScenario, pickedStage } = props;
  const manifest = detail.scenarios.find(({ scenario }) => scenario === scenarioId);
  const progressScenario = detail.progress?.scenarios?.[scenarioId];

  const stages = manifest?.stages ?? [];
  const lastRenderedStage = [...stages].reverse().find(({ png }) => png)?.name ?? null;
  const shownStage =
    pickedStage && stages.some(({ name, png }) => name === pickedStage && png) ? pickedStage : lastRenderedStage;

  const judgesByAxis = new Map((manifest?.judges ?? []).map((judge) => [judge.axis.toUpperCase(), judge]));
  const axes = axisOrder.length > 0 ? axisOrder : [...judgesByAxis.keys()].sort();
  const judgeFlags = (manifest?.judges ?? []).flatMap(({ axis, flags }) => flags.map((flag) => `${axis.toUpperCase()}:${flag}`));
  const scenarioFlags = [...(scorecardScenario?.flags ?? []), ...judgeFlags];

  const status = scorecardScenario?.status ?? progressScenario?.status ?? "unknown";
  const label = scorecardScenario?.label ?? scenarioId;
  const isLiveRun = detail.status === "running";
  const livePreviewUrl = detail.live?.available
    ? `${detail.live.origin}/api/canvases/eval.${detail.run_id}.${scenarioId}/preview.svg?fit=content&pad=48`
    : null;

  const imageSrc = shownStage ? runFileUrl(detail.run_id, scenarioId, `${shownStage}.png`) : null;

  return h.article.class("flex flex-col overflow-hidden rounded border border-border bg-card").children(
    h.div.class("flex items-start justify-between gap-3 px-4 pt-3").children(
      h.div.class("min-w-0").children(
        h.h3.class("truncate text-ui-lg font-semibold text-ink").children(label),
        isLiveRun && progressScenario &&
          h.p.class("mt-0.5 truncate font-mono text-ui-2xs text-muted-foreground").children(
            `${progressScenario.status ?? ""}${
              progressScenario.stages_done?.length ? ` · done: ${progressScenario.stages_done.join(", ")}` : ""
            }`,
          ),
      ),
      Badge(h, { variant: statusBadgeVariant(status) }).children(status),
    ),
    h.div
      .class("mt-3 aspect-16/10 w-full border-y border-border bg-[color:var(--studio-board-background,var(--ds-color-surface-sunken))]")
      .children(
        imageSrc && shownStage
          ? h.img
            .attr("src", imageSrc)
            .attr("alt", `${scenarioId} ${shownStage} render`)
            .attr("loading", "lazy")
            .attr("draggable", "false")
            .class("h-full w-full cursor-zoom-in object-contain")
            .on("click", props.onOpenLightbox({ src: imageSrc, caption: `${detail.run_id} · ${scenarioId} · ${shownStage}` }))
          : h.div.class("flex h-full items-center justify-center text-ui-xs text-muted-foreground").children("No renders yet"),
      ),
    h.div.class("flex flex-col gap-2 px-4 py-3").children(
      stages.length > 0 &&
        h.div.class("flex flex-wrap items-center gap-1").children(
          stages.map((stage) =>
            h.button
              .key(stage.name)
              .attr("type", "button")
              .disabled(!stage.png)
              .attr("aria-pressed", stage.name === shownStage ? "true" : "false")
              .attr("title", stage.png ? `Show ${stage.name}` : `${stage.name}: no render`)
              .on("click", props.onPickStage(stage.name))
              .class(
                `rounded border px-2 py-0.5 font-mono text-ui-2xs transition-colors ${
                  stage.name === shownStage
                    ? "border-transparent bg-primary text-primary-foreground"
                    : "border-border text-muted-foreground hover:bg-muted"
                } disabled:cursor-not-allowed disabled:opacity-40`,
              )
              .children(stage.name)
          ),
        ),
      h.div.class("flex flex-wrap items-center gap-1").children(
        axes.map((axis) => {
          const score = scorecardScenario?.scores?.[axis] ?? judgesByAxis.get(axis)?.score ?? null;
          return Badge(h, { variant: score === null ? "ghost" : "outline" }).key(axis).children(`${axis} ${formatScore(score)}`);
        }),
      ),
      scenarioFlags.length > 0 &&
        h.div.class("flex flex-wrap items-center gap-1").children(
          // A flag is free text (a judge's skip reason runs a sentence long):
          // let it wrap inside the card, where a nowrap badge would clip.
          scenarioFlags.map((flag, index) =>
            Badge(h, { variant: "destructive", class: "max-w-full whitespace-normal" }).key(`${index}:${flag}`).children(flag)
          ),
        ),
      livePreviewUrl &&
        h.a
          .class("text-ui-xs underline underline-offset-2 hover:text-foreground")
          .attr("href", livePreviewUrl)
          .attr("target", "_blank")
          .attr("rel", "noreferrer")
          .children("Live board preview"),
    ),
  );
};
