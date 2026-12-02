import { CheckIcon, ShapesIcon, WorkflowIcon } from "@codecaine-ai/canvas/ui/icons";
import type { Html } from "@effect/ui/html";
import { plainClick } from "../../link";
import type { NavIconName, NavItemConfig } from "../../types";

export type NavItemProps<M> = {
  item: NavItemConfig;
  /** In the icon rail the label is hidden, so the row carries a native tooltip. */
  collapsed: boolean;
  onNavigate: (href: string) => M;
};

const NavIcon = <M>(h: Html.H<M>, icon: NavIconName) =>
  icon === "workflow" ? WorkflowIcon(h, {}) : icon === "shapes" ? ShapesIcon(h, {}) : CheckIcon(h, {});

export const NavItem = <M>(h: Html.H<M>, { item, collapsed, onNavigate }: NavItemProps<M>) =>
  h.a
    .class("ds-nav-item")
    .attr("href", item.href)
    .attr("aria-current", item.current ? "page" : undefined)
    .attr("data-active", item.active && !item.current ? "true" : undefined)
    .attr("title", collapsed ? item.label : undefined)
    .on("click", plainClick(item.href, onNavigate), { preventDefault: true })
    .children(
      item.icon !== undefined && h.span.class("ds-nav-icon").attr("aria-hidden", "true").children(NavIcon(h, item.icon)),
      h.span.class("ds-nav-label").children(item.label),
    );
