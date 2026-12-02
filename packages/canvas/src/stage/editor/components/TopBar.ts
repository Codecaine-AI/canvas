import { Command, UiSchema } from "@effect/ui";
import { Html, HtmlCommand } from "@effect/ui/html";
import { Schema } from "effect";
import { Input } from "../../../ui/input";

/**
 * TopBar — the editor's floating top row: the board title card (leading
 * content, then the title or the caller's title content) and, when given, the
 * actions card.
 *
 * Effect UI component API (`TopBar(h, { props, slots, onEmit })`):
 *   - props: `title?: string`, `editableTitle: boolean`, `documentTitle?:
 *     string`, `documentId: string` (the shown title is `title ??
 *     documentTitle ?? documentId`), `hasTitleContent?: boolean`,
 *     `hasTopBarActions?: boolean`.
 *   - slots (the React nodes it took): `titleContent` (replaces the title
 *     button and its inline editor), `topBarLeading` (before the title),
 *     `topBarActions` (the actions card). A child can't tell an empty slot
 *     from a filled one, so `hasTitleContent` / `hasTopBarActions` say when
 *     the caller fills `titleContent` / `topBarActions` (React tested the
 *     nodes for null). `topBarLeading` needs no flag: an empty one draws
 *     nothing, as React's undefined did.
 *   - events: the rename, which React sent as
 *     `dispatch({ type: "canvas.updateDocumentTitle", title })`, is
 *     `RequestedTitle { title }` (trimmed, never empty). The React props
 *     `document`, `dispatch`, `onSave` and `onCancel` are gone: TopBar never
 *     read `document`, `onSave` or `onCancel`, and its one dispatch is the event.
 *   - The Model holds the inline title editor: whether it is open and its draft.
 */

const TopBarProps = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  editableTitle: Schema.Boolean,
  documentTitle: Schema.optionalKey(Schema.String),
  documentId: Schema.String,
  hasTitleContent: Schema.optionalKey(Schema.Boolean),
  hasTopBarActions: Schema.optionalKey(Schema.Boolean),
});
export type TopBarProps = typeof TopBarProps.Type;

const TopBarModel = Schema.Struct({
  editing: Schema.Boolean,
  editValue: Schema.String,
});

const TopBarMessage = UiSchema.TaggedEnum({
  ClickedTitle: {},
  UpdatedTitleDraft: { value: Schema.String },
  BlurredTitleInput: {},
  PressedTitleKey: { key: Schema.String },
});
type TopBarMessage = typeof TopBarMessage.Type;

export const TopBarEvents = UiSchema.TaggedEnum({
  RequestedTitle: { title: Schema.String },
});
export type TopBarEvents = typeof TopBarEvents.Type;

const TopBarDef = Html.component({
  name: "TopBar",
  props: TopBarProps,
  model: TopBarModel,
  message: TopBarMessage,
  events: TopBarEvents,
  slots: ["titleContent", "topBarLeading", "topBarActions"],
});

/** The title editor's input: focused when it opens (React's `autoFocus`). */
const BoardTitleInput = Html.ref("BoardTitleInput", "input");

const boardTitle = (props: TopBarProps): string => props.title ?? props.documentTitle ?? props.documentId;

const closedEditor = { editing: false, editValue: "" } as const;

export const TopBar = TopBarDef.make({
  init: () => closedEditor,
  update: {
    ClickedTitle: ($) =>
      $.props.editableTitle
        ? $.evolve({ editing: true, editValue: boardTitle($.props) }).run(
            HtmlCommand.Focus.make({ ref: BoardTitleInput }).pipe(Command.asNoop),
          )
        : $.model,
    UpdatedTitleDraft: ($, { value }) => $.evolve({ editValue: value }),
    PressedTitleKey: ($, { key }) => {
      if (!$.model.editing) return $.model;
      if (key === "Escape") return $.evolve(closedEditor);
      const nextTitle = $.model.editValue.trim();
      const step = $.evolve(closedEditor);
      return nextTitle ? step.emit(TopBarEvents.RequestedTitle({ title: nextTitle })) : step;
    },
    BlurredTitleInput: ($) => {
      if (!$.model.editing) return $.model;
      const nextTitle = $.model.editValue.trim();
      const step = $.evolve(closedEditor);
      return nextTitle ? step.emit(TopBarEvents.RequestedTitle({ title: nextTitle })) : step;
    },
  },
  view: (h, model) => {
    const title = boardTitle(h.props);
    return h.div
      .class("pointer-events-none absolute inset-x-0 top-0 z-panel flex flex-wrap items-start justify-between gap-3 p-3")
      .children(
        h.div
          .key("title-card")
          .class(
            "pointer-events-auto flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded border border-border/70 bg-background/95 px-3 py-2 shadow-glass backdrop-blur-glass",
          )
          .children(
            h.slots.topBarLeading,
            h.div
              .key("title")
              .class("min-w-0")
              .children(
                h.props.hasTitleContent === true
                  ? h.slots.titleContent
                  : model.editing
                    ? Input(h, { class: "h-7 w-56 max-w-[45vw] px-2 py-1 font-display text-ui-lg font-semibold" })
                        .key("title-input")
                        .ref(BoardTitleInput)
                        .value(model.editValue)
                        .attr("aria-label", "Board name")
                        .on("input", ({ value }) => TopBarMessage.UpdatedTitleDraft({ value }))
                        .on("blur", TopBarMessage.BlurredTitleInput())
                        .on(
                          "keydown",
                          ({ key }) => (key === "Enter" || key === "Escape" ? TopBarMessage.PressedTitleKey({ key }) : undefined),
                          { preventDefault: true },
                        )
                    : h.button
                        .key("title-button")
                        .attr("type", "button")
                        .class(
                          "block h-7 max-w-[45vw] truncate rounded px-2 text-left font-display text-ui-lg font-semibold hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-[length:var(--ds-border-width-focus)] focus-visible:ring-ring",
                        )
                        .on("click", TopBarMessage.ClickedTitle())
                        .disabled(!h.props.editableTitle)
                        .attr("title", title)
                        .children(title),
              ),
          ),
        h.props.hasTopBarActions === true &&
          h.div
            .key("actions-card")
            .class(
              "pointer-events-auto flex items-center gap-1 rounded border border-border/70 bg-background/95 p-1 shadow-glass backdrop-blur-glass",
            )
            .children(h.slots.topBarActions),
      );
  },
});
