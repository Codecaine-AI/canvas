/**
 * Stage core draws the document: grid, world transform, persisted
 * objects/connectors, and caller-owned overlay slots. Editor feedback is
 * composed outside.
 *
 * `CanvasStage` is a view function. The component that calls it (the viewer,
 * the editor) keeps the viewport in its Model and passes it in. What React
 * took from context is an explicit arg here: the resolved canvas style
 * (`style`), and the section depth and container color maps the stage builds
 * itself and hands to every object (overlay content reads the depths through
 * `stageSectionDepths`).
 *
 * | React prop (`CanvasStageProps`)                          | Now (`CanvasStageArgs`)                                        |
 * |----------------------------------------------------------|----------------------------------------------------------------|
 * | `canvasStyle` (partial, merged over a provider)          | `style` (resolved: `resolveCanvasStyle(partial)`)              |
 * | `style` (CSS)                                            | `stageStyle`                                                   |
 * | `stageRef`                                               | gone: work on the stage node is the input mount                |
 * | `onStagePointerEvent` / `onStagePointerMove` / `onStagePointerLeave` | `input.pointer`: `Pointer` results                 |
 * | `onStageDoubleClick`, `onConnectionDoubleClick`          | `input.pointer`: `DoubleClicked` results (see the hit)         |
 * | `onObjectSelect`, `onCanvasSelect`                       | `input.clicks`: `Clicked` results                              |
 * | `onObjectContextMenu`, `onCanvasContextMenu`             | `input.contextMenu`: `ContextMenu` results                     |
 * | `editable` default (a select or pointer handler is set)  | `editable`                                                     |
 * | `overlay`, `worldOverlay` (ReactNode)                    | `overlay`, `worldOverlay` (view children)                      |
 *
 * Input: with `input`, the stage root carries the ONE stage input mount
 * (./stage-input.ts), and `input.onInput` maps each result to the caller's
 * message. Objects, connectors and title chips carry no handlers.
 */
import { Mount, type Component, type View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { flat } from "@codecaine-ai/design-system";

import { ArrowMarkerDefs, arrowMarkerScope } from "../connectors/arrow-markers";
import { Connector, ConnectorSelectionTrim } from "../connectors/Connector";
import { OBJECT_DEFS_CSS } from "../objects/object-def";
import { SectionTitleChip } from "../objects/section/SectionTitleChip";
import type { CanvasTool } from "../state/actions";
import type { CanvasBounds } from "../state/geometry";
import type {
  CanvasAnnotationTarget,
  CanvasColor,
  InteractiveCanvasConnection,
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
} from "../state/schema";
import { sectionContainerColorMap, sectionDepthMap } from "../state/section-depth";
import { paintOrderedObjects } from "../state/z-order";
import type { CanvasStyle, CanvasStyleInput } from "../theme/canvas-style";
import { canvasStyleCssVar, canvasStyleCssVariables, resolveCanvasStyle } from "../theme/canvas-style-context";
import { CANVAS_SANS_FONT_STACK } from "../theme/fonts";
import { canvasSurfaceStyle } from "../theme/tokens";
import { gridBackground } from "./grid";
import { ObjectShape } from "./ObjectShape";
import { TrackStageInput, type StageInputResult } from "./stage-input";
import { documentFitBounds } from "./viewport-input";
import type { ViewportState } from "./viewport";

// ---------------------------------------------------------------------------
// Stage surface constants. The board surface itself — background color and
// grid-dot color — is the canvas style's `boardBackground` / `gridDotColor`
// (theme/canvas-style.ts): it follows the workspace canvas theme, never the
// app's light/dark chrome theme.
// ---------------------------------------------------------------------------

/**
 * Canvas content font. Applied to canvas OBJECTS/labels/stickies via the
 * stage's content root class — never to app trim (toolbars, panels, etc.
 * keep the app's existing font stack).
 */
const CANVAS_FONT_FAMILY = CANVAS_SANS_FONT_STACK;

/**
 * Text rendering the canvas measures for (theme/text-measure.ts): no
 * tracking, default OpenType features and ligatures, kerning on, 8-space tab
 * stops. Pinned on the stage root so a host's own settings (a reader's
 * letter-spacing knob, Tailwind's 4-space tab-size, an editor that turns
 * ligatures off) cannot make the stage paint text wider or narrower than the
 * lints, caption bands and chips measured it.
 */
const CANVAS_TEXT_RENDERING = {
  letterSpacing: "normal",
  wordSpacing: "normal",
  fontFeatureSettings: "normal",
  fontVariantLigatures: "normal",
  fontKerning: "auto",
  tabSize: "8",
} as const;

// Same kite-shaped pointer as the dock's Select glyph (Nucleo
// maps-location/pointer), filled for cursor use — the tool icon and the
// on-canvas cursor are literally the same form. Inlined from the old
// TRIM.selectCursor (stage core must not import stage/editor/components/editor-style).
// Rendered with a soft drop shadow (padded viewBox so it is not clipped).
// A data URI cannot read CSS, so its colors are the design-system LIGHT
// theme's resolved tokens on every board (a pointer must read on any board):
// ink body (color.text.ink), page-white outline (color.surface.page), ink
// drop shadow (color.text.ink at the flood opacity).
const CURSOR_TOKENS = flat.light;
const SELECT_CURSOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="-3 -3 24 24"><filter id="cs" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="1" stdDeviation="1.1" flood-color="${CURSOR_TOKENS["color.text.ink"]}" flood-opacity="0.35"/></filter><path filter="url(#cs)" d="M3.474,2.784L14.897,6.958c.481,.176,.467,.861-.021,1.018l-5.228,1.673-1.673,5.228c-.156,.488-.842,.502-1.018,.021L2.784,3.474c-.157-.43,.26-.847,.69-.69Z" fill="${CURSOR_TOKENS["color.text.ink"]}" stroke="${CURSOR_TOKENS["color.surface.page"]}" stroke-width="1.1" stroke-linejoin="round"/></svg>`;
const SELECT_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(SELECT_CURSOR_SVG)}") 8 8, default`;
const CONNECTOR_CURSOR = "crosshair"; // Single sanctioned crosshair use: Connector Mode wiring cursor; pinned by the anchor-dots policy test.
/**
 * Marks in the static stage CSS below take the BOARD's colors (decision 56),
 * read from the style variables this root sets (canvasStyleCssVariables):
 * the changed ring and the drop target in the board's ink, the base object
 * border in its hairline. The host's `--primary` / `--border` follow the app
 * theme, which the board does not (decision 10).
 */
const BOARD_INK = canvasStyleCssVar("textColor");
const BOARD_HAIRLINE = canvasStyleCssVar("hairlineColor");

/**
 * The stage's static CSS, in its `<style>` element: the shared base block,
 * then the per-kind rules of the registered ObjectDefs (two-tier registry,
 * RESTRUCTURE.md step 4). Moved rules only ever ADD specificity over the base
 * rules they override (same relative order: base first, per-kind after), so
 * their place at the tail changes no cascade outcome.
 */
const STAGE_CSS = `
        .interactive-canvas-stage {
          --interactive-canvas-grid: ${canvasSurfaceStyle["--interactive-canvas-grid"]};
          --interactive-canvas-guide: ${canvasSurfaceStyle["--interactive-canvas-guide"]};
          --interactive-canvas-highlight: ${canvasSurfaceStyle["--interactive-canvas-highlight"]};
        }
        .interactive-canvas-object {
          position: absolute;
          display: flex;
          min-width: 0;
          flex-direction: column;
          align-items: flex-start;
          justify-content: center;
          gap: 6px;
          overflow: hidden;
          border: ${canvasStyleCssVar("shapeBorderWidthPx")} solid ${BOARD_HAIRLINE};
          border-radius: ${canvasStyleCssVar("shapeCornerRadiusPx")};
          padding: 12px 14px;
          text-align: left;
          font: inherit;
          transform-origin: center;
        }
        .interactive-canvas-object[data-editable="true"] {
          cursor: inherit;
          touch-action: none;
        }
        .interactive-canvas-stage[data-canvas-select-tool="true"] .interactive-canvas-object[data-editable="true"] {
          cursor: ${SELECT_CURSOR};
        }
        .interactive-canvas-stage[data-canvas-connector-drag="true"] .interactive-canvas-object[data-editable="true"] {
          cursor: default;
        }
        .interactive-canvas-object[data-changed="true"] {
          box-shadow: 0 0 0 5px color-mix(in oklab, ${BOARD_INK} 18%, transparent);
        }
        .interactive-canvas-object[data-drop-target="true"] {
          outline: 3px solid ${BOARD_INK};
          outline-offset: 2px;
          box-shadow: 0 0 0 6px color-mix(in oklab, ${BOARD_INK} 22%, transparent);
        }
        /* Shared z-plumbing for every def-rendered true-outline SVG silhouette
           (polygon shapes, junctions) — infrastructure, not per-shape CSS. */
        .interactive-canvas-true-outline-silhouette {
          z-index: 0;
        }
        .interactive-canvas-stage[data-canvas-hand-tool="true"] .interactive-canvas-object {
          cursor: inherit;
        }
      ${OBJECT_DEFS_CSS}`;

// ---------------------------------------------------------------------------
// What the stage derives from a document, once per objects list
// ---------------------------------------------------------------------------

type StageIndex = {
  /** Objects in paint order (FigJam z-layering, state/z-order.ts). */
  readonly ordered: readonly InteractiveCanvasObject[];
  readonly sections: readonly InteractiveCanvasObject[];
  readonly byId: ReadonlyMap<string, InteractiveCanvasObject>;
  readonly sectionDepths: ReadonlyMap<string, number>;
  readonly containerColors: ReadonlyMap<string, CanvasColor | null>;
};

const stageIndexes = new WeakMap<readonly InteractiveCanvasObject[], StageIndex>();

/** Keyed on the objects list: a pan, a zoom or a selection change builds nothing again. */
function stageIndexOf(objects: InteractiveCanvasObject[]): StageIndex {
  const known = stageIndexes.get(objects);
  if (known) return known;
  const ordered = paintOrderedObjects(objects);
  const byId = new Map<string, InteractiveCanvasObject>();
  // The first object with an id wins, as objectById finds it.
  for (const object of objects) if (!byId.has(object.id)) byId.set(object.id, object);
  const index: StageIndex = {
    ordered,
    sections: ordered.filter((object) => object.type === "section"),
    byId,
    sectionDepths: sectionDepthMap(objects),
    containerColors: sectionContainerColorMap(objects),
  };
  stageIndexes.set(objects, index);
  return index;
}

/**
 * Section nesting depth per object (state/section-depth.ts sectionDepthMap):
 * the map the stage hands to every section body and title chip. Overlay
 * content drawn inside the stage (the in-place title editor) reads the same
 * map, so it resolves the same layer-cake paint as the chip it stands in for.
 */
export function stageSectionDepths(board: Pick<InteractiveCanvasDocument, "objects">): ReadonlyMap<string, number> {
  return stageIndexOf(board.objects).sectionDepths;
}

/**
 * The stage's arrow marker scope. Marker ids are page-global, so each stage
 * instance scopes its own (connectors/arrow-markers.ts). `instanceId`
 * defaults to an id of the calling component instance (`h.id`): a component
 * that draws two stages of one document passes each its own.
 */
export const StageMarkerScope = <M>(h: Html.H<M>, documentId: string, instanceId?: string): string =>
  arrowMarkerScope(documentId, instanceId ?? h.id("canvas-stage"));

const stylesByInput = new WeakMap<CanvasStyleInput, CanvasStyle>();
const stylesByTokens = new Map<string, CanvasStyle>();
/** Enough for every theme a page shows at once; the oldest entry goes first. */
const STYLES_KEPT = 16;

/**
 * `resolveCanvasStyle(input)`, kept: the same input object, or another input
 * with the same tokens, gives the SAME style object. The stage's layers are
 * drawn again only when one of their arguments changes identity, so a caller
 * that resolves a fresh style object on every render would redraw the whole
 * board on every pan. (The React provider memoized the resolved style on its
 * tokens for the same reason.)
 */
export function resolveStageStyle(input?: CanvasStyleInput): CanvasStyle {
  if (input === undefined) return resolveCanvasStyle();
  const known = stylesByInput.get(input);
  if (known) return known;
  const resolved = resolveCanvasStyle(input);
  // Normalized styles share one key order, so the JSON is a stable identity.
  const tokens = JSON.stringify(resolved);
  let kept = stylesByTokens.get(tokens);
  if (!kept) {
    kept = resolved;
    if (stylesByTokens.size >= STYLES_KEPT) {
      for (const oldest of stylesByTokens.keys()) {
        stylesByTokens.delete(oldest);
        break;
      }
    }
    stylesByTokens.set(tokens, kept);
  }
  stylesByInput.set(input, kept);
  return kept;
}

// ---------------------------------------------------------------------------
// Args
// ---------------------------------------------------------------------------

/** The stage input mount's flags and its result mapping (./stage-input.ts). */
export interface CanvasStageInput<M> {
  /** Wheel pan and zoom, drag pan and fit. Default true. */
  readonly navigation?: boolean | undefined;
  /** Pan on a plain primary-button drag (the hand tool, the read-only viewer). */
  readonly panOnPlainDrag?: boolean | undefined;
  /** A plain wheel zooms toward the cursor instead of panning. */
  readonly wheelZoom?: boolean | undefined;
  /** Report `Pointer` and `DoubleClicked` results. */
  readonly pointer?: boolean | undefined;
  /** Report `Clicked` results. */
  readonly clicks?: boolean | undefined;
  /**
   * Report `ContextMenu` results, and cancel the browser's menu for them:
   * `true` for both kinds, or one flag for a right click on an object or a
   * title chip and one for the object layer itself.
   */
  readonly contextMenu?: boolean | { readonly objects: boolean; readonly canvas: boolean } | undefined;
  /** Cancel and stop a primary press before reporting it (annotate mode). */
  readonly claimPrimaryPress?: boolean | undefined;
  /** The fit runs on mount and when this key changes. Default: the document id. */
  readonly fitKey?: string | undefined;
  /** What a fit shows, unpadded. Default: the document's extent. */
  readonly fitBounds?: CanvasBounds | null | undefined;
  /** Maps each result to the caller's message (`Component.noop` to send nothing). */
  readonly onInput: (result: StageInputResult) => M | Component.Noop;
}

export interface CanvasStageArgs<M, Overlay extends View.Children<M>, WorldOverlay extends View.Children<M>> {
  readonly document: InteractiveCanvasDocument;
  /** The viewport to draw: the caller's Model, updated from the `ViewportChanged` results. */
  readonly viewport: ViewportState;
  /** The RESOLVED canvas style (resolveCanvasStyle in theme/canvas-style-context.ts). */
  readonly style: CanvasStyle;
  readonly selectedObjectIds?: readonly string[] | undefined;
  readonly changedObjectIds?: readonly string[] | undefined;
  /** Object currently styled as an interaction drop target. */
  readonly dropTargetId?: string | null | undefined;
  /** Connection currently selected: draws endpoint handles and bend pills. */
  readonly selectedConnectionId?: string | null | undefined;
  readonly compact?: boolean | undefined;
  /**
   * Stamps `data-editable="true"` on every object (the grab-cursor
   * affordance). React set it when a select or pointer handler was wired:
   * pass `true` where the caller listens for clicks or pointer input.
   */
  readonly editable?: boolean | undefined;
  /** Object whose text is being edited in place: its at-rest text is hidden while the slot editor is the visible copy. */
  readonly editingTextObjectId?: string | null | undefined;
  /** Current editor tool: canvas content is inert while panning with the hand tool. */
  readonly activeTool?: CanvasTool | undefined;
  /** True while connector drag feedback is active. */
  readonly connectorDragActive?: boolean | undefined;
  readonly className?: string | undefined;
  /** Inline CSS for the stage root, over the stage's own (the viewer's cursor and touch-action). */
  readonly stageStyle?: Html.Style | undefined;
  /** The stage input mount. Leave it out for a stage that hears nothing (a static render). */
  readonly input?: CanvasStageInput<M> | undefined;
  /** Untransformed screen-space overlay (drag-select, guides, handles). */
  readonly overlay?: Overlay | undefined;
  /**
   * World-space overlay drawn inside the transformed world layer (the in-place
   * label editor): it pans and zooms with the canvas.
   */
  readonly worldOverlay?: WorldOverlay | undefined;
  /** See `StageMarkerScope`. */
  readonly instanceId?: string | undefined;
  /**
   * The number of text-measure backend switches the caller has seen
   * (`@codecaine-ai/text-measure` onBackendChange, when the bundled fonts
   * finish loading). Measured geometry (caption bands, title and label chips,
   * the routes ending on them) depends on the backend, so a new value draws
   * every layer again.
   */
  readonly measureEpoch?: number | undefined;
}

/**
 * FigJam z-layering (W2): sections always render below every non-section
 * object, so shapes/stickies/etc. placed "on top of" a section visually sit
 * on its surface rather than being obscured by it. Among sections
 * themselves, nesting wins: a section nested inside another (sections nest
 * via the same persisted, auto-managed `parentId` membership as every other
 * section child) renders above its ancestors, so the nested section's tint
 * is visibly layered on top rather than blended underneath. Equal-depth
 * sections paint by area descending (larger further back), then schema order,
 * while non-section-vs-non-section order never changes from the document's
 * natural order.
 *
 * CanvasStage splits that paint order into a five-layer world stack:
 * section 0 < connector 1 < object 2 < section header 3 < world overlay 4.
 *
 * Depth is the length of a section's `parentId` ancestor chain (root
 * sections are depth 0). Sections are the only legal parent type, so every
 * ancestor on the chain is a section.
 */
/**
 * Connections in render order: the selected one moves to the end so its
 * selection trim (endpoint rings, bend pills) and line paint above every
 * sibling connector path — SVG stacks strictly by document order.
 */
function orderedConnections(
  connections: readonly InteractiveCanvasConnection[],
  selectedConnectionId: string | null | undefined,
): readonly InteractiveCanvasConnection[] {
  if (!selectedConnectionId) return connections;
  const selected = connections.filter((connection) => connection.id === selectedConnectionId);
  if (selected.length === 0) return connections;
  return [
    ...connections.filter((connection) => connection.id !== selectedConnectionId),
    ...selected,
  ];
}

function renderOrderedObjects(objects: InteractiveCanvasObject[]): InteractiveCanvasObject[] {
  return paintOrderedObjects(objects);
}

function annotationTargetLabel(target: CanvasAnnotationTarget): string {
  if (target.kind === "object") return target.objectId;
  if (target.kind === "connection") return target.connectionId;
  return "region";
}

// ObjectShape moved to a sibling module but remains part of this module's
// public surface (index.ts re-exports * from here) — keep re-exporting.
export { annotationTargetLabel, renderOrderedObjects, ObjectShape };

const NO_IDS: readonly string[] = [];
const LAYER_STYLE = { position: "absolute", left: "0", top: "0" } as const;
const INERT = { pointerEvents: "none" } as const;

// ---------------------------------------------------------------------------
// The world layers. Each one is drawn through `h.lazy`, so it is built again
// only when one of its arguments changes. A pan changes none of them, and
// moves the world with one transform. A zoom changes only the layers that
// counter-scale their marks to stay a constant size on screen: the section
// title chips and the selected connection's trim. Objects and connectors at
// rest are drawn in world units, the world transform scales them, and their
// layers take no zoom: no object view reads `ObjectRenderArgs.zoom`, and
// `Connector` draws the same path at every zoom. The first argument is the
// layer's key within the stage instance.
// ---------------------------------------------------------------------------

/** Connectors at rest are drawn in world units: `Connector` gets this zoom whatever the viewport's. */
const WORLD_UNITS_ZOOM = 1;

/**
 * The connector layer: an SVG at z 1 (overflow visible, drawn in raw world
 * units, the parent transform scales it) with the arrowhead markers and
 * every routed connector. SVG paints in document order, so the selected
 * connection is drawn last: its line must not be crossed by sibling paths
 * drawn after it.
 */
const ConnectorLayer = <M>(
  h: Html.H<M>,
  _key: string,
  board: InteractiveCanvasDocument,
  style: CanvasStyle,
  markerScope: string,
  selectedConnectionId: string | null,
  handToolActive: boolean,
  _measureEpoch: number,
) => {
  const byId = stageIndexOf(board.objects).byId;
  const connectors = [];
  for (const connection of orderedConnections(board.connections, selectedConnectionId)) {
    const fromObject = byId.get(connection.from.objectId);
    const toObject = byId.get(connection.to.objectId);
    if (!fromObject || !toObject) continue;
    connectors.push(
      Connector(h, { document: board, connection, fromObject, toObject, zoom: WORLD_UNITS_ZOOM, style, markerScope }),
    );
  }
  return h.svg
    .class("interactive-canvas-layer pointer-events-none")
    .style({
      ...LAYER_STYLE,
      overflow: "visible",
      zIndex: "1",
      pointerEvents: handToolActive ? "none" : undefined,
    })
    .attr("aria-hidden", "true")
    .children(
      ArrowMarkerDefs(h, { markerScope, connectorStrokeWidthPx: style.connectorStrokeWidthPx }),
      connectors,
    );
};

/**
 * One object of the object layer, drawn through `h.lazy` like the layers
 * themselves: it is built again, and its DOM patched, only when one of its
 * arguments changes. A document change (each frame of a drag, the drop) gives
 * the object layer a new board, but the reducer keeps the identity of every
 * object the change leaves alone, so only the dragged objects are drawn again.
 * `depth` and `container` are the object's own entries of the stage index's
 * maps (the index is built again on every objects list, so the maps
 * themselves would never match). The first argument is the object's key
 * within the stage instance.
 */
const ObjectLayerItem = <M>(
  h: Html.H<M>,
  _key: string,
  object: InteractiveCanvasObject,
  style: CanvasStyle,
  depth: number,
  container: CanvasColor | null,
  selected: boolean,
  changed: boolean,
  dropTarget: boolean,
  compact: boolean | undefined,
  editable: boolean,
  hideText: boolean,
  _measureEpoch: number,
) =>
  ObjectShape(h, {
    object,
    selected,
    changed,
    dropTarget,
    compact,
    editable,
    hideText,
    style,
    // An object view reads its own entry only (sectionDepthOf, containerColorOf).
    sectionDepths: new Map([[object.id, depth]]),
    containerColors: new Map([[object.id, container]]),
  }).key(object.id);

/** The object layer: section backdrops (z 0) and every other object (z 2), in paint order. */
const ObjectLayer = <M>(
  h: Html.H<M>,
  key: string,
  board: InteractiveCanvasDocument,
  style: CanvasStyle,
  selectedObjectIds: readonly string[],
  changedObjectIds: readonly string[],
  dropTargetId: string | null,
  compact: boolean | undefined,
  editable: boolean,
  editingTextObjectId: string | null,
  handToolActive: boolean,
  measureEpoch: number,
) => {
  const index = stageIndexOf(board.objects);
  const selected = new Set(selectedObjectIds);
  const changed = new Set(changedObjectIds);
  const objects = [];
  for (const object of index.ordered) {
    objects.push(
      h.lazy(
        ObjectLayerItem,
        `${key}/${object.id}`,
        object,
        style,
        index.sectionDepths.get(object.id) ?? 1,
        index.containerColors.get(object.id) ?? null,
        selected.has(object.id),
        changed.has(object.id),
        dropTargetId === object.id,
        compact,
        editable,
        editingTextObjectId === object.id,
        measureEpoch,
      ),
    );
  }
  return h.div
    .class("interactive-canvas-layer")
    .attr("data-canvas-object-layer", "true")
    .style({ ...LAYER_STYLE, pointerEvents: handToolActive ? "none" : undefined })
    .children(objects);
};

/**
 * Selected-connection trim (endpoint rings + bend pills) in its own SVG layer
 * ABOVE the object layer (z 2) and below section headers: shape bodies and
 * borders paint over connector lines by design, but must never cover the
 * selection affordances.
 */
const ConnectionTrimLayer = <M>(
  h: Html.H<M>,
  _key: string,
  board: InteractiveCanvasDocument,
  connection: InteractiveCanvasConnection,
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  zoom: number,
  style: CanvasStyle,
  handToolActive: boolean,
  _measureEpoch: number,
) =>
  h.svg
    .class("interactive-canvas-layer")
    .attr("data-canvas-connection-trim-layer", "true")
    .style({
      ...LAYER_STYLE,
      overflow: "visible",
      zIndex: "3",
      pointerEvents: handToolActive ? "none" : undefined,
    })
    .children(ConnectorSelectionTrim(h, { document: board, connection, fromObject, toObject, zoom, style }));

/** The selected connection with both of its ends, or null when any of the three is missing. */
function selectedConnectionEnds(board: InteractiveCanvasDocument, selectedConnectionId: string | null) {
  if (!selectedConnectionId) return null;
  const connection = board.connections.find((item) => item.id === selectedConnectionId);
  if (!connection) return null;
  const byId = stageIndexOf(board.objects).byId;
  const fromObject = byId.get(connection.from.objectId);
  const toObject = byId.get(connection.to.objectId);
  if (!fromObject || !toObject) return null;
  return { connection, fromObject, toObject };
}

/** Section title chips at z 3: they float FigJam-style above all canvas objects. */
const SectionHeaderLayer = <M>(
  h: Html.H<M>,
  _key: string,
  board: InteractiveCanvasDocument,
  zoom: number,
  style: CanvasStyle,
  editingTextObjectId: string | null,
  _measureEpoch: number,
) => {
  const index = stageIndexOf(board.objects);
  const chips = [];
  for (const section of index.sections) {
    if (editingTextObjectId === section.id) continue;
    chips.push(
      SectionTitleChip(h, { section, zoom, depth: index.sectionDepths.get(section.id), style }).key(section.id),
    );
  }
  return h.div
    .class("interactive-canvas-layer")
    .attr("data-canvas-section-header-layer", "true")
    .style({ ...LAYER_STYLE, ...INERT, zIndex: "3" })
    .children(chips);
};

/**
 * Shared world-space renderer used by both the read-only viewer (static/fit or
 * view-cropped) and the interactive editor (viewport + overlays).
 *
 * DOM structure:
 *  - `data-canvas-stage` full-size stage div: dot-grid background whose
 *    position/size track the viewport so the grid pans/scales with the world.
 *    Grid metrics come from gridBackground (grid.ts, pure) which density-steps
 *    the effective world spacing (halving/doubling at screen-space thresholds)
 *    so the dot pitch stays legible whether zoomed far out or in close.
 *  - a single transformed "world layer" (`translate(-x*zoom, -y*zoom) scale(zoom)`,
 *    transform-origin 0 0) containing:
 *      - section backdrops at z 0
 *      - an SVG connector layer at z 1 (overflow visible, absolutely
 *        positioned, drawn in raw world units — the parent transform handles
 *        scaling)
 *      - non-section DOM object shapes at z 2
 *      - section title chips at z 3
 *      - world overlays/editors at z 4
 *  - an untransformed screen-space `overlay` slot for caller-owned feedback.
 *
 * Returns the stage root's builder.
 */
export const CanvasStage = <
  M,
  Overlay extends View.Children<M> = [],
  WorldOverlay extends View.Children<M> = [],
>(
  h: Html.H<M>,
  args: CanvasStageArgs<M, Overlay, WorldOverlay>,
) => {
  const { viewport, style, activeTool, input } = args;
  const board = args.document;
  const zoom = viewport.zoom;
  const selectedObjectIds = args.selectedObjectIds ?? NO_IDS;
  const changedObjectIds = args.changedObjectIds ?? NO_IDS;
  const dropTargetId = args.dropTargetId ?? null;
  const editingTextObjectId = args.editingTextObjectId ?? null;
  const measureEpoch = args.measureEpoch ?? 0;
  const editable = args.editable ?? false;

  // Zoom-aware dot grid (checkpoint 1, T1.3.1): gridBackground (pure, grid.ts)
  // density-steps the effective world spacing so the rendered dot pitch stays
  // legible at both extremes instead of the fixed-32px grid disappearing when
  // zoomed out or turning into a dense hatch when zoomed in.
  const grid = gridBackground(zoom, { x: viewport.x, y: viewport.y });
  const markerScope = StageMarkerScope(h, board.id, args.instanceId);

  const handToolActive = activeTool === "hand";
  const selectToolActive = activeTool === "select";
  const connectorToolActive = activeTool === "connector";
  const renderedSelectedConnectionId = connectorToolActive ? null : (args.selectedConnectionId ?? null);
  const trim = selectedConnectionEnds(board, renderedSelectedConnectionId);
  const stageCursor =
    args.stageStyle?.cursor ??
    (connectorToolActive
      ? CONNECTOR_CURSOR
      : args.connectorDragActive
        ? "default"
        : handToolActive
          ? "grab"
          : selectToolActive
            ? SELECT_CURSOR
            : undefined);

  const root = h.div
    .class("interactive-canvas-stage", args.className)
    .attr("data-canvas-stage", "true")
    .attr("data-canvas-hand-tool", handToolActive ? "true" : undefined)
    .attr("data-canvas-select-tool", selectToolActive ? "true" : undefined)
    .attr("data-canvas-connector-tool", connectorToolActive ? "true" : undefined)
    .attr("data-canvas-connector-drag", args.connectorDragActive ? "true" : undefined)
    .style({
      position: "relative",
      overflow: "hidden",
      width: "100%",
      height: "100%",
      // Board surface from the canvas style (boardBackground /
      // gridDotColor): the workspace canvas theme decides it in BOTH app
      // themes — the app's light/dark chrome never recolors the board.
      backgroundImage: `radial-gradient(circle, ${style.gridDotColor} ${grid.dotRadius}px, transparent ${grid.dotRadius}px)`,
      backgroundPosition: grid.backgroundPosition,
      backgroundSize: grid.backgroundSize,
      backgroundColor: style.boardBackground,
      fontFamily: CANVAS_FONT_FAMILY,
      ...CANVAS_TEXT_RENDERING,
      // Board text (labels, section titles, captions) is trim, not
      // document text — drags must never sweep a native DOM selection
      // across it. Text-editing surfaces opt back in with user-select:
      // text.
      userSelect: "none",
      webkitUserSelect: "none",
      // Canvas-style radii/border widths for the static per-kind CSS below.
      ...canvasStyleCssVariables(style),
      ...args.stageStyle,
      cursor: stageCursor,
    });

  const contextMenu = input?.contextMenu ?? false;
  const mounted = input
    ? root.onMount(
        TrackStageInput({
          viewport,
          navigation: input.navigation ?? true,
          panOnPlainDrag: input.panOnPlainDrag ?? false,
          wheelZoom: input.wheelZoom ?? false,
          pointer: input.pointer ?? false,
          clicks: input.clicks ?? false,
          objectContextMenu: typeof contextMenu === "object" ? contextMenu.objects : contextMenu,
          canvasContextMenu: typeof contextMenu === "object" ? contextMenu.canvas : contextMenu,
          claimPrimaryPress: input.claimPrimaryPress ?? false,
          fitKey: input.fitKey ?? board.id,
          fitBounds: input.fitBounds ?? documentFitBounds(board),
        }).pipe(Mount.map(input.onInput)),
      )
    : root;

  return mounted.children(
    // h.el types its requirements as unknown, for any host element. This is a
    // plain <style> with text, which needs no service.
    h.el("style", STAGE_CSS) as View.Input<M>,
    h.div
      .class("interactive-canvas-world-layer")
      .style({
        position: "absolute",
        left: "0",
        top: "0",
        transform: `translate(${-viewport.x * zoom}px, ${-viewport.y * zoom}px) scale(${zoom})`,
        transformOrigin: "0 0",
      })
      .children(
        // W4 z-layering: section fills (z 0) < connectors (z 1) <
        // non-section objects (z 2) < section title chips (z 3) < world
        // overlays/editors (z 4). Connectors stay visible over section tint,
        // ordinary objects stay above connectors, and section headers float
        // FigJam-style above all canvas objects.
        h.lazy(
          ConnectorLayer,
          `${markerScope}/connectors`,
          board,
          style,
          markerScope,
          renderedSelectedConnectionId,
          handToolActive,
          measureEpoch,
        ),
        h.lazy(
          ObjectLayer,
          `${markerScope}/objects`,
          board,
          style,
          selectedObjectIds,
          changedObjectIds,
          dropTargetId,
          args.compact,
          editable,
          editingTextObjectId,
          handToolActive,
          measureEpoch,
        ),
        trim
          ? h.lazy(
              ConnectionTrimLayer,
              `${markerScope}/trim`,
              board,
              trim.connection,
              trim.fromObject,
              trim.toObject,
              zoom,
              style,
              handToolActive,
              measureEpoch,
            )
          : null,
        h.lazy(
          SectionHeaderLayer,
          `${markerScope}/headers`,
          board,
          zoom,
          style,
          editingTextObjectId,
          measureEpoch,
        ),
        h.div
          .class("interactive-canvas-layer")
          .attr("data-canvas-world-overlay-layer", "true")
          .style({ ...LAYER_STYLE, ...INERT, zIndex: "4" })
          .children(args.worldOverlay),
      ),
    h.div
      .class("interactive-canvas-overlay")
      .style({ position: "absolute", inset: "0", pointerEvents: "none" })
      .children(args.overlay),
  );
};
