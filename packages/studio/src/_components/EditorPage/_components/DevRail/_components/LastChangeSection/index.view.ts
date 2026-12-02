// generated from src/_components/EditorPage/_components/DevRail/_components/LastChangeSection/index.tsx@45d9c724d25656caacd95e0c961297b3bbb6a4cb1187db33999e954a6097e085
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { InteractiveCanvasEditorState } from "@codecaine-ai/canvas"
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

export type LastChangeSectionProps = {
  lastChange: InteractiveCanvasEditorState["lastChange"] | undefined;
};

export const LastChangeSection = <M>(h: Html.H<M>, { lastChange }: LastChangeSectionProps) => {
  return (
    Section(h, { title: "Last change", children: viewChild(lastChange ? (
        h.div.class("flex flex-col gap-1").children(MonoLine(h, { children: ["source · ", viewChild(lastChange.source), viewChild(lastChange.summary ? ` · ${lastChange.summary}` : "")].flat() }), MonoLine(h, { children: ["objects ", viewChild(lastChange.changedObjectIds.length), " · connections", " ", viewChild(lastChange.changedConnectionIds.length), " · annotations", " ", viewChild(lastChange.changedAnnotationIds.length)].flat() }), viewChild(lastChange.changedObjectIds.length > 0 ? (
            MonoLine(h, { children: viewChild(lastChange.changedObjectIds.join(", ")) })
          ) : null))
      ) : (
        Empty(h, { children: "No changes yet." })
      )) })
  );
}
