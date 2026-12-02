// generated from src/_components/AppShell/_components/Sidebar/_components/SidebarToggle/index.tsx@946f748cc4069c5a8c63d949533a65cf930dc52903a7bdda9903b4ce0dfa4d06
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

export type SidebarToggleProps<M> = {
  collapsed: boolean;
  /** Id of the sidebar this button collapses. */
  controls: string;
  /** Shortcut text for the tooltip: ⌘\ or Ctrl+\. */
  shortcut: string;
  onToggle: () => M;
};

export const SidebarToggle = <M>(h: Html.H<M>, { collapsed, controls, shortcut, onToggle }: SidebarToggleProps<M>) => {
  return (
    h.button.attr("type", "button").class("ds-shell-icon-button ds-sidebar-toggle").attr("aria-label", "Toggle sidebar").attr("aria-expanded", viewAria(!collapsed) as Html.Attributes["aria-expanded"]).attr("aria-controls", viewAria(controls) as Html.Attributes["aria-controls"]).attr("aria-keyshortcuts", "Meta+\\ Control+\\").attr("title", viewAttr(`${collapsed ? 'Expand' : 'Collapse'} sidebar (${shortcut})`)).on("click", onToggle).children(h.svg.attr("viewBox", "0 0 24 24").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-width", "1.75").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("aria-hidden", "true").attr("focusable", "false").children(h.rect.attr("x", "3").attr("y", "3").attr("width", "18").attr("height", "18").attr("rx", "2"), h.path.attr("d", "M9 3v18"), h.path.class("ds-sidebar-toggle-arrow").attr("d", "m16 9-3 3 3 3")))
  );
}
