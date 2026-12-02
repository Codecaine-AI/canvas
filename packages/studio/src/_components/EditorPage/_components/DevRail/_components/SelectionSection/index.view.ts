// generated from src/_components/EditorPage/_components/DevRail/_components/SelectionSection/index.tsx@0e3d6f1cd4de51cfe366121979c0655708f59e0a339867e7db64fd84d2b28484
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { CanvasSelection, InteractiveCanvasDocument } from "@codecaine-ai/canvas"
import type { Rect } from "../../types"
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

export type SelectionSectionProps = {
  selection: CanvasSelection;
  selectedObjects: InteractiveCanvasDocument["objects"];
  selectionBounds: Rect | null;
};

export const SelectionSection = <M>(h: Html.H<M>, {
  selection,
  selectedObjects,
  selectionBounds,
}: SelectionSectionProps) => {
  return (
    Section(h, { title: "Selection", children: viewChild(selection.kind === "objects" && selectedObjects.length > 0 ? (
        h.div.class("flex flex-col gap-1").children(viewChild(selectedObjects.map((object) => (
            MonoLine(h, { children: [viewChild(object.id), " · ", viewChild(object.type), " · x ", viewChild(formatNumber(object.geometry.x)), " y", " ", viewChild(formatNumber(object.geometry.y)), " w ", viewChild(formatNumber(object.geometry.width)), " h", " ", viewChild(formatNumber(object.geometry.height))].flat() })
          ))), viewChild(selectionBounds ? (
            MonoLine(h, { children: ["bbox · x ", viewChild(formatNumber(selectionBounds.x)), " y ", viewChild(formatNumber(selectionBounds.y)), " w", " ", viewChild(formatNumber(selectionBounds.width)), " h ", viewChild(formatNumber(selectionBounds.height))].flat() })
          ) : null))
      ) : selection.kind === "connection" ? (
        MonoLine(h, { children: ["connection · ", viewChild(selection.connectionId)].flat() })
      ) : selection.kind === "annotation" ? (
        MonoLine(h, { children: ["annotation · ", viewChild(selection.annotationId)].flat() })
      ) : selection.kind === "region" ? (
        MonoLine(h, { children: ["region · x ", viewChild(formatNumber(selection.region.x)), " y ", viewChild(formatNumber(selection.region.y)), " w", " ", viewChild(formatNumber(selection.region.width)), " h ", viewChild(formatNumber(selection.region.height))].flat() })
      ) : (
        Empty(h, { children: "Nothing selected." })
      )) })
  );
}
