import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Effect, Layer, Schema, Stream } from "effect";
import "./styles.css";
import { fetchEvalRun, fetchEvalRuns } from "./api";
import type { EvalRunDetail as EvalRunDetailType, EvalRunSummary as EvalRunSummaryType } from "./types";
import { Lightbox } from "./_components/Lightbox";
import { RunDetail } from "./_components/RunDetail";
import { RunList } from "./_components/RunList";

/**
 * The Evals gallery (dev-pages flag only): browse the eval-suite's historical
 * run artifacts through the studio server's /api/evals surface — a run rail
 * on the left, per-scenario stage-render cards with judge scores on the
 * right. Read-only over whatever the runner has written so far, so an
 * in-flight run just shows its partial state and is re-polled while running.
 *
 * Each detail request has an id. A refresh or a new selection supersedes
 * the request pending before it, whose answer is then dropped; a poll waits
 * while a request is pending.
 */

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const EvalRunSummary = Schema.declare(
  (value: unknown): value is EvalRunSummaryType => isRecord(value) && typeof value.run_id === "string",
);
const EvalRunDetail = Schema.declare(
  (value: unknown): value is EvalRunDetailType => isRecord(value) && typeof value.run_id === "string",
);
const LightboxTarget = Schema.Struct({ src: Schema.String, caption: Schema.String });
const LoadState = Schema.Literals(["loading", "idle", "error"]);

const EvalsPageProps = Schema.Struct({
  /** Bumped by the shell topbar's Refresh button: reload the runs and the selected run. */
  refreshSignal: Schema.Number,
  /** The workspace theme's board color, painted behind (letterboxing) each render. */
  boardBackground: Schema.optional(Schema.String),
});

const EvalsPageModel = Schema.Struct({
  runs: Schema.Array(EvalRunSummary),
  runsState: LoadState,
  selectedRunId: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(EvalRunDetail),
  detailState: LoadState,
  lightbox: Schema.NullOr(LightboxTarget),
  /** The detail request whose answer counts; null while none is pending. */
  pendingRequest: Schema.NullOr(Schema.Number),
  nextRequest: Schema.Number,
  /** The refresh signal this page has acted on: only a later one reloads. */
  handledRefreshSignal: Schema.Number,
  /** Each scenario card's picked stage, by `<run id>:<scenario id>`. */
  pickedStages: Schema.Record(Schema.String, Schema.String),
});
type EvalsPageModel = typeof EvalsPageModel.Type;

export const EvalsPageMessage = UiSchema.TaggedEnum({
  SucceededLoadEvalRuns: { runs: Schema.Array(EvalRunSummary) },
  FailedLoadEvalRuns: {},
  ClickedRun: { runId: Schema.String },
  SucceededLoadEvalRun: { request: Schema.Number, detail: EvalRunDetail },
  FailedLoadEvalRun: { request: Schema.Number, silent: Schema.Boolean },
  TickedPoll: {},
  ChangedRefreshSignal: { signal: Schema.Number },
  ClickedStage: { cardKey: Schema.String, stage: Schema.String },
  ClickedRender: { lightbox: LightboxTarget },
  ClickedLightbox: {},
  PressedEscape: {},
});
export type EvalsPageMessage = typeof EvalsPageMessage.Type;

export class LoadEvalRuns extends Command.Service<LoadEvalRuns>()("studio/LoadEvalRuns", {
  success: EvalsPageMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(Effect.succeed(() =>
    fetchEvalRuns.pipe(
      Effect.match({
        onSuccess: (runs) => EvalsPageMessage.SucceededLoadEvalRuns({ runs }),
        onFailure: () => EvalsPageMessage.FailedLoadEvalRuns(),
      }),
    )
  ));
}

export class LoadEvalRun extends Command.Service<LoadEvalRun>()("studio/LoadEvalRun", {
  args: { runId: Schema.String, request: Schema.Number, silent: Schema.Boolean },
  success: EvalsPageMessage,
}) {
  static readonly layer = this.toLayer(Effect.succeed(
    ({ runId, request, silent }: { readonly runId: string; readonly request: number; readonly silent: boolean }) =>
      fetchEvalRun(runId).pipe(
        Effect.match({
          onSuccess: (detail) => EvalsPageMessage.SucceededLoadEvalRun({ request, detail }),
          onFailure: () => EvalsPageMessage.FailedLoadEvalRun({ request, silent }),
        }),
      ),
  ));
}

const POLL_INTERVAL = "5 seconds";

const EvalsPageDef = Html.component({
  name: "EvalsPage",
  props: EvalsPageProps,
  model: EvalsPageModel,
  message: EvalsPageMessage,
});

/** The `$` an update handler gets. */
type Step = Component.Update<EvalsPageModel, EvalsPageMessage, never, typeof EvalsPageProps.Type>;

/**
 * Loads the selected run's detail. A refresh supersedes pending work; a
 * silent poll waits for the next free tick. `base` is the Model the load
 * starts from.
 */
const loadDetail = ($: Step, base: EvalsPageModel, options: { readonly silent: boolean }) => {
  const runId = base.selectedRunId;
  if (runId === null || (options.silent && base.pendingRequest !== null)) return $.set(base);
  const request = base.nextRequest;
  return $.set({
    ...base,
    nextRequest: request + 1,
    pendingRequest: request,
    detailState: options.silent ? base.detailState : "loading",
  }).run(LoadEvalRun.make({ runId, request, silent: options.silent }));
};

/** A new selection: its detail starts empty, and the request before it no longer counts. */
const select = ($: Step, base: EvalsPageModel, runId: string) =>
  loadDetail($, { ...base, selectedRunId: runId, detail: null, pendingRequest: null }, { silent: false });

export const EvalsPageNoDeps = EvalsPageDef.make({
  init: ($) =>
    $.set({
      runs: [],
      runsState: "loading",
      selectedRunId: null,
      detail: null,
      detailState: "idle",
      lightbox: null,
      pendingRequest: null,
      nextRequest: 0,
      handledRefreshSignal: $.props.refreshSignal,
      pickedStages: {},
    }).run(LoadEvalRuns.make()),
  update: {
    SucceededLoadEvalRuns: ($, { runs }) => {
      const base = { ...$.model, runs, runsState: "idle" as const };
      const first = runs[0];
      return base.selectedRunId === null && first !== undefined ? select($, base, first.run_id) : $.set(base);
    },
    FailedLoadEvalRuns: ($) => $.evolve({ runsState: "error" }),
    ClickedRun: ($, { runId }) => (runId === $.model.selectedRunId ? $.model : select($, $.model, runId)),
    SucceededLoadEvalRun: ($, { request, detail }) =>
      request === $.model.pendingRequest ? $.evolve({ detail, detailState: "idle", pendingRequest: null }) : $.model,
    FailedLoadEvalRun: ($, { request, silent }) => {
      if (request !== $.model.pendingRequest) return $.model;
      return silent
        ? $.evolve({ pendingRequest: null })
        : $.evolve({ detail: null, detailState: "error", pendingRequest: null });
    },
    TickedPoll: ($) => loadDetail($, $.model, { silent: true }),
    ChangedRefreshSignal: ($, { signal }) => {
      if (signal === $.model.handledRefreshSignal) return $.model;
      return loadDetail($, { ...$.model, handledRefreshSignal: signal, runsState: "loading" }, { silent: false })
        .run(LoadEvalRuns.make());
    },
    ClickedStage: ($, { cardKey, stage }) => $.evolve({ pickedStages: (picked) => ({ ...picked, [cardKey]: stage }) }),
    ClickedRender: ($, { lightbox }) => $.evolve({ lightbox }),
    ClickedLightbox: ($) => $.evolve({ lightbox: null }),
    PressedEscape: ($) => $.evolve({ lightbox: null }),
  },
  subscriptions: ({ model, props }) => [
    // Refresh from the topbar: only a signal after mount reloads; the mount load is init's.
    Subscription.make("refresh", props.refreshSignal, (signal) =>
      Stream.make(EvalsPageMessage.ChangedRefreshSignal({ signal }))),
    // Light polling while the selected run is still executing.
    model.selectedRunId !== null && model.detail?.status === "running" &&
      Subscription.make("poll", model.selectedRunId, () =>
        Stream.tick(POLL_INTERVAL).pipe(Stream.drop(1), Stream.map(() => EvalsPageMessage.TickedPoll()))),
    model.lightbox !== null &&
      HtmlSubscription.onDocument("keydown", ({ key }) => (key === "Escape" ? EvalsPageMessage.PressedEscape() : undefined)),
  ],
  view: (h, model) =>
    // A tool view on the shell's full lane (styles.css, .studio-evals): the run
    // list and the run detail fill the space under the topbar and scroll on
    // their own, as before the shell.
    h.div
      .class("studio-evals flex flex-col")
      .style(h.props.boardBackground ? { "--studio-board-background": h.props.boardBackground } : {})
      .children(
        h.div.class("studio-evals-panes flex min-h-0 flex-1").children(
          RunList(h, {
            runs: model.runs,
            runsState: model.runsState,
            selectedRunId: model.selectedRunId,
            onSelect: (runId) => EvalsPageMessage.ClickedRun({ runId }),
          }),
          h.div.class("min-w-0 flex-1 overflow-y-auto p-6").children(
            h.p.class("mb-5 text-ui-lg text-muted-foreground").children("Historical eval-suite runs from packages/eval-suite/runs"),
            model.selectedRunId === null
              ? h.p.class("text-ui-lg text-muted-foreground").children("Select a run.")
              : model.detailState === "loading" && model.detail === null
              ? h.p.class("text-ui-lg text-muted-foreground").children("Loading run...")
              : model.detailState === "error" || model.detail === null
              ? h.p.class("text-ui-lg text-destructive").children("Could not load this run.")
              : RunDetail(h, {
                detail: model.detail,
                pickedStages: model.pickedStages,
                onPickStage: (cardKey, stage) => EvalsPageMessage.ClickedStage({ cardKey, stage }),
                onOpenLightbox: (lightbox) => EvalsPageMessage.ClickedRender({ lightbox }),
              }),
          ),
        ),
        model.lightbox !== null && Lightbox(h, { lightbox: model.lightbox, onClose: EvalsPageMessage.ClickedLightbox() }),
      ),
});

export const EvalsPage = EvalsPageNoDeps.pipe(Component.provide(Layer.mergeAll(LoadEvalRuns.layer, LoadEvalRun.layer)));
