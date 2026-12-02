/**
 * Annotation-authoring tool state, as pure functions the editor's `update`
 * calls. It replaces the React hook `use-annotate-mode.ts`. The editor keeps
 * an `AnnotateModeState` in its Model (`AnnotateModeStateSchema`).
 *
 * Hit resolution is not done here: the editor gives each function the hit
 * its pipeline resolved for the event (the stage input mount's DOM hit, then
 * the document half of resolveHit), so title chips, true-shape outlines, and
 * paint ordering stay identical to selection and context-menu targeting.
 * The stage input mount ignores events inside `[data-canvas-chrome]`, and the
 * popup and the pins carry it, which replaces the hook's
 * `[data-annotation-popup], [data-annotation-pin]` guard.
 *
 * | React hook member              | Here                                                  |
 * | ------------------------------ | ----------------------------------------------------- |
 * | `handleStagePointerDown(e)`    | `annotatePointerDown(s, { button, hit, anchor })`     |
 * | `handleStagePointerMove(e)`    | `annotatePointerMove(s, hit)`                         |
 * | `handleStagePointerLeave()`    | `annotatePointerLeave(s)`                             |
 * | `saveAnnotation(body)`         | `saveAnnotation(s, body)`                             |
 * | `cancelPopup()`                | `cancelAnnotationPopup(s)`                            |
 * | `isPopupOpen()`                | `s.popup !== null`                                    |
 * | the hint's 1.6 s timer         | `startsHintTimer` + `ANNOTATION_HINT_DURATION_MS`, then `annotationHintExpired(s)` |
 * | the `enabled` / missing-target effects | `reconcileAnnotateMode(s, { enabled, document })` |
 *
 * The hint timer is a Command of the editor with mode `switch` (a new hint
 * restarts the wait), started whenever a step says `startsHintTimer`, whose
 * result calls `annotationHintExpired`.
 */
import { Schema } from "effect";
import type { CanvasHit } from "../../../../interaction/types";
import type { CanvasAction } from "../../../../state/actions";
import type { CanvasPoint } from "../../../../state/geometry";
import { CanvasPointSchema } from "../../../../state/schema/schemas";
import type {
  InteractiveCanvasAnnotation,
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
} from "../../../../state/schema";

export const EMPTY_CANVAS_HINT = "Click an object to pin a note";
/** How long the empty-canvas hint shows. */
export const ANNOTATION_HINT_DURATION_MS = 1_600;

export const AnnotationPopupStateSchema = Schema.Struct({
  objectId: Schema.String,
  /** Stage-relative screen coordinates, suitable for the screen-overlay slot. */
  anchor: CanvasPointSchema,
});
export type AnnotationPopupState = typeof AnnotationPopupStateSchema.Type;

export const AnnotationHintStateSchema = Schema.Struct({
  anchor: CanvasPointSchema,
  message: Schema.Literal(EMPTY_CANVAS_HINT),
});
export type AnnotationHintState = typeof AnnotationHintStateSchema.Type;

export const AnnotateModeStateSchema = Schema.Struct({
  popup: Schema.NullOr(AnnotationPopupStateSchema),
  hint: Schema.NullOr(AnnotationHintStateSchema),
  hoveredObjectId: Schema.NullOr(Schema.String),
});
export type AnnotateModeState = typeof AnnotateModeStateSchema.Type;

export const initialAnnotateModeState: AnnotateModeState = {
  popup: null,
  hint: null,
  hoveredObjectId: null,
};

/** The next state, the canvas actions to dispatch, and whether to (re)start the hint timer. */
export interface AnnotateStep {
  readonly state: AnnotateModeState;
  readonly actions: ReadonlyArray<CanvasAction>;
  readonly startsHintTimer: boolean;
}

const unchanged = (state: AnnotateModeState): AnnotateStep => ({ state, actions: [], startsHintTimer: false });

/**
 * A press on the stage in annotate mode (primary button only). A press on an
 * object selects it and opens the popup at the press; anywhere else clears
 * the selection, closes the popup and shows the empty-canvas hint.
 */
export function annotatePointerDown(
  state: AnnotateModeState,
  press: { readonly button: number; readonly hit: CanvasHit; readonly anchor: CanvasPoint },
): AnnotateStep {
  if (press.button !== 0) return unchanged(state);
  const { hit, anchor } = press;
  if (hit.kind !== "object") {
    return {
      state: { popup: null, hint: { anchor, message: EMPTY_CANVAS_HINT }, hoveredObjectId: null },
      actions: [{ type: "canvas.select", selection: { kind: "none" } }],
      startsHintTimer: true,
    };
  }
  return {
    state: { popup: { objectId: hit.objectId, anchor }, hint: null, hoveredObjectId: null },
    actions: [{ type: "canvas.select", selection: { kind: "objects", objectIds: [hit.objectId] } }],
    startsHintTimer: false,
  };
}

/** The pointer moved over the stage: the hovered object follows the hit. */
export function annotatePointerMove(state: AnnotateModeState, hit: CanvasHit): AnnotateModeState {
  const hoveredObjectId = hit.kind === "object" ? hit.objectId : null;
  return hoveredObjectId === state.hoveredObjectId ? state : { ...state, hoveredObjectId };
}

export function annotatePointerLeave(state: AnnotateModeState): AnnotateModeState {
  return state.hoveredObjectId === null ? state : { ...state, hoveredObjectId: null };
}

/**
 * Saves the popup's note as an agent request on its object. An empty note or
 * a closed popup does nothing.
 */
export function saveAnnotation(state: AnnotateModeState, value: string): AnnotateStep {
  const body = value.trim();
  const popup = state.popup;
  if (!popup || !body) return unchanged(state);
  return {
    state: { ...state, popup: null },
    actions: [
      {
        type: "canvas.addAnnotation",
        target: { kind: "object", objectId: popup.objectId },
        body,
        intent: "agent-request",
      },
      // canvas.addAnnotation selects the new annotation by default. Annotate
      // authoring keeps the clicked object as the visible/panel target.
      { type: "canvas.select", selection: { kind: "objects", objectIds: [popup.objectId] } },
    ],
    startsHintTimer: false,
  };
}

export function cancelAnnotationPopup(state: AnnotateModeState): AnnotateModeState {
  return state.popup === null ? state : { ...state, popup: null };
}

/** The hint timer ran out. */
export function annotationHintExpired(state: AnnotateModeState): AnnotateModeState {
  return state.hint === null ? state : { ...state, hint: null };
}

/**
 * Keeps the state consistent with the editor: leaving annotate mode clears
 * the popup, the hover and the hint, and a popup whose object left the
 * document closes. Idempotent: call it after each editor update.
 */
export function reconcileAnnotateMode(
  state: AnnotateModeState,
  context: { readonly enabled: boolean; readonly document: InteractiveCanvasDocument },
): AnnotateModeState {
  if (!context.enabled) {
    return state.popup === null && state.hint === null && state.hoveredObjectId === null
      ? state
      : initialAnnotateModeState;
  }
  const targetId = state.popup?.objectId;
  if (targetId && !context.document.objects.some((object) => object.id === targetId)) {
    return { ...state, popup: null };
  }
  return state;
}

/** The object the popup is open on. */
export function annotationPopupTarget(
  state: AnnotateModeState,
  document: InteractiveCanvasDocument,
): InteractiveCanvasObject | undefined {
  const objectId = state.popup?.objectId;
  return objectId === undefined ? undefined : document.objects.find((object) => object.id === objectId);
}

/**
 * The open thread already on the popup's object, if any: an object carrying
 * an open thread reopens the conversation rather than starting a second one.
 */
export function annotationPopupThread(
  state: AnnotateModeState,
  document: InteractiveCanvasDocument,
): InteractiveCanvasAnnotation | undefined {
  const objectId = state.popup?.objectId;
  if (objectId === undefined) return undefined;
  return document.annotations?.find(
    (annotation) =>
      annotation.status === "open"
      && annotation.target.kind === "object"
      && annotation.target.objectId === objectId,
  );
}
