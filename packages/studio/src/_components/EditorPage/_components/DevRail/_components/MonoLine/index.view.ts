// generated from src/_components/EditorPage/_components/DevRail/_components/MonoLine/index.tsx@2ecd379cbf045f563c4d9bdd621c8436d8371f88659956a715c2be7d1b9d87fc
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"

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

export type MonoLineProps<M> = { children: View.Input<M> };

export const MonoLine = <M>(h: Html.H<M>, { children }: MonoLineProps<M>) => {
  return h.p.class("break-all font-mono text-ui-2xs leading-ui").children(viewChild(children));
}
