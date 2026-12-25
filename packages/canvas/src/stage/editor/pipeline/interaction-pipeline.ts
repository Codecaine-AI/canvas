/**
 * The editor's pointer pipeline, as pure functions the editor's `update`
 * calls. It replaces the React hook `use-interaction-pipeline.ts`: the stage
 * input mount (stage/stage-input.ts) reads the DOM and reports plain pointer
 * samples, and everything from there on is here — the document half of hit
 * resolution, the CanvasPointerEvent, the interaction machine step
 * (pipeline/core.ts), the armed-tool hover ghost, the connector hover target
 * and the edge-pan decision.
 *
 * The editor keeps an `InteractionPipelineState` in its Model. Each function
 * returns a `PipelineStep`: the next state, the canvas actions to run through
 * the reducer in order, and the one-shot "open the in-place text editor"
 * signal of a double-click.
 *
 * | React hook member                 | Here                                          |
 * | --------------------------------- | --------------------------------------------- |
 * | `resolveHit(target, ...)`         | `resolveHit(domHit, ...)`: the document half; the DOM half is the mount's `resolveDomHit` |
 * | `handleStagePointerDown(e)`       | `pipelinePointerDown(s, pointerId, sample, c)` |
 * | window `pointermove` (per frame)  | `pipelineGestureMove(s, pointerId, sample, c)` |
 * | window `pointerup/cancel`         | `pipelineGestureEnd(s, pointerId, sample, end, c)` |
 * | `handleStagePointerMove(e)`       | `pipelineHoverMove(s, sample, c)`              |
 * | `handleStagePointerLeave()`       | `pipelinePointerLeave(s)`                      |
 * | `handleStageDoubleClick(e)`       | `pipelineDoubleClick(s, sample, sectionObjectId, c)` |
 * | `applyCancelInteraction(result)`  | `pipelineCancel(s)`                            |
 * | the edge-pan rAF loop             | `pipelineEdgePan(s, stageSize)` then `pipelineRestep(s, c)` |
 * | the `[tool]` / `[readOnly]` effects | `reconcilePipeline(s, c)`                    |
 * | `selectionDragActive`             | `isSelectionDrag(s)`                           |
 *
 * Frame coalescing of pointer moves stays with the stage input mount, which
 * reports at most one gesture move per animation frame and flushes a pending
 * move before the up or cancel.
 */
import { ANCHOR_DOTS_MIN_ZOOM, ANCHOR_NAMES, HIT_TARGET_PX as ANCHOR_DOT_HIT_TARGET_PX, anchorScreenPoint } from "../../../connectors/AnchorDots";
import type { Anchor } from "../../../connectors/routing";
import { computeEdgePan } from "../../../interaction/edge-pan";
import {
  hitTestObjects,
  type CanvasHit,
  type CanvasPointerEvent,
} from "../../../interaction/interaction";
import { outlineContainsPoint } from "../../../objects/geometry";
import type { CanvasAction, CanvasSelection, CanvasTool } from "../../../state/actions";
import type { CanvasPoint } from "../../../state/geometry";
import type { InteractiveCanvasDocument } from "../../../state/schema";
import type { CanvasStyle } from "../../../theme/canvas-style";
import type { StageDomHit } from "../../stage-input";
import { screenToWorld, worldToScreen, type ScreenSize, type ViewportState } from "../../viewport";
import {
  defaultGeometryForPlacement,
  objectTypeForTool,
  placementPreviewFor,
  type ArmedShapeVariant,
} from "../features/place/place";
import { cancelInteraction, stepInteraction } from "./core";
import { hoverTargetAfterMove, reconcileHoverTarget } from "./hover-target";
import {
  IDLE_INTERACTION_STATE,
  type InteractionContext,
  type InteractionOverlay,
  type InteractionState,
} from "./state";

/** Width of the stage-edge band (screen px) where drag auto-pan kicks in (T1.2.1). */
const EDGE_PAN_BAND_PX = 36;
/** Max auto-pan speed in screen px per animation frame, reached right at the stage edge. */
const EDGE_PAN_MAX_SPEED_PX = 14;

/**
 * Interaction kinds that represent a continuous pointer-drag where edge
 * auto-pan should engage. "pressing" is deliberately excluded (sub-threshold —
 * panning before the 3px drag threshold is crossed would feel jumpy), and
 * "idle" never has an active gesture.
 */
const EDGE_PAN_DRAG_KINDS: ReadonlySet<InteractionState["kind"]> = new Set<InteractionState["kind"]>([
  "move",
  "resize",
  "drag-select",
  "place",
  "connector-endpoint-drag",
  "connector-create",
  "connector-bend-drag",
]);

export const SELECTION_DRAG_KINDS: ReadonlySet<string> = new Set([
  "move",
  "resize",
  "connector-endpoint-drag",
  "connector-bend-drag",
  "connector-create",
]);

export type ResolveHitOptions = {
  zoom?: number;
  /** Workspace canvas style (where section title chips sit; how big below-band captions are). */
  canvasStyle?: CanvasStyle;
  viewport?: ViewportState;
  screen?: CanvasPoint;
  portProximityObjectIds?: readonly string[];
};

function resolvePortProximityHit(
  document: InteractiveCanvasDocument,
  world: CanvasPoint,
  options: ResolveHitOptions,
): CanvasHit | null {
  const objectIds = options.portProximityObjectIds;
  if (!objectIds?.length || !options.viewport) return null;

  const screen = options.screen ?? worldToScreen(options.viewport, world);
  const selected = new Set(objectIds);
  const radius = ANCHOR_DOT_HIT_TARGET_PX / 2;
  const radiusSq = radius * radius;
  let nearest: { objectId: string; anchor: Anchor; distanceSq: number } | null = null;

  for (const object of document.objects) {
    if (!selected.has(object.id)) continue;
    for (const anchor of ANCHOR_NAMES) {
      const center = anchorScreenPoint(options.viewport, object, anchor, options.canvasStyle);
      const dx = screen.x - center.x;
      const dy = screen.y - center.y;
      const distanceSq = dx * dx + dy * dy;
      if (distanceSq > radiusSq) continue;
      if (!nearest || distanceSq < nearest.distanceSq) {
        nearest = { objectId: object.id, anchor, distanceSq };
      }
    }
  }

  return nearest ? { kind: "port", objectId: nearest.objectId, anchor: nearest.anchor } : null;
}

/**
 * Resolves a pointer's DOM hit into a CanvasHit against the document (the
 * document half of hit resolution; the stage input mount did the DOM walk).
 *
 * Resize handles, connector endpoint handles and object edge ports are taken
 * as the DOM reports them. Selected objects then get a screen-space
 * anchor-dot proximity pass for their rendered 28px hit targets. Connector
 * bend pills and connector hit paths follow. A section title chip hits its
 * section. An object hit is checked against the document, and everything
 * else falls through to a pure world-space hitTestObjects (topmost-first,
 * including section chips).
 *
 * D16 (P3): a DOM-matched object is VETOED when the pointer is outside its
 * def-declared outline (objects/geometry.ts outlineContainsPoint) — the
 * object button covers the full bbox, so a click in a diamond's empty corner
 * lands on the button but must not hit the object. The vetoed event falls
 * through to the world-space hitTestObjects (which applies the same outline
 * rule, so the vetoed object is naturally skipped) and finds the object
 * behind, or resolves to canvas. This one veto covers click-select,
 * drag-start, drag-select-from-corner, and double-click-to-edit, since every
 * pointer path funnels through here. Section title chips bypass this veto:
 * their zoom-counter-scaled DOM may extend outside the section outline, but a
 * chip press still belongs to that section.
 */
export function resolveHit(
  domHit: StageDomHit,
  document: InteractiveCanvasDocument,
  world: CanvasPoint,
  options: ResolveHitOptions = {},
): CanvasHit {
  if (domHit.kind === "handle") return { kind: "handle", objectId: domHit.objectId, handle: domHit.handle };
  if (domHit.kind === "endpoint") return { kind: "endpoint", connectionId: domHit.connectionId, end: domHit.end };
  if (domHit.kind === "port") return { kind: "port", objectId: domHit.objectId, anchor: domHit.anchor };
  const proximityPort = resolvePortProximityHit(document, world, options);
  if (proximityPort) return proximityPort;
  if (domHit.kind === "bend-segment") {
    return { kind: "bend-segment", connectionId: domHit.connectionId, segmentIndex: domHit.segmentIndex };
  }
  if (domHit.kind === "connection") return { kind: "connection", connectionId: domHit.connectionId };
  if (domHit.kind === "section-title-chip") {
    const section = document.objects.find((item) => item.id === domHit.sectionId);
    if (section?.type === "section") return { kind: "object", objectId: section.id };
  }
  // A chip that names no section falls back to its own object id, like any object.
  const domObjectId =
    domHit.kind === "object" || domHit.kind === "section-title-chip" ? domHit.objectId : null;
  if (domObjectId) {
    const object = document.objects.find((item) => item.id === domObjectId);
    // D16 outline veto (see doc comment above). An id with no matching
    // document object (stale DOM) keeps the pre-D16 behavior.
    if (!object || outlineContainsPoint(object, world, undefined, options.canvasStyle)) {
      return { kind: "object", objectId: domObjectId };
    }
  }
  const hit = hitTestObjects(document, world, options);
  if (hit) return { kind: "object", objectId: hit.id };
  return { kind: "canvas" };
}

/**
 * One pointer reading from the stage input mount: plain data, no DOM. The
 * mount's `Pointer`, `DoubleClicked` and `ContextMenu` results all fit it.
 * `screen` is the stage-relative point; the world point is always derived
 * here from the editor's own viewport, which the edge pan moves between two
 * mount reports.
 */
type PointerSample = {
  readonly screen: CanvasPoint;
  readonly button: number;
  readonly modifiers: { readonly shift: boolean; readonly alt: boolean; readonly meta: boolean };
  readonly hit: StageDomHit;
};

/** The pipeline's part of the editor Model. */
export type InteractionPipelineState = {
  /** The interaction machine's state (pipeline/core.ts). */
  readonly interaction: InteractionState;
  /** What the machine asked the overlays to draw this frame. */
  readonly overlay: InteractionOverlay;
  /** Connector-tool hover target whose anchor dots show while idle. */
  readonly hoveredObjectId: string | null;
  /**
   * The gesture in progress: its pointer, and the latest sample, which the
   * edge-pan step replays against the panned viewport while the pointer sits
   * still inside the edge band.
   */
  readonly gesture: { readonly pointerId: number; readonly last: PointerSample } | null;
};

export const initialPipelineState: InteractionPipelineState = {
  interaction: IDLE_INTERACTION_STATE,
  overlay: {},
  hoveredObjectId: null,
  gesture: null,
};

/** The editor state a pointer sample is read against. */
export type PipelineContext = {
  readonly document: InteractiveCanvasDocument;
  readonly selection: CanvasSelection;
  /** The active tool ("hand" while cameraOnly). */
  readonly tool: CanvasTool;
  /** Suppresses editor gestures while leaving viewport navigation to the stage input mount. */
  readonly readOnly: boolean;
  /** Repeat-placement mode (Shapes panel open) — see InteractionContext.stickyPlacement. */
  readonly stickyPlacement: boolean;
  /** Catalog-entry variant of the armed tool (Shapes panel pick). */
  readonly armedShape: ArmedShapeVariant | undefined;
  /** Per-kind last-picked color memory (D17) — ghost-preview fidelity. */
  readonly lastPickedColor: InteractionContext["lastPickedColor"];
  readonly viewport: ViewportState;
  readonly canvasStyle: CanvasStyle;
};

export type PipelineStep = {
  readonly state: InteractionPipelineState;
  /** Canvas actions to run through the reducer, in order. */
  readonly actions: ReadonlyArray<CanvasAction>;
  /**
   * One-shot signal (4.2.1): the machine resolved a double-click to "open the
   * in-place text editor for this object id". `value` is the seed for an
   * object that is not in the document yet (existing text ?? machine seed ?? "").
   */
  readonly openTextEditor?: { readonly objectId: string; readonly value: string };
};

const NO_ACTIONS: ReadonlyArray<CanvasAction> = [];
const unchanged = (state: InteractionPipelineState): PipelineStep => ({ state, actions: NO_ACTIONS });

/** True while the machine is in a gesture that manipulates the selection's geometry; the selection toolbar hides then. */
export function isSelectionDrag(state: InteractionPipelineState): boolean {
  return SELECTION_DRAG_KINDS.has(state.interaction.kind);
}

/** Whether a stage press starts an editor gesture (primary button, not read-only, not the hand tool). */
export function startsGesture(sample: PointerSample, context: PipelineContext): boolean {
  return sample.button === 0 && !context.readOnly && context.tool !== "hand";
}

/** The CanvasPointerEvent of a sample: world point and document hit for the current viewport. */
function canvasPointerEvent(
  type: CanvasPointerEvent["type"],
  sample: PointerSample,
  context: PipelineContext,
  hoveredObjectId: string | null,
): CanvasPointerEvent {
  const world = screenToWorld(context.viewport, sample.screen);
  const portProximityObjectIds =
    context.tool === "select" && context.selection.kind === "objects"
      ? context.viewport.zoom >= ANCHOR_DOTS_MIN_ZOOM
        ? context.selection.objectIds
        : undefined
      : context.tool === "connector" && hoveredObjectId
        ? [hoveredObjectId]
        : undefined;
  const hit = resolveHit(sample.hit, context.document, world, {
    zoom: context.viewport.zoom,
    canvasStyle: context.canvasStyle,
    viewport: context.viewport,
    screen: sample.screen,
    ...(portProximityObjectIds ? { portProximityObjectIds } : null),
  });
  return {
    type,
    world,
    screen: sample.screen,
    button: sample.button,
    shiftKey: sample.modifiers.shift,
    altKey: sample.modifiers.alt,
    metaKey: sample.modifiers.meta,
    hit,
  };
}

/** Steps the interaction machine with one event. A read-only pipeline does not move. */
function runInteraction(
  state: InteractionPipelineState,
  event: CanvasPointerEvent,
  context: PipelineContext,
): PipelineStep {
  if (context.readOnly) return unchanged(state);
  const result = stepInteraction(state.interaction, event, {
    document: context.document,
    selection: context.selection,
    tool: context.tool,
    stickyPlacement: context.stickyPlacement,
    ...(context.armedShape ? { armedShape: context.armedShape } : null),
    ...(context.lastPickedColor ? { lastPickedColor: context.lastPickedColor } : null),
    viewport: context.viewport,
    canvasStyle: context.canvasStyle,
  });
  const next: InteractionPipelineState = { ...state, interaction: result.state, overlay: result.overlay };
  // One-shot signal (4.2.1): for a freshly created object the id was
  // predicted via the same createObjectId() call the canvas.addObject reducer
  // makes, so it is already correct even though the actions have not run yet.
  const objectId = result.overlay.editObjectTextId;
  if (!objectId) return { state: next, actions: result.dispatch };
  const existing = context.document.objects.find((item) => item.id === objectId);
  return {
    state: next,
    actions: result.dispatch,
    openTextEditor: { objectId, value: existing?.text ?? result.overlay.editObjectTextSeed ?? "" },
  };
}

/**
 * A primary press on the stage: starts the gesture (the caller checked
 * `startsGesture`), steps the machine with "down" and clears the connector
 * hover target.
 */
export function pipelinePointerDown(
  state: InteractionPipelineState,
  pointerId: number,
  sample: PointerSample,
  context: PipelineContext,
): PipelineStep {
  if (!startsGesture(sample, context)) return unchanged(state);
  // Seed the gesture's sample so the edge-pan step has a position even
  // before the first move.
  const started: InteractionPipelineState = { ...state, gesture: { pointerId, last: sample } };
  const step = runInteraction(started, canvasPointerEvent("down", sample, context, state.hoveredObjectId), context);
  return { ...step, state: { ...step.state, hoveredObjectId: null } };
}

/** A move of the gesture's pointer (the mount reports one per animation frame). */
export function pipelineGestureMove(
  state: InteractionPipelineState,
  pointerId: number,
  sample: PointerSample,
  context: PipelineContext,
): PipelineStep {
  if (context.readOnly) return unchanged(state);
  if (!state.gesture || state.gesture.pointerId !== pointerId) return unchanged(state);
  const moved: InteractionPipelineState = { ...state, gesture: { pointerId, last: sample } };
  return runInteraction(moved, canvasPointerEvent("move", sample, context, state.hoveredObjectId), context);
}

/** The gesture's pointer went up or was cancelled: steps the machine and ends the gesture. */
export function pipelineGestureEnd(
  state: InteractionPipelineState,
  pointerId: number,
  sample: PointerSample,
  end: "up" | "cancel",
  context: PipelineContext,
): PipelineStep {
  if (!state.gesture || state.gesture.pointerId !== pointerId) return unchanged(state);
  const step = runInteraction(state, canvasPointerEvent(end, sample, context, state.hoveredObjectId), context);
  return { ...step, state: { ...step.state, gesture: null } };
}

/**
 * A pointer move over the stage while NO gesture runs. With the connector
 * tool it updates the hover target. With a creation tool armed, the ghost
 * preview follows the bare cursor so the user sees what a click will place.
 * Gesture-time ghosts stay on the machine's overlay path, so this hard-gates
 * on the machine being idle: a stage move mid-gesture must never clobber the
 * gesture overlay.
 */
export function pipelineHoverMove(
  state: InteractionPipelineState,
  sample: PointerSample,
  context: PipelineContext,
): InteractionPipelineState {
  if (context.readOnly) return state;
  if (state.interaction.kind !== "idle") return state;
  const world = screenToWorld(context.viewport, sample.screen);
  if (context.tool === "connector") {
    const hoveredObjectId = hoverTargetAfterMove({
      document: context.document,
      tool: context.tool,
      worldPoint: world,
      zoom: context.viewport.zoom,
      canvasStyle: context.canvasStyle,
      previousHoveredObjectId: state.hoveredObjectId,
    });
    return hoveredObjectId === state.hoveredObjectId ? state : { ...state, hoveredObjectId };
  }
  const armedType = objectTypeForTool(context.tool);
  if (!armedType) return state;
  return {
    ...state,
    overlay: placementPreviewFor(armedType, defaultGeometryForPlacement(armedType, world), context.armedShape, {
      canvasStyle: context.canvasStyle,
      ...(context.lastPickedColor ? { lastPickedColor: context.lastPickedColor } : null),
    }),
  };
}

const withoutIdlePlacePreview = (state: InteractionPipelineState): InteractionPipelineState =>
  state.interaction.kind === "idle" && state.overlay.placePreview ? { ...state, overlay: {} } : state;

/** The pointer left the stage: clears the hover target and an idle hover ghost. */
export function pipelinePointerLeave(state: InteractionPipelineState): InteractionPipelineState {
  const cleared = state.hoveredObjectId === null ? state : { ...state, hoveredObjectId: null };
  return withoutIdlePlacePreview(cleared);
}

/** What a double-click on the stage asks for. */
type DoubleClickIntent =
  /** A section title chip: open the chip-anchored title editor. */
  | { readonly kind: "edit-object-text"; readonly objectId: string }
  /** A connector's hit path or label chip: open the connector label editor (3.3.1). */
  | { readonly kind: "edit-connection-label"; readonly connectionId: string }
  /** A section body: fit the section around its children. */
  | { readonly kind: "fit-section"; readonly sectionId: string }
  /** Everything else went through the interaction machine. */
  | { readonly kind: "interaction"; readonly step: PipelineStep }
  | { readonly kind: "none" };

/**
 * A double-click on the stage. Off while read-only or with the hand tool. A
 * section title chip opens its title editor and a section body fits to its
 * children, both without reaching the machine. A connector opens its label
 * editor. Anything else is a "double" event for the machine, which resolves
 * it to "start editing this object's text".
 */
export function pipelineDoubleClick(
  state: InteractionPipelineState,
  sample: PointerSample,
  /** The section whose button holds the click target, as the mount reports it. */
  sectionObjectId: string | null,
  context: PipelineContext,
): DoubleClickIntent {
  if (context.readOnly) return { kind: "none" };
  if (sample.hit.kind === "connection") {
    return { kind: "edit-connection-label", connectionId: sample.hit.connectionId };
  }
  if (context.tool === "hand") return { kind: "none" };
  if (sample.hit.kind === "section-title-chip") {
    return { kind: "edit-object-text", objectId: sample.hit.sectionId };
  }
  if (sectionObjectId) return { kind: "fit-section", sectionId: sectionObjectId };
  return {
    kind: "interaction",
    step: runInteraction(state, canvasPointerEvent("double", sample, context, state.hoveredObjectId), context),
  };
}

/**
 * Cancels the gesture (Escape, or entering read-only mode): the machine
 * returns to idle and its restore actions put the pre-drag geometry back.
 * The caller runs the actions UNGATED, so the restore lands even while the
 * camera lock blocks editing.
 */
export function pipelineCancel(state: InteractionPipelineState): PipelineStep {
  const result = cancelInteraction(state.interaction);
  return {
    state: { ...state, interaction: result.state, overlay: result.overlay, gesture: null },
    actions: result.dispatch,
  };
}

/** Ends a move or resize after an undo or redo, with no restore: the document is already the one to keep. */
export function pipelineAfterUndo(state: InteractionPipelineState): InteractionPipelineState {
  const { kind } = state.interaction;
  if (kind !== "move" && kind !== "resize") return state;
  return { ...state, interaction: IDLE_INTERACTION_STATE, overlay: {}, gesture: null };
}

/**
 * The edge auto-pan of this animation frame: while the gesture is a drag and
 * its pointer sits inside the stage-edge band, the delta to pan the viewport
 * by (`panBy`). Null when there is nothing to pan.
 */
export function pipelineEdgePan(
  state: InteractionPipelineState,
  stageSize: ScreenSize | null,
): { readonly dx: number; readonly dy: number } | null {
  if (!state.gesture || !stageSize) return null;
  if (!EDGE_PAN_DRAG_KINDS.has(state.interaction.kind)) return null;
  const pan = computeEdgePan(state.gesture.last.screen, stageSize, EDGE_PAN_BAND_PX, EDGE_PAN_MAX_SPEED_PX);
  return pan.dx !== 0 || pan.dy !== 0 ? pan : null;
}

/**
 * Re-steps the gesture with its last sample against a viewport the edge pan
 * just moved, so the dragged geometry keeps following the pan even when no
 * new pointer move arrives (pointer parked in the band).
 */
export function pipelineRestep(state: InteractionPipelineState, context: PipelineContext): PipelineStep {
  if (!state.gesture) return unchanged(state);
  return pipelineGestureMove(state, state.gesture.pointerId, state.gesture.last, context);
}

/**
 * Keeps the pipeline consistent with the editor after any update. Idempotent.
 *
 * - Entering read-only mode mid-gesture cancels the gesture (the returned
 *   actions restore the speculative geometry; run them ungated) and forgets
 *   its pointer.
 * - Disarming the tool (Escape, dock tool pick, panel close) while idle drops
 *   a lingering hover ghost — the move that painted it will not fire again
 *   until the cursor moves.
 * - The connector hover target clears when the tool is no longer the
 *   connector, or when its object left the document.
 */
export function reconcilePipeline(
  state: InteractionPipelineState,
  context: Pick<PipelineContext, "readOnly" | "tool" | "document">,
): PipelineStep {
  if (context.readOnly && state.interaction.kind !== "idle") {
    const cancelled = pipelineCancel(state);
    return { ...cancelled, state: reconcileIdle(cancelled.state, context) };
  }
  // A read-only editor hears no pointer, so a gesture it was in never gets its release.
  const released = context.readOnly && state.gesture ? { ...state, gesture: null } : state;
  return unchanged(reconcileIdle(released, context));
}

function reconcileIdle(
  state: InteractionPipelineState,
  context: Pick<PipelineContext, "tool" | "document">,
): InteractionPipelineState {
  const ghostless = objectTypeForTool(context.tool) ? state : withoutIdlePlacePreview(state);
  const hoveredObjectId = reconcileHoverTarget(ghostless.hoveredObjectId, context.tool, context.document);
  return hoveredObjectId === ghostless.hoveredObjectId ? ghostless : { ...ghostless, hoveredObjectId };
}
