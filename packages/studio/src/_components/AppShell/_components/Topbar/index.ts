import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export type TopbarProps<M, T extends View.Children<M>, A extends View.Children<M>> = {
  title: T;
  /** Topbar buttons, right-aligned. */
  actions: A;
};

export const Topbar = <M, T extends View.Children<M>, A extends View.Children<M>>(
  h: Html.H<M>,
  { title, actions }: TopbarProps<M, T, A>,
) =>
  h.header.class("ds-topbar").children(
    h.h1.class("ds-topbar-title").children(title),
    h.div.class("ds-topbar-actions").children(actions),
  );
