import { Command, UiSchema } from "@effect/ui";
import { Html, HtmlCommand } from "@effect/ui/html";
import { Schema } from "effect";
import {
  ArrowRightIcon,
  BoxIcon,
  ClipboardPasteIcon,
  CopyIcon,
  DiamondIcon,
  FitToContentIcon,
  FrameIcon,
  LayersIcon,
  LockIcon,
  MessageSquareIcon,
  StickyIcon,
  TrashIcon,
  UnlockIcon,
} from "../../../../ui/icons";
import { objectTypeLabel } from "../../../../state/actions";
import { CanvasObjectSchema } from "../../../../state/schema/schemas";

/**
 * The right-click menu (object variant + canvas variant). The editor draws it
 * only while a menu is open, keyed so a menu reopened elsewhere starts fresh;
 * `canvasContextMenuView` (./context-menu-model) gives the key and props.
 *
 * API (Effect UI component):
 * - props: `kind` ("canvas" | "object"), `x` / `y` (the right-click's client
 *   point; the menu clamps inside the viewport), `contextObject?` (the
 *   right-clicked object of an object menu), `canPaste` (the clipboard holds
 *   something), `fitDisabled` (the section already fits its children).
 * - events (React hook callback -> event):
 *   - `addObjectFromContextMenu(objectType)` -> `RequestedAddObject { objectType }`
 *   - `pasteFromContextMenu()` -> `RequestedPaste {}`
 *   - `copyFromContextMenu()` -> `RequestedCopy {}`
 *   - `setLockFromContextMenu(mode)` -> `RequestedLock { mode }`
 *   - `addContextAnnotation(body)` -> `RequestedAnnotation { body }` (body trimmed, never empty)
 *   - `exportContextSection(format)` -> `RequestedSectionExport { format }`
 *   - `exportContextBoard(format)` -> `RequestedBoardExport { format }`
 *   - `fitContextObject()` -> `RequestedFit {}`
 *   - `tidySectionMembership()` -> `RequestedTidySectionMembership {}`
 *   - `deleteContextSelection()` -> `RequestedDelete {}`
 *   `canvasContextMenuOutcome` turns each event into the editor's actions.
 * - slots: none.
 * - Its own state: the panel (menu, note, section export, board export) and
 *   the note draft. Escape in the note input cancels the note and cancels the
 *   key's default, so the editor's document hotkeys (which skip a
 *   `defaultPrevented` key) leave the menu open, as React's stopPropagation did.
 * - The root carries `data-canvas-chrome="true"`; its own right-click is
 *   cancelled.
 */

const ExportFormatSchema = Schema.Literals(["svg", "png"]);
const LockModeSchema = Schema.UndefinedOr(Schema.Literals(["all", "background"]));
const ObjectTypeSchema = CanvasObjectSchema.fields.type;

export const CanvasContextMenuProps = Schema.Struct({
  kind: Schema.Literals(["canvas", "object"]),
  x: Schema.Number,
  y: Schema.Number,
  contextObject: Schema.optionalKey(CanvasObjectSchema),
  canPaste: Schema.Boolean,
  fitDisabled: Schema.Boolean,
});
export type CanvasContextMenuProps = typeof CanvasContextMenuProps.Type;

const MenuPanelSchema = Schema.Literals(["menu", "note", "section-export", "board-export"]);

const CanvasContextMenuModel = Schema.Struct({
  panel: MenuPanelSchema,
  note: Schema.String,
});
type CanvasContextMenuModel = typeof CanvasContextMenuModel.Type;

const CanvasContextMenuMessage = UiSchema.TaggedEnum({
  ClickedNoteToAi: {},
  ClickedExportSection: {},
  ClickedExportBoard: {},
  UpdatedNote: { value: Schema.String },
  SubmittedNote: {},
  PressedNoteEnter: {},
  PressedNoteEscape: {},
  ClickedSectionExportFormat: { format: ExportFormatSchema },
  ClickedBoardExportFormat: { format: ExportFormatSchema },
  ClickedFitChildren: {},
  ClickedTidySectionMembership: {},
  ClickedCopy: {},
  ClickedLock: { mode: LockModeSchema },
  ClickedDelete: {},
  ClickedPaste: {},
  ClickedAddObject: { objectType: ObjectTypeSchema },
});

export const CanvasContextMenuEvents = UiSchema.TaggedEnum({
  RequestedAddObject: { objectType: ObjectTypeSchema },
  RequestedPaste: {},
  RequestedCopy: {},
  RequestedLock: { mode: LockModeSchema },
  RequestedAnnotation: { body: Schema.String },
  RequestedSectionExport: { format: ExportFormatSchema },
  RequestedBoardExport: { format: ExportFormatSchema },
  RequestedFit: {},
  RequestedTidySectionMembership: {},
  RequestedDelete: {},
});
export type CanvasContextMenuEvents = typeof CanvasContextMenuEvents.Type;

/** The note input, focused when the note panel opens (React `autoFocus`). */
const NoteInput = Html.ref("NoteInput", "input");

const CanvasContextMenuDef = Html.component({
  name: "CanvasContextMenu",
  props: CanvasContextMenuProps,
  model: CanvasContextMenuModel,
  message: CanvasContextMenuMessage,
  events: CanvasContextMenuEvents,
});

const ITEM_CLASS = "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted";
const DISABLABLE_ITEM_CLASS = `${ITEM_CLASS} disabled:cursor-not-allowed disabled:opacity-50`;
const DESTRUCTIVE_ITEM_CLASS =
  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-destructive hover:bg-muted hover:text-destructive";
const HEADER_CLASS = "border-b border-border/60 px-2 py-1.5 text-ui-xs text-muted-foreground";
const ICON_CLASS = "h-4 w-4 text-muted-foreground";

/** One `role="menuitem"` button; the caller adds its key, click handler and children. */
const MenuItem = <M>(h: Html.H<M>, className: string = ITEM_CLASS) =>
  h.button.attr("type", "button").attr("role", "menuitem").class(className);

const Separator = <M>(h: Html.H<M>) => h.div.class("my-1 border-t border-border/60");

const noteView = CanvasContextMenuDef.fragment((h, model: CanvasContextMenuModel) =>
  h.form.on("submit", CanvasContextMenuMessage.SubmittedNote()).children(
    h.div.class(HEADER_CLASS).children("Note to AI"),
    h.input
      .ref(NoteInput)
      .attr("aria-label", "Note to AI")
      .class(
        "my-1 h-9 w-full rounded border border-border bg-background px-2 text-ui-lg outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-[length:var(--ds-border-width-focus)] focus:ring-ring/40",
      )
      .attr("placeholder", "Note for the agent…")
      .value(model.note)
      .on("input", ({ value }) => CanvasContextMenuMessage.UpdatedNote({ value }))
      .on(
        "keydown",
        ({ key }) =>
          key === "Enter"
            ? CanvasContextMenuMessage.PressedNoteEnter()
            : key === "Escape"
              ? CanvasContextMenuMessage.PressedNoteEscape()
              : undefined,
        { preventDefault: true },
      ),
    h.div.class("px-2 pb-1 pt-0.5 text-ui-2xs text-muted-foreground").children("Enter to add · Esc to cancel"),
  ),
);

const ExportPanel = <M>(h: Html.H<M>, title: string, pick: (format: "svg" | "png") => M) => [
  h.div.key("header").class(HEADER_CLASS).children(title),
  MenuItem(h).key("svg").on("click", pick("svg")).children("Export as SVG"),
  MenuItem(h).key("png").on("click", pick("png")).children("Export as PNG"),
];

const objectMenuView = CanvasContextMenuDef.fragment(
  (h, contextObject: typeof CanvasObjectSchema.Type, fitDisabled: boolean) => {
    const section = contextObject.type === "section";
    return [
      h.div
        .key("header")
        .class(`truncate ${HEADER_CLASS}`)
        .children(contextObject.text.trim() || objectTypeLabel(contextObject.type)),
      MenuItem(h).key("note")
        .on("click", CanvasContextMenuMessage.ClickedNoteToAi())
        .children(MessageSquareIcon(h, { class: ICON_CLASS }), "Note to AI…"),
      section &&
        MenuItem(h).key("export-section")
          .on("click", CanvasContextMenuMessage.ClickedExportSection())
          .children(FrameIcon(h, { class: ICON_CLASS }), "Export section…"),
      section &&
        MenuItem(h, DISABLABLE_ITEM_CLASS).key("fit")
          .attr("aria-disabled", fitDisabled ? "true" : "false")
          .disabled(fitDisabled)
          .on("click", CanvasContextMenuMessage.ClickedFitChildren())
          .children(FitToContentIcon(h, { class: ICON_CLASS }), "Fit children"),
      section &&
        MenuItem(h).key("tidy")
          .on("click", CanvasContextMenuMessage.ClickedTidySectionMembership())
          .children(LayersIcon(h, { class: ICON_CLASS }), "Tidy section membership"),
      MenuItem(h).key("copy")
        .on("click", CanvasContextMenuMessage.ClickedCopy())
        .children(CopyIcon(h, { class: ICON_CLASS }), "Copy"),
      // Lock is a section-only gesture: you protect a region of the board,
      // not a single object. The schema declares `locked` as section-only
      // (state/schema/objects.ts) and the selection toolbar is gated the
      // same way (objects/section/toolbar.ts).
      section &&
        contextObject.locked &&
        MenuItem(h).key("unlock")
          .on("click", CanvasContextMenuMessage.ClickedLock({ mode: undefined }))
          .children(UnlockIcon(h, { class: ICON_CLASS }), "Unlock"),
      section &&
        !contextObject.locked &&
        MenuItem(h).key("lock-all")
          .on("click", CanvasContextMenuMessage.ClickedLock({ mode: "all" }))
          .children(LockIcon(h, { class: ICON_CLASS }), "Lock all"),
      section &&
        !contextObject.locked &&
        MenuItem(h).key("lock-background")
          .on("click", CanvasContextMenuMessage.ClickedLock({ mode: "background" }))
          .children(LockIcon(h, { class: ICON_CLASS }), "Lock background only"),
      Separator(h).key("separator"),
      MenuItem(h, DESTRUCTIVE_ITEM_CLASS).key("delete")
        .on("click", CanvasContextMenuMessage.ClickedDelete())
        .children(TrashIcon(h, { class: "h-4 w-4" }), "Delete object"),
    ];
  },
);

const ADD_ENTRIES = [
  ["process", "Add process", ArrowRightIcon],
  ["sticky", "Add sticky", StickyIcon],
  ["decision", "Add decision", DiamondIcon],
  ["rectangle", "Add rectangle", BoxIcon],
  ["section", "Add section", FrameIcon],
] as const;

const canvasMenuView = CanvasContextMenuDef.fragment((h, canPaste: boolean) => [
  h.div.key("header").class(HEADER_CLASS).children("Add to canvas"),
  MenuItem(h, DISABLABLE_ITEM_CLASS).key("paste")
    .on("click", CanvasContextMenuMessage.ClickedPaste())
    .disabled(!canPaste)
    .attr("title", canPaste ? undefined : "Nothing to paste — copy something first")
    .children(ClipboardPasteIcon(h, { class: ICON_CLASS }), "Paste"),
  Separator(h).key("separator-paste"),
  MenuItem(h).key("export-board")
    .on("click", CanvasContextMenuMessage.ClickedExportBoard())
    .children(FrameIcon(h, { class: ICON_CLASS }), "Export board…"),
  Separator(h).key("separator-export"),
  ...ADD_ENTRIES.map(([objectType, label, Icon]) =>
    MenuItem(h).key(objectType)
      .on("click", CanvasContextMenuMessage.ClickedAddObject({ objectType }))
      .children(Icon(h, { class: ICON_CLASS }), label),
  ),
]);

export const CanvasContextMenu = CanvasContextMenuDef.make({
  init: () => ({ panel: "menu" as const, note: "" }),
  update: {
    ClickedNoteToAi: ($) =>
      $.evolve({ panel: "note" }).run(HtmlCommand.Focus.make({ ref: NoteInput }).pipe(Command.asNoop)),
    ClickedExportSection: ($) => $.evolve({ panel: "section-export" }),
    ClickedExportBoard: ($) => $.evolve({ panel: "board-export" }),
    UpdatedNote: ($, { value }) => $.evolve({ note: value }),
    SubmittedNote: ($) => {
      const body = $.model.note.trim();
      return body ? $.emit(CanvasContextMenuEvents.RequestedAnnotation({ body })) : $.model;
    },
    PressedNoteEnter: ($) => {
      const body = $.model.note.trim();
      return body ? $.emit(CanvasContextMenuEvents.RequestedAnnotation({ body })) : $.model;
    },
    PressedNoteEscape: ($) => $.evolve({ note: "", panel: "menu" }),
    ClickedSectionExportFormat: ($, { format }) => $.emit(CanvasContextMenuEvents.RequestedSectionExport({ format })),
    ClickedBoardExportFormat: ($, { format }) => $.emit(CanvasContextMenuEvents.RequestedBoardExport({ format })),
    ClickedFitChildren: ($) => ($.props.fitDisabled ? $.model : $.emit(CanvasContextMenuEvents.RequestedFit())),
    ClickedTidySectionMembership: ($) => $.emit(CanvasContextMenuEvents.RequestedTidySectionMembership()),
    ClickedCopy: ($) => $.emit(CanvasContextMenuEvents.RequestedCopy()),
    ClickedLock: ($, { mode }) => $.emit(CanvasContextMenuEvents.RequestedLock({ mode })),
    ClickedDelete: ($) => $.emit(CanvasContextMenuEvents.RequestedDelete()),
    ClickedPaste: ($) => ($.props.canPaste ? $.emit(CanvasContextMenuEvents.RequestedPaste()) : $.model),
    ClickedAddObject: ($, { objectType }) => $.emit(CanvasContextMenuEvents.RequestedAddObject({ objectType })),
  },
  view: (h, model) => {
    const props = h.props;
    const contextObject = props.kind === "object" ? props.contextObject : undefined;
    return h.div
      .attr("role", "menu")
      .attr("aria-label", "Canvas context menu")
      .attr("data-canvas-chrome", "true")
      .class(
        "absolute z-overlay w-56 overflow-hidden rounded border border-border/70 bg-background/95 p-1 text-ui-lg shadow-glass backdrop-blur-glass",
      )
      .style({
        left: `min(${props.x}px, calc(100vw - 15rem))`,
        top: `min(${props.y}px, calc(100vh - 18rem))`,
      })
      .on("contextmenu", () => undefined, { preventDefault: "always" })
      .children(
        contextObject
          ? model.panel === "note"
            ? noteView(h, model)
            : model.panel === "section-export" && contextObject.type === "section"
              ? ExportPanel(h, "Export section", (format) =>
                  CanvasContextMenuMessage.ClickedSectionExportFormat({ format }),
                )
              : objectMenuView(h, contextObject, props.fitDisabled)
          : model.panel === "board-export"
            ? ExportPanel(h, "Export board", (format) => CanvasContextMenuMessage.ClickedBoardExportFormat({ format }))
            : canvasMenuView(h, props.canPaste),
      );
  },
});
