import { NARROW_VIEWPORT_QUERY } from "@/_components/AppShell/constants";
import { shortcutLabel } from "@/_components/AppShell/utils";
import { INSPECTOR_OPEN_STORAGE_KEY, readPanelOpen, STYLE_RAIL_OPEN_STORAGE_KEY } from "@/_lib/editor-panels";
import { readCachedSettings } from "./canvas-style-sync";
import { readLocation, readStorage, readTheme } from "./studio-browser";

/** localStorage key of the sidebar's explicit choice. */
export const SIDEBAR_STORAGE_KEY = "canvas-studio.sidebar";

/**
 * What App needs before the first paint, read from the page: the URL, the
 * stored preferences and cached style settings, the viewport and the
 * platform. The entry module passes it as App's props, so App's init stays
 * pure.
 */
export function readStartup() {
  return {
    initialLocation: readLocation(),
    // index.html set the theme before the first paint: the stored choice, else light.
    initialTheme: readTheme(),
    initialSidebarCollapsed: sidebarCollapsed(),
    initialShowStyle: readPanelOpen(readStorage(STYLE_RAIL_OPEN_STORAGE_KEY)),
    initialShowInspector: readPanelOpen(readStorage(INSPECTOR_OPEN_STORAGE_KEY)),
    initialStyleSettings: readCachedSettings(),
    shortcut: shortcutLabel(navigator.userAgent),
  };
}

/** The stored choice, else collapsed on a narrow viewport (800px or less). */
function sidebarCollapsed(): boolean {
  const stored = readStorage(SIDEBAR_STORAGE_KEY);
  if (stored === "collapsed" || stored === "expanded") return stored === "collapsed";
  return typeof window.matchMedia === "function" && window.matchMedia(NARROW_VIEWPORT_QUERY).matches;
}
