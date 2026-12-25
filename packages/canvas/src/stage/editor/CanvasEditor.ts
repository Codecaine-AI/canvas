/**
 * The canvas editor: the editing layer on top of the stage core. The stage
 * core (stage/CanvasStage.ts) draws persisted document content and accepts
 * overlay content. This component adds tools, gestures, trim, text editing
 * and inspector state. It is the Effect UI port of the React
 * `InteractiveCanvasEditor`.
 *
 * API (`CanvasEditor(h, { props, slots, onEmit })`):
 * - props:
 *   - `document`: the board the editor opens with. Read when the editor
 *     mounts, and again when `documentRevision` changes.
 *   - `documentRevision?`: a new value loads `document` in place, as the
 *     React handle's `loadDocument` did: the undo history, the selection and
 *     the tool reset, a gesture in flight and a running section fit end, the
 *     live camera is kept (a document with another id is fitted again), and
 *     no `DocumentChanged` is sent for the loaded document. An open text or
 *     label editor closes with no write, unless the user changed its draft
 *     and its object or connector is still there on the same board: it then
 *     stays open, and commits as usual.
 *     The document of a mount is never "loaded": leave the revision out, or
 *     keep the first value, until there is another document to load.
 *   - `title?`, `editableTitle?` (default false): the top bar's title.
 *   - `cameraOnly?` (default false): locks document and selection editing
 *     while keeping viewport navigation active.
 *   - `showInspector?` (default false): shows the Inspector side panel for
 *     the selection. Hidden while `cameraOnly`.
 *   - `canvasStyle?`: workspace canvas style overrides, merged over the
 *     default style. Drives the stage, the overlays and the exports.
 *   - `hasTitleContent?`, `hasTopBarActions?` (default false): say that the
 *     `titleContent` / `topBarActions` slot is filled. A component cannot
 *     tell an empty slot from a filled one, and React drew the default title
 *     and no actions card for an absent node.
 * - slots (the React node props, same names): `titleContent`,
 *   `topBarLeading`, `topBarActions`, `worldOverlay` (after the editor
 *   feedback in the transformed world layer), `screenOverlay` (after the
 *   editor feedback in the screen-space overlay), `sidePanel` (in the editor
 *   chrome beside the Inspector). Give a side panel's root
 *   `data-canvas-chrome`: the editor hotkeys then leave every key pressed
 *   inside it alone, Escape included (./hotkey-input.ts).
 * - events (React callback -> event):
 *   | `onDocumentChange(document)`  | `DocumentChanged { document }`                               |
 *   | `onEditorStateChange(state)`  | `EditorStateChanged { selection, viewport, tool, lastChange? }` |
 *   | `onSave(document)`            | `Saved { document }`                                         |
 *   | `onCancel()`                  | `Cancelled {}`                                               |
 *   `EditorStateChanged` is sent when the editor mounts and then only when
 *   the selection, the viewport, the tool or the last change changes.
 *   `Saved` and `Cancelled` are declared for the hosts' API; nothing sends
 *   them, as nothing in the React editor called `onSave` or `onCancel`.
 * - The React imperative handle is gone. `loadDocument` is the
 *   `documentRevision` prop, `getEditorSnapshot` is the last
 *   `EditorStateChanged`, and `dispatchAgentPatch`, `setTool` and
 *   `revealRect` had no host.
 *
 * How it works: the Model holds the reducer state (state/actions), the
 * interaction pipeline (pipeline/interaction-pipeline.ts), the viewport and
 * the open chrome. Board input arrives from the stage input mount
 * (stage/stage-input.ts) and keys from the keyboard mount (./hotkey-input.ts),
 * and `update` runs the pure pipeline, hotkey and feature models on them.
 */
import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Duration, Effect, Schema, Stream } from "effect";

import { withCopiedSectionColors, withPlacedSectionColor } from "../../board/section-colors";
import type { ActivePort } from "../../connectors/AnchorDots";
import {
  buildPastePayload,
  copySelection,
  getClipboardMemory,
  setClipboardMemory,
  type CanvasClipboardPayload,
} from "../../interaction/clipboard";
import {
  documentFitBounds,
  fitViewport,
  INITIAL_VIEWPORT,
  zoomInViewport,
  zoomOutViewport,
  zoomTo100Viewport,
} from "../../navigation/canvas-viewport";
import type { ShapeCatalogEntry } from "../../objects/catalog";
import { entityCollapsePatch, isEntity } from "../../objects/entity/layout";
import { fitNotesToText, noteTextStyleKey } from "../../objects/sticky/note-fit";
import { exportDocumentAsPngEffect, exportDocumentAsSvgEffect } from "../../render/download";
import {
  createInteractiveCanvasState,
  reduceInteractiveCanvasState,
  type CanvasAction,
  type CanvasTool,
  type InteractiveCanvasState,
} from "../../state/actions";
import { selectedObjectIds } from "../../state/actions/helpers";
import type { InteractiveCanvasDocument } from "../../state/schema";
import {
  CanvasColorSchema,
  CanvasDocumentSchema,
  CanvasObjectSchema,
  CanvasSelectionSchema,
  CanvasStyleInputSchema,
  CanvasStyleSchema,
  CanvasToolSchema,
  CanvasViewportSchema,
} from "../../state/schema/schemas";
import type { CanvasStyle, CanvasStyleInput } from "../../theme/canvas-style";
import { resolveCanvasStyle } from "../../theme/canvas-style-context";
import { CanvasStage, StageMarkerScope, stageSectionDepths } from "../CanvasStage";
import { StageDomHitSchema, type StageInputResult } from "../stage-input";
import { TextMeasureBackend } from "../text-measure-backend";
import { panBy, screenToWorld } from "../viewport";
import { resolveCanvasHotkey, type CanvasHotkeyContext, type CanvasHotkeyIntent } from "./canvas-hotkeys";
import { CanvasDock, type ToolId } from "./components/CanvasDock";
import { ShapesPanel } from "./components/ShapesPanel";
import { TopBar } from "./components/TopBar";
import { ZoomControls } from "./components/ZoomControls";
import { AnnotateFeedback } from "./features/annotate/AnnotateFeedback";
import { AnnotationPins } from "./features/annotate/AnnotationPins";
import { AnnotationHint, AnnotationPopup } from "./features/annotate/AnnotationPopup";
import {
  ANNOTATION_HINT_DURATION_MS,
  AnnotateModeStateSchema,
  annotatePointerDown,
  annotatePointerLeave,
  annotatePointerMove,
  annotationHintExpired,
  annotationPopupTarget,
  annotationPopupThread,
  cancelAnnotationPopup,
  initialAnnotateModeState,
  reconcileAnnotateMode,
  saveAnnotation,
} from "./features/annotate/annotate-model";
import { annotationTargetLabel } from "./features/annotate/target-label";
import { CanvasContextMenu, CanvasContextMenuEvents } from "./features/context-menu/CanvasContextMenu";
import {
  canvasContextMenuOutcome,
  canvasContextMenuView,
  openCanvasContextMenu,
  openObjectContextMenu,
  type CanvasContextMenuState,
  type ContextMenuEffect,
} from "./features/context-menu/context-menu-model";
import { exportCanvasSectionEffect } from "./features/context-menu/section-export";
import { CanvasActionSchema, Inspector } from "./features/inspector/Inspector";
import { objectTypeForTool, type ArmedShapeVariant } from "./features/place/place";
import {
  SelectionToolbarLayer,
  SelectionToolbarLayerEvents,
} from "./features/selection-toolbar/SelectionToolbarLayer";
import {
  colorSelectionActions,
  selectionToolbarLayerProps,
  selectionToolbarOutcome,
} from "./features/selection-toolbar/selection-toolbar-model";
import { TextEditingOverlay } from "./features/text-editing/TextEditingOverlay";
import {
  cancelConnectionLabelEdit,
  cancelObjectTextEdit,
  changedConnectionLabel,
  changedObjectText,
  changedObjectTextComposition,
  commitConnectionLabel,
  commitObjectText,
  initialTextEditingState,
  isInlineEditorOpen,
  openConnectionLabelEditor,
  openObjectTextEditor,
  seedObjectTextEditor,
  textEditingAfterReload,
  TextEditingStateSchema,
  type TextEditingState,
} from "./features/text-editing/text-editing-model";
import { HotkeyKeySchema, TrackHotkeys } from "./hotkey-input";
import { isLockedForManipulation } from "./pipeline/core";
import { InteractionFeedbackScreen, InteractionFeedbackWorld } from "./pipeline/InteractionFeedback";
import {
  initialPipelineState,
  isSelectionDrag,
  pipelineAfterUndo,
  pipelineCancel,
  pipelineDoubleClick,
  pipelineEdgePan,
  pipelineGestureEnd,
  pipelineGestureMove,
  pipelineHoverMove,
  pipelinePointerDown,
  pipelinePointerLeave,
  pipelineRestep,
  reconcilePipeline,
  resolveHit,
  startsGesture,
  type InteractionPipelineState,
  type PipelineContext,
  type PipelineStep,
} from "./pipeline/interaction-pipeline";
import { advanceSectionFits, finishSectionFits, SectionFitAnimationSchema, startSectionFit, type SectionFitStep } from "./section-fit-animation";

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The reducer state (state/actions): the document, the selection, the tool,
 * the undo history, the last change and the color memory. Plain in-process
 * data the reducer owns, so the Schema checks the kind only.
 */
const CanvasStateSchema = Schema.declare(
  (value: unknown): value is InteractiveCanvasState =>
    isRecord(value) && isRecord(value["document"]) && isRecord(value["selection"]) && isRecord(value["history"]),
  { identifier: "InteractiveCanvasState" },
);

/** The interaction pipeline's state: the machine's gesture, its overlay, the hover target. */
const PipelineStateSchema = Schema.declare(
  (value: unknown): value is InteractionPipelineState =>
    isRecord(value) && isRecord(value["interaction"]) && isRecord(value["overlay"]),
  { identifier: "InteractionPipelineState" },
);

/** The open context menu (features/context-menu/context-menu-model.ts). */
const ContextMenuStateSchema = Schema.declare(
  (value: unknown): value is CanvasContextMenuState =>
    isRecord(value) && (value["kind"] === "canvas" || value["kind"] === "object"),
  { identifier: "CanvasContextMenuState" },
);

/** A Shapes-panel catalog entry (objects/catalog.ts). */
const ShapeEntrySchema = Schema.declare(
  (value: unknown): value is ShapeCatalogEntry =>
    isRecord(value) && typeof value["id"] === "string" && typeof value["objectType"] === "string",
  { identifier: "ShapeCatalogEntry" },
);

/** The in-memory canvas clipboard (interaction/clipboard.ts). */
const ClipboardSchema = Schema.declare(
  (value: unknown): value is CanvasClipboardPayload =>
    isRecord(value) && Array.isArray(value["objects"]) && Array.isArray(value["connections"]),
  { identifier: "CanvasClipboardPayload" },
);

const ActivePortSchema = Schema.declare(
  (value: unknown): value is ActivePort =>
    isRecord(value) && typeof value["objectId"] === "string" && typeof value["anchor"] === "string",
  { identifier: "ActivePort" },
);

const ChangeSummarySchema = Schema.Struct({
  source: Schema.mutableKey(Schema.Literals(["human", "agent"])),
  summary: Schema.mutableKey(Schema.String),
  changedObjectIds: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  changedConnectionIds: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  changedAnnotationIds: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
});

export const CanvasEditorProps = Schema.Struct({
  document: CanvasDocumentSchema,
  documentRevision: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  editableTitle: Schema.optional(Schema.Boolean),
  cameraOnly: Schema.optional(Schema.Boolean),
  showInspector: Schema.optional(Schema.Boolean),
  canvasStyle: Schema.optional(CanvasStyleInputSchema),
  hasTitleContent: Schema.optional(Schema.Boolean),
  hasTopBarActions: Schema.optional(Schema.Boolean),
});
export type CanvasEditorProps = typeof CanvasEditorProps.Type;

export const CanvasEditorEvents = UiSchema.TaggedEnum({
  Saved: { document: CanvasDocumentSchema },
  Cancelled: {},
  DocumentChanged: { document: CanvasDocumentSchema },
  EditorStateChanged: {
    selection: CanvasSelectionSchema,
    /** The LIVE pan/zoom camera, not anything persisted on the document. */
    viewport: CanvasViewportSchema,
    tool: CanvasToolSchema,
    lastChange: Schema.optional(ChangeSummarySchema),
  },
});
export type CanvasEditorEvents = typeof CanvasEditorEvents.Type;

const ShapesPanelPhase = Schema.Literals(["closed", "open", "closing"]);

/** The dock's tool ids (components/CanvasDock.ts `ToolId`). */
const DockToolSchema = Schema.Literals(["select", "hand", "shapes", "connector", "section", "sticky"]);

const CanvasEditorModel = Schema.Struct({
  canvas: CanvasStateSchema,
  /** The `documentRevision` the document was loaded for. */
  loadedRevision: Schema.UndefinedOr(Schema.String),
  /** The `cameraOnly` the tool and the open chrome were last settled for. */
  cameraOnly: Schema.Boolean,
  /** The sticky text style the board's notes were last fitted for (noteTextStyleKey). */
  noteStyleKey: Schema.String,
  viewport: CanvasViewportSchema,
  /** The stage's layout size, once the stage input mount measured it. */
  stageSize: Schema.NullOr(Schema.Struct({ width: Schema.Number, height: Schema.Number })),
  panning: Schema.Boolean,
  pipeline: PipelineStateSchema,
  /** The anchor dot under the pointer, for the quick-connect preview. */
  hoveredAnchorDot: Schema.NullOr(ActivePortSchema),
  textEditing: TextEditingStateSchema,
  annotate: AnnotateModeStateSchema,
  contextMenu: Schema.NullOr(ContextMenuStateSchema),
  /**
   * While the Shapes panel is open, the dock's Shapes button stays
   * highlighted so the bottom trim reflects the shape-adding mode. "closing"
   * plays the exit animation before the panel leaves.
   */
  shapesPanelPhase: ShapesPanelPhase,
  /**
   * Last catalog entry picked in the Shapes panel: it drives the panel's
   * highlight AND the armed variant (direction/icon/label) that placements
   * and the ghost preview carry. Both derive against the tool, so they clear
   * the moment anything disarms or re-arms it (Escape, dock pick, hotkey); a
   * hotkey-armed tool has no entry and places the bare type.
   */
  pickedShapeEntry: Schema.NullOr(ShapeEntrySchema),
  /** The running section-fit animations (./section-fit-animation.ts). */
  sectionFits: Schema.Array(SectionFitAnimationSchema),
  reducedMotion: Schema.Boolean,
  /** Text-measure backend switches seen: the stage lays its text out again on each one. */
  measureEpoch: Schema.Number,
  /** The in-memory canvas clipboard, as this editor last read or wrote it. */
  clipboard: Schema.NullOr(ClipboardSchema),
  /**
   * The selection toolbar's last measured size, null until the first measure.
   * It outlives the toolbar, as the React toolbar hook's size state did: the
   * toolbar that comes back after a selection drag opens where its size puts
   * it, and is not measured again.
   */
  selectionToolbarSize: Schema.NullOr(Schema.Struct({ width: Schema.Number, height: Schema.Number })),
});
type CanvasEditorModel = typeof CanvasEditorModel.Type;

/** A stage pointer reading: the fields of the mount's results the editor reads. */
const StagePointSchema = Schema.Struct({
  client: Schema.Struct({ x: Schema.Number, y: Schema.Number }),
  screen: Schema.Struct({ x: Schema.Number, y: Schema.Number }),
  button: Schema.Number,
  modifiers: Schema.Struct({ shift: Schema.Boolean, alt: Schema.Boolean, meta: Schema.Boolean }),
  hit: StageDomHitSchema,
});
type StagePoint = typeof StagePointSchema.Type;

export const CanvasEditorMessage = UiSchema.TaggedEnum({
  // The stage input mount.
  MeasuredStage: { width: Schema.Number, height: Schema.Number },
  ChangedStageViewport: { viewport: CanvasViewportSchema },
  StartedStagePan: {},
  EndedStagePan: {},
  PressedStage: { pointerId: Schema.Number, point: StagePointSchema },
  DraggedStage: { pointerId: Schema.Number, point: StagePointSchema },
  ReleasedStage: { pointerId: Schema.Number, point: StagePointSchema },
  CancelledStagePointer: { pointerId: Schema.Number, point: StagePointSchema },
  HoveredStage: { point: StagePointSchema },
  LeftStage: {},
  DoubleClickedStage: { point: StagePointSchema, sectionObjectId: Schema.NullOr(Schema.String) },
  ClickedEntityToggle: { objectId: Schema.String },
  OpenedStageContextMenu: { point: StagePointSchema },
  // The keyboard mount.
  PressedHotkey: HotkeyKeySchema.fields,
  // Subscriptions.
  TickedFrame: { delta: Schema.Number },
  ChangedDocumentRevision: {},
  ChangedCameraOnly: {},
  ChangedNoteStyle: {},
  ChangedMotionPreference: { reduced: Schema.Boolean },
  ChangedTextMeasure: { switches: Schema.Number },
  // Commands.
  CompletedWaitBeforeHidingHint: {},
  CompletedReadCanvasClipboard: { payload: Schema.NullOr(ClipboardSchema) },
  // Overlays.
  ChangedHoveredAnchor: { port: Schema.NullOr(ActivePortSchema) },
  UpdatedObjectText: { value: Schema.String },
  ChangedObjectTextComposition: { composing: Schema.Boolean },
  CommittedObjectText: {},
  CancelledObjectText: {},
  UpdatedConnectionLabel: { value: Schema.String },
  CommittedConnectionLabel: {},
  CancelledConnectionLabel: {},
  ClickedAnnotationPin: { annotationId: Schema.String },
  RequestedSaveAnnotationPopup: { body: Schema.String },
  RequestedCancelAnnotationPopup: {},
  RequestedReplyAnnotationPopup: { body: Schema.String },
  // Chrome.
  RequestedTitleTopBar: { title: Schema.String },
  SelectedDockTool: { tool: DockToolSchema },
  RequestedOpenShapesDock: {},
  RequestedZoomInControls: {},
  RequestedZoomOutControls: {},
  ClickedZoomPercentControls: {},
  PickedShape: { shapeType: CanvasObjectSchema.fields.type },
  PickedShapeEntry: { entry: ShapeEntrySchema },
  RequestedCloseShapesPanel: {},
  CompletedExitShapesPanel: {},
  RequestedActionInspector: { action: CanvasActionSchema },
  RequestedColorInspector: { color: CanvasColorSchema },
  RequestedSectionFitInspector: { sectionId: Schema.String },
  RequestedSelectionToolbar: { request: SelectionToolbarLayerEvents },
  ResizedSelectionToolbar: { width: Schema.Number, height: Schema.Number },
  RequestedContextMenu: { request: CanvasContextMenuEvents },
});
export type CanvasEditorMessage = typeof CanvasEditorMessage.Type;
const Message = CanvasEditorMessage;
type Message = CanvasEditorMessage;

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** The annotate hint shows for 1.6 s. A newer hint restarts the wait. */
const WaitBeforeHidingHint = Command.make("WaitBeforeHidingHint", { mode: "switch" }, () =>
  Effect.sleep(Duration.millis(ANNOTATION_HINT_DURATION_MS)).pipe(
    Effect.as(Message.CompletedWaitBeforeHidingHint()),
  ),
);

/**
 * Reads the in-memory canvas clipboard (interaction/clipboard.ts). It is
 * shared by every editor on the page, so a board opened after a copy on
 * another board can paste it.
 */
export const ReadCanvasClipboard = Command.make("ReadCanvasClipboard", {}, () =>
  Effect.sync(() => Message.CompletedReadCanvasClipboard({ payload: getClipboardMemory() })),
);

/** Writes the in-memory canvas clipboard. A copy with nothing selected clears it. */
export const WriteCanvasClipboard = Command.make(
  "WriteCanvasClipboard",
  { args: { payload: Schema.NullOr(ClipboardSchema) } },
  ({ payload }) => Effect.sync(() => setClipboardMemory(payload)).pipe(Effect.as(Component.noop)),
);

const ExportFormat = Schema.Literals(["svg", "png"]);

/** Downloads one section as a file. No toast surface exists yet, so a failure is logged as an error. */
const ExportSection = Command.make(
  "ExportSection",
  {
    args: {
      document: CanvasDocumentSchema,
      sectionId: Schema.String,
      format: ExportFormat,
      canvasStyle: CanvasStyleSchema,
    },
  },
  ({ document, sectionId, format, canvasStyle }) =>
    exportCanvasSectionEffect(document, sectionId, format, canvasStyle).pipe(
      Effect.catchCause((cause) => Effect.logError("Canvas section export failed", cause)),
      Effect.as(Component.noop),
    ),
);

/** Downloads the whole board as a file. A failure is logged as an error. */
const ExportBoard = Command.make(
  "ExportBoard",
  { args: { document: CanvasDocumentSchema, format: ExportFormat, canvasStyle: CanvasStyleSchema } },
  ({ document, format, canvasStyle }) =>
    (format === "svg"
      ? exportDocumentAsSvgEffect(document, { canvasStyle })
      : exportDocumentAsPngEffect(document, { canvasStyle })
    ).pipe(
      Effect.catchCause((cause) => Effect.logError("Canvas export failed", cause)),
      Effect.as(Component.noop),
    ),
);

type EditorCommand =
  | ReturnType<typeof WaitBeforeHidingHint.make>
  | ReturnType<typeof ReadCanvasClipboard.make>
  | ReturnType<typeof WriteCanvasClipboard.make>
  | ReturnType<typeof ExportSection.make>
  | ReturnType<typeof ExportBoard.make>;

// ---------------------------------------------------------------------------
// Derived values
// ---------------------------------------------------------------------------

const DEFAULT_STYLE = resolveCanvasStyle();
const resolvedStyles = new WeakMap<CanvasStyleInput, CanvasStyle>();

/** The resolved canvas style of a `canvasStyle` prop, once per prop object. */
const styleOf = (props: CanvasEditorProps): CanvasStyle => {
  const input = props.canvasStyle;
  if (input === undefined) return DEFAULT_STYLE;
  const known = resolvedStyles.get(input);
  if (known) return known;
  const style = resolveCanvasStyle(input);
  resolvedStyles.set(input, style);
  return style;
};

const noteStyleKeys = new WeakMap<CanvasStyle, string>();

const noteStyleKeyOf = (style: CanvasStyle): string => {
  const known = noteStyleKeys.get(style);
  if (known !== undefined) return known;
  const key = noteTextStyleKey(style);
  noteStyleKeys.set(style, key);
  return key;
};

const armedShapes = new WeakMap<ShapeCatalogEntry, ArmedShapeVariant>();

/** The placement variant of a picked catalog entry, once per entry. */
const armedShapeOf = (entry: ShapeCatalogEntry): ArmedShapeVariant => {
  const known = armedShapes.get(entry);
  if (known) return known;
  const variant: ArmedShapeVariant = {
    ...(entry.direction ? { direction: entry.direction } : null),
    ...(entry.icon ? { icon: entry.icon } : null),
    // Advanced-tier icons read their glyph's display name ("Database"),
    // not the generic per-type default ("Icon").
    ...(entry.objectType === "icon" ? { text: entry.label } : null),
  };
  armedShapes.set(entry, variant);
  return variant;
};

/**
 * CanvasDock <-> CanvasTool mapping (Wave 3a).
 *
 * The dock speaks a small fixed vocabulary of trim-level tool ids (ToolId,
 * components/CanvasDock.ts) while the reducer speaks the much larger
 * CanvasTool vocabulary (one entry per placeable object type, plus
 * select/hand/annotation/connector). Most dock ids map 1:1 to an editor tool;
 * "shapes" is special-cased (it opens the Shapes panel instead of arming a
 * single type).
 */
const DOCK_TOOL_TO_CANVAS_TOOL: Partial<Record<ToolId, CanvasTool>> = {
  select: "select",
  hand: "hand",
  section: "section",
  sticky: "sticky",
  connector: "connector", // The dock button arms the dedicated connector tool.
};

/** Inverse of DOCK_TOOL_TO_CANVAS_TOOL, for reflecting the tool back onto the dock's active button. */
const CANVAS_TOOL_TO_DOCK_TOOL: Partial<Record<CanvasTool, ToolId>> = {
  select: "select",
  hand: "hand",
  section: "section",
  sticky: "sticky",
  connector: "connector",
};

/**
 * Placeable tools outside this map are armed through the Shapes panel or its
 * search popover. The non-placeable annotation tool is keyboard-only (E), so
 * it deliberately has no dock mapping or active dock button.
 */
const dockToolForCanvasTool = (tool: CanvasTool): ToolId | null => CANVAS_TOOL_TO_DOCK_TOOL[tool] ?? null;

/** The tool the stage and the pipeline see: the camera lock forces the hand. */
const activeToolOf = (tool: CanvasTool, cameraOnly: boolean): CanvasTool => (cameraOnly ? "hand" : tool);

/** The catalog entry whose variant the armed tool places, or null. */
const armedShapeEntryOf = (model: CanvasEditorModel): ShapeCatalogEntry | null =>
  model.pickedShapeEntry && model.canvas.tool === model.pickedShapeEntry.objectType ? model.pickedShapeEntry : null;

/** Escape would leave the placement mode: a creation or connector tool is armed, or the Shapes panel is open. */
const placementActiveOf = (model: CanvasEditorModel): boolean =>
  objectTypeForTool(model.canvas.tool) !== null ||
  model.canvas.tool === "connector" ||
  model.shapesPanelPhase === "open";

const pipelineContextOf = (model: CanvasEditorModel, cameraOnly: boolean, style: CanvasStyle): PipelineContext => {
  const tool = activeToolOf(model.canvas.tool, cameraOnly);
  const entry = armedShapeEntryOf(model);
  return {
    document: model.canvas.document,
    selection: model.canvas.selection,
    tool,
    readOnly: cameraOnly || tool === "annotation",
    stickyPlacement: model.shapesPanelPhase === "open",
    armedShape: entry ? armedShapeOf(entry) : undefined,
    lastPickedColor: model.canvas.lastPickedColor,
    viewport: model.viewport,
    canvasStyle: style,
  };
};

const hotkeyContextOf = (model: CanvasEditorModel, cameraOnly: boolean): CanvasHotkeyContext => ({
  // The keyboard mount checked the key's target. An open inline editor owns
  // the keyboard too, since focus can lag a render.
  typing: !cameraOnly && isInlineEditorOpen(model.textEditing),
  cameraOnly,
  tool: activeToolOf(model.canvas.tool, cameraOnly),
  selection: model.canvas.selection,
  gestureActive: model.pipeline.interaction.kind !== "idle",
  contextMenuOpen: model.contextMenu !== null,
  placementActive: placementActiveOf(model),
});

/** Whether this animation frame has work: a running section fit, or a drag parked in the edge band. */
const frameHasWork = (model: CanvasEditorModel): boolean =>
  model.sectionFits.length > 0 || pipelineEdgePan(model.pipeline, model.stageSize) !== null;

/**
 * The reducer with the section color rules: a section placed with no color,
 * or copied by duplicate or paste, takes one that keeps the section color
 * rules, the same chooser place_section uses (board/section-colors.ts). An
 * Inspector recolor keeps the person's pick; integrity reports a break.
 */
const reduceCanvas = (current: InteractiveCanvasState, action: CanvasAction, style: CanvasStyle): InteractiveCanvasState => {
  const next = reduceInteractiveCanvasState(
    current,
    withPlacedSectionColor(current.document, action, style, current.lastPickedColor.section),
  );
  const recolored = withCopiedSectionColors(current.document, next.document, action, style);
  return recolored === next.document ? next : { ...next, document: recolored };
};

// ---------------------------------------------------------------------------
// update
// ---------------------------------------------------------------------------

/** One `update` call's result, built up by the transition helpers. */
class Turn {
  model: CanvasEditorModel;
  readonly commands: Array<EditorCommand> = [];
  readonly events: Array<CanvasEditorEvents> = [];
  /** The document was loaded in place this turn: a load is not an edit, so it is not reported. */
  loaded = false;

  constructor(
    readonly before: CanvasEditorModel,
    readonly props: CanvasEditorProps,
  ) {
    this.model = before;
  }

  get style(): CanvasStyle {
    return styleOf(this.props);
  }

  get cameraOnly(): boolean {
    return this.props.cameraOnly ?? false;
  }

  get activeTool(): CanvasTool {
    return activeToolOf(this.model.canvas.tool, this.cameraOnly);
  }

  get annotateActive(): boolean {
    return this.activeTool === "annotation";
  }

  get document(): InteractiveCanvasDocument {
    return this.model.canvas.document;
  }

  get pipelineContext(): PipelineContext {
    return pipelineContextOf(this.model, this.cameraOnly, this.style);
  }

  set(fields: Partial<CanvasEditorModel>): this {
    this.model = { ...this.model, ...fields };
    return this;
  }

  run(command: EditorCommand): this {
    this.commands.push(command);
    return this;
  }

  /** Runs canvas actions through the reducer, whatever the camera lock says. */
  dispatchUngated(actions: ReadonlyArray<CanvasAction>): this {
    let canvas = this.model.canvas;
    for (const action of actions) canvas = reduceCanvas(canvas, action, this.style);
    return canvas === this.model.canvas ? this : this.set({ canvas });
  }

  /** The editor's dispatch: the camera lock drops every action, and an edit first ends the running section fits. */
  dispatch(actions: ReadonlyArray<CanvasAction>): this {
    if (this.cameraOnly) return this;
    const edits = actions.some(({ type }) => type !== "canvas.select" && type !== "canvas.setTool");
    return (edits ? this.finishFits() : this).dispatchUngated(actions);
  }

  /** Applies a step of the section fits: the fits left, then their own actions. */
  fitStep(step: SectionFitStep): this {
    this.set({ sectionFits: step.fits });
    return this.cameraOnly ? this : this.dispatchUngated(step.actions);
  }

  /** Commits the running section fits now. */
  finishFits(): this {
    return this.model.sectionFits.length > 0 ? this.fitStep(finishSectionFits(this.model.sectionFits)) : this;
  }

  /** Applies a pipeline step: its state, its actions and its "open the text editor" signal. */
  pipeline(step: PipelineStep): this {
    // The signal reads the document as it was before the step's actions: a
    // freshly created object is not in it yet and takes the seed value.
    const documentBefore = this.document;
    this.set({ pipeline: step.state }).dispatch(step.actions);
    const open = step.openTextEditor;
    if (!open) return this;
    const existing = documentBefore.objects.some((object) => object.id === open.objectId);
    return this.set({
      textEditing: existing
        ? openObjectTextEditor(this.model.textEditing, documentBefore, open.objectId)
        : seedObjectTextEditor(this.model.textEditing, open.objectId, open.value),
    });
  }

  /**
   * The toolbar's text button opens an inline editor. The editors are not
   * drawn with the hand tool, so it hands over to select first: an open
   * editor nobody sees would keep every hotkey off.
   */
  openToolbarEditor(textEditing: TextEditingState): this {
    if (this.activeTool === "hand") this.dispatch([{ type: "canvas.setTool", tool: "select" }]);
    return this.set({ textEditing });
  }

  /** Commits and closes the object text editor; nothing when it is closed. */
  commitObjectText(): this {
    const step = commitObjectText(this.model.textEditing, this.document, this.style);
    return this.set({ textEditing: step.state }).dispatch(step.actions);
  }

  /** Commits and closes the connector label editor; nothing when it is closed. */
  commitConnectionLabel(): this {
    const step = commitConnectionLabel(this.model.textEditing);
    return this.set({ textEditing: step.state }).dispatch(step.actions);
  }

  /** Starts fitting a section around its children (FigJam-style, animated unless motion is reduced). */
  fitSection(sectionId: string): this {
    const step = startSectionFit(this.model.sectionFits, this.document, sectionId, {
      animate: !this.model.reducedMotion,
    });
    return this.fitStep(step);
  }

  /**
   * Closing the panel exits placement mode: any panel-armed creation tool
   * reverts to select so no invisible armed tool outlives its highlight.
   */
  closeShapesPanel(): this {
    const tool = this.model.canvas.tool;
    this.set({
      shapesPanelPhase: this.model.shapesPanelPhase === "closed" ? "closed" : "closing",
      pickedShapeEntry: null,
    });
    return objectTypeForTool(tool) && tool !== "sticky" && tool !== "section"
      ? this.dispatch([{ type: "canvas.setTool", tool: "select" }])
      : this;
  }

  toggleShapesPanel(): this {
    return this.model.shapesPanelPhase === "open" ? this.closeShapesPanel() : this.set({ shapesPanelPhase: "open" });
  }

  /** A dock button: closes the Shapes panel and arms the button's tool. */
  selectDockTool(tool: ToolId): this {
    if (tool === "shapes") return this;
    this.closeShapesPanel();
    const canvasTool = DOCK_TOOL_TO_CANVAS_TOOL[tool];
    return canvasTool ? this.dispatch([{ type: "canvas.setTool", tool: canvasTool }]) : this;
  }

  writeClipboard(payload: CanvasClipboardPayload | null): this {
    return this.set({ clipboard: payload }).run(WriteCanvasClipboard.make({ payload }));
  }
}

/** The document hit of a stage point: the DOM hit, then the document half of hit resolution. */
const annotateHit = (turn: Turn, point: StagePoint) =>
  resolveHit(point.hit, turn.document, screenToWorld(turn.model.viewport, point.screen), {
    zoom: turn.model.viewport.zoom,
    canvasStyle: turn.style,
  });

const applyHotkey = (turn: Turn, intent: CanvasHotkeyIntent): void => {
  switch (intent.kind) {
    case "cancel-interaction": {
      // The restore runs ungated: it must land even while the camera lock blocks editing.
      const step = pipelineCancel(turn.model.pipeline);
      turn.set({ pipeline: step.state }).dispatchUngated(step.actions);
      return;
    }
    case "close-context-menu":
      turn.set({ contextMenu: null });
      return;
    case "exit-placement": {
      // First press disarms the creation tool but leaves the panel open for
      // another pick; with nothing armed, it closes the panel.
      const tool = turn.model.canvas.tool;
      if (objectTypeForTool(tool)) {
        turn.dispatch([{ type: "canvas.setTool", tool: "select" }]).set({ pickedShapeEntry: null });
      } else if (tool === "connector") {
        turn.dispatch([{ type: "canvas.setTool", tool: "select" }]);
      } else if (turn.model.shapesPanelPhase === "open") {
        turn.closeShapesPanel();
      }
      return;
    }
    case "action": {
      const { type } = intent.action;
      const before = turn.document;
      turn.dispatch([intent.action]);
      // An undo (or redo) took the document from under a drag or a resize.
      // The gesture ends with it: a later move would write the old gesture
      // back with no undo entry of its own.
      const undid = type === "canvas.undo" || type === "canvas.redo";
      if (undid && turn.document !== before) turn.set({ pipeline: pipelineAfterUndo(turn.model.pipeline) });
      return;
    }
    case "dock-tool":
      if (intent.tool === "shapes") turn.toggleShapesPanel();
      turn.selectDockTool(intent.tool);
      return;
    case "viewport": {
      const { viewport, stageSize } = turn.model;
      if (intent.control === "fit") {
        if (stageSize) turn.set({ viewport: fitViewport(documentFitBounds(turn.document), stageSize) });
      } else if (intent.control === "zoomIn") {
        turn.set({ viewport: zoomInViewport(viewport, stageSize) });
      } else {
        turn.set({ viewport: zoomOutViewport(viewport, stageSize) });
      }
      return;
    }
    case "copy":
      turn.writeClipboard(copySelection(turn.document, turn.model.canvas.selection));
      return;
    case "paste": {
      const clipboard = turn.model.clipboard;
      if (!clipboard) return;
      const payload = buildPastePayload(clipboard);
      turn.dispatch([
        { type: "canvas.addObjects", objects: payload.objects, connections: payload.connections, select: true },
      ]);
      return;
    }
  }
};

const applyContextMenuEffect = (turn: Turn, effect: ContextMenuEffect): void => {
  switch (effect._tag) {
    case "WriteClipboard":
      turn.writeClipboard(effect.payload);
      return;
    case "ExportSection":
      turn.run(
        ExportSection.make({
          document: turn.document,
          sectionId: effect.sectionId,
          format: effect.format,
          canvasStyle: turn.style,
        }),
      );
      return;
    case "ExportBoard":
      turn.run(ExportBoard.make({ document: turn.document, format: effect.format, canvasStyle: turn.style }));
      return;
    case "FitSection":
      turn.fitSection(effect.sectionId);
      return;
  }
};

const transition = (turn: Turn, message: Message): void =>
  Message.match(message, {
    MeasuredStage: ({ width, height }) => {
      turn.set({ stageSize: { width, height } });
    },
    ChangedStageViewport: ({ viewport }) => {
      turn.set({ viewport });
    },
    StartedStagePan: () => {
      turn.set({ panning: true });
    },
    EndedStagePan: () => {
      turn.set({ panning: false });
    },
    PressedStage: ({ pointerId, point }) => {
      if (turn.cameraOnly) return;
      // A press on the canvas commits an open editor. Its own blur does the
      // same, but an editor that never took the focus sends none. A
      // composition ends with that blur, and its text arrives before it.
      if (!turn.model.textEditing.objectTextComposing) turn.commitObjectText();
      turn.commitConnectionLabel();
      if (turn.annotateActive) {
        turn.set({ contextMenu: null });
        const step = annotatePointerDown(turn.model.annotate, {
          button: point.button,
          hit: annotateHit(turn, point),
          anchor: point.screen,
        });
        turn.set({ annotate: step.state }).dispatch(step.actions);
        if (step.startsHintTimer) turn.run(WaitBeforeHidingHint.make());
        return;
      }
      // A gesture starts from the fitted section, not from a frame of its animation.
      turn.finishFits();
      const context = turn.pipelineContext;
      if (!startsGesture(point, context)) return;
      // Any primary press on the stage closes an open context menu.
      turn.set({ contextMenu: null });
      turn.pipeline(pipelinePointerDown(turn.model.pipeline, pointerId, point, context));
    },
    DraggedStage: ({ pointerId, point }) => {
      turn.pipeline(pipelineGestureMove(turn.model.pipeline, pointerId, point, turn.pipelineContext));
    },
    ReleasedStage: ({ pointerId, point }) => {
      turn.pipeline(pipelineGestureEnd(turn.model.pipeline, pointerId, point, "up", turn.pipelineContext));
    },
    CancelledStagePointer: ({ pointerId, point }) => {
      turn.pipeline(pipelineGestureEnd(turn.model.pipeline, pointerId, point, "cancel", turn.pipelineContext));
    },
    HoveredStage: ({ point }) => {
      if (turn.cameraOnly) return;
      if (turn.annotateActive) {
        turn.set({ annotate: annotatePointerMove(turn.model.annotate, annotateHit(turn, point)) });
        return;
      }
      turn.set({ pipeline: pipelineHoverMove(turn.model.pipeline, point, turn.pipelineContext) });
    },
    LeftStage: () => {
      if (turn.cameraOnly) return;
      if (turn.annotateActive) {
        turn.set({ annotate: annotatePointerLeave(turn.model.annotate) });
        return;
      }
      turn.set({ pipeline: pipelinePointerLeave(turn.model.pipeline) });
    },
    DoubleClickedStage: ({ point, sectionObjectId }) => {
      const intent = pipelineDoubleClick(turn.model.pipeline, point, sectionObjectId, turn.pipelineContext);
      switch (intent.kind) {
        case "edit-object-text":
          turn.set({ textEditing: openObjectTextEditor(turn.model.textEditing, turn.document, intent.objectId) });
          return;
        case "edit-connection-label":
          turn.set({
            textEditing: openConnectionLabelEditor(turn.model.textEditing, turn.document, intent.connectionId),
          });
          return;
        case "fit-section":
          turn.fitSection(intent.sectionId);
          return;
        case "interaction":
          turn.pipeline(intent.step);
          return;
        case "none":
          return;
      }
    },
    ClickedEntityToggle: ({ objectId }) => {
      // The editor stores the toggle on the object, as one undoable edit, so
      // the board saves collapsed. It is an edit: the camera lock, another
      // tool and a lock on the card or its frame all leave the card alone.
      if (turn.cameraOnly || turn.activeTool !== "select") return;
      const card = turn.document.objects.find((object) => object.id === objectId);
      if (!card || !isEntity(card) || isLockedForManipulation(objectId, turn.document)) return;
      turn.dispatch([{ type: "canvas.updateObject", objectId, patch: entityCollapsePatch(card) }]);
    },
    OpenedStageContextMenu: ({ point }) => {
      if (turn.cameraOnly) return;
      const menuPoint = {
        clientX: point.client.x,
        clientY: point.client.y,
        canvasPoint: screenToWorld(turn.model.viewport, point.screen),
      };
      const objectId =
        point.hit.kind === "object"
          ? point.hit.objectId
          : point.hit.kind === "section-title-chip"
            ? point.hit.sectionId
            : null;
      const object = objectId === null ? undefined : turn.document.objects.find((item) => item.id === objectId);
      if (objectId !== null && !object) return;
      const opening = object
        ? openObjectContextMenu(turn.document, object, menuPoint, {
            zoom: turn.model.viewport.zoom,
            canvasStyle: turn.style,
          })
        : openCanvasContextMenu(menuPoint);
      turn.set({ contextMenu: opening.menu }).dispatch(opening.actions);
    },
    PressedHotkey: (key) => {
      const hotkey = resolveCanvasHotkey(key, hotkeyContextOf(turn.model, turn.cameraOnly));
      if (hotkey) applyHotkey(turn, hotkey.intent);
    },
    TickedFrame: ({ delta }) => {
      // Edge auto-pan: pan, then re-step the gesture against the moved
      // viewport so the dragged geometry keeps following the pan.
      const pan = pipelineEdgePan(turn.model.pipeline, turn.model.stageSize);
      if (pan) {
        turn.set({ viewport: panBy(turn.model.viewport, pan.dx, pan.dy) });
        turn.pipeline(pipelineRestep(turn.model.pipeline, turn.pipelineContext));
      }
      if (turn.model.sectionFits.length > 0) {
        turn.fitStep(advanceSectionFits(turn.model.sectionFits, delta));
      }
    },
    ChangedDocumentRevision: () => {
      turn.set({ loadedRevision: turn.props.documentRevision });
      // Same identity means no document change, so nothing to load.
      if (turn.props.document === turn.document) return;
      // An external reload bypasses the camera lock: it must land even while
      // an agent session locks editing.
      turn.loaded = true;
      // An untouched text editor, the gesture in flight and a running section
      // fit hold values of the old document. They end here with no write, or
      // the next blur, move or frame would put those values on the loaded one.
      // A draft the user changed is the user's own text, so it stays.
      turn.set({
        pipeline: initialPipelineState,
        textEditing: textEditingAfterReload(turn.model.textEditing, turn.document, turn.props.document),
        sectionFits: [],
        // On another board the menu's object id names another object.
        contextMenu: turn.props.document.id === turn.document.id ? turn.model.contextMenu : null,
      });
      turn.dispatchUngated([{ type: "canvas.reset", document: turn.props.document }]);
    },
    ChangedCameraOnly: () => {
      const cameraOnly = turn.cameraOnly;
      if (turn.model.cameraOnly === cameraOnly) return;
      turn.set({ cameraOnly }).dispatchUngated([{ type: "canvas.setTool", tool: cameraOnly ? "hand" : "select" }]);
      if (!cameraOnly) return;
      turn.set({
        contextMenu: null,
        textEditing: cancelObjectTextEdit(cancelConnectionLabelEdit(turn.model.textEditing)),
        shapesPanelPhase: "closed",
        pickedShapeEntry: null,
      });
    },
    ChangedNoteStyle: () => {
      // A sticky text style change (font, line, padding, card vs paper)
      // refits every card note on the board in one undo step, as
      // fitNotesToText does. Opening a board never refits it.
      const style = turn.style;
      turn.set({ noteStyleKey: noteStyleKeyOf(style) });
      const before = turn.document;
      const fitted = fitNotesToText(before, style);
      if (fitted === before) return;
      const prior = new Map(before.objects.map((object) => [object.id, object.geometry]));
      turn.dispatch([
        {
          type: "canvas.updateObjectGeometries",
          geometries: Object.fromEntries(
            fitted.objects
              .filter((object) => prior.get(object.id) !== object.geometry)
              .map((object) => [object.id, object.geometry]),
          ),
          snap: false,
          summary: "Fitted notes to the sticky text style",
        },
      ]);
    },
    ChangedMotionPreference: ({ reduced }) => {
      turn.set({ reducedMotion: reduced });
    },
    ChangedTextMeasure: ({ switches }) => {
      turn.set({ measureEpoch: switches });
    },
    CompletedWaitBeforeHidingHint: () => {
      turn.set({ annotate: annotationHintExpired(turn.model.annotate) });
    },
    CompletedReadCanvasClipboard: ({ payload }) => {
      turn.set({ clipboard: payload });
    },
    ChangedHoveredAnchor: ({ port }) => {
      turn.set({ hoveredAnchorDot: port });
    },
    UpdatedObjectText: ({ value }) => {
      turn.set({ textEditing: changedObjectText(turn.model.textEditing, value) });
    },
    ChangedObjectTextComposition: ({ composing }) => {
      turn.set({ textEditing: changedObjectTextComposition(turn.model.textEditing, composing) });
    },
    CommittedObjectText: () => {
      turn.commitObjectText();
    },
    CancelledObjectText: () => {
      turn.set({ textEditing: cancelObjectTextEdit(turn.model.textEditing) });
    },
    UpdatedConnectionLabel: ({ value }) => {
      turn.set({ textEditing: changedConnectionLabel(turn.model.textEditing, value) });
    },
    CommittedConnectionLabel: () => {
      turn.commitConnectionLabel();
    },
    CancelledConnectionLabel: () => {
      turn.set({ textEditing: cancelConnectionLabelEdit(turn.model.textEditing) });
    },
    ClickedAnnotationPin: ({ annotationId }) => {
      turn.dispatch([{ type: "canvas.select", selection: { kind: "annotation", annotationId } }]);
    },
    RequestedSaveAnnotationPopup: ({ body }) => {
      const step = saveAnnotation(turn.model.annotate, body);
      turn.set({ annotate: step.state }).dispatch(step.actions);
    },
    RequestedCancelAnnotationPopup: () => {
      turn.set({ annotate: cancelAnnotationPopup(turn.model.annotate) });
    },
    RequestedReplyAnnotationPopup: ({ body }) => {
      const thread = annotationPopupThread(turn.model.annotate, turn.document);
      if (!thread) return;
      turn.dispatch([{ type: "canvas.appendAnnotationReply", annotationId: thread.id, author: "human", body }]);
    },
    RequestedTitleTopBar: ({ title }) => {
      turn.dispatch([{ type: "canvas.updateDocumentTitle", title }]);
    },
    SelectedDockTool: ({ tool }) => {
      turn.selectDockTool(tool);
    },
    RequestedOpenShapesDock: () => {
      turn.toggleShapesPanel();
    },
    RequestedZoomInControls: () => {
      turn.set({ viewport: zoomInViewport(turn.model.viewport, turn.model.stageSize) });
    },
    RequestedZoomOutControls: () => {
      turn.set({ viewport: zoomOutViewport(turn.model.viewport, turn.model.stageSize) });
    },
    ClickedZoomPercentControls: () => {
      turn.set({ viewport: zoomTo100Viewport(turn.model.viewport, turn.model.stageSize) });
    },
    PickedShape: ({ shapeType }) => {
      // Picking a shape arms its creation tool but keeps the panel open: the
      // Shapes creation flow is a mode. The ghost preview follows the cursor,
      // each canvas click places another object, and the mode only ends via
      // a dock tool pick, the panel close or Escape.
      turn.dispatch([{ type: "canvas.setTool", tool: shapeType }]);
    },
    PickedShapeEntry: ({ entry }) => {
      turn.set({ pickedShapeEntry: entry });
    },
    RequestedCloseShapesPanel: () => {
      turn.closeShapesPanel();
    },
    CompletedExitShapesPanel: () => {
      if (turn.model.shapesPanelPhase === "closing") turn.set({ shapesPanelPhase: "closed" });
    },
    RequestedActionInspector: ({ action }) => {
      turn.dispatch([action]);
    },
    RequestedColorInspector: ({ color }) => {
      turn.dispatch(colorSelectionActions(selectedObjectIds(turn.model.canvas.selection), color));
    },
    RequestedSectionFitInspector: ({ sectionId }) => {
      turn.fitSection(sectionId);
    },
    RequestedSelectionToolbar: ({ request }) => {
      const outcome = selectionToolbarOutcome(turn.document, turn.model.canvas.selection, request);
      switch (outcome._tag) {
        case "Dispatch":
          turn.dispatch(outcome.actions);
          return;
        case "OpenObjectTextEditor":
          turn.openToolbarEditor(openObjectTextEditor(turn.model.textEditing, turn.document, outcome.objectId));
          return;
        case "OpenConnectionLabelEditor":
          turn.openToolbarEditor(
            openConnectionLabelEditor(turn.model.textEditing, turn.document, outcome.connectionId),
          );
          return;
        case "FitSection":
          turn.fitSection(outcome.sectionId);
          return;
        case "None":
          return;
      }
    },
    ResizedSelectionToolbar: ({ width, height }) => {
      turn.set({ selectionToolbarSize: { width, height } });
    },
    RequestedContextMenu: ({ request }) => {
      const outcome = canvasContextMenuOutcome(turn.document, turn.model.contextMenu, request, {
        clipboard: turn.model.clipboard,
        canvasStyle: turn.style,
      });
      // The effect reads the document the menu entry saw, before its actions.
      if (outcome.effect) applyContextMenuEffect(turn, outcome.effect);
      turn.dispatch(outcome.actions);
      if (outcome.close) turn.set({ contextMenu: null });
    },
  });

/**
 * Settles the Model after a transition, and says what changed. Each rule is
 * idempotent: it was a React effect on the value it watches.
 */
const settle = (turn: Turn): void => {
  const before = turn.before;

  // Entering read-only mode mid-gesture cancels the gesture; a disarmed tool
  // drops its hover ghost; the connector hover target follows the tool.
  const reconciled = reconcilePipeline(turn.model.pipeline, turn.pipelineContext);
  if (reconciled.state !== turn.model.pipeline) turn.set({ pipeline: reconciled.state });
  turn.dispatchUngated(reconciled.actions);

  // Entering annotate mode closes the other chrome.
  const wasAnnotating = activeToolOf(before.canvas.tool, before.cameraOnly) === "annotation";
  if (turn.annotateActive && !wasAnnotating) {
    turn.set({ contextMenu: null, shapesPanelPhase: "closed", pickedShapeEntry: null });
  }
  const annotate = reconcileAnnotateMode(turn.model.annotate, {
    enabled: turn.annotateActive && !turn.cameraOnly,
    document: turn.document,
  });
  if (annotate !== turn.model.annotate) turn.set({ annotate });

  const canvas = turn.model.canvas;
  if (canvas.document !== before.canvas.document && !turn.loaded) {
    turn.events.push(CanvasEditorEvents.DocumentChanged({ document: canvas.document }));
  }
  // The editor-state report (dev rail / agent invoke context): only when the
  // selection, the viewport, the tool or the last change actually changes.
  if (
    canvas.selection !== before.canvas.selection ||
    canvas.lastChange !== before.canvas.lastChange ||
    canvas.tool !== before.canvas.tool ||
    turn.model.viewport !== before.viewport
  ) {
    turn.events.push(editorStateChanged(turn.model));
  }
};

const editorStateChanged = (model: CanvasEditorModel): CanvasEditorEvents =>
  CanvasEditorEvents.EditorStateChanged({
    selection: model.canvas.selection,
    viewport: model.viewport,
    tool: model.canvas.tool,
    lastChange: model.canvas.lastChange,
  });

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

const CanvasEditorDef = Html.component({
  name: "CanvasEditor",
  props: CanvasEditorProps,
  model: CanvasEditorModel,
  message: Message,
  events: CanvasEditorEvents,
  slots: ["titleContent", "topBarLeading", "topBarActions", "worldOverlay", "screenOverlay", "sidePanel"],
  // The undo history, the gesture in flight and what the DOM reported do not survive navigation.
  restore: false,
});

const NO_IDS: ReadonlyArray<string> = [];

/**
 * The message's point: only the fields StagePointSchema declares. The stage
 * input result also carries its tag, phase, world point, buttons and ctrl.
 * Passed whole, they would reach the Model (the gesture's last sample) but not
 * the logged message, and a self-replay of the log would reach another Model.
 */
const stagePointOf = (result: StagePoint): StagePoint => ({
  client: { x: result.client.x, y: result.client.y },
  screen: { x: result.screen.x, y: result.screen.y },
  button: result.button,
  modifiers: { shift: result.modifiers.shift, alt: result.modifiers.alt, meta: result.modifiers.meta },
  hit: result.hit,
});

/** Maps a stage input result to the editor's message. */
const stageInputMessage = (result: StageInputResult): Message | Component.Noop => {
  switch (result._tag) {
    case "Measured":
      return Message.MeasuredStage({ width: result.width, height: result.height });
    case "ViewportChanged":
      return Message.ChangedStageViewport({ viewport: result.viewport });
    case "PanStarted":
      return Message.StartedStagePan();
    case "PanEnded":
      return Message.EndedStagePan();
    case "Pointer":
      return stagePointerMessage(result);
    case "DoubleClicked":
      return Message.DoubleClickedStage({ point: stagePointOf(result), sectionObjectId: result.sectionObjectId });
    case "ContextMenu":
      return Message.OpenedStageContextMenu({ point: stagePointOf(result) });
    case "EntityToggleClicked":
      return Message.ClickedEntityToggle({ objectId: result.objectId });
    case "Clicked":
      return Component.noop;
  }
};

const stagePointerMessage = (result: Extract<StageInputResult, { readonly _tag: "Pointer" }>): Message => {
  switch (result.phase) {
    case "down":
      return Message.PressedStage({ pointerId: result.pointerId, point: stagePointOf(result) });
    case "move":
      return Message.DraggedStage({ pointerId: result.pointerId, point: stagePointOf(result) });
    case "up":
      return Message.ReleasedStage({ pointerId: result.pointerId, point: stagePointOf(result) });
    case "cancel":
      return Message.CancelledStagePointer({ pointerId: result.pointerId, point: stagePointOf(result) });
    case "hover":
      return Message.HoveredStage({ point: stagePointOf(result) });
    case "leave":
      return Message.LeftStage();
  }
};

const canvasEditorView = CanvasEditorDef.view((h, model) => {
  const props = h.props;
  const style = styleOf(props);
  const cameraOnly = props.cameraOnly ?? false;
  const { canvas, viewport, pipeline } = model;
  const board = canvas.document;
  const activeTool = activeToolOf(canvas.tool, cameraOnly);
  const annotateActive = activeTool === "annotation";
  const selectedIds = selectedObjectIds(canvas.selection);
  const selectedConnectionId = canvas.selection.kind === "connection" ? canvas.selection.connectionId : null;
  const overlay = pipeline.overlay;
  const shapesPanelOpen = model.shapesPanelPhase === "open";
  const shapesPanelClosing = model.shapesPanelPhase === "closing";
  const inlineEditorOpen = !cameraOnly && isInlineEditorOpen(model.textEditing);

  const popupTarget = annotationPopupTarget(model.annotate, board);
  const popup = model.annotate.popup;
  const hint = model.annotate.hint;

  // The selection toolbar hides during a selection drag so the canvas stays
  // visible mid-drag (FigJam parity), and with the connector tool.
  const toolbarHidden = cameraOnly || annotateActive || isSelectionDrag(pipeline) || activeTool === "connector";
  const toolbar =
    toolbarHidden || !model.stageSize
      ? null
      : selectionToolbarLayerProps({
          document: board,
          selection: canvas.selection,
          viewport,
          stageWidth: model.stageSize.width,
          stageHeight: model.stageSize.height,
          canvasStyle: style,
        });

  const menu = cameraOnly || !model.contextMenu ? null : canvasContextMenuView(board, model.contextMenu, model.clipboard !== null);

  const cursor = model.panning ? "grabbing" : activeTool === "hand" ? "grab" : annotateActive ? "crosshair" : undefined;

  // The editor covers the host page like a modal layer. No z token names that
  // role, so it takes z.popover, the equal value of the old z-50.
  return h.div
    .class("fixed inset-0 z-popover overflow-hidden bg-background")
    .onMount(
      TrackHotkeys({
        inlineEditorOpen,
        cameraOnly,
        tool: activeTool,
        gestureActive: pipeline.interaction.kind !== "idle",
        contextMenuOpen: model.contextMenu !== null,
        placementActive: placementActiveOf(model),
      }).pipe(Mount.map((key) => Message.PressedHotkey(key))),
    )
    .children(
      CanvasStage(h, {
        document: board,
        viewport,
        style,
        selectedObjectIds: selectedIds,
        // The data-changed halo exists to flag what an AGENT changed on the
        // board; a human's own direct manipulation (place/move/resize) must
        // not decorate itself.
        changedObjectIds: canvas.lastChange?.source === "agent" ? canvas.lastChange.changedObjectIds : NO_IDS,
        selectedConnectionId: annotateActive ? null : selectedConnectionId,
        dropTargetId: overlay.dropTargetId,
        editable: !cameraOnly,
        editingTextObjectId: cameraOnly ? null : model.textEditing.objectTextEditId,
        measureEpoch: model.measureEpoch,
        activeTool,
        connectorDragActive: !cameraOnly && !annotateActive && Boolean(overlay.connectorDrag),
        className: "h-full",
        ...(cursor ? { stageStyle: { cursor } } : null),
        input: {
          panOnPlainDrag: activeTool === "hand",
          pointer: !cameraOnly,
          contextMenu: !cameraOnly,
          claimPrimaryPress: annotateActive,
          onInput: stageInputMessage,
        },
        overlay: [
          ...InteractionFeedbackScreen(h, {
            document: board,
            viewport,
            style,
            markerScope: StageMarkerScope(h, board.id),
            selectedObjectIds: annotateActive ? NO_IDS : selectedIds,
            interactionOverlay: overlay,
            hoveredObjectId: pipeline.hoveredObjectId,
            activeTool,
            interactionEnabled: !cameraOnly && !annotateActive,
            hoveredAnchorDot: model.hoveredAnchorDot,
            onHoveredAnchorChange: (port) => Message.ChangedHoveredAnchor({ port }),
          }),
          ...(annotateActive
            ? AnnotateFeedback(h, {
                document: board,
                viewport,
                hoveredObjectId: model.annotate.hoveredObjectId,
                selectedObjectIds: selectedIds,
                style,
              })
            : []),
          popup && popupTarget
            ? AnnotationPopup(h, {
                key: `${popup.objectId}:${popup.anchor.x}:${popup.anchor.y}`,
                props: {
                  anchor: popup.anchor,
                  targetLabel: annotationTargetLabel(popupTarget),
                  thread: annotationPopupThread(model.annotate, board),
                },
                onEmit: {
                  RequestedSave: ({ body }) => Message.RequestedSaveAnnotationPopup({ body }),
                  RequestedCancel: () => Message.RequestedCancelAnnotationPopup(),
                  RequestedReply: ({ body }) => Message.RequestedReplyAnnotationPopup({ body }),
                },
              })
            : null,
          hint ? AnnotationHint(h, { anchor: hint.anchor, message: hint.message }) : null,
          h.slots.screenOverlay,
        ],
        worldOverlay: [
          ...InteractionFeedbackWorld(h, {
            document: board,
            viewport,
            style,
            interactionOverlay: overlay,
            activeTool,
          }),
          // The in-place editors are inert content while panning with the hand tool.
          ...(activeTool !== "hand"
            ? TextEditingOverlay(h, {
                state: model.textEditing,
                document: board,
                zoom: viewport.zoom,
                style,
                sectionDepths: stageSectionDepths(board),
                onChangeObjectText: (value) => Message.UpdatedObjectText({ value }),
                onChangeObjectTextComposition: (composing) => Message.ChangedObjectTextComposition({ composing }),
                onCommitObjectText: () => Message.CommittedObjectText(),
                onCancelObjectText: () => Message.CancelledObjectText(),
                onChangeLabel: (value) => Message.UpdatedConnectionLabel({ value }),
                onCommitLabel: () => Message.CommittedConnectionLabel(),
                onCancelLabel: () => Message.CancelledConnectionLabel(),
              })
            : []),
          cameraOnly
            ? null
            : AnnotationPins(h, {
                document: board,
                selection: canvas.selection,
                zoom: viewport.zoom,
                style,
                onSelectAnnotation: (annotationId) => Message.ClickedAnnotationPin({ annotationId }),
              }),
          h.slots.worldOverlay,
        ],
      }),

      menu &&
        CanvasContextMenu(h, {
          key: menu.key,
          props: menu.props,
          onEmit: (request) => Message.RequestedContextMenu({ request }),
        }),

      TopBar(h, {
        props: {
          ...(props.title === undefined ? null : { title: props.title }),
          editableTitle: (props.editableTitle ?? false) && !cameraOnly,
          ...(board.title === undefined ? null : { documentTitle: board.title }),
          documentId: board.id,
          hasTitleContent: props.hasTitleContent ?? false,
          hasTopBarActions: props.hasTopBarActions ?? false,
        },
        slots: {
          titleContent: h.slots.titleContent,
          topBarLeading: h.slots.topBarLeading,
          topBarActions: h.slots.topBarActions,
        },
        onEmit: { RequestedTitle: ({ title }) => Message.RequestedTitleTopBar({ title }) },
      }),

      (props.showInspector ?? false) &&
        !cameraOnly &&
        Inspector(h, {
          props: { document: board, lastChange: canvas.lastChange, selection: canvas.selection, style },
          onEmit: {
            RequestedAction: ({ action }) => Message.RequestedActionInspector({ action }),
            RequestedColor: ({ color }) => Message.RequestedColorInspector({ color }),
            RequestedSectionFit: ({ sectionId }) => Message.RequestedSectionFitInspector({ sectionId }),
          },
        }),

      h.slots.sidePanel,

      toolbar &&
        SelectionToolbarLayer(h, {
          props: model.selectionToolbarSize ? { ...toolbar, toolbarSize: model.selectionToolbarSize } : toolbar,
          onEmit: (request) =>
            request._tag === "Resized"
              ? Message.ResizedSelectionToolbar({ width: request.width, height: request.height })
              : Message.RequestedSelectionToolbar({ request }),
        }),

      !cameraOnly &&
        model.shapesPanelPhase !== "closed" &&
        h.div
          .key("shapes-panel")
          .class(
            `${shapesPanelClosing ? "pointer-events-none" : "pointer-events-auto"} absolute bottom-4 left-4 top-20 z-panel`,
          )
          .children(
            ShapesPanel(h, {
              props: {
                canvasStyle: style,
                className: "h-full",
                exiting: shapesPanelClosing,
                selectedEntryId: armedShapeEntryOf(model)?.id ?? null,
              },
              onEmit: {
                Picked: ({ shapeType }) => Message.PickedShape({ shapeType }),
                PickedEntry: ({ entry }) => Message.PickedShapeEntry({ entry }),
                RequestedClose: () => Message.RequestedCloseShapesPanel(),
                ExitCompleted: () => Message.CompletedExitShapesPanel(),
              },
            }),
          ),

      h.div
        .key("dock")
        .class("pointer-events-none absolute inset-x-0 bottom-4 z-panel flex justify-center px-4")
        .children(
          CanvasDock(h, {
            props: {
              className: "pointer-events-auto",
              activeTool: shapesPanelOpen ? "shapes" : dockToolForCanvasTool(activeTool),
              disabled: cameraOnly,
            },
            onEmit: {
              SelectedTool: ({ tool }) => Message.SelectedDockTool({ tool }),
              RequestedOpenShapes: () => Message.RequestedOpenShapesDock(),
            },
          }),
        ),

      h.div
        .key("zoom")
        .class("pointer-events-none absolute bottom-4 right-4 z-panel flex items-center justify-end gap-2")
        .children(
          ZoomControls(h, {
            props: { className: "pointer-events-auto", zoomPercent: viewport.zoom },
            onEmit: {
              RequestedZoomIn: () => Message.RequestedZoomInControls(),
              RequestedZoomOut: () => Message.RequestedZoomOutControls(),
              ZoomPercentClicked: () => Message.ClickedZoomPercentControls(),
            },
          }),
        ),
    );
});

/** The editor with nothing provided, for a test that provides its own text-measure backend. */
export const CanvasEditorNoDeps = CanvasEditorDef.make({
  init: ($) => {
    const style = styleOf($.props);
    const cameraOnly = $.props.cameraOnly ?? false;
    const opened = createInteractiveCanvasState($.props.document);
    const model: CanvasEditorModel = {
      canvas: cameraOnly ? reduceCanvas(opened, { type: "canvas.setTool", tool: "hand" }, style) : opened,
      loadedRevision: $.props.documentRevision,
      cameraOnly,
      noteStyleKey: noteStyleKeyOf(style),
      viewport: INITIAL_VIEWPORT,
      stageSize: null,
      panning: false,
      pipeline: initialPipelineState,
      hoveredAnchorDot: null,
      textEditing: initialTextEditingState,
      annotate: initialAnnotateModeState,
      contextMenu: null,
      shapesPanelPhase: "closed",
      pickedShapeEntry: null,
      sectionFits: [],
      reducedMotion: false,
      measureEpoch: 0,
      clipboard: null,
      selectionToolbarSize: null,
    };
    return $.set(model).run(ReadCanvasClipboard.make()).emit(editorStateChanged(model));
  },
  update: ($, message) => {
    const turn = new Turn($.model, $.props);
    transition(turn, message);
    settle(turn);
    return (turn.model === $.model ? $ : $.set(turn.model)).run(...turn.commands).emit(...turn.events);
  },
  subscriptions: ({ model, props }) => [
    // Edge auto-pan during a drag, and the section-fit animation. The handler
    // sends nothing on a frame with no work.
    (model.pipeline.gesture !== null || model.sectionFits.length > 0) &&
      HtmlSubscription.onAnimationFrame((delta) => (frameHasWork(model) ? Message.TickedFrame({ delta }) : undefined)),
    // A props change never reaches `update`: each of these says what the host changed.
    props.documentRevision !== model.loadedRevision &&
      Subscription.make("document-revision", Stream.succeed(Message.ChangedDocumentRevision())),
    (props.cameraOnly ?? false) !== model.cameraOnly &&
      Subscription.make("camera-only", Stream.succeed(Message.ChangedCameraOnly())),
    noteStyleKeyOf(styleOf(props)) !== model.noteStyleKey &&
      Subscription.make("note-style", Stream.succeed(Message.ChangedNoteStyle())),
    HtmlSubscription.onMediaQuery("(prefers-reduced-motion: reduce)", (reduced) =>
      Message.ChangedMotionPreference({ reduced }),
    ),
    // A text-measure backend switch (the bundled fonts arriving) lays the board's text out again.
    Subscription.make(
      "text-measure",
      Stream.unwrap(Effect.map(TextMeasureBackend, (backend) => backend.switches)).pipe(
        Stream.map((switches) => Message.ChangedTextMeasure({ switches })),
      ),
    ),
  ],
  view: canvasEditorView,
});

/** The editor, with the text-measure backend it follows. */
export const CanvasEditor = CanvasEditorNoDeps.pipe(Component.provide(TextMeasureBackend.layer));
