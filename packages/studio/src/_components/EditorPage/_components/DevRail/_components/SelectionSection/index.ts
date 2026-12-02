import type { CanvasSelection, InteractiveCanvasObject } from "@codecaine-ai/canvas";
import type { Html } from "@effect/ui/html";
import type { Rect } from "../../types";
import { formatNumber } from "../../utils";
import { Empty } from "../Empty";
import { MonoLine } from "../MonoLine";
import { Section } from "../Section";

export type SelectionSectionProps = {
  selection: CanvasSelection;
  selectedObjects: ReadonlyArray<InteractiveCanvasObject>;
  selectionBounds: Rect | null;
};

const box = (rect: Rect): string =>
  `x ${formatNumber(rect.x)} y ${formatNumber(rect.y)} w ${formatNumber(rect.width)} h ${formatNumber(rect.height)}`;

export const SelectionSection = <M>(h: Html.H<M>, { selection, selectedObjects, selectionBounds }: SelectionSectionProps) =>
  Section(h, {
    title: "Selection",
    children: [
      selection.kind === "objects" && selectedObjects.length > 0
        ? h.div.class("flex flex-col gap-1").children(
          selectedObjects.map((object) => MonoLine(h, `${object.id} · ${object.type} · ${box(object.geometry)}`).key(`object:${object.id}`)),
          selectionBounds ? MonoLine(h, `bbox · ${box(selectionBounds)}`).key("bbox") : null,
        )
        : selection.kind === "connection"
        ? MonoLine(h, `connection · ${selection.connectionId}`)
        : selection.kind === "annotation"
        ? MonoLine(h, `annotation · ${selection.annotationId}`)
        : selection.kind === "region"
        ? MonoLine(h, `region · ${box(selection.region)}`)
        : Empty(h, "Nothing selected."),
    ],
  });
