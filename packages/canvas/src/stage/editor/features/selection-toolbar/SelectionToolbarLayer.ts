import { Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import {
  SELECTION_TOOLBAR_ANIMATION_STYLES,
  SelectionToolbar,
  ToolbarControlSpecSchema,
} from "./SelectionToolbar";
import { toolbarFlyoutsForKind } from "./flyouts";
import { positionFlyoutCenteredOnTrigger, positionSelectionToolbar, type Rect } from "./position";
import { selectionToolbarControlState, toolbarActionOpensFlyout } from "./selection-toolbar-model";
import {
  CanvasBoundsSchema,
  CanvasColorSchema,
  CanvasConnectionSchema,
  CanvasObjectSchema,
  CanvasStyleSchema,
} from "../../../../state/schema/schemas";

/**
 * Floating SelectionToolbar host: draws the trim pill with the
 * registry-resolved control specs, plus whichever flyout view the
 * editor-side flyout registry (./flyouts, keyed by def kind + action id)
 * declares for the open action. ObjectDefs carry only data-only control
 * lists; the presentational current-color/section-state plumbing stays here.
 *
 * API (Effect UI component; build the props with
 * `selectionToolbarLayerProps` from ./selection-toolbar-model):
 * - props:
 *   - `signature`: the selection identity. A new signature remounts the pill
 *     (replaying the entrance animation) and closes an open flyout; a new
 *     position never does.
 *   - `controls`, `variantLabel`: the resolved control specs and the
 *     `data-variant` / aria-label string.
 *   - `flyoutKind`: the def kind whose flyout table applies.
 *   - `anchor`: the selection's screen rect (stage px); the layer floats the
 *     pill above it (below near the top) with `positionSelectionToolbar`,
 *     using the pill's measured size, clamped inside `stageWidth` x
 *     `stageHeight` (the stage element's size).
 *   - `primaryObject?`, `selectedConnection?`, `primarySectionFitted`: what
 *     the control states and the flyouts show.
 *   - `canvasStyle`: the resolved canvas style (the shape search previews).
 *   - `toolbarSize?`: the pill's last measured size, when the caller kept
 *     it. The layer opens with it, and then does not measure the pill when it
 *     mounts (see `Resized`).
 * - events (React callback -> event):
 *   - toolbar `onAction(action)` for an action that opens no flyout (text,
 *     rename, fit-children) -> `RequestedAction { action }`
 *   - `applyColorToSelection(color)` and the connection color patch ->
 *     `RequestedColor { color }`
 *   - `dispatch(updateConnection { style })` -> `RequestedConnectionStyle { style }`
 *   - `dispatch(updateConnection { arrow })` -> `RequestedConnectionArrow { arrow }`
 *   - `applySectionBorderStyleToSelection(strokeStyle)` ->
 *     `RequestedSectionBorderStyle { strokeStyle }`
 *   - `setLockForSelection(mode)` -> `RequestedLock { mode }`
 *   - `swapSelectedShape(objectType)` -> `RequestedShapeSwap { objectType }`
 *   - `Resized { width, height }`: the pill's measured size changed. It has
 *     no React callback: the React editor kept the size in its toolbar hook
 *     (`useSelectionToolbar`), which outlived the layer, so a toolbar that
 *     came back after a selection drag stood at once where its size put it
 *     and was not measured again. The layer's own Model goes when the layer
 *     is hidden, so the editor keeps the size and hands it back as
 *     `toolbarSize`.
 *   Every flyout pick also closes the flyout. `selectionToolbarOutcome`
 *   turns each event into the editor's actions.
 * - slots: none.
 * - Its own state: the open flyout (by action, for one signature), the
 *   hovered flyout item, the measured pill size (`toolbarSize`, then the
 *   React default, until the first measure) and the flyout's left offset.
 * - Hidden (React `hidden` / connector tool): the editor does not render the
 *   layer, which drops any open flyout as the React layer did.
 * - The root carries `data-canvas-chrome="true"` so the stage input mount
 *   ignores its pointer events.
 */

const LockModeSchema = Schema.UndefinedOr(Schema.Literals(["all", "background"]));

const ShapeTypeSchema = CanvasObjectSchema.fields.type;

const ToolbarSizeSchema = Schema.Struct({ width: Schema.Number, height: Schema.Number });
type ToolbarSize = typeof ToolbarSizeSchema.Type;

/** The React default, until the first measure. */
const DEFAULT_TOOLBAR_SIZE: ToolbarSize = { width: 220, height: 48 };

export const SelectionToolbarLayerProps = Schema.Struct({
  signature: Schema.String,
  controls: Schema.Array(ToolbarControlSpecSchema),
  variantLabel: Schema.String,
  flyoutKind: Schema.String,
  anchor: CanvasBoundsSchema,
  stageWidth: Schema.Number,
  stageHeight: Schema.Number,
  primaryObject: Schema.optionalKey(CanvasObjectSchema),
  selectedConnection: Schema.optionalKey(CanvasConnectionSchema),
  primarySectionFitted: Schema.Boolean,
  canvasStyle: CanvasStyleSchema,
  toolbarSize: Schema.optionalKey(ToolbarSizeSchema),
});
export type SelectionToolbarLayerProps = typeof SelectionToolbarLayerProps.Type;

const SelectionToolbarLayerModel = Schema.Struct({
  /** The open flyout's action, valid only for the signature it opened under. */
  openFlyout: Schema.NullOr(Schema.Struct({ action: Schema.String, signature: Schema.String })),
  /** The flyout menu item under the pointer. */
  hoveredItem: Schema.NullOr(Schema.String),
  /** The pill's measured size (the `toolbarSize` prop, then the React default, until the first measure). */
  toolbarSize: ToolbarSizeSchema,
  /** The flyout's left offset inside the layer, centred on its trigger. */
  flyoutLeft: Schema.Number,
});
type SelectionToolbarLayerModel = typeof SelectionToolbarLayerModel.Type;

const SelectionToolbarLayerMessage = UiSchema.TaggedEnum({
  ChangedSignature: {},
  RequestedActionToolbar: { action: Schema.String },
  EnteredFlyoutItem: { item: Schema.String },
  LeftFlyoutItem: { item: Schema.String },
  PickedColor: { color: CanvasColorSchema },
  PickedConnectionStyle: { style: Schema.Literals(["solid", "dashed"]) },
  PickedConnectionArrow: { arrow: Schema.Literals(["none", "forward", "back", "both"]) },
  PickedSectionBorderStyle: { strokeStyle: Schema.Literals(["solid", "dashed", "none"]) },
  PickedLock: { mode: LockModeSchema },
  PickedShape: { objectType: ShapeTypeSchema },
  ResizedToolbar: { width: Schema.Number, height: Schema.Number },
  PlacedFlyout: { left: Schema.Number },
});

export const SelectionToolbarLayerEvents = UiSchema.TaggedEnum({
  RequestedAction: { action: Schema.String },
  RequestedColor: { color: CanvasColorSchema },
  RequestedConnectionStyle: { style: Schema.Literals(["solid", "dashed"]) },
  RequestedConnectionArrow: { arrow: Schema.Literals(["none", "forward", "back", "both"]) },
  RequestedSectionBorderStyle: { strokeStyle: Schema.Literals(["solid", "dashed", "none"]) },
  RequestedLock: { mode: LockModeSchema },
  RequestedShapeSwap: { objectType: ShapeTypeSchema },
  Resized: { width: Schema.Number, height: Schema.Number },
});
export type SelectionToolbarLayerEvents = typeof SelectionToolbarLayerEvents.Type;

type MeasureResult =
  | { readonly _tag: "Resized"; readonly width: number; readonly height: number }
  | { readonly _tag: "PlacedFlyout"; readonly left: number };

/**
 * Measures the layer: the pill's rendered size (a ResizeObserver on the
 * layer root, so positioning is exact rather than assumed — width varies per
 * variant), and, while a flyout is open, the flyout's left offset centred on
 * its trigger button and clamped inside the toolbar and the viewport
 * (remeasured on a window resize, a size change and a move).
 *
 * `sized` says the layer opened with a size its caller kept. The mount then
 * does not measure the pill when it starts: that measure runs right after the
 * commit, where the browser must lay the whole changed page out to answer it.
 * The ResizeObserver reports the size once the frame is laid out, and the
 * layer drops a report of the size it already has.
 */
export const MeasureSelectionToolbar = Mount.makeStream(
  "MeasureSelectionToolbar",
  {
    args: {
      openFlyout: Schema.NullOr(Schema.String),
      x: Schema.Number,
      y: Schema.Number,
      signature: Schema.String,
      sized: Schema.Boolean,
    },
  },
  (node: HTMLDivElement, first, changes) =>
    Stream.callback<MeasureResult>((queue) =>
      Effect.gen(function* () {
        const view = node.ownerDocument.defaultView;
        let openFlyout: string | null = null;
        let frame: number | null = null;
        const rect = (element: Element): Rect => {
          const box = element.getBoundingClientRect();
          return { x: box.x, y: box.y, width: box.width, height: box.height };
        };
        const measureSize = () => {
          const box = node.getBoundingClientRect();
          if (box.width > 0 && box.height > 0) {
            Queue.offerUnsafe(queue, { _tag: "Resized", width: box.width, height: box.height });
          }
        };
        // The layer's children: the keyframes <style>, the pill, then the flyout positioner.
        const flyoutElement = (): Element | null => (openFlyout === null ? null : (node.children[2] ?? null));
        const measureFlyout = () => {
          frame = null;
          const flyout = flyoutElement();
          if (openFlyout === null || flyout === null) return;
          const trigger = node.querySelector(`[data-toolbar-action="${escapeAttribute(view, openFlyout)}"]`);
          const toolbar = node.children[1];
          const viewportWidth = view === null ? 0 : view.innerWidth || node.ownerDocument.documentElement.clientWidth || 0;
          if (trigger === null || toolbar === undefined) {
            Queue.offerUnsafe(queue, { _tag: "PlacedFlyout", left: 0 });
            return;
          }
          const triggerRect = rect(trigger);
          const toolbarRect = rect(toolbar);
          const flyoutWidth = flyout.getBoundingClientRect().width;
          if (triggerRect.width <= 0 || toolbarRect.width <= 0 || flyoutWidth <= 0 || viewportWidth <= 0) {
            Queue.offerUnsafe(queue, { _tag: "PlacedFlyout", left: 0 });
            return;
          }
          Queue.offerUnsafe(queue, {
            _tag: "PlacedFlyout",
            left: positionFlyoutCenteredOnTrigger(triggerRect, flyoutWidth, toolbarRect, viewportWidth),
          });
        };
        const scheduleMeasure = () => {
          if (view === null) return;
          if (frame !== null) view.cancelAnimationFrame(frame);
          frame = view.requestAnimationFrame(measureFlyout);
        };
        const sizeObserver = view?.ResizeObserver === undefined ? undefined : new view.ResizeObserver(measureSize);
        sizeObserver?.observe(node);
        const flyoutObserver =
          view?.ResizeObserver === undefined ? undefined : new view.ResizeObserver(scheduleMeasure);
        view?.addEventListener("resize", scheduleMeasure);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (frame !== null) view?.cancelAnimationFrame(frame);
            view?.removeEventListener("resize", scheduleMeasure);
            sizeObserver?.disconnect();
            flyoutObserver?.disconnect();
          }),
        );
        if (sizeObserver === undefined || !first.sized) measureSize();
        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => {
            openFlyout = args.openFlyout;
            flyoutObserver?.disconnect();
            const flyout = flyoutElement();
            if (flyout !== null && flyoutObserver !== undefined) {
              const toolbar = node.children[1];
              if (toolbar !== undefined) flyoutObserver.observe(toolbar);
              flyoutObserver.observe(flyout);
            }
            measureFlyout();
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

function escapeAttribute(view: (Window & typeof globalThis) | null, value: string): string {
  const css = view?.CSS;
  if (css !== undefined && typeof css.escape === "function") return css.escape(value);
  return value.replace(/["\\]/g, "\\$&");
}

const SelectionToolbarLayerDef = Html.component({
  name: "SelectionToolbarLayer",
  props: SelectionToolbarLayerProps,
  model: SelectionToolbarLayerModel,
  message: SelectionToolbarLayerMessage,
  events: SelectionToolbarLayerEvents,
});

const openAction = (model: SelectionToolbarLayerModel, signature: string): string | null =>
  model.openFlyout !== null && model.openFlyout.signature === signature ? model.openFlyout.action : null;

export const SelectionToolbarLayer = SelectionToolbarLayerDef.make({
  init: ($) => ({
    openFlyout: null,
    hoveredItem: null,
    toolbarSize: $.props.toolbarSize ?? DEFAULT_TOOLBAR_SIZE,
    flyoutLeft: 0,
  }),
  update: {
    ChangedSignature: ($) => $.evolve({ openFlyout: null, hoveredItem: null }),
    RequestedActionToolbar: ($, { action }) => {
      if (!toolbarActionOpensFlyout($.props.flyoutKind, action)) {
        return $.emit(SelectionToolbarLayerEvents.RequestedAction({ action }));
      }
      const current = openAction($.model, $.props.signature);
      return $.evolve({
        openFlyout: current === action ? null : { action, signature: $.props.signature },
        hoveredItem: null,
        flyoutLeft: 0,
      });
    },
    EnteredFlyoutItem: ($, { item }) => $.evolve({ hoveredItem: item }),
    LeftFlyoutItem: ($, { item }) => $.evolve({ hoveredItem: (hovered) => (hovered === item ? null : hovered) }),
    PickedColor: ($, { color }) =>
      $.evolve({ openFlyout: null, hoveredItem: null }).emit(SelectionToolbarLayerEvents.RequestedColor({ color })),
    PickedConnectionStyle: ($, { style }) =>
      $.evolve({ openFlyout: null, hoveredItem: null }).emit(
        SelectionToolbarLayerEvents.RequestedConnectionStyle({ style }),
      ),
    PickedConnectionArrow: ($, { arrow }) =>
      $.evolve({ openFlyout: null, hoveredItem: null }).emit(
        SelectionToolbarLayerEvents.RequestedConnectionArrow({ arrow }),
      ),
    PickedSectionBorderStyle: ($, { strokeStyle }) =>
      $.evolve({ openFlyout: null, hoveredItem: null }).emit(
        SelectionToolbarLayerEvents.RequestedSectionBorderStyle({ strokeStyle }),
      ),
    PickedLock: ($, { mode }) =>
      $.evolve({ openFlyout: null, hoveredItem: null }).emit(SelectionToolbarLayerEvents.RequestedLock({ mode })),
    PickedShape: ($, { objectType }) =>
      $.evolve({ openFlyout: null, hoveredItem: null }).emit(
        SelectionToolbarLayerEvents.RequestedShapeSwap({ objectType }),
      ),
    ResizedToolbar: ($, { width, height }) =>
      $.model.toolbarSize.width === width && $.model.toolbarSize.height === height
        ? $.model
        : $.evolve({ toolbarSize: { width, height } }).emit(SelectionToolbarLayerEvents.Resized({ width, height })),
    PlacedFlyout: ($, { left }) => (Math.abs($.model.flyoutLeft - left) < 0.5 ? $.model : $.evolve({ flyoutLeft: left })),
  },
  subscriptions: ({ model, props }) => [
    // A props change never reaches `update`: without this the flyout is only
    // hidden, and it opens again when its selection comes back.
    model.openFlyout !== null &&
      model.openFlyout.signature !== props.signature &&
      Subscription.make("signature", Stream.succeed(SelectionToolbarLayerMessage.ChangedSignature())),
  ],
  view: (h, model) => {
    const props = h.props;
    const size = model.toolbarSize;
    const position = positionSelectionToolbar(props.anchor, size, {
      width: props.stageWidth,
      height: props.stageHeight,
    });
    const open = openAction(model, props.signature);
    const flyout = open === null ? undefined : toolbarFlyoutsForKind(props.flyoutKind)[open];
    const controlState = selectionToolbarControlState({
      primaryObject: props.primaryObject,
      selectedConnection: props.selectedConnection,
      primarySectionFitted: props.primarySectionFitted,
    });
    return h.div
      .class("pointer-events-auto absolute z-overlay")
      .attr("data-canvas-chrome", "true")
      .style({ left: `${position.x}px`, top: `${position.y}px` })
      .onMount(
        MeasureSelectionToolbar({
          openFlyout: open,
          x: position.x,
          y: position.y,
          signature: props.signature,
          sized: props.toolbarSize !== undefined,
        }).pipe(
          Mount.map((result) =>
            result._tag === "PlacedFlyout"
              ? SelectionToolbarLayerMessage.PlacedFlyout({ left: result.left })
              : // The size the layer has is not news: no message, so no turn.
                result.width === size.width && result.height === size.height
                ? Component.noop
                : SelectionToolbarLayerMessage.ResizedToolbar({ width: result.width, height: result.height }),
          ),
        ),
      )
      .children(
        h.el("style").children(SELECTION_TOOLBAR_ANIMATION_STYLES),
        SelectionToolbar(h, {
          key: props.signature,
          props: {
            controls: props.controls,
            variantLabel: props.variantLabel,
            controlState,
            activeFlyout: open,
          },
          onEmit: {
            RequestedAction: ({ action }) => SelectionToolbarLayerMessage.RequestedActionToolbar({ action }),
          },
        }),
        flyout === undefined
          ? null
          : h.div
              .class("absolute bottom-full z-popover mb-2")
              .style({ left: `${model.flyoutLeft}px` })
              .children(
                flyout(h, {
                  primaryObject: props.primaryObject,
                  selectedConnection: props.selectedConnection,
                  canvasStyle: props.canvasStyle,
                  hoveredItem: model.hoveredItem,
                  onEnterItem: (item) => SelectionToolbarLayerMessage.EnteredFlyoutItem({ item }),
                  onLeaveItem: (item) => SelectionToolbarLayerMessage.LeftFlyoutItem({ item }),
                  onPickColor: (color) => SelectionToolbarLayerMessage.PickedColor({ color }),
                  onPickConnectionStyle: (style) => SelectionToolbarLayerMessage.PickedConnectionStyle({ style }),
                  onPickConnectionArrow: (arrow) => SelectionToolbarLayerMessage.PickedConnectionArrow({ arrow }),
                  onPickSectionBorderStyle: (strokeStyle) =>
                    SelectionToolbarLayerMessage.PickedSectionBorderStyle({ strokeStyle }),
                  onPickLock: (mode) => SelectionToolbarLayerMessage.PickedLock({ mode }),
                  onPickShape: (objectType) => SelectionToolbarLayerMessage.PickedShape({ objectType }),
                }),
              ),
      );
  },
});
