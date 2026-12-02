/** The icons a top-level nav row can carry. */
export type NavIconName = "workflow" | "shapes" | "check";

export type NavItemConfig = {
  id: string;
  label: string;
  href: string;
  /** Required in practice for top-level items: the collapsed rail shows only icons. */
  icon?: NavIconName;
  /** The exact current page: `aria-current="page"`. Set by `resolveNav`. */
  current?: boolean;
  /** Holds the current page below it: `data-active="true"`. Set by `resolveNav`. */
  active?: boolean;
  /** Draws a `.ds-sidebar-divider` after this item. */
  dividerAfter?: boolean;
  /** Subnav. Rendered only while this item is current or active. */
  children?: NavItemConfig[];
};

export type NavSection = {
  id: string;
  /** Accessible name of the `<nav>`. */
  label: string;
  /** Shows the label as a visible `.ds-nav-heading` (hidden in the rail). */
  showHeading?: boolean;
  /** `'end'` pushes this nav to the bottom of the sidebar. */
  placement?: 'start' | 'end';
  items: NavItemConfig[];
};
