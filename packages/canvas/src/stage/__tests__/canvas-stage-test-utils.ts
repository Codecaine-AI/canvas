/**
 * Test helpers for the Effect UI stage: `StageHarness` draws CanvasStage with
 * the editor's interaction feedback from plain args (the port of the React
 * `CanvasStageWithInteraction` helper), and `mountView` / `mountStage` put a
 * component on the test DOM (happy-dom, or a real page in a browser check).
 *
 * A stage test renders the harness, reads the DOM, and drives input with
 * `@testing-library/dom`:
 *
 * ```ts
 * const stage = await mountStage({ document, viewport, selectedObjectIds: ["a"] });
 * expect(stage.container.querySelector('[data-canvas-object-id="a"]')).not.toBeNull();
 * await stage.rerender({ document, viewport, selectedObjectIds: [] });
 * afterEach(unmountViews);
 * ```
 *
 * Input: pass `input` (the stage input mount's flags). Every result lands in
 * `stage.results`, and the harness follows `ViewportChanged`, so navigation
 * moves the drawn world. Without `input` the stage hears nothing, like the
 * React stage with no handlers.
 */
import { Component, UiSchema, type Renderer, type View } from "@effect/ui";
import { BrowserHost, Html, HtmlServer } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";

import { invariant } from "../../lib/invariant";
import type { CanvasTool } from "../../state/actions";
import type { InteractiveCanvasDocument } from "../../state/schema";
import { CanvasViewportSchema } from "../../state/schema/schemas";
import type { CanvasStyleInput } from "../../theme/canvas-style";
import { CanvasStage, resolveStageStyle, StageMarkerScope, type CanvasStageInput } from "../CanvasStage";
import { InteractionFeedbackScreen, InteractionFeedbackWorld } from "../editor/pipeline/InteractionFeedback";
import type { InteractionOverlay } from "../editor/pipeline/state";
import type { StageInputResult } from "../stage-input";
import type { ViewportState } from "../viewport";

/** What a stage test draws: the React `CanvasStageWithInteraction` props, as plain data. */
export type StageTestArgs = {
  readonly document: InteractiveCanvasDocument;
  readonly viewport: ViewportState;
  readonly selectedObjectIds?: readonly string[] | undefined;
  readonly changedObjectIds?: readonly string[] | undefined;
  readonly selectedConnectionId?: string | null | undefined;
  readonly compact?: boolean | undefined;
  /** `data-editable` on objects. Default: true when `input` asks for pointer results or clicks. */
  readonly editable?: boolean | undefined;
  readonly editingTextObjectId?: string | null | undefined;
  readonly activeTool?: CanvasTool | undefined;
  readonly className?: string | undefined;
  readonly stageStyle?: Html.Style | undefined;
  /** Canvas style overrides, over the default style. */
  readonly canvasStyle?: CanvasStyleInput | undefined;
  readonly interactionOverlay?: InteractionOverlay | undefined;
  readonly hoveredObjectId?: string | null | undefined;
  /** Default: true when `input` asks for pointer results. */
  readonly interactionEnabled?: boolean | undefined;
  /**
   * Which interaction feedback fills the overlay slots: `"editor"` (default)
   * the screen and the world feedback, as the editor draws them; `"screen"`
   * the screen feedback only; `"none"` leaves both slots to `overlay` and
   * `worldOverlay`.
   */
  readonly feedback?: "editor" | "screen" | "none" | undefined;
  /** The stage's marker scope instance id (CanvasStage `instanceId`). */
  readonly instanceId?: string | undefined;
  /** The stage input mount's flags. Results go to `onInput`. */
  readonly input?: Omit<CanvasStageInput<never>, "onInput"> | undefined;
  /** Called with every stage input result, in order. */
  readonly onInput?: ((result: StageInputResult) => void) | undefined;
  /** Extra screen-space overlay content, after the interaction feedback. */
  readonly overlay?: ((h: Html.H<StageHarnessMessage>) => View.Children<StageHarnessMessage, never>) | undefined;
  /** Extra world-space overlay content, inside the interaction feedback. */
  readonly worldOverlay?: ((h: Html.H<StageHarnessMessage>) => View.Children<StageHarnessMessage, never>) | undefined;
};

/** Plain test data with functions in it: compared by identity, and never encoded. */
const StageTestArgsSchema = Schema.declare(
  (value: unknown): value is StageTestArgs => typeof value === "object" && value !== null,
);

export const StageHarnessMessage = UiSchema.TaggedEnum({
  ChangedViewport: { viewport: CanvasViewportSchema },
});
export type StageHarnessMessage = typeof StageHarnessMessage.Type;

const StageHarnessDef = Html.component({
  name: "StageHarness",
  props: Schema.Struct({ args: StageTestArgsSchema }),
  /** The viewport navigation moved to: null until the first `ViewportChanged`, when the args' viewport is drawn. */
  model: Schema.Struct({ viewport: Schema.NullOr(CanvasViewportSchema) }),
  message: StageHarnessMessage,
});

/** CanvasStage with the editor's interaction feedback in its overlay slots. */
export const StageHarness = StageHarnessDef.make({
  init: () => ({ viewport: null }),
  update: {
    ChangedViewport: ($, { viewport }) => $.evolve({ viewport }),
  },
  view: (h, model) => {
    const args = h.props.args;
    const board = args.document;
    const viewport = model.viewport ?? args.viewport;
    const style = resolveStageStyle(args.canvasStyle);
    const interactionOverlay = args.interactionOverlay;
    const input = args.input;
    const onInput = args.onInput;
    const feedback = args.feedback ?? "editor";
    return CanvasStage(h, {
      document: board,
      viewport,
      style,
      selectedObjectIds: args.selectedObjectIds,
      changedObjectIds: args.changedObjectIds,
      selectedConnectionId: args.selectedConnectionId,
      dropTargetId: interactionOverlay?.dropTargetId,
      connectorDragActive: Boolean(interactionOverlay?.connectorDrag),
      compact: args.compact,
      editable: args.editable ?? Boolean(input?.pointer || input?.clicks),
      editingTextObjectId: args.editingTextObjectId,
      activeTool: args.activeTool,
      className: args.className,
      stageStyle: args.stageStyle,
      input: input
        ? {
            ...input,
            onInput: (result) => {
              onInput?.(result);
              return result._tag === "ViewportChanged"
                ? StageHarnessMessage.ChangedViewport({ viewport: result.viewport })
                : Component.noop;
            },
          }
        : undefined,
      overlay: [
        ...(feedback === "none"
          ? []
          : InteractionFeedbackScreen(h, {
              document: board,
              viewport,
              selectedObjectIds: args.selectedObjectIds,
              interactionOverlay,
              hoveredObjectId: args.hoveredObjectId ?? null,
              activeTool: args.activeTool,
              interactionEnabled: args.interactionEnabled ?? Boolean(input?.pointer),
              style,
              markerScope: StageMarkerScope(h, board.id, args.instanceId),
            })),
        ...(args.overlay?.(h) ?? []),
      ],
      worldOverlay:
        feedback === "editor"
          ? InteractionFeedbackWorld(h, {
              document: board,
              viewport,
              interactionOverlay,
              activeTool: args.activeTool,
              compact: args.compact,
              style,
              children: args.worldOverlay?.(h),
            })
          : (args.worldOverlay?.(h) ?? []),
      instanceId: args.instanceId,
    });
  },
});

/** A component on the test DOM. */
export type MountedView<Props> = {
  /** The element the component was mounted into. */
  readonly container: HTMLElement;
  /** New props, without a remount. Resolves once they are drawn. */
  readonly setProps: (props: Props) => Promise<void>;
  readonly unmount: () => Promise<void>;
};

const mounted = new Set<MountedView<never>>();

/**
 * Lets the runtime catch up: its fibers run in tasks, a render flushes in a
 * microtask after a message, and coalesced input commits on an animation
 * frame.
 */
export const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(() => {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    }, 0);
  });

/** Mounts `component` with `props` into a new element at the end of the body. */
export async function mountView<Name extends string, Props, Model, Msg, Events, V extends View.Elements>(
  component: Component.Members<Name, Props, Model, Msg, Events, never, V, any> & BrowserHost.HtmlRoot<V>,
  props: Component.PropsInput<Props>,
  options?: { readonly onEmit?: (event: Events) => void },
): Promise<MountedView<Props>> {
  const container = document.createElement("div");
  document.body.append(container);
  const scope = Scope.makeUnsafe("sequential");
  const root: Renderer.Root<Model, Msg, Props> = await Effect.runPromise(
    BrowserHost.mountEffect(component, props, container, {
      head: false,
      ...(options?.onEmit ? { onEmit: options.onEmit } : {}),
    }).pipe(Scope.provide(scope)),
  );
  await settle();
  const view: MountedView<Props> = {
    container,
    setProps: async (next) => {
      root.setProps(next);
      await settle();
    },
    unmount: async () => {
      if (!mounted.delete(view as MountedView<never>)) return;
      await Effect.runPromise(Scope.close(scope, Exit.void));
      container.remove();
    },
  };
  mounted.add(view as MountedView<never>);
  return view;
}

/** Unmounts every view a test mounted. Call it in `afterEach`. */
export async function unmountViews(): Promise<void> {
  for (const view of [...mounted]) await view.unmount();
}

export type MountedStage = {
  readonly container: HTMLElement;
  /** The stage root (`[data-canvas-stage="true"]`). */
  readonly stage: HTMLElement;
  /** Every stage input result so far, in order. */
  readonly results: StageInputResult[];
  /** Draws new args, without a remount. */
  readonly rerender: (args: StageTestArgs) => Promise<void>;
  readonly unmount: () => Promise<void>;
};

/** Mounts `StageHarness` with `args`, and collects the stage input results. */
export async function mountStage(args: StageTestArgs): Promise<MountedStage> {
  const results: StageInputResult[] = [];
  const withSink = (next: StageTestArgs): StageTestArgs => ({
    ...next,
    onInput: (result) => {
      results.push(result);
      next.onInput?.(result);
    },
  });
  const view = await mountView(StageHarness, { args: withSink(args) });
  const stage = view.container.querySelector<HTMLElement>("[data-canvas-stage='true']");
  invariant(stage, "StageHarness drew no stage");
  return {
    container: view.container,
    stage,
    results,
    rerender: (next) => view.setProps({ args: withSink(next) }),
    unmount: view.unmount,
  };
}

/**
 * The stage's markup for `args`, as the server renderer writes it: no DOM,
 * no mounts, attributes in the order the views set them. The runtime's
 * instance markers (`<!--[/StageHarness-->`) are taken out, so the string is
 * the stage root alone. The DOM-equivalence gate (src/zz-dom-fixtures.ts)
 * compares it with the React baseline.
 */
export async function renderStageHtml(args: StageTestArgs): Promise<string> {
  const rendered = await Effect.runPromise(HtmlServer.renderToHtml(StageHarness, { args }));
  return rendered.html.replace(/<!--[[\]]\/[^>]*-->/g, "");
}
