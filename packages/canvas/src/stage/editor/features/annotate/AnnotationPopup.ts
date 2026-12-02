/**
 * Dark screen-space annotation popup mounted at the annotate click point. With
 * no thread on the target it composes the opening post; with one it shows the
 * conversation and its box posts the next reply. Dark in both app themes: the
 * root sets `data-theme="dark"` and takes the annotation tokens.
 *
 * API (component `AnnotationPopup`):
 * - props: `anchor` (stage-relative screen point), `targetLabel`, `thread`
 *   (the open thread already on the target, optional).
 * - events (React prop -> event):
 *   | `onSave(body)`   | `RequestedSave { body }`   |
 *   | `onCancel()`     | `RequestedCancel {}`       |
 *   | `onReply(body)`  | `RequestedReply { body }`  |
 *   React's `onReply` was optional and the popup replied only when both
 *   `thread` and `onReply` were given; the editor always gave `onReply`, so
 *   here the popup replies whenever it has a `thread`.
 * - The editor keys each popup by `${objectId}:${anchor.x}:${anchor.y}`, so a
 *   new click starts a fresh draft. The textarea takes the focus as it opens.
 *   Enter (no Shift, not composing) posts a non-empty draft; Escape cancels.
 * - The root carries `data-canvas-chrome="true"`: the stage input mount ignores
 *   presses inside it, as React's stopPropagation on pointerdown did.
 *
 * Also exports the view function `AnnotationHint(h, { anchor, message? })`.
 */
import { cssVar } from "@codecaine-ai/design-system";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import type { CanvasPoint } from "../../../../state/geometry";
import type { CanvasAnnotationAuthor, InteractiveCanvasAnnotation } from "../../../../state/schema";
import { CanvasAnnotationSchema, CanvasPointSchema } from "../../../../state/schema/schemas";
import { EDITOR_STYLE } from "../../components/editor-style";
import { FocusOnMount } from "../text-editing/focus-mounts";
import { EMPTY_CANVAS_HINT } from "./annotate-model";

const POPUP_ENTER_ANIMATION =
  "canvas-selection-toolbar-enter 140ms cubic-bezier(0.22, 1, 0.36, 1) both";
const POPUP_ANIMATION_STYLES = `
@keyframes canvas-selection-toolbar-enter {
  from {
    opacity: 0;
    transform: translate3d(0, 6px, 0);
  }

  to {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  [data-annotation-popup] {
    animation-duration: 1ms !important;
  }
}
`;

/** Body copy: the note, its replies and the composer. */
const BODY_FONT = {
  fontFamily: cssVar("font.family.sans"),
  fontSize: cssVar("font.size.ui-sm"),
  fontWeight: cssVar("font.weight.medium"),
  lineHeight: cssVar("line-height.reading"),
} as const;

const AUTHOR_LABELS: Record<CanvasAnnotationAuthor, string> = {
  human: "You",
  agent: "Agent",
  system: "System",
};

interface Turn {
  readonly id: string;
  readonly author: CanvasAnnotationAuthor;
  readonly body: string;
}

/** The thread as turns, oldest first: the opening post, then every reply. */
function threadTurns(thread: InteractiveCanvasAnnotation): Turn[] {
  return [
    { id: thread.id, author: thread.createdBy, body: thread.body },
    ...thread.replies.map((reply) => ({ id: reply.id, author: reply.author, body: reply.body })),
  ];
}

export const AnnotationPopupProps = Schema.Struct({
  anchor: CanvasPointSchema,
  targetLabel: Schema.String,
  /** The thread already open on this target, if there is one. */
  thread: Schema.optional(CanvasAnnotationSchema),
});
export type AnnotationPopupProps = typeof AnnotationPopupProps.Type;

const AnnotationPopupModel = Schema.Struct({ body: Schema.String });

export const AnnotationPopupMessage = UiSchema.TaggedEnum({
  UpdatedBody: { body: Schema.String },
  PressedEnter: {},
  PressedEscape: {},
});
export type AnnotationPopupMessage = typeof AnnotationPopupMessage.Type;

export const AnnotationPopupEvents = UiSchema.TaggedEnum({
  RequestedSave: { body: Schema.String },
  RequestedCancel: {},
  RequestedReply: { body: Schema.String },
});
export type AnnotationPopupEvents = typeof AnnotationPopupEvents.Type;

const AnnotationPopupDef = Html.component({
  name: "AnnotationPopup",
  props: AnnotationPopupProps,
  model: AnnotationPopupModel,
  message: AnnotationPopupMessage,
  events: AnnotationPopupEvents,
});

const pressedKey = ({ key, shift, composing }: Html.KeyPayload): AnnotationPopupMessage | undefined => {
  if (key === "Escape") return AnnotationPopupMessage.PressedEscape();
  if (key !== "Enter" || shift || composing) return undefined;
  return AnnotationPopupMessage.PressedEnter();
};

const annotationPopupView = AnnotationPopupDef.view((h, model) => {
  const { anchor, targetLabel, thread } = h.props;
  const replying = thread !== undefined;
  // A component draws one root, so the animation stylesheet React rendered
  // beside the popup sits as its first child (a <style> renders nothing).
  return h.div
      .attr("data-annotation-popup", "")
      .attr("data-theme", "dark")
      .attr("data-canvas-chrome", "true")
      .class("pointer-events-auto absolute z-popover")
      .style({
        left: `${anchor.x + 12}px`,
        top: `${anchor.y + 12}px`,
        width: "280px",
        borderRadius: EDITOR_STYLE.selectionToolbarRadius,
        background: cssVar("color.annotation.surface"),
        padding: "10px",
        boxSizing: "border-box",
        boxShadow: EDITOR_STYLE.selectionToolbarShadow,
        animation: POPUP_ENTER_ANIMATION,
        willChange: "transform, opacity",
      })
      .children(
        h.el("style").children(POPUP_ANIMATION_STYLES),
        h.div
          .attr("data-annotation-target-label", "")
          .style({
            marginBottom: "7px",
            overflow: "hidden",
            color: cssVar("color.annotation.muted"),
            fontFamily: cssVar("font.family.sans"),
            fontSize: cssVar("font.size.ui-2xs"),
            fontWeight: cssVar("font.weight.semibold"),
            lineHeight: "1.25",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          })
          .children(targetLabel),
        thread
          ? h.ol
            .attr("data-annotation-thread", thread.id)
            .attr("aria-label", "Annotation thread")
            .style({
              margin: `0 0 ${cssVar("space.2")}`,
              maxHeight: "168px",
              overflowY: "auto",
              listStyle: "none",
              padding: "0",
            })
            .children(
              threadTurns(thread).map((turn) =>
                h.li
                  .key(turn.id)
                  .attr("data-annotation-turn", turn.id)
                  .style({ marginBottom: "7px" })
                  .children(
                    h.div
                      .style({
                        color: cssVar("color.annotation.muted"),
                        fontFamily: cssVar("font.family.sans"),
                        fontSize: cssVar("font.size.micro"),
                        fontWeight: cssVar("font.weight.semibold"),
                        lineHeight: "1.2",
                        letterSpacing: "0.04em",
                        textTransform: "uppercase",
                      })
                      .children(AUTHOR_LABELS[turn.author]),
                    h.div
                      .style({
                        marginTop: cssVar("space.0-5"),
                        color: cssVar("color.annotation.text"),
                        ...BODY_FONT,
                        overflowWrap: "anywhere",
                        whiteSpace: "pre-wrap",
                      })
                      .children(turn.body),
                  )
              ),
            )
          : null,
        h.textarea
          .attr("aria-label", replying ? "Reply to the agent" : "Note for the agent")
          .attr("placeholder", replying ? "Reply…" : "Note for the agent…")
          .attr("rows", "3")
          .value(model.body)
          .on("input", ({ value }) => AnnotationPopupMessage.UpdatedBody({ body: value }))
          .on("keydown", pressedKey, { preventDefault: true })
          .onMount(FocusOnMount())
          .style({
            display: "block",
            width: "100%",
            minHeight: "72px",
            resize: "none",
            border: `${cssVar("border.width.hairline")} solid ${cssVar("color.annotation.border")}`,
            borderRadius: cssVar("radius.base"),
            outline: "none",
            background: cssVar("color.fill.chip"),
            color: cssVar("color.annotation.text"),
            caretColor: cssVar("color.annotation.text"),
            padding: "9px 10px",
            boxSizing: "border-box",
            ...BODY_FONT,
          }),
      );
});

export const AnnotationPopup = AnnotationPopupDef.make({
  init: () => ({ body: "" }),
  update: {
    UpdatedBody: ($, { body }) => $.evolve({ body }),
    PressedEnter: ($) => {
      const body = $.model.body;
      if (!body.trim()) return $.model;
      return $.props.thread !== undefined
        ? $.evolve({ body: "" }).emit(AnnotationPopupEvents.RequestedReply({ body }))
        : $.emit(AnnotationPopupEvents.RequestedSave({ body }));
    },
    PressedEscape: ($) => $.emit(AnnotationPopupEvents.RequestedCancel()),
  },
  view: annotationPopupView,
});

export interface AnnotationHintArgs {
  readonly anchor: CanvasPoint;
  readonly message?: string | undefined;
}

/**
 * Quiet, non-interactive feedback for annotate clicks that miss every object.
 * Dark in both app themes, like the popup.
 */
export const AnnotationHint = <M>(h: Html.H<M>, { anchor, message = EMPTY_CANVAS_HINT }: AnnotationHintArgs) =>
  h.div
    .attr("role", "status")
    .attr("data-theme", "dark")
    .class("pointer-events-none absolute z-overlay")
    .style({
      left: `${anchor.x + 12}px`,
      top: `${anchor.y + 12}px`,
      borderRadius: cssVar("radius.base"),
      background: cssVar("color.annotation.surface"),
      color: cssVar("color.annotation.text"),
      padding: `${cssVar("space.1-5")} 9px`,
      boxShadow: EDITOR_STYLE.selectionToolbarShadow,
      fontFamily: cssVar("font.family.sans"),
      fontSize: cssVar("font.size.ui-xs"),
      fontWeight: cssVar("font.weight.medium"),
      lineHeight: "1.25",
      whiteSpace: "nowrap",
    })
    .children(message);
