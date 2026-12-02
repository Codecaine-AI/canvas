// generated from src/_components/EditorPage/_components/DevRail/_components/ViewportSection/index.tsx@23df72ac5de3adf04a80a72c29bbaaca792f8c0862eee3f23ab3b360ee782bec
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { InteractiveCanvasEditorState } from "@codecaine-ai/canvas"
import { formatNumber } from "../../utils"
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

export type ViewportSectionProps = {
  viewport: InteractiveCanvasEditorState["viewport"] | null;
};

export const ViewportSection = <M>(h: Html.H<M>, { viewport }: ViewportSectionProps) => {
  return (
    Section(h, { title: "Viewport", children: viewChild(viewport ? (
        MonoLine(h, { children: ["x ", viewChild(formatNumber(viewport.x)), " · y ", viewChild(formatNumber(viewport.y)), " · zoom", " ", viewChild(viewport.zoom.toFixed(2))].flat() })
      ) : (
        Empty(h, { children: "No viewport yet." })
      )) })
  );
}
