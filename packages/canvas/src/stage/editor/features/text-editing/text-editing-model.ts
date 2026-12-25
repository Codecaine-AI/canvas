/**
 * In-place text editing state (D14: connector labels + the unified object
 * `text` field), as pure functions the editor's `update` calls. It replaces
 * the React hook `use-text-editing.ts`: the editor keeps a `TextEditingState`
 * in its Model (`TextEditingStateSchema`), and each user act maps to one
 * function here.
 *
 * | React hook member                         | Here                                   |
 * | ----------------------------------------- | -------------------------------------- |
 * | `openConnectionLabelEditor(id)`           | `openConnectionLabelEditor(s, doc, id)`|
 * | `setLabelEditValue(value)`                | `changedConnectionLabel(s, value)`     |
 * | `commitConnectionLabel()`                 | `commitConnectionLabel(s)`             |
 * | `cancelConnectionLabelEdit()`             | `cancelConnectionLabelEdit(s)`         |
 * | `labelEditPoint`                          | `labelEditPoint(s, doc, style)`        |
 * | `openObjectTextEditor(id)`                | `openObjectTextEditor(s, doc, id)`     |
 * | `setObjectTextEditId` + `setObjectTextEditValue` (fresh object seed) | `seedObjectTextEditor(s, id, value)` |
 * | `setObjectTextEditValue(value)`           | `changedObjectText(s, value)`          |
 * | `commitObjectText()`                      | `commitObjectText(s, doc, style)`      |
 * | `cancelObjectTextEdit()`                  | `cancelObjectTextEdit(s)`              |
 * | `objectTextEditTarget`                    | `objectTextEditTarget(s, doc)`         |
 *
 * A commit returns the next state and the canvas actions to dispatch (zero or
 * one), so the editor runs them through its reducer as the hook's `dispatch`
 * did.
 */
import { Schema } from "effect";
import { objectDefFor } from "../../../../objects/object-def";
import type { CanvasAction } from "../../../../state/actions";
import type { CanvasPoint } from "../../../../state/geometry";
import { routeConnection } from "../../../../connectors/routing";
import { placedLabelPoint } from "../../../../connectors/label-placement";
import { noteTextPatch } from "../../../../objects/sticky/note-fit";
import type { CanvasStyle } from "../../../../theme/canvas-style";
import type {
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
} from "../../../../state/schema";

/** The two in-place editors' state, as the editor's Model holds it. */
export const TextEditingStateSchema = Schema.Struct({
  /** Connection whose label is being edited inline, or null when closed. */
  labelEditConnectionId: Schema.NullOr(Schema.String),
  labelEditValue: Schema.String,
  /** Object whose text is being edited in place, or null when closed. */
  objectTextEditId: Schema.NullOr(Schema.String),
  objectTextEditValue: Schema.String,
  /** The value is still a copy of the object's old text, so a commit writes nothing. */
  objectTextUntouched: Schema.Boolean,
  /** An input method composes in the object text editor: the value lags behind the text on screen. */
  objectTextComposing: Schema.Boolean,
});
export type TextEditingState = typeof TextEditingStateSchema.Type;

export const initialTextEditingState: TextEditingState = {
  labelEditConnectionId: null,
  labelEditValue: "",
  objectTextEditId: null,
  objectTextEditValue: "",
  objectTextUntouched: false,
  objectTextComposing: false,
};

/** The next state and the canvas actions a commit dispatches. */
export interface TextEditingStep {
  readonly state: TextEditingState;
  readonly actions: ReadonlyArray<CanvasAction>;
}

/** Whether an inline editor (object text or connector label) is open. */
export function isInlineEditorOpen(state: TextEditingState): boolean {
  return state.labelEditConnectionId !== null || state.objectTextEditId !== null;
}

/**
 * The editors after `loaded` replaced `before` in place. A draft the user
 * changed or composes in stays open while its target is still there, and commits later. An
 * untouched draft is only a copy of the old text, so it closes, as does an
 * editor whose target is gone. On another board every editor closes: the same
 * id there names another object.
 */
export function textEditingAfterReload(
  state: TextEditingState,
  before: InteractiveCanvasDocument,
  loaded: InteractiveCanvasDocument,
): TextEditingState {
  if (loaded.id !== before.id) return initialTextEditingState;
  const objectIn = (document: InteractiveCanvasDocument) => objectTextEditTarget(state, document);
  const connectionIn = (document: InteractiveCanvasDocument) =>
    document.connections.find((item) => item.id === state.labelEditConnectionId);
  const target = objectIn(loaded);
  const editing = target && objectDefFor(target)?.textEditing;
  // A composition lives in the sticky editor: it ends when that editor goes.
  const objectTextComposing = state.objectTextComposing && editing?.markdown === true;
  const objectTextUntouched = state.objectTextUntouched || state.objectTextEditValue === (objectIn(before)?.text ?? "");
  const keepsText =
    target !== undefined &&
    editing?.editable !== false &&
    (objectTextComposing || !objectTextUntouched);
  const keepsLabel = connectionIn(loaded) && state.labelEditValue !== (connectionIn(before)?.label ?? "");
  const labelled = keepsLabel ? state : cancelConnectionLabelEdit(state);
  return keepsText ? { ...labelled, objectTextUntouched, objectTextComposing } : cancelObjectTextEdit(labelled);
}

// --- Connector labels ----------------------------------------------------------

export function openConnectionLabelEditor(
  state: TextEditingState,
  document: InteractiveCanvasDocument,
  connectionId: string,
): TextEditingState {
  const connection = document.connections.find((item) => item.id === connectionId);
  return { ...state, labelEditConnectionId: connectionId, labelEditValue: connection?.label ?? "" };
}

export function changedConnectionLabel(state: TextEditingState, value: string): TextEditingState {
  return { ...state, labelEditValue: value };
}

export function commitConnectionLabel(state: TextEditingState): TextEditingStep {
  if (!state.labelEditConnectionId) return { state, actions: [] };
  return {
    state: { ...state, labelEditConnectionId: null, labelEditValue: "" },
    actions: [{
      type: "canvas.updateConnection",
      connectionId: state.labelEditConnectionId,
      patch: { label: state.labelEditValue.trim() === "" ? undefined : state.labelEditValue },
    }],
  };
}

export function cancelConnectionLabelEdit(state: TextEditingState): TextEditingState {
  return { ...state, labelEditConnectionId: null, labelEditValue: "" };
}

/** World-space anchor for the connector label input (the placed label point), or null when closed. */
export function labelEditPoint(
  state: TextEditingState,
  document: InteractiveCanvasDocument,
  canvasStyle: CanvasStyle,
): CanvasPoint | null {
  const connection = state.labelEditConnectionId === null
    ? undefined
    : document.connections.find((item) => item.id === state.labelEditConnectionId);
  if (!connection) return null;
  const fromObject = document.objects.find((object) => object.id === connection.from.objectId);
  const toObject = document.objects.find((object) => object.id === connection.to.objectId);
  if (!fromObject || !toObject) return null;
  // The inline editor opens over the chip, so it reads the same effective
  // placed point the chip is drawn at (connectors/label-placement.ts).
  return placedLabelPoint(
    routeConnection(fromObject, toObject, connection, document.objects, canvasStyle, document.connections),
    connection,
    document,
    canvasStyle,
  );
}

// --- Object text ------------------------------------------------------------------

/** The document object being edited (undefined when closed or not yet in the document). */
export function objectTextEditTarget(
  state: TextEditingState,
  document: InteractiveCanvasDocument,
): InteractiveCanvasObject | undefined {
  return state.objectTextEditId === null
    ? undefined
    : document.objects.find((object) => object.id === state.objectTextEditId);
}

/**
 * Opens the editor on an existing object. The RENDER def (objectDefFor —
 * effective style.shape dispatch, same lookup the stage uses) decides
 * editability, so what you can edit is exactly what you see. Kinds without a
 * text slot refuse the editor (the state is returned unchanged).
 */
export function openObjectTextEditor(
  state: TextEditingState,
  document: InteractiveCanvasDocument,
  objectId: string,
): TextEditingState {
  const object = document.objects.find((item) => item.id === objectId);
  if (object && objectDefFor(object)?.textEditing.editable === false) return state;
  return { ...state, objectTextEditId: objectId, objectTextEditValue: object?.text ?? "", objectTextUntouched: true, objectTextComposing: false };
}

/**
 * Opens the editor with a seed value, without the editability check: the
 * interaction machine's double-click intent can target a freshly created
 * object before it is in the rendered document (typing starts at once).
 */
export function seedObjectTextEditor(state: TextEditingState, objectId: string, value: string): TextEditingState {
  return { ...state, objectTextEditId: objectId, objectTextEditValue: value, objectTextUntouched: false, objectTextComposing: false };
}

export function changedObjectText(state: TextEditingState, value: string): TextEditingState {
  return { ...state, objectTextEditValue: value, objectTextUntouched: false };
}

/** An input method started or ended a composition in the object text editor. */
export function changedObjectTextComposition(state: TextEditingState, composing: boolean): TextEditingState {
  return { ...state, objectTextComposing: composing };
}

export function commitObjectText(
  state: TextEditingState,
  document: InteractiveCanvasDocument,
  canvasStyle: CanvasStyle,
): TextEditingStep {
  const objectId = state.objectTextEditId;
  if (!objectId) return { state, actions: [] };
  const closed = cancelObjectTextEdit(state);
  const value = state.objectTextEditValue;
  // An untouched draft writes nothing, also when a reload changed the text under it.
  if (state.objectTextUntouched) return { state: closed, actions: [] };
  const target = document.objects.find((object) => object.id === objectId);
  // Sections keep their previous title when the editor is committed empty —
  // a section chip with no text at all is unreadable (legacy behavior).
  const nextText = target?.type === "section" && value.trim() === "" ? target.text : value;
  if (target && target.text === nextText && value === target.text) return { state: closed, actions: [] };
  return {
    state: closed,
    actions: [{
      type: "canvas.updateObject",
      objectId,
      // A card note's height follows its text (objects/sticky/note-fit.ts).
      patch: noteTextPatch(target, nextText, canvasStyle),
    }],
  };
}

export function cancelObjectTextEdit(state: TextEditingState): TextEditingState {
  return { ...state, objectTextEditId: null, objectTextEditValue: "", objectTextUntouched: false, objectTextComposing: false };
}
