/**
 * The editor's Inspector panel: the selected object's text, glyph, nudge
 * buttons, size fields, color swatches, section fit, annotation composer and
 * delete; the selected connector's label, line style and arrow; and the
 * selection context counts.
 *
 * API (component `Inspector`):
 * - props: `document`, `lastChange` (optional), `selection`, `style` (the
 *   resolved canvas style; it replaces the React `useCanvasStyle()` read).
 *   The React props `selectedObject`, `selectedConnection` and
 *   `selectionContext` are derived here from `document` + `selection`
 *   (the first selected object, the selected connection, and
 *   `buildSelectionContext(document, selection)`), as the editor computed them.
 * - events (React prop -> event):
 *   | `dispatch(action)`               | `RequestedAction { action }`        |
 *   | `applyColorToSelection(color)`   | `RequestedColor { color }`          |
 *   | `animateSectionFitToChildren({ document, dispatch, sectionId })` (called in place) | `RequestedSectionFit { sectionId }`: the editor runs the fit animation (section-fit/animate-section-fit.ts) |
 * - Key presses inside the panel do not reach the canvas hotkeys (focus-mounts.ts
 *   `StopKeyPropagation`): Backspace or an arrow on a just-used button must not
 *   delete or nudge the selection being edited.
 *
 * The size fields edit a draft: the reducer snaps sizes to the grid (and
 * floors them at 16), so applying every keystroke would turn a typed "200"
 * into 1600. The typed value applies on Enter or blur; Escape drops it. A
 * draft belongs to its object: selecting another object shows that object's
 * size.
 */
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  FitToContentIcon,
  GitBranchIcon,
  MessageSquareIcon,
  PlusIcon,
  TrashIcon,
} from "../../../../ui/icons";
import { Button } from "../../../../ui/button";
import { Input } from "../../../../ui/input";
import { Textarea } from "../../../../ui/textarea";
import { buildSelectionContext, type CanvasAction } from "../../../../state/actions";
import { selectedObjectIds } from "../../../../interaction/types";
import { resolveSwatchPreview } from "../../../../theme/palette";
import { naturalAspectOf } from "../../../../objects/natural-aspect";
import { noteNeededHeight, noteTextPatch } from "../../../../objects/sticky/note-fit";
import { CANVAS_COLORS, connectionArrow } from "../../../../state/schema";
import { CANVAS_ICON_GLYPHS } from "../../../../state/schema/object-types";
import { snapGeometry } from "../../../../state/geometry";
import type { CanvasStyle } from "../../../../theme/canvas-style";
import type { InteractiveCanvasConnection, InteractiveCanvasObject } from "../../../../state/schema";
import {
  CanvasColorSchema,
  CanvasDocumentSchema,
  CanvasSelectionSchema,
  CanvasStyleSchema,
} from "../../../../state/schema/schemas";
import { isSectionFitted } from "../section-fit/animate-section-fit";
import { StopKeyPropagation } from "../text-editing/focus-mounts";
import { IconGlyphPicker } from "./IconGlyphPicker";

/** An ARIA boolean attribute value, as React wrote `aria-*={boolean}`. */
const ariaBool = (value: boolean) => (value ? "true" : "false");

/** Structural equality of plain data (objects, arrays, primitives). */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a).filter((key) => (a as Record<string, unknown>)[key] !== undefined);
  const bKeys = Object.keys(b).filter((key) => (b as Record<string, unknown>)[key] !== undefined);
  return aKeys.length === bKeys.length
    && aKeys.every((key) => sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/**
 * A canvas action, carried as is (the reducer's own union; no Schema decodes
 * it). Two actions are equal when their data is.
 */
export const CanvasActionSchema = Schema.declare(
  (input: unknown): input is CanvasAction =>
    typeof input === "object" && input !== null && typeof (input as { type?: unknown }).type === "string",
  { toEquivalence: () => sameData },
);

const CanvasChangeSummarySchema = Schema.Struct({
  source: Schema.mutableKey(Schema.Literals(["human", "agent"])),
  summary: Schema.mutableKey(Schema.String),
  changedObjectIds: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  changedConnectionIds: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  changedAnnotationIds: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
});

export const InspectorProps = Schema.Struct({
  document: CanvasDocumentSchema,
  lastChange: Schema.optional(CanvasChangeSummarySchema),
  selection: CanvasSelectionSchema,
  style: CanvasStyleSchema,
});
export type InspectorProps = typeof InspectorProps.Type;

const SizeField = Schema.Literals(["width", "height"]);
type SizeField = typeof SizeField.Type;

/** A typed size value not applied yet, for one object's field. */
const SizeDraft = Schema.NullOr(Schema.Struct({ objectId: Schema.String, value: Schema.String }));

const InspectorModel = Schema.Struct({
  annotationBody: Schema.String,
  widthDraft: SizeDraft,
  heightDraft: SizeDraft,
});
type InspectorModel = typeof InspectorModel.Type;

export const InspectorMessage = UiSchema.TaggedEnum({
  UpdatedObjectText: { value: Schema.String },
  PickedIconGlyph: { glyph: Schema.optional(Schema.Literals(CANVAS_ICON_GLYPHS)) },
  ClickedMoveLeft: {},
  ClickedMoveRight: {},
  ClickedMoveUp: {},
  ClickedMoveDown: {},
  UpdatedSize: { field: SizeField, value: Schema.String },
  BlurredSize: { field: SizeField },
  PressedSizeKey: { field: SizeField, key: Schema.String },
  ClickedColorSwatch: { color: CanvasColorSchema },
  ClickedFitChildren: {},
  UpdatedAnnotationBody: { body: Schema.String },
  ClickedAnnotate: {},
  ClickedDelete: {},
  UpdatedConnectorLabel: { value: Schema.String },
  ChangedConnectorStyle: { value: Schema.String },
  ChangedConnectorArrow: { value: Schema.String },
});
export type InspectorMessage = typeof InspectorMessage.Type;

export const InspectorEvents = UiSchema.TaggedEnum({
  RequestedAction: { action: CanvasActionSchema },
  RequestedColor: { color: CanvasColorSchema },
  RequestedSectionFit: { sectionId: Schema.String },
});
export type InspectorEvents = typeof InspectorEvents.Type;

const InspectorDef = Html.component({
  name: "Inspector",
  props: InspectorProps,
  model: InspectorModel,
  message: InspectorMessage,
  events: InspectorEvents,
});

/** The first selected object (the one the panel inspects). */
function selectedObjectOf(props: InspectorProps): InteractiveCanvasObject | undefined {
  const firstId = selectedObjectIds(props.selection)[0];
  return props.document.objects.find((object) => object.id === firstId);
}

function selectedConnectionOf(props: InspectorProps): InteractiveCanvasConnection | undefined {
  const { selection } = props;
  const connectionId = selection.kind === "connection" ? selection.connectionId : null;
  return props.document.connections.find((connection) => connection.id === connectionId);
}

/**
 * A size field's resize. A card note is snapped here, then kept at least as
 * tall as its text needs, and sent unsnapped: the reducer's 16px snap would
 * pull a 100px three-line note down to 96 and clip it (objects/sticky/note-fit.ts).
 */
function resizeTo(object: InteractiveCanvasObject, width: number, height: number, canvasStyle: CanvasStyle): CanvasAction {
  const snapped = snapGeometry({ x: 0, y: 0, width, height });
  const needed = noteNeededHeight(object, canvasStyle, snapped.width);
  return needed === undefined
    ? { type: "canvas.resizeObject", objectId: object.id, width, height }
    : { type: "canvas.resizeObject", objectId: object.id, width: snapped.width, height: Math.max(snapped.height, needed), snap: false };
}

type SizeDraft = typeof SizeDraft.Type;

/** The model with `field`'s draft replaced. */
function withDraft(model: InspectorModel, field: SizeField, draft: SizeDraft): InspectorModel {
  return field === "width" ? { ...model, widthDraft: draft } : { ...model, heightDraft: draft };
}

/** The draft of `field` for the inspected object, or null. */
function draftOf(model: InspectorModel, field: SizeField, objectId: string): string | null {
  const draft = field === "width" ? model.widthDraft : model.heightDraft;
  return draft !== null && draft.objectId === objectId ? draft.value : null;
}

/** Applies the typed size (when it is a new positive number) and drops the draft. */
function commitSize(model: InspectorModel, props: InspectorProps, field: SizeField): { model: InspectorModel; action?: CanvasAction } {
  const object = selectedObjectOf(props);
  if (!object) return { model };
  const draft = draftOf(model, field, object.id);
  if (draft === null) return { model };
  const next = withDraft(model, field, null);
  const value = Number(draft);
  const current = object.geometry[field];
  if (draft.trim() === "" || !Number.isFinite(value) || value <= 0 || value === current) return { model: next };
  // A fixed-aspect shape (the octagon): either size field drives the other.
  const aspect = naturalAspectOf(object);
  const action = field === "width"
    ? resizeTo(object, value, aspect === null ? object.geometry.height : value / aspect, props.style)
    : resizeTo(object, aspect === null ? object.geometry.width : value * aspect, value, props.style);
  return { model: next, action };
}

const requestAction = (action: CanvasAction) => InspectorEvents.RequestedAction({ action });

const SizeInput = (h: Html.H<InspectorMessage>, model: InspectorModel, object: InteractiveCanvasObject, field: SizeField) =>
  Input(h)
    .key(`${object.id}:${field}`)
    .attr("type", "number")
    .attr("aria-label", field === "width" ? "Object width" : "Object height")
    .value(draftOf(model, field, object.id) ?? String(object.geometry[field]))
    .on("input", ({ value }) => InspectorMessage.UpdatedSize({ field, value }))
    .on("blur", InspectorMessage.BlurredSize({ field }))
    .on("keydown", ({ key }) =>
      key === "Enter" || key === "Escape" ? InspectorMessage.PressedSizeKey({ field, key }) : undefined);

const MoveButton = (h: Html.H<InspectorMessage>, label: string, message: InspectorMessage, icon: typeof ArrowLeftIcon) =>
  Button(h, { size: "icon-sm", variant: "outline" })
    .key(label)
    .attr("type", "button")
    .attr("aria-label", label)
    .attr("title", label)
    .on("click", message)
    .children(icon(h, { class: "h-4 w-4" }));

const DeleteButton = (h: Html.H<InspectorMessage>) =>
  Button(h, { variant: "outline", class: "text-destructive hover:text-destructive" })
    .attr("type", "button")
    .on("click", InspectorMessage.ClickedDelete())
    .children(TrashIcon(h, { class: "h-4 w-4" }), "Delete");

const ObjectSection = (
  h: Html.H<InspectorMessage>,
  props: InspectorProps,
  model: InspectorModel,
  object: InteractiveCanvasObject,
) => {
  const sectionFitted = object.type === "section" ? isSectionFitted(props.document, object.id) : false;
  return h.div.key("object").class("grid gap-3").children(
    h.label.class("grid gap-1 text-ui-xs").children(
      h.span.class("text-muted-foreground").children("Text"),
      Textarea(h)
        .value(object.text)
        .on("input", ({ value }) => InspectorMessage.UpdatedObjectText({ value })),
    ),
    // No kind has a Detail field: a node shows its name only, and extra context goes in a sticky note.
    object.type === "section"
      ? IconGlyphPicker(h, {
          key: `section:${object.id}`,
          props: { label: "Icon", value: object.icon, allowNone: true, style: props.style },
          onEmit: { Picked: ({ glyph }) => InspectorMessage.PickedIconGlyph({ glyph }) },
        })
      : null,
    object.type === "icon"
      ? IconGlyphPicker(h, {
          key: `icon:${object.id}`,
          props: { label: "Glyph", value: object.icon, style: props.style },
          onEmit: { Picked: ({ glyph }) => InspectorMessage.PickedIconGlyph({ glyph }) },
        })
      : null,
    h.div.class("grid grid-cols-4 gap-1").children(
      MoveButton(h, "Move left", InspectorMessage.ClickedMoveLeft(), ArrowLeftIcon),
      MoveButton(h, "Move right", InspectorMessage.ClickedMoveRight(), ArrowRightIcon),
      MoveButton(h, "Move up", InspectorMessage.ClickedMoveUp(), ArrowUpIcon),
      MoveButton(h, "Move down", InspectorMessage.ClickedMoveDown(), ArrowDownIcon),
    ),
    h.div.class("grid grid-cols-2 gap-2").children(
      SizeInput(h, model, object, "width"),
      SizeInput(h, model, object, "height"),
    ),
    h.div.class("grid gap-1.5 text-ui-xs").children(
      h.span.class("text-muted-foreground").children("Color"),
      // P1/D12 — the universal 10-hue roster; previews are the swatch hexes
      // themselves, identical for every kind.
      h.div.class("flex flex-wrap gap-1.5").children(
        CANVAS_COLORS.map((color) =>
          h.button
            .key(color)
            .attr("type", "button")
            .attr("title", color)
            .attr("aria-label", `Set color: ${color}`)
            .attr("aria-pressed", ariaBool(object.color === color))
            .attr("data-canvas-color-swatch", color)
            .attr("data-selected", object.color === color ? "true" : undefined)
            .class("h-6 w-6 rounded-pill border-[length:var(--ds-border-width-focus)] transition-transform hover:scale-110")
            .style({
              background: resolveSwatchPreview(color),
              borderColor: object.color === color ? "var(--foreground)" : "var(--border)",
            })
            .on("click", InspectorMessage.ClickedColorSwatch({ color }))
        ),
      ),
    ),
    object.type === "section"
      ? Button(h, { variant: "outline", class: "justify-start" })
        .attr("type", "button")
        .attr("aria-disabled", ariaBool(sectionFitted))
        .disabled(sectionFitted)
        .on("click", InspectorMessage.ClickedFitChildren())
        .children(FitToContentIcon(h, { class: "h-4 w-4" }), "Fit children")
      : null,
    h.div.class("rounded border border-border/70 p-2").children(
      h.div.class("mb-2 flex items-center gap-2 text-ui-xs font-medium text-muted-foreground").children(
        MessageSquareIcon(h, { class: "h-3.5 w-3.5" }),
        "Annotation",
      ),
      Textarea(h)
        .value(model.annotationBody)
        .attr("placeholder", "Add a request or note")
        .on("input", ({ value }) => InspectorMessage.UpdatedAnnotationBody({ body: value })),
      Button(h, { size: "sm", variant: "outline", class: "mt-2" })
        .attr("type", "button")
        .disabled(!model.annotationBody.trim())
        .on("click", InspectorMessage.ClickedAnnotate())
        .children(PlusIcon(h, { class: "h-4 w-4" }), "Annotate"),
    ),
    DeleteButton(h),
  );
};

const SELECT_CLASS = "h-9 w-full rounded border border-border bg-background px-2 text-ui-lg";

const ConnectionSection = (h: Html.H<InspectorMessage>, connection: InteractiveCanvasConnection) =>
  h.div.key("connection").class("grid gap-3").children(
    h.div.class("flex items-center gap-2 text-ui-xs font-medium text-muted-foreground").children(
      GitBranchIcon(h, { class: "h-3.5 w-3.5" }),
      "Connector",
    ),
    h.label.class("grid gap-1 text-ui-xs").children(
      h.span.class("text-muted-foreground").children("Label"),
      Input(h)
        .value(connection.label ?? "")
        .on("input", ({ value }) => InspectorMessage.UpdatedConnectorLabel({ value })),
    ),
    h.label.class("grid gap-1 text-ui-xs").children(
      h.span.class("text-muted-foreground").children("Line style"),
      h.select
        .attr("aria-label", "Connector style")
        .class(SELECT_CLASS)
        .value(connection.style ?? "solid")
        .on("change", ({ value }) => InspectorMessage.ChangedConnectorStyle({ value }))
        .children(
          h.option.attr("value", "solid").children("Solid"),
          h.option.attr("value", "dashed").children("Dashed"),
        ),
    ),
    h.label.class("grid gap-1 text-ui-xs").children(
      h.span.class("text-muted-foreground").children("Arrow"),
      h.select
        .attr("aria-label", "Connector arrow")
        .class(SELECT_CLASS)
        .value(connectionArrow(connection))
        .on("change", ({ value }) => InspectorMessage.ChangedConnectorArrow({ value }))
        .children(
          h.option.attr("value", "none").children("None"),
          h.option.attr("value", "forward").children("Forward"),
          h.option.attr("value", "back").children("Back"),
          h.option.attr("value", "both").children("Both"),
        ),
    ),
    DeleteButton(h),
  );

const inspectorView = InspectorDef.view((h, model) => {
  const props = h.props;
  const selectedObject = selectedObjectOf(props);
  const selectedConnection = selectedConnectionOf(props);
  const selectionContext = buildSelectionContext(props.document, props.selection);
  return h.aside
    .attr("aria-label", "Inspector")
    .class(
      "absolute bottom-24 right-4 top-20 z-raised w-80 max-w-[calc(100vw-2rem)] overflow-auto rounded border border-border/70 bg-background/95 p-3 shadow-glass backdrop-blur-glass",
    )
    // Keys pressed on the Inspector's own controls (Backspace or an arrow
    // on a just-used button) must not reach the canvas hotkeys, which would
    // delete or nudge the selection being edited.
    .onMount(StopKeyPropagation())
    .children(
      h.div.class("mb-3 flex items-center justify-between gap-3").children(
        h.div.class("text-ui-xs font-medium uppercase tracking-micro text-muted-foreground").children("Inspector"),
        props.lastChange
          ? h.div.class("truncate text-ui-2xs text-muted-foreground").children(props.lastChange.summary)
          : null,
      ),
      selectedObject
        ? ObjectSection(h, props, model, selectedObject)
        : selectedConnection
          ? ConnectionSection(h, selectedConnection)
          : h.div
            .key("empty")
            .class("rounded border border-border/70 p-3 text-ui-lg text-muted-foreground")
            .children("Select a canvas object to inspect geometry, annotations, and agent context."),
      h.div.class("mt-4 rounded border border-border/70 p-3 text-ui-xs text-muted-foreground").children(
        h.div.class("font-medium text-foreground").children("Selection context"),
        h.div.children(`${selectionContext.objects.length} selected objects`),
        h.div.children(`${selectionContext.connections.length} nearby connectors`),
        h.div.children(`${selectionContext.annotations.length} annotations`),
      ),
    );
});

/** The object the panel inspects, for a handler that acts on it. */
const inspected = (props: InspectorProps) => selectedObjectOf(props);

export const Inspector = InspectorDef.make({
  init: () => ({ annotationBody: "", widthDraft: null, heightDraft: null }),
  update: {
    UpdatedObjectText: ($, { value }) => {
      const object = inspected($.props);
      if (!object) return $.model;
      // A card note's height follows its text (objects/sticky/note-fit.ts).
      return $.emit(requestAction({
        type: "canvas.updateObject",
        objectId: object.id,
        patch: noteTextPatch(object, value, $.props.style),
      }));
    },
    PickedIconGlyph: ($, { glyph }) => {
      const object = inspected($.props);
      if (!object) return $.model;
      // icon: undefined removes the header icon (JSON drops it on save).
      return $.emit(requestAction({ type: "canvas.updateObject", objectId: object.id, patch: { icon: glyph } }));
    },
    ClickedMoveLeft: ($) => $.emit(requestAction({ type: "canvas.moveSelection", dx: -16, dy: 0 })),
    ClickedMoveRight: ($) => $.emit(requestAction({ type: "canvas.moveSelection", dx: 16, dy: 0 })),
    ClickedMoveUp: ($) => $.emit(requestAction({ type: "canvas.moveSelection", dx: 0, dy: -16 })),
    ClickedMoveDown: ($) => $.emit(requestAction({ type: "canvas.moveSelection", dx: 0, dy: 16 })),
    UpdatedSize: ($, { field, value }) => {
      const object = inspected($.props);
      if (!object) return $.model;
      return $.set(withDraft($.model, field, { objectId: object.id, value }));
    },
    BlurredSize: ($, { field }) => {
      const { model, action } = commitSize($.model, $.props, field);
      const step = $.set(model);
      return action ? step.emit(requestAction(action)) : step;
    },
    PressedSizeKey: ($, { field, key }) => {
      if (key === "Escape") return $.set(withDraft($.model, field, null));
      const { model, action } = commitSize($.model, $.props, field);
      const step = $.set(model);
      return action ? step.emit(requestAction(action)) : step;
    },
    ClickedColorSwatch: ($, { color }) => $.emit(InspectorEvents.RequestedColor({ color })),
    ClickedFitChildren: ($) => {
      const object = inspected($.props);
      if (!object || object.type !== "section" || isSectionFitted($.props.document, object.id)) return $.model;
      return $.emit(InspectorEvents.RequestedSectionFit({ sectionId: object.id }));
    },
    UpdatedAnnotationBody: ($, { body }) => $.evolve({ annotationBody: body }),
    ClickedAnnotate: ($) => {
      const object = inspected($.props);
      const body = $.model.annotationBody.trim();
      if (!object || !body) return $.model;
      return $.evolve({ annotationBody: "" }).emit(requestAction({
        type: "canvas.addAnnotation",
        target: { kind: "object", objectId: object.id },
        body,
        intent: "agent-request",
      }));
    },
    ClickedDelete: ($) => $.emit(requestAction({ type: "canvas.deleteSelection" })),
    UpdatedConnectorLabel: ($, { value }) => {
      const connection = selectedConnectionOf($.props);
      if (!connection) return $.model;
      return $.emit(requestAction({
        type: "canvas.updateConnection",
        connectionId: connection.id,
        patch: { label: value === "" ? undefined : value },
      }));
    },
    ChangedConnectorStyle: ($, { value }) => {
      const connection = selectedConnectionOf($.props);
      if (!connection) return $.model;
      return $.emit(requestAction({
        type: "canvas.updateConnection",
        connectionId: connection.id,
        patch: { style: value as InteractiveCanvasConnection["style"] },
      }));
    },
    ChangedConnectorArrow: ($, { value }) => {
      const connection = selectedConnectionOf($.props);
      if (!connection) return $.model;
      return $.emit(requestAction({
        type: "canvas.updateConnection",
        connectionId: connection.id,
        patch: { arrow: value as InteractiveCanvasConnection["arrow"] },
      }));
    },
  },
  view: inspectorView,
});
