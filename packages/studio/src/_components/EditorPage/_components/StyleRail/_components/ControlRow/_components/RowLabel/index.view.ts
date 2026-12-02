// generated from src/_components/EditorPage/_components/StyleRail/_components/ControlRow/_components/RowLabel/index.tsx@ce953955b5af54bcea1cd11118ee17e04a4fedfe2fd18e984d7746c2027f416a
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { CanvasStyleControl } from "@codecaine-ai/canvas/style"
import "./styles.css"
import { controlName } from "@/_components/EditorPage/_components/StyleRail/utils"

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

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

export type RowLabelProps = {
  control: CanvasStyleControl;
  htmlFor?: string;
  overridden: boolean;
  onReset(): void;
};

export const RowLabel = <M>(h: Html.H<M>, { control, htmlFor, overridden, onReset }: RowLabelProps) => {
  return (
    h.span.class("canvas-style-rail-row-label").attr("title", viewAttr(control.description)).children(viewChild(overridden ? (
        h.button.attr("type", "button").class("canvas-style-rail-row-override-dot").attr("data-overridden", "true").attr("aria-label", viewAria(`Reset ${controlName(control)} to the theme default`) as Html.Attributes["aria-label"]).attr("title", "Reset to theme default").on("click", onReset)
      ) : (
        h.span.attr("aria-hidden", "true").class("canvas-style-rail-row-override-dot").attr("data-overridden", "false")
      )), viewChild(htmlFor ? (
        h.label.attr("for", viewAttr(htmlFor)).class("truncate").children(viewChild(control.label))
      ) : (
        h.span.class("truncate").children(viewChild(control.label))
      )))
  );
}
