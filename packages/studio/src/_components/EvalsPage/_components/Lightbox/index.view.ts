// generated from src/_components/EvalsPage/_components/Lightbox/index.tsx@424f6cfc3a515e0bc244cc947c82edd92171fa033734cfec282dafccf4e63155
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import type { Lightbox as LightboxTarget } from "../../types"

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

export type LightboxProps<M> = {
  lightbox: LightboxTarget;
  onClose: () => M;
};

export const Lightbox = <M>(h: Html.H<M>, { lightbox, onClose }: LightboxProps<M>) => {
  return (
    h.div.attr("role", "button").attr("aria-label", "Close full-size render").attr("data-theme", "dark").class("fixed inset-0 z-popover flex cursor-zoom-out flex-col items-center justify-center gap-3 bg-page/85 p-8").on("click", () => onClose()).children(h.img.attr("src", viewAttr(lightbox.src)).attr("alt", viewAttr(lightbox.caption)).class("min-h-0 max-w-full flex-1 object-contain"), h.span.class("font-mono text-ui-xs text-secondary").children(viewChild(lightbox.caption)))
  );
}
