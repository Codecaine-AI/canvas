// generated from src/_components/EditorPage/_components/DevRail/_components/AnnotationsSection/index.tsx@b1de14c37ec3b8e47e10ab88f26699973c6f3eaed901481bce72145352820b21
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { InteractiveCanvasAnnotation } from "@codecaine-ai/canvas"
import { Empty } from "../Empty/index.view.ts"
import { MonoLine } from "../MonoLine/index.view.ts"
import { Section } from "../Section/index.view.ts"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

export type AnnotationsSectionProps = {
  annotations: InteractiveCanvasAnnotation[];
};

export const AnnotationsSection = <M>(h: Html.H<M>, { annotations }: AnnotationsSectionProps) => {
  return (
    Section(h, { title: "Annotations", children: viewChild(annotations.length > 0 ? (
        h.div.class("flex flex-col gap-1").children(viewChild(annotations.map((annotation) => (
            h.div.key(String(annotation.id)).class("flex items-baseline gap-1.5").children(MonoLine(h, { children: [viewChild(annotation.id), " · ", viewChild(annotation.status), " ·", " ", viewChild(annotation.body.length > 40
                  ? `${annotation.body.slice(0, 40)}…`
                  : annotation.body || "(empty)")].flat() }), viewChild(annotation.intent === "agent-request" ? (
                h.span.class("shrink-0 rounded bg-accent px-1 py-0.5 text-micro font-medium uppercase tracking-micro text-accent-foreground").children("agent request")
              ) : null))
          ))))
      ) : (
        Empty(h, { children: "No annotations on this board." })
      )) })
  );
}
