/**
 * The editor's right-hand panels. The Style rail and the Inspector share the
 * editor's right-hand slot: opening one closes the other. Both remember
 * whether they were open.
 */
export const STYLE_RAIL_OPEN_STORAGE_KEY = "canvas-studio-style-rail-open";
export const INSPECTOR_OPEN_STORAGE_KEY = "canvas-studio-inspector-open";

export type EditorPanels = { readonly showStyle: boolean; readonly showInspector: boolean };

/** A stored open state: "1" is open. */
export const readPanelOpen = (stored: string | null): boolean => stored === "1";

export const storedPanelOpen = (open: boolean): string => (open ? "1" : "0");

export const toggleStyle = ({ showStyle, showInspector }: EditorPanels): EditorPanels => {
  const next = !showStyle;
  return { showStyle: next, showInspector: next ? false : showInspector };
};

export const toggleInspector = ({ showStyle, showInspector }: EditorPanels): EditorPanels => {
  const next = !showInspector;
  return { showStyle: next ? false : showStyle, showInspector: next };
};
