import type { InteractiveCanvasAnnotation } from "@codecaine-ai/canvas";
import type { Html } from "@effect/ui/html";
import { Empty } from "../Empty";
import { MonoLine } from "../MonoLine";
import { Section } from "../Section";

const bodyPreview = (body: string): string => (body.length > 40 ? `${body.slice(0, 40)}…` : body || "(empty)");

export const AnnotationsSection = <M>(h: Html.H<M>, annotations: ReadonlyArray<InteractiveCanvasAnnotation>) =>
  Section(h, {
    title: "Annotations",
    children: [
      annotations.length > 0
        ? h.div.class("flex flex-col gap-1").children(
          annotations.map((annotation) =>
            h.div.key(annotation.id).class("flex items-baseline gap-1.5").children(
              MonoLine(h, `${annotation.id} · ${annotation.status} · ${bodyPreview(annotation.body)}`),
              annotation.intent === "agent-request" &&
                h.span
                  .class("shrink-0 rounded bg-accent px-1 py-0.5 text-micro font-medium uppercase tracking-micro text-accent-foreground")
                  .children("agent request"),
            )
          ),
        )
        : Empty(h, "No annotations on this board."),
    ],
  });
