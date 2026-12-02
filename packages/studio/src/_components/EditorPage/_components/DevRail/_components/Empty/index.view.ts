// generated from src/_components/EditorPage/_components/DevRail/_components/Empty/index.tsx@44a0b5f6df476c518c239611bea093deb8b63ed0f09bbf94febf07337f48b0e8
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

export type EmptyProps<M> = { children: View.Input<M> };

export const Empty = <M>(h: Html.H<M>, { children }: EmptyProps<M>) => {
  return h.p.class("text-ui-xs text-muted-foreground").children(viewChild(children));
}
