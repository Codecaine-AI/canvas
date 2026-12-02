// generated from src/_components/EditorPage/_components/DevRail/_components/Section/index.tsx@4d4291ff15b5fe791486f184a7c8af983177ab8f0e02770753c4a3308bba946c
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

export type SectionProps<M> = { title: string; children: View.Input<M> };

export const Section = <M>(h: Html.H<M>, { title, children }: SectionProps<M>) => {
  return (
    h.section.class("flex flex-col gap-1.5").children(h.h3.class("text-micro font-medium uppercase tracking-micro text-muted-foreground").children(viewChild(title)), viewChild(children))
  );
}
