import type { Html } from "@effect/ui/html";

export type SidebarToggleProps<M> = {
  collapsed: boolean;
  /** Id of the sidebar this button collapses. */
  controls: string;
  /** Shortcut text for the tooltip: ⌘\ or Ctrl+\. */
  shortcut: string;
  onToggle: M;
};

export const SidebarToggle = <M>(h: Html.H<M>, { collapsed, controls, shortcut, onToggle }: SidebarToggleProps<M>) =>
  h.button
    .attr("type", "button")
    .class("ds-shell-icon-button ds-sidebar-toggle")
    .attr("aria-label", "Toggle sidebar")
    .attr("aria-expanded", collapsed ? "false" : "true")
    .attr("aria-controls", controls)
    .attr("aria-keyshortcuts", "Meta+\\ Control+\\")
    .attr("title", `${collapsed ? "Expand" : "Collapse"} sidebar (${shortcut})`)
    .on("click", onToggle)
    .children(
      h.svg
        .attrs({
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.75",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "aria-hidden": "true",
        })
        .children(
          h.rect.attrs({ x: "3", y: "3", width: "18", height: "18", rx: "2" }),
          h.path.attr("d", "M9 3v18"),
          h.path.class("ds-sidebar-toggle-arrow").attr("d", "m16 9-3 3 3 3"),
        ),
    );
