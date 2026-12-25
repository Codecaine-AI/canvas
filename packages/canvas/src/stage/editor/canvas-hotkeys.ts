/**
 * The keyboard shortcut table of the canvas editor (4.1.2), as a pure
 * function: `resolveCanvasHotkey(key, context)` says what one keydown means
 * for the editor's current state, and whether the browser default must be
 * cancelled. The editor's `update` applies the intent; nothing here touches
 * the DOM, the clipboard or the reducer.
 *
 * Binding map (the single source of truth — keep this list in sync with any
 * UI hint text, e.g. toolbar button titles):
 *
 *   A              section dock tool
 *   S              Shapes panel (same path as the Shapes dock button)
 *   D              select dock tool
 *   F              hand dock tool
 *   G              connector dock tool (arms dedicated Connector Mode)
 *   C              rectangle tool
 *   P              process tool
 *   E              toggle annotation tool / select tool
 *   Delete/Backspace   canvas.deleteSelection (objects AND selected connections),
 *                    or canvas.removeAnnotation for a selected annotation
 *   Cmd/Ctrl-A     sticky dock tool (cancels the browser's select-all)
 *   Cmd/Ctrl-D     canvas.duplicateSelection (cancels the browser's bookmark)
 *   Cmd/Ctrl-C     copy the selection to the in-memory clipboard
 *   Cmd/Ctrl-V     paste the in-memory clipboard via canvas.addObjects
 *   Arrow keys     canvas.moveSelection by 1 world unit (snap: false);
 *                  Shift+Arrow moves by CANVAS_GRID_SIZE (16) instead
 *   Cmd/Ctrl-Z     canvas.undo; during a drag or resize it takes the gesture
 *                  back and ends it
 *   Shift-Cmd/Ctrl-Z   canvas.redo
 *   Escape         cancel the active interaction gesture, else close an open
 *                  context menu, else exit annotation mode, else exit
 *                  shape-placement mode (disarm the creation tool / close the
 *                  Shapes panel), else clear the selection
 *   Cmd/Ctrl-0     fit the viewport
 *   Cmd/Ctrl-=     zoom in
 *   Cmd/Ctrl--     zoom out
 *
 * Every binding is off while the user types (`context.typing`): the key's
 * target is an input, a textarea, a select or a contentEditable element, or an
 * inline text or label editor is open. A key pressed inside a host's side
 * panel never reaches this table (./hotkey-input.ts). Space is NOT bound here:
 * the stage input mount owns space-drag panning.
 */
import type { CanvasAction, CanvasSelection, CanvasTool } from "../../state/actions";
import { CANVAS_GRID_SIZE } from "../../state/geometry";
import type { ToolId } from "./components/CanvasDock";

/** The fields of a keydown the table reads (the Effect UI key payload has them). */
export type CanvasHotkeyKey = {
  readonly key: string;
  readonly shift: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
};

/** The editor state a key is read against. */
export type CanvasHotkeyContext = {
  /** The user is typing: every binding is off. */
  readonly typing: boolean;
  /** Read-only camera lock: keeps Escape and the viewport shortcuts, drops the editing shortcuts. */
  readonly cameraOnly: boolean;
  /** The active editor tool. */
  readonly tool: CanvasTool;
  readonly selection: CanvasSelection;
  /** The interaction machine is in a gesture (not idle): Escape cancels it. */
  readonly gestureActive: boolean;
  /** A context menu is open: Escape closes it when no gesture is active. */
  readonly contextMenuOpen: boolean;
  /**
   * Escape would leave the Shapes-panel placement mode (a creation tool or the
   * connector tool is armed, or the Shapes panel is open). False lets Escape
   * fall through to clear-selection.
   */
  readonly placementActive: boolean;
};

type CanvasViewportControl = "fit" | "zoomIn" | "zoomOut";

/** What a key means. The editor's `update` applies it. */
export type CanvasHotkeyIntent =
  /** Cancel the active gesture (cancelInteraction) and restore its start geometry. */
  | { readonly kind: "cancel-interaction" }
  | { readonly kind: "close-context-menu" }
  /** Disarm the creation tool, or close the Shapes panel. */
  | { readonly kind: "exit-placement" }
  | { readonly kind: "action"; readonly action: CanvasAction }
  /** Activate a dock tool through the path a dock button click takes. */
  | { readonly kind: "dock-tool"; readonly tool: ToolId }
  | { readonly kind: "viewport"; readonly control: CanvasViewportControl }
  | { readonly kind: "copy" }
  | { readonly kind: "paste" };

export type CanvasHotkey = {
  readonly intent: CanvasHotkeyIntent;
  /** The browser default of the keydown must be cancelled. */
  readonly preventDefault: boolean;
};

type HotkeyDockTool = Extract<ToolId, "section" | "shapes" | "select" | "hand" | "connector">;

const DOCK_TOOL_KEY_MAP: Partial<Record<string, HotkeyDockTool>> = {
  a: "section",
  s: "shapes",
  d: "select",
  f: "hand",
  g: "connector",
};

const TOOL_KEY_MAP: Partial<Record<string, CanvasTool>> = {
  c: "rectangle",
  p: "process",
};

const prevented = (intent: CanvasHotkeyIntent): CanvasHotkey => ({ intent, preventDefault: true });
const action = (canvasAction: CanvasAction): CanvasHotkeyIntent => ({ kind: "action", action: canvasAction });

const escapeHotkey = (context: CanvasHotkeyContext): CanvasHotkey | null => {
  if (context.gestureActive) return prevented({ kind: "cancel-interaction" });
  if (context.contextMenuOpen) return prevented({ kind: "close-context-menu" });
  if (context.cameraOnly) return null;
  if (context.tool === "annotation") return prevented(action({ type: "canvas.setTool", tool: "select" }));
  // Shapes-panel placement mode: disarm the creation tool / close the panel
  // before falling through to clear-selection.
  if (context.placementActive) return prevented({ kind: "exit-placement" });
  // Clear-selection leaves the browser default alone, so a host's own Escape
  // handling (a rail that closes on an Escape nobody cancelled) still runs.
  return { intent: action({ type: "canvas.select", selection: { kind: "none" } }), preventDefault: false };
};

/**
 * What a keydown means for the editor, or null when the editor does not take
 * the key (the browser default and every other listener stay untouched).
 */
export function resolveCanvasHotkey(key: CanvasHotkeyKey, context: CanvasHotkeyContext): CanvasHotkey | null {
  if (context.typing) return null;

  const meta = key.meta || key.ctrl;

  // Escape: cancel active gesture, else close context menu, else clear selection.
  if (key.key === "Escape") return escapeHotkey(context);

  // Zoom controls remain live in read-only camera mode.
  if (meta && key.key === "0") return prevented({ kind: "viewport", control: "fit" });
  if (meta && (key.key === "=" || key.key === "+")) return prevented({ kind: "viewport", control: "zoomIn" });
  if (meta && (key.key === "-" || key.key === "_")) return prevented({ kind: "viewport", control: "zoomOut" });

  if (context.cameraOnly) return null;

  const lower = key.key.toLowerCase();

  // Undo / redo.
  if (meta && lower === "z") return prevented(action({ type: key.shift ? "canvas.redo" : "canvas.undo" }));

  // Sticky note. Bound to Cmd/Ctrl-A to preserve the positional dock row
  // while avoiding plain-A's section-tool role.
  if (meta && lower === "a") return prevented({ kind: "dock-tool", tool: "sticky" });

  // Duplicate.
  if (meta && lower === "d") return prevented(action({ type: "canvas.duplicateSelection" }));

  // Copy / paste through the in-memory clipboard.
  if (meta && lower === "c") return prevented({ kind: "copy" });
  if (meta && lower === "v") return prevented({ kind: "paste" });

  // Anything else with a modifier held falls through unhandled (avoid
  // hijacking browser/system shortcuts we don't own).
  if (meta) return null;

  // Delete / Backspace.
  if (key.key === "Delete" || key.key === "Backspace") {
    return prevented(
      action(
        context.selection.kind === "annotation"
          ? { type: "canvas.removeAnnotation", annotationId: context.selection.annotationId }
          : { type: "canvas.deleteSelection" },
      ),
    );
  }

  // Arrow nudge.
  if (key.key === "ArrowUp" || key.key === "ArrowDown" || key.key === "ArrowLeft" || key.key === "ArrowRight") {
    const step = key.shift ? CANVAS_GRID_SIZE : 1;
    const dx = key.key === "ArrowLeft" ? -step : key.key === "ArrowRight" ? step : 0;
    const dy = key.key === "ArrowUp" ? -step : key.key === "ArrowDown" ? step : 0;
    return prevented(action({ type: "canvas.moveSelection", dx, dy, snap: false }));
  }

  if (key.alt || key.shift) return null;

  if (lower === "e") {
    return prevented(
      action({ type: "canvas.setTool", tool: context.tool === "annotation" ? "select" : "annotation" }),
    );
  }

  // Dock hotkeys (single letter, no modifier).
  const dockTool = DOCK_TOOL_KEY_MAP[lower];
  if (dockTool) return prevented({ kind: "dock-tool", tool: dockTool });

  // Tool hotkeys (single letter, no modifier).
  const tool = TOOL_KEY_MAP[lower];
  if (tool) return prevented(action({ type: "canvas.setTool", tool }));

  return null;
}
