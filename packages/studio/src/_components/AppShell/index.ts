import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Sidebar, type NavSection } from "./_components/Sidebar";
import { Topbar } from "./_components/Topbar";

export type { NavSection } from "./_components/Sidebar";
export { resolveNav } from "./_components/Sidebar";

/** Content measure of `.ds-main`. Omit it for the default (`wide`). */
export type Lane = "text" | "code" | "wide" | "full";

export type AppShellProps<M, T extends View.Children<M>, A extends View.Children<M>, C extends View.Children<M>> = {
  appName: string;
  /** Nav config, usually passed through `resolveNav(sections, pathname)`. */
  sections: NavSection[];
  /** Page title: the topbar `h1`. */
  title: T;
  /** Topbar buttons, right-aligned. */
  actions: A;
  lane: Lane | undefined;
  collapsed: boolean;
  /** Toggle shortcut for the tooltip: ⌘\ or Ctrl+\. */
  shortcut: string;
  onToggleSidebar: M;
  onNavigate: (href: string) => M;
  children: C;
};

/** The design-system app shell: sidebar, topbar and main. */
export const AppShell = <M, T extends View.Children<M>, A extends View.Children<M>, C extends View.Children<M>>(
  h: Html.H<M>,
  props: AppShellProps<M, T, A, C>,
) =>
  h.div
    .class("ds-shell")
    .attr("data-sidebar", props.collapsed ? "collapsed" : "expanded")
    .attr("data-inspector", "closed")
    .children(
      h.a.class("ds-skip-link").attr("href", "#ds-main").children("Skip to content"),
      Sidebar(h, {
        id: "ds-sidebar",
        appName: props.appName,
        sections: props.sections,
        collapsed: props.collapsed,
        onToggle: props.onToggleSidebar,
        shortcut: props.shortcut,
        onNavigate: props.onNavigate,
      }),
      h.div.class("ds-workspace").children(
        Topbar(h, { title: props.title, actions: props.actions }),
        h.main.class("ds-main").id("ds-main").attr("tabindex", "-1").attr("data-lane", props.lane).children(props.children),
      ),
    );
