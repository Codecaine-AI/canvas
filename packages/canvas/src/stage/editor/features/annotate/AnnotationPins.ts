/**
 * Editor-only world-overlay chips for the open annotation threads. The stage
 * overlay parent is pointer-events:none, so each chip explicitly opts back in.
 *
 * Both directions of the conversation get a pin in the same language — same
 * size, shape, and placement. A thread the user opened is the ink request
 * chip; a thread the agent opened is a question back, so it reads amber with a
 * `?`, findable at a glance without a second visual vocabulary.
 *
 * Pins are marks over the board, so they take the board's colors (decision
 * 56): the design-system theme matching the board (boardMarkTheme), resolved.
 * Request chip: color.annotation.text body, color.annotation.surface glyph.
 * Question chip: color.status.warning.solid body, its on-solid glyph. Ring:
 * color.annotation.surface, color.accent when selected. Lift: the original
 * small shadow (no small-lift token).
 *
 * API: view function `AnnotationPins(h, args)`.
 * - args: `document`, `selection`, `zoom` (default 1; the pins counter-scale),
 *   `style` (the resolved canvas style; it replaces `useCanvasStyle()`).
 * - callback (React prop -> arg): `dispatch({ type: "canvas.select", selection:
 *   { kind: "annotation", annotationId } })` on a pin click ->
 *   `onSelectAnnotation(annotationId)`, which returns the caller's message.
 * - The group carries `data-canvas-chrome="true"`: the stage input mount
 *   ignores presses on the pins, as React's stopPropagation did.
 */
import { flat } from "@codecaine-ai/design-system";
import type { Html } from "@effect/ui/html";
import type { CanvasSelection } from "../../../../state/actions";
import type { InteractiveCanvasDocument } from "../../../../state/schema";
import { boardMarkTheme, type CanvasStyle } from "../../../../theme/canvas-style";

export interface AnnotationPinsArgs<M> {
  readonly document: InteractiveCanvasDocument;
  readonly selection: CanvasSelection;
  readonly zoom?: number | undefined;
  readonly style: CanvasStyle;
  readonly onSelectAnnotation: (annotationId: string) => M;
}

/** The pin's small lift: kept FigJam value (no small-lift token; shadow.glass is a panel lift). */
const PIN_SHADOW = "0 1px 4px rgba(0,0,0,0.3)";

/** The pin glyph's type: bold UI type on a one-line box, from the resolved base tokens (the stage never reads host CSS). */
const PIN_FONT = `${flat.base["font.weight.bold"]} ${flat.base["font.size.ui-sm"]}/1 ${flat.base["font.family.sans"]}`;

/** How many turns a thread carries, opening post included. */
function threadLength(replyCount: number): number {
  return replyCount + 1;
}

export const AnnotationPins = <M>(h: Html.H<M>, args: AnnotationPinsArgs<M>) => {
  const { document: board, selection } = args;
  const objectById = new Map(board.objects.map((object) => [object.id, object]));
  const annotations = (board.annotations ?? []).filter(
    (annotation) =>
      annotation.status === "open" &&
      annotation.intent === "agent-request" &&
      annotation.target.kind === "object" &&
      objectById.has(annotation.target.objectId),
  );
  const counterScale = 1 / Math.max(args.zoom ?? 1, 0.01);
  const tokens = flat[boardMarkTheme(args.style)];

  return h.div
    .attr("data-annotation-pins", "")
    .attr("role", "group")
    .attr("aria-label", "Annotation threads")
    .attr("data-canvas-chrome", "true")
    .style({ position: "absolute", left: "0", top: "0", pointerEvents: "none" })
    .children(
      annotations.map((annotation) => {
        if (annotation.target.kind !== "object") return null;
        const object = objectById.get(annotation.target.objectId);
        if (!object) return null;
        const selected = selection.kind === "annotation" && selection.annotationId === annotation.id;
        const askedByAgent = annotation.createdBy === "agent";
        const turns = threadLength(annotation.replies.length);
        // A single-turn thread is just its post; author labels earn their
        // place once there is a conversation to attribute.
        const transcript = turns === 1
          ? annotation.body
          : [
            `${askedByAgent ? "Agent" : "You"}: ${annotation.body}`,
            ...annotation.replies.map((reply) => `${reply.author === "agent" ? "Agent" : "You"}: ${reply.body}`),
          ].join("\n");
        return h.button
          .key(annotation.id)
          .attr("type", "button")
          .attr("data-annotation-pin", annotation.id)
          .attr("data-annotation-author", annotation.createdBy)
          .attr("data-annotation-turns", String(turns))
          .attr("aria-label", askedByAgent ? `Agent question: ${annotation.body}` : `Agent note: ${annotation.body}`)
          .attr("aria-pressed", selected ? "true" : "false")
          .attr("title", transcript)
          .on("click", args.onSelectAnnotation(annotation.id))
          .style({
            position: "absolute",
            left: `${object.geometry.x + object.geometry.width}px`,
            top: `${object.geometry.y}px`,
            width: "24px",
            height: "24px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            border: `2px solid ${selected ? tokens["color.accent"] : tokens["color.annotation.surface"]}`,
            borderRadius: flat.base["radius.pill"],
            background: askedByAgent ? tokens["color.status.warning.solid"] : tokens["color.annotation.text"],
            color: askedByAgent ? tokens["color.status.warning.on-solid"] : tokens["color.annotation.surface"],
            // A small lift for a 24px chip: no design-system token fits (shadow.glass
            // is a panel lift), so the original value stays (allowlisted, token gap).
            boxShadow: PIN_SHADOW,
            padding: "0",
            pointerEvents: "auto",
            cursor: "pointer",
            font: PIN_FONT,
            transform: `translate(-50%, -50%) scale(${counterScale})`,
            transformOrigin: "center",
            boxSizing: "border-box",
          })
          .children(askedByAgent ? "?" : "◉");
      }),
    );
};
