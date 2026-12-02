// generated from src/_components/AppShell/_components/Topbar/index.tsx@074865380d7822779305c44aad86fec9df7998744ac5a1309e410a646ac2dbed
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

export type TopbarProps<M> = {
  title: View.Input<M>;
  actions?: View.Input<M>;
};

export const Topbar = <M>(h: Html.H<M>, { title, actions }: TopbarProps<M>) => {
  return (
    h.header.class("ds-topbar").children(h.h1.class("ds-topbar-title").children(viewChild(title)), viewChild(actions && h.div.class("ds-topbar-actions").children(viewChild(actions))))
  );
}
