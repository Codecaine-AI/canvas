import type { Html } from "@effect/ui/html";
import { NavItem } from "./_components/NavItem";
import { SidebarToggle } from "./_components/SidebarToggle";
import { SubNav } from "./_components/SubNav";
import type { NavSection } from "./types";

export type { NavSection } from "./types";
export { resolveNav } from "./utils";

export type SidebarProps<M> = {
  id: string;
  appName: string;
  sections: NavSection[];
  collapsed: boolean;
  onToggle: M;
  /** Toggle shortcut for the tooltip: ⌘\ or Ctrl+\. */
  shortcut: string;
  onNavigate: (href: string) => M;
};

export const Sidebar = <M>(h: Html.H<M>, { id, appName, sections, collapsed, onToggle, shortcut, onNavigate }: SidebarProps<M>) =>
  h.aside
    .class("ds-sidebar")
    .id(id)
    .attr("aria-label", "Sidebar")
    .children(
      h.div.class("ds-sidebar-header").children(
        h.span.class("ds-sidebar-title").children(appName),
        SidebarToggle(h, { collapsed, controls: id, shortcut, onToggle }),
      ),
      h.div.class("ds-sidebar-body").children(
        sections.map((section) => {
          const headingId = h.id("nav-heading", section.id);
          return h.nav
            .key(section.id)
            .class("ds-nav")
            .attr("data-placement", section.placement === "end" ? "end" : undefined)
            .attr("aria-label", section.showHeading ? undefined : section.label)
            .attr("aria-labelledby", section.showHeading ? headingId : undefined)
            .children(
              section.showHeading === true && h.p.class("ds-nav-heading").id(headingId).children(section.label),
              section.items.flatMap((item) => [
                NavItem(h, { item, collapsed, onNavigate }).key(`item:${item.id}`),
                item.children !== undefined && item.children.length > 0 && (item.current || item.active)
                  ? SubNav(h, { key: `sub:${item.id}`, label: item.label, items: item.children, onNavigate })
                  : null,
                item.dividerAfter === true ? h.hr.key(`divider:${item.id}`).class("ds-sidebar-divider") : null,
              ]),
            );
        }),
      ),
    );
