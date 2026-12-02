import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { Theme } from "@/shared/studio-browser";
import { AppShell, resolveNav, type Lane, type NavSection } from "../AppShell";
import { ThemeToggle } from "./_components/ThemeToggle";

/** The app's name: the sidebar title and the document title outside the shell pages. */
export const APP_NAME = "Canvas";

/** Paths of the pages inside the shell. The editor (/canvas/<id>, /?src=) and /view stay outside it. */
export const SHELL_PATHS = {
  boards: "/",
  gallery: "/gallery",
  evals: "/evals",
} as const;

/**
 * The sidebar: the board list and the object gallery, plus the Evals page in
 * an `end` section when dev pages are on (it is the studio's one dev tool
 * page, behind the same flag as before). Boards open from the board list into
 * the full-bleed editor, whose back button returns here.
 */
function navSections(showDevPages: boolean): NavSection[] {
  const sections: NavSection[] = [
    {
      id: "primary",
      label: "Primary",
      items: [
        { id: "boards", label: "Boards", href: SHELL_PATHS.boards, icon: "workflow" },
        { id: "gallery", label: "Object Gallery", href: SHELL_PATHS.gallery, icon: "shapes" },
      ],
    },
  ];
  if (showDevPages) {
    sections.push({
      id: "dev",
      label: "Dev pages",
      showHeading: true,
      placement: "end",
      items: [{ id: "evals", label: "Evals", href: SHELL_PATHS.evals, icon: "check" }],
    });
  }
  return sections;
}

export type RouterShellProps<M, A extends View.Children<M>, C extends View.Children<M>> = {
  /** The current shell path, for the nav's current row. */
  path: string;
  /** The page title: the topbar h1. */
  title: string;
  /** Page actions; the theme toggle follows them on every page. */
  actions: A;
  lane: Lane | undefined;
  showDevPages: boolean;
  theme: Theme;
  collapsed: boolean;
  shortcut: string;
  onToggleTheme: M;
  onToggleSidebar: M;
  /** A plain click on a nav link: route in place. */
  onNavigate: (href: string) => M;
  children: C;
};

/** The design-system app shell around the studio's page-like routes: board list, object gallery, evals. */
export const RouterShell = <M, A extends View.Children<M>, C extends View.Children<M>>(
  h: Html.H<M>,
  props: RouterShellProps<M, A, C>,
) =>
  AppShell(h, {
    appName: APP_NAME,
    sections: resolveNav(navSections(props.showDevPages), props.path),
    title: [props.title],
    lane: props.lane,
    collapsed: props.collapsed,
    shortcut: props.shortcut,
    onToggleSidebar: props.onToggleSidebar,
    onNavigate: props.onNavigate,
    // One key for the theme toggle in every page's topbar actions, so its
    // element stays across pages: a focused toggle keeps focus when a click
    // that does not move focus (Safari) changes the page.
    actions: [...props.actions, ThemeToggle(h, { theme: props.theme, onToggle: props.onToggleTheme }).key("theme-toggle")],
    children: props.children,
  });
