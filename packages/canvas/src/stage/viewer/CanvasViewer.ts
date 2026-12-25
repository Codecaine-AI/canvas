/**
 * Read-only canvas viewer: measures and fits the viewport and draws the
 * stage. It supplies passive selection feedback but owns no editing machine.
 *
 * The Effect UI port of the React `InteractiveCanvasViewer`. React hosts keep
 * that component, as a thin wrapper over this one (src/react).
 *
 * Props (`CanvasViewerProps`): the React props with the same names
 * (`document`, `selectedObjectIds`, `changedObjectIds`, `compact`, `view`,
 * `interactive`, `wheelZoom`, `bare`, `showNavigationControls`, `className`,
 * `canvasStyle`), plus three flags that say what the host listens for. A
 * React callback prop told the viewer that by being set, and an event cannot:
 *
 * - `selectable`: the host handles `ObjectSelected`. Objects then carry
 *   `data-editable="true"` (React: `onObjectSelect` was passed).
 * - `objectContextMenu`, `canvasContextMenu`: the host opens its own menu for
 *   `ObjectContextMenuOpened` / `CanvasContextMenuOpened`. The browser's menu
 *   is then cancelled there (React: the callback was passed).
 *
 * Events (`CanvasViewerEvents`), from the React callbacks:
 *
 * | React callback                                | Event                                                        |
 * |-----------------------------------------------|--------------------------------------------------------------|
 * | `onObjectSelect(objectId)`                    | `ObjectSelected { objectId }`                                |
 * | `onCanvasSelect()`                            | `CanvasSelected {}`                                          |
 * | `onCanvasContextMenu(event, bounds)`          | `CanvasContextMenuOpened { clientX, clientY, bounds }`       |
 * | `onObjectContextMenu(event, object, bounds)`  | `ObjectContextMenuOpened { objectId, clientX, clientY, bounds }` |
 *
 * `clientX` / `clientY` are the event's, `bounds` is the document's world
 * bounds, and the host reads the object from its document by `objectId`.
 *
 * It has no slots.
 *
 * Entity cards: a click on a card's collapse toggle flips the card here, in
 * the viewer's own Model (`entityCollapsed`), and never in the document. The
 * viewer draws `props.document` with those flips laid over it, so the wires
 * of a collapsed card fall back to its edge. The flips last as long as the
 * viewer shows that document id, and no event reports them: the host's
 * document is as it was. Only the editor stores `collapsed`.
 */
import { Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { cssVar } from "@codecaine-ai/design-system";
import { Effect, Queue, Schema, Stream } from "effect";

import {
  documentFitBounds,
  fitViewport,
  INITIAL_VIEWPORT,
  zoomInViewport,
  zoomOutViewport,
  zoomTo100Viewport,
} from "../../navigation/canvas-viewport";
import { entityCollapsePatch, isEntity } from "../../objects/entity/layout";
import { documentBounds, type CanvasBounds } from "../../state/geometry";
import type { InteractiveCanvasDocument } from "../../state/schema";
import {
  CanvasBoundsSchema,
  CanvasDocumentSchema,
  CanvasStyleInputSchema,
  CanvasViewportSchema,
} from "../../state/schema/schemas";
import { AlertTriangleIcon, MessageSquareIcon } from "../../ui/icons";
import { annotationTargetLabel, CanvasStage, resolveStageStyle, StageMarkerScope } from "../CanvasStage";
import { InteractionFeedbackScreen } from "../editor/pipeline/InteractionFeedback";
import { StageDomHitSchema, StageInputResult } from "../stage-input";
import { TextMeasureBackend } from "../text-measure-backend";
import { containerViewBounds, fitBounds, fitDocument, type ScreenSize, type ViewportState } from "../viewport";

export const CanvasViewerProps = Schema.Struct({
  document: CanvasDocumentSchema,
  selectedObjectIds: Schema.optional(Schema.Array(Schema.String)),
  changedObjectIds: Schema.optional(Schema.Array(Schema.String)),
  compact: Schema.optional(Schema.Boolean),
  /** When set, fits the viewport to this section object's bounds (D4 view-cropping). */
  view: Schema.optional(Schema.String),
  /** Enables wheel/pinch zoom and drag/trackpad panning without enabling edits. */
  interactive: Schema.optional(Schema.Boolean),
  /** With `interactive`, a plain mouse wheel zooms toward the cursor instead of panning. */
  wheelZoom: Schema.optional(Schema.Boolean),
  /** Removes the document card trim and makes the stage fill its parent. */
  bare: Schema.optional(Schema.Boolean),
  /** Shows compact fit/zoom controls over an interactive stage. Default: `interactive`. */
  showNavigationControls: Schema.optional(Schema.Boolean),
  className: Schema.optional(Schema.String),
  /** Workspace canvas style overrides (corner radii, border/stroke widths), over the default style. */
  canvasStyle: Schema.optional(CanvasStyleInputSchema),
  /** The host handles `ObjectSelected`: objects show the select affordance. */
  selectable: Schema.optional(Schema.Boolean),
  /** The host opens a menu for `ObjectContextMenuOpened`. */
  objectContextMenu: Schema.optional(Schema.Boolean),
  /** The host opens a menu for `CanvasContextMenuOpened`. */
  canvasContextMenu: Schema.optional(Schema.Boolean),
});
export type CanvasViewerProps = typeof CanvasViewerProps.Type;

const ScreenSizeSchema = Schema.Struct({ width: Schema.Number, height: Schema.Number });

const CanvasViewerModel = Schema.Struct({
  /** The interactive camera, from the stage input mount. A static viewer draws its own fit instead. */
  viewport: CanvasViewportSchema,
  panning: Schema.Boolean,
  /** The stage's layout size: the fit and zoom controls center on it. */
  stageSize: Schema.NullOr(ScreenSizeSchema),
  /** The shell's measured rectangle: a static viewer fits to it. */
  shellSize: Schema.NullOr(ScreenSizeSchema),
  /** Text-measure backend switches seen: measured geometry is drawn again after each. */
  measureEpoch: Schema.Number,
  /**
   * The entity cards this viewer flipped, by object id: true draws the pill,
   * false draws the rows. A card with no entry draws as the document stores
   * it. View state only: the document is never changed.
   */
  entityCollapsed: Schema.Record(Schema.String, Schema.Boolean),
  /** The document id the flips belong to: another document starts with none. */
  entityCollapsedFor: Schema.String,
});

export const CanvasViewerMessage = UiSchema.TaggedEnum({
  MeasuredShell: { width: Schema.Number, height: Schema.Number },
  MeasuredStage: { width: Schema.Number, height: Schema.Number },
  ChangedViewport: { viewport: CanvasViewportSchema },
  StartedPan: {},
  EndedPan: {},
  ClickedStage: { hit: StageDomHitSchema },
  ClickedEntityToggle: { objectId: Schema.String },
  OpenedContextMenu: { hit: StageDomHitSchema, clientX: Schema.Number, clientY: Schema.Number },
  ClickedFit: {},
  ClickedZoomOut: {},
  ClickedZoomLevel: {},
  ClickedZoomIn: {},
  ChangedTextMeasure: { switches: Schema.Number },
});
export type CanvasViewerMessage = typeof CanvasViewerMessage.Type;

export const CanvasViewerEvents = UiSchema.TaggedEnum({
  ObjectSelected: { objectId: Schema.String },
  CanvasSelected: {},
  CanvasContextMenuOpened: {
    clientX: Schema.Number,
    clientY: Schema.Number,
    bounds: CanvasBoundsSchema,
  },
  ObjectContextMenuOpened: {
    objectId: Schema.String,
    clientX: Schema.Number,
    clientY: Schema.Number,
    bounds: CanvasBoundsSchema,
  },
});
export type CanvasViewerEvents = typeof CanvasViewerEvents.Type;

const CanvasViewerDef = Html.component({
  name: "CanvasViewer",
  props: CanvasViewerProps,
  model: CanvasViewerModel,
  message: CanvasViewerMessage,
  events: CanvasViewerEvents,
});

const MIN_STAGE_HEIGHT = 360;
const COMPACT_MIN_HEIGHT = 320;

/** A hairline border in a theme color (viewer chrome follows the app theme). */
const hairline = (color: string) => `${cssVar("border.width.hairline")} solid ${color}`;

const BADGE_CSS = `
        .interactive-canvas-badge {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          border: ${hairline("var(--border)")};
          border-radius: ${cssVar("radius.pill")};
          background: color-mix(in oklab, var(--background) 80%, transparent);
          padding: 3px ${cssVar("space.2")};
          color: var(--muted-foreground);
          font-size: ${cssVar("font.size.ui-2xs")};
        }
        .interactive-canvas-badge-warning {
          border-color: color-mix(in oklab, var(--destructive) 40%, var(--border));
          color: var(--destructive);
        }
      `;

const viewBoundsByDocument = new WeakMap<InteractiveCanvasDocument, Map<string, CanvasBounds | null>>();

/** The named view's bounds (a section and its descendants), or null: no view named, or no such section. */
function viewBoundsOf(board: InteractiveCanvasDocument, view: string | undefined): CanvasBounds | null {
  if (!view) return null;
  let byView = viewBoundsByDocument.get(board);
  if (!byView) {
    byView = new Map();
    viewBoundsByDocument.set(board, byView);
  }
  const known = byView.get(view);
  if (known !== undefined) return known;
  const bounds = containerViewBounds(board, view);
  byView.set(view, bounds);
  return bounds;
}

type EntityCollapsed = Readonly<Record<string, boolean>>;

const NO_FLIPS: EntityCollapsed = {};

const drawnByDocument = new WeakMap<
  InteractiveCanvasDocument,
  { flips: EntityCollapsed; drawn: InteractiveCanvasDocument }
>();

/**
 * The document the viewer draws: `board` with the viewer's entity flips laid
 * over it. Each flipped card takes the other state and the box that state
 * draws in (entityCollapsePatch), so the wires meet the card as drawn. `board`
 * itself when no flip differs from what it stores. Kept per document, so a
 * render that changes nothing draws the same document object.
 */
function boardAsDrawn(board: InteractiveCanvasDocument, flips: EntityCollapsed): InteractiveCanvasDocument {
  const known = drawnByDocument.get(board);
  if (known && known.flips === flips) return known.drawn;
  let changed = false;
  const objects = board.objects.map((object) => {
    const collapsed = flips[object.id];
    if (collapsed === undefined || !isEntity(object) || collapsed === Boolean(object.collapsed)) return object;
    changed = true;
    return { ...object, ...entityCollapsePatch(object) };
  });
  const drawn = changed ? { ...board, objects } : board;
  drawnByDocument.set(board, { flips, drawn });
  return drawn;
}

/** The viewer's flips for `documentId`: none for a document they were not made on. */
const flipsFor = (model: typeof CanvasViewerModel.Type, documentId: string): EntityCollapsed =>
  model.entityCollapsedFor === documentId ? model.entityCollapsed : NO_FLIPS;

/** The static viewer's viewport: the view, or the whole document, fitted to the measured shell. */
function fittedViewport(
  board: InteractiveCanvasDocument,
  viewBounds: CanvasBounds | null,
  shellSize: ScreenSize | null,
  compact: boolean | undefined,
): ViewportState {
  const screen: ScreenSize = shellSize ?? {
    width: compact ? 760 : 960,
    height: compact ? COMPACT_MIN_HEIGHT : MIN_STAGE_HEIGHT,
  };
  if (viewBounds) return fitBounds(viewBounds, screen);
  return fitDocument(board, screen);
}

/**
 * Reports the shell's rendered size, at mount and on every resize: a static
 * viewer fits its board to it.
 */
export const MeasureShell = Mount.makeStream("MeasureShell", {}, (shell: HTMLElement) =>
  Stream.callback<ScreenSize>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const measure = () => {
          const rect = shell.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            Queue.offerUnsafe(queue, { width: rect.width, height: rect.height });
          }
        };
        measure();
        if (typeof ResizeObserver === "undefined") return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(shell);
        return observer;
      }),
      (observer) => Effect.sync(() => observer?.disconnect()),
    ),
  ),
);

const toMessage = (result: StageInputResult) =>
  StageInputResult.match(result, {
    Measured: ({ width, height }) => CanvasViewerMessage.MeasuredStage({ width, height }),
    ViewportChanged: ({ viewport }) => CanvasViewerMessage.ChangedViewport({ viewport }),
    PanStarted: () => CanvasViewerMessage.StartedPan(),
    PanEnded: () => CanvasViewerMessage.EndedPan(),
    Clicked: ({ hit }) => CanvasViewerMessage.ClickedStage({ hit }),
    EntityToggleClicked: ({ objectId }) => CanvasViewerMessage.ClickedEntityToggle({ objectId }),
    ContextMenu: ({ hit, client }) =>
      CanvasViewerMessage.OpenedContextMenu({ hit, clientX: client.x, clientY: client.y }),
    // The viewer asks for neither.
    Pointer: () => Component.noop,
    DoubleClicked: () => Component.noop,
  });

const NavigationButton = <M>(h: Html.H<M>, label: string, onClick: M, wide = false) =>
  h.button
    .attr("type", "button")
    .attr("aria-label", label)
    .on("click", onClick)
    .style({
      border: "0",
      borderRadius: cssVar("radius.base"),
      background: "transparent",
      color: cssVar("color.text.body"),
      cursor: "pointer",
      height: "26px",
      minWidth: wide ? "46px" : "26px",
      padding: "0 7px",
      fontSize: cssVar("font.size.ui-xs"),
      fontVariantNumeric: wide ? "tabular-nums" : undefined,
    });

const NavigationControls = (h: Html.H<CanvasViewerMessage>, zoom: number) => {
  const percent = Math.round(zoom * 100);
  return h.div
    .attr("role", "group")
    .attr("aria-label", "Canvas navigation")
    .attr("data-canvas-viewer-controls", "true")
    .style({
      position: "absolute",
      right: cssVar("space.3"),
      bottom: cssVar("space.3"),
      zIndex: "10",
      display: "inline-flex",
      alignItems: "center",
      gap: cssVar("space.0-5"),
      padding: "3px 5px",
      border: hairline(cssVar("color.border.default")),
      borderRadius: cssVar("radius.base"),
      background: cssVar("color.surface.panel"),
      boxShadow: cssVar("shadow.glass"),
    })
    .children(
      NavigationButton(h, "Fit canvas", CanvasViewerMessage.ClickedFit()).children("Fit"),
      NavigationButton(h, "Zoom out", CanvasViewerMessage.ClickedZoomOut()).children("−"),
      NavigationButton(h, `Zoom level ${percent}%`, CanvasViewerMessage.ClickedZoomLevel(), true).children(
        `${percent}%`,
      ),
      NavigationButton(h, "Zoom in", CanvasViewerMessage.ClickedZoomIn()).children("+"),
    );
};

const canvasViewerView = CanvasViewerDef.view((h, model) => {
  const props = h.props;
  // The document as drawn: the host's document with this viewer's entity flips over it.
  const board = boardAsDrawn(props.document, flipsFor(model, props.document.id));
  const interactive = props.interactive ?? false;
  const bare = props.bare ?? false;
  const showNavigationControls = props.showNavigationControls ?? interactive;
  const compact = props.compact;
  const viewId = props.view;
  const viewBounds = viewBoundsOf(board, viewId);
  const viewNotFound = Boolean(viewId) && !viewBounds;
  const style = resolveStageStyle(props.canvasStyle);
  const viewport = interactive ? model.viewport : fittedViewport(board, viewBounds, model.shellSize, compact);
  const minHeight = compact ? COMPACT_MIN_HEIGHT : MIN_STAGE_HEIGHT;
  const annotations = board.annotations ?? [];

  const stage = h.div
    .class("interactive-canvas-shell")
    .style({
      position: "relative",
      overflow: "hidden",
      border: bare ? "0" : hairline("var(--border)"),
      borderRadius: bare ? "0" : cssVar("radius.base"),
      minHeight: bare ? "0" : `${minHeight}px`,
      width: "100%",
      height: bare ? "100%" : undefined,
      aspectRatio: bare ? undefined : `${board.size?.width ?? 16} / ${board.size?.height ?? 9}`,
    })
    .onMount(MeasureShell().pipe(Mount.map((size) => CanvasViewerMessage.MeasuredShell(size))))
    .children(
      CanvasStage(h, {
        document: board,
        viewport,
        style,
        selectedObjectIds: props.selectedObjectIds,
        changedObjectIds: props.changedObjectIds,
        compact,
        editable: props.selectable ?? false,
        className: "h-full",
        stageStyle: {
          cursor: model.panning ? "grabbing" : interactive ? "grab" : undefined,
          touchAction: interactive ? "none" : undefined,
        },
        input: {
          navigation: interactive,
          panOnPlainDrag: interactive,
          wheelZoom: props.wheelZoom ?? false,
          clicks: true,
          contextMenu: {
            objects: props.objectContextMenu ?? false,
            canvas: props.canvasContextMenu ?? false,
          },
          fitKey: `${board.id}:${viewId ?? ""}`,
          fitBounds: viewBounds,
          onInput: toMessage,
        },
        overlay: InteractionFeedbackScreen(h, {
          document: board,
          viewport,
          selectedObjectIds: props.selectedObjectIds,
          style,
          markerScope: StageMarkerScope(h, board.id),
        }),
        measureEpoch: model.measureEpoch,
      }),
      interactive && showNavigationControls ? NavigationControls(h, viewport.zoom) : null,
    );

  const section = h.section
    .class(props.className)
    .attr("data-mdx-block", "Canvas")
    .attr("data-docs-block-type", "canvas")
    .attr("data-source-id", board.id)
    .attr("data-canvas-viewer-interactive", interactive ? "true" : undefined);

  if (bare) {
    return section
      .style({ position: "relative", width: "100%", height: "100%", overflow: "hidden" })
      .children(
        stage,
        viewId && viewNotFound
          ? h.div
              .attr("role", "status")
              .style({
                position: "absolute",
                left: cssVar("space.3"),
                bottom: cssVar("space.3"),
                zIndex: "10",
                border: hairline(cssVar("color.status.danger.line")),
                borderRadius: cssVar("radius.pill"),
                background: cssVar("color.surface.panel"),
                color: cssVar("color.status.danger.text"),
                padding: "5px 9px",
                fontSize: cssVar("font.size.ui-2xs"),
                boxShadow: cssVar("shadow.glass"),
              })
              .children(`View not found: ${viewId}`)
          : null,
      );
  }

  return section.children(
    h.div.class("not-prose my-4 overflow-hidden rounded border border-border bg-background").children(
      h.div
        .class("flex flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-2")
        .children(
          h.span
            .class("font-display text-ui-xs font-medium uppercase tracking-micro text-muted-foreground")
            .children("Interactive Canvas"),
          h.span.class("text-ui-lg font-medium").children(board.title ?? board.id),
          h.span.class("interactive-canvas-badge").children(`${board.objects.length} objects`),
          h.span.class("interactive-canvas-badge").children(`${board.connections.length} connectors`),
          annotations.length > 0
            ? h.span
                .class("interactive-canvas-badge")
                .children(MessageSquareIcon(h, { class: "h-3 w-3" }), `${annotations.length} annotations`)
            : null,
          viewId && viewNotFound
            ? h.span
                .class("interactive-canvas-badge interactive-canvas-badge-warning")
                .children(AlertTriangleIcon(h, { class: "h-3 w-3" }), `View not found: ${viewId}`)
            : null,
          h.span.class("font-mono text-ui-2xs text-muted-foreground").children(board.id),
        ),
      h.div.class("p-3").children(stage),
      annotations.length > 0
        ? h.div
            .class(
              "grid gap-2 border-t border-border bg-background p-3 text-ui-xs text-muted-foreground sm:grid-cols-2",
            )
            .children(
              annotations.map((annotation) =>
                h.div
                  .key(annotation.id)
                  .class("rounded border border-border bg-background p-2")
                  .children(
                    h.span
                      .class("font-medium text-foreground")
                      .children(annotation.intent === "agent-request" ? "Agent request" : "Note"),
                    h.span(` on ${annotationTargetLabel(annotation.target)}: `),
                    h.span(annotation.body),
                  ),
              ),
            )
        : null,
    ),
    // h.el types its requirements as unknown, for any host element. This is a
    // plain <style> with text, which needs no service.
    h.el("style", BADGE_CSS) as Html.Element<CanvasViewerMessage>,
  );
});

const sameSize = (size: ScreenSize | null, width: number, height: number) =>
  size !== null && size.width === width && size.height === height;

export const CanvasViewerNoDeps = CanvasViewerDef.make({
  init: () => ({
    viewport: INITIAL_VIEWPORT,
    panning: false,
    stageSize: null,
    shellSize: null,
    measureEpoch: 0,
    entityCollapsed: NO_FLIPS,
    entityCollapsedFor: "",
  }),
  update: {
    MeasuredShell: ($, { width, height }) =>
      sameSize($.model.shellSize, width, height) ? $.model : $.evolve({ shellSize: { width, height } }),
    MeasuredStage: ($, { width, height }) =>
      sameSize($.model.stageSize, width, height) ? $.model : $.evolve({ stageSize: { width, height } }),
    ChangedViewport: ($, { viewport }) => $.evolve({ viewport }),
    StartedPan: ($) => $.evolve({ panning: true }),
    EndedPan: ($) => $.evolve({ panning: false }),
    ClickedStage: ($, { hit }) => {
      if (hit.kind === "object") return $.emit(CanvasViewerEvents.ObjectSelected({ objectId: hit.objectId }));
      if (hit.kind === "section-title-chip") {
        return $.emit(CanvasViewerEvents.ObjectSelected({ objectId: hit.sectionId }));
      }
      if (hit.kind === "object-layer") return $.emit(CanvasViewerEvents.CanvasSelected());
      return $.model;
    },
    ClickedEntityToggle: ($, { objectId }) => {
      // The flip is the viewer's own: the document is read, never written, and no event goes out.
      const board = $.props.document;
      const card = board.objects.find((object) => object.id === objectId);
      if (!card || !isEntity(card)) return $.model;
      const flips = flipsFor($.model, board.id);
      const shown = flips[objectId] ?? Boolean(card.collapsed);
      return $.evolve({ entityCollapsed: { ...flips, [objectId]: !shown }, entityCollapsedFor: board.id });
    },
    OpenedContextMenu: ($, { hit, clientX, clientY }) => {
      // The bounds a host's menu gets are the document's world bounds.
      const bounds = documentBounds($.props.document);
      if (hit.kind === "object") {
        return $.emit(
          CanvasViewerEvents.ObjectContextMenuOpened({ objectId: hit.objectId, clientX, clientY, bounds }),
        );
      }
      if (hit.kind === "section-title-chip") {
        return $.emit(
          CanvasViewerEvents.ObjectContextMenuOpened({ objectId: hit.sectionId, clientX, clientY, bounds }),
        );
      }
      if (hit.kind === "object-layer") {
        return $.emit(CanvasViewerEvents.CanvasContextMenuOpened({ clientX, clientY, bounds }));
      }
      return $.model;
    },
    ClickedFit: ($) => {
      // An unmeasured stage has nothing to fit to.
      const screen = $.model.stageSize;
      if (!screen) return $.model;
      // The board as drawn, so a card the viewer expanded is in the fit.
      const board = boardAsDrawn($.props.document, flipsFor($.model, $.props.document.id));
      return $.evolve({
        viewport: fitViewport(viewBoundsOf(board, $.props.view) ?? documentFitBounds(board), screen),
      });
    },
    ClickedZoomOut: ($) => $.evolve({ viewport: zoomOutViewport($.model.viewport, $.model.stageSize) }),
    ClickedZoomLevel: ($) => $.evolve({ viewport: zoomTo100Viewport($.model.viewport, $.model.stageSize) }),
    ClickedZoomIn: ($) => $.evolve({ viewport: zoomInViewport($.model.viewport, $.model.stageSize) }),
    ChangedTextMeasure: ($, { switches }) => $.evolve({ measureEpoch: switches }),
  },
  subscriptions: () => [
    Subscription.make(
      "text-measure",
      Stream.unwrap(Effect.map(TextMeasureBackend, (backend) => backend.switches)).pipe(
        Stream.map((switches) => CanvasViewerMessage.ChangedTextMeasure({ switches })),
      ),
    ),
  ],
  view: canvasViewerView,
});

/** The read-only canvas viewer, with the text-measure backend it follows. */
export const CanvasViewer = CanvasViewerNoDeps.pipe(Component.provide(TextMeasureBackend.layer));
