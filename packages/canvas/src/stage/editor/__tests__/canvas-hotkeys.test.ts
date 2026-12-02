import { describe, expect, it } from "bun:test";
import type { CanvasSelection, CanvasTool } from "../../../state/actions";
import {
  resolveCanvasHotkey,
  type CanvasHotkey,
  type CanvasHotkeyContext,
  type CanvasHotkeyKey,
} from "../canvas-hotkeys";

// The key table of the editor (the React hook `useCanvasHotkeys`), as a pure
// function: each test reads what one keydown means and whether the browser
// default is cancelled. The window listener itself, with the typing guard on
// the key's target, is the keyboard mount (hotkey-input.browser.test.ts).

type KeyInit = { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean };

function keyOf(init: KeyInit): CanvasHotkeyKey {
  return {
    key: init.key,
    meta: init.metaKey ?? false,
    ctrl: init.ctrlKey ?? false,
    alt: init.altKey ?? false,
    shift: init.shiftKey ?? false,
  };
}

function setup(
  overrides: {
    selection?: CanvasSelection;
    typing?: boolean;
    contextMenuOpen?: boolean;
    gestureActive?: boolean;
    placementActive?: boolean;
    cameraOnly?: boolean;
    tool?: CanvasTool;
  } = {},
) {
  const context: CanvasHotkeyContext = {
    typing: overrides.typing ?? false,
    cameraOnly: overrides.cameraOnly ?? false,
    tool: overrides.tool ?? "select",
    selection: overrides.selection ?? { kind: "objects", objectIds: ["a"] },
    gestureActive: overrides.gestureActive ?? false,
    contextMenuOpen: overrides.contextMenuOpen ?? false,
    placementActive: overrides.placementActive ?? false,
  };
  const press = (init: KeyInit): CanvasHotkey | null => resolveCanvasHotkey(keyOf(init), context);
  return { press };
}

/** The canvas action a key dispatches, or undefined when it dispatches none. */
function actionOf(hotkey: CanvasHotkey | null) {
  return hotkey?.intent.kind === "action" ? hotkey.intent.action : undefined;
}

/** The dock tool a key activates, or undefined. */
function dockToolOf(hotkey: CanvasHotkey | null) {
  return hotkey?.intent.kind === "dock-tool" ? hotkey.intent.tool : undefined;
}

describe("resolveCanvasHotkey", () => {
  it("dispatches canvas.duplicateSelection on cmd/ctrl-D and prevents default", () => {
    const { press } = setup();

    const hotkey = press({ key: "d", metaKey: true });

    expect(hotkey?.preventDefault).toBe(true);
    expect(actionOf(hotkey)).toEqual({ type: "canvas.duplicateSelection" });
    expect(dockToolOf(hotkey)).toBeUndefined();
  });

  it("also triggers duplicate with ctrlKey (non-mac modifier)", () => {
    const { press } = setup();

    const hotkey = press({ key: "d", ctrlKey: true });

    expect(actionOf(hotkey)).toEqual({ type: "canvas.duplicateSelection" });
    expect(dockToolOf(hotkey)).toBeUndefined();
  });

  it("nudges selection by 1 world unit with snap: false on a plain arrow key", () => {
    const { press } = setup();

    expect(actionOf(press({ key: "ArrowRight" }))).toEqual({
      type: "canvas.moveSelection",
      dx: 1,
      dy: 0,
      snap: false,
    });
  });

  it("nudges selection by the grid size (16) with snap: false on shift-arrow", () => {
    const { press } = setup();

    expect(actionOf(press({ key: "ArrowUp", shiftKey: true }))).toEqual({
      type: "canvas.moveSelection",
      dx: 0,
      dy: -16,
      snap: false,
    });
  });

  it("ignores all bindings while the user types (an input has focus, or an inline editor is open)", () => {
    const { press } = setup({ typing: true, tool: "annotation" });

    for (const init of [
      { key: "e" },
      { key: "Delete" },
      { key: "a" },
      { key: "s" },
      { key: "d" },
      { key: "f" },
      { key: "g" },
      { key: "a", metaKey: true },
      { key: "Escape" },
      { key: "0", metaKey: true },
    ]) {
      // null: nothing is dispatched and the browser default is left alone.
      expect(press(init)).toBeNull();
    }
  });

  it("dispatches canvas.deleteSelection for a selected connection on Delete", () => {
    const { press } = setup({ selection: { kind: "connection", connectionId: "connection-a" } });

    expect(actionOf(press({ key: "Delete" }))).toEqual({ type: "canvas.deleteSelection" });
  });

  it("dispatches canvas.deleteSelection on Backspace as well", () => {
    const { press } = setup();

    expect(actionOf(press({ key: "Backspace" }))).toEqual({ type: "canvas.deleteSelection" });
  });

  it("dispatches canvas.removeAnnotation for a selected annotation on Delete or Backspace", () => {
    const { press } = setup({ selection: { kind: "annotation", annotationId: "annotation-a" } });

    expect([press({ key: "Delete" }), press({ key: "Backspace" })].map(actionOf)).toEqual([
      { type: "canvas.removeAnnotation", annotationId: "annotation-a" },
      { type: "canvas.removeAnnotation", annotationId: "annotation-a" },
    ]);
  });

  it("maps positional home-row keys to the dock tools, with no direct dispatch", () => {
    const { press } = setup();

    const hotkeys = ["a", "s", "d", "f", "g"].map((key) => press({ key }));

    expect(hotkeys.map(dockToolOf)).toEqual(["section", "shapes", "select", "hand", "connector"]);
    expect(hotkeys.map(actionOf)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(hotkeys.every((hotkey) => hotkey?.preventDefault === true)).toBe(true);
  });

  it("maps cmd/ctrl-A to the sticky dock tool and prevents browser select-all", () => {
    const { press } = setup();

    const meta = press({ key: "a", metaKey: true });
    const ctrl = press({ key: "a", ctrlKey: true });

    expect(meta?.preventDefault).toBe(true);
    expect(ctrl?.preventDefault).toBe(true);
    expect([meta, ctrl].map(dockToolOf)).toEqual(["sticky", "sticky"]);
  });

  it("maps C/P to shape tools and leaves retired O/B shortcuts unbound", () => {
    const { press } = setup();

    expect(["c", "p", "o", "b"].map((key) => actionOf(press({ key })))).toEqual([
      { type: "canvas.setTool", tool: "rectangle" },
      { type: "canvas.setTool", tool: "process" },
      undefined,
      undefined,
    ]);
    expect(press({ key: "o" })).toBeNull();
    expect(press({ key: "b" })).toBeNull();
  });

  it("toggles annotation mode with plain E", () => {
    const entering = setup({ tool: "select" }).press({ key: "e" });

    expect(entering?.preventDefault).toBe(true);
    expect(actionOf(entering)).toEqual({ type: "canvas.setTool", tool: "annotation" });

    const exiting = setup({ tool: "annotation" }).press({ key: "e" });

    expect(actionOf(exiting)).toEqual({ type: "canvas.setTool", tool: "select" });
  });

  it("does not treat modified letters as plain dock or shape-tool hotkeys", () => {
    const { press } = setup();

    for (const init of [
      { key: "a", altKey: true },
      { key: "f", ctrlKey: true },
      { key: "c", altKey: true },
      { key: "p", shiftKey: true },
      { key: "e", shiftKey: true },
    ]) {
      expect(press(init)).toBeNull();
    }
  });

  it("does not fire retired tool bindings", () => {
    const { press } = setup();

    for (const init of [{ key: "v" }, { key: "h" }, { key: "S", shiftKey: true }, { key: "u" }, { key: "m" }]) {
      expect(press(init)).toBeNull();
    }
  });

  it("retires the old S-sticky and D-decision meanings", () => {
    const { press } = setup();

    const hotkeys = [press({ key: "s" }), press({ key: "d" })];

    expect(hotkeys.map(dockToolOf)).toEqual(["shapes", "select"]);
    expect(hotkeys.map(actionOf)).toEqual([undefined, undefined]);
  });

  it("cancels the active interaction machine gesture on Escape instead of clearing selection", () => {
    const { press } = setup({ gestureActive: true });

    const hotkey = press({ key: "Escape" });

    expect(hotkey).toEqual({ intent: { kind: "cancel-interaction" }, preventDefault: true });
  });

  it("closes an open context menu on Escape when idle and no gesture is active", () => {
    const { press } = setup({ contextMenuOpen: true });

    const hotkey = press({ key: "Escape" });

    expect(hotkey).toEqual({ intent: { kind: "close-context-menu" }, preventDefault: true });
  });

  it("clears selection on Escape when idle and no context menu is open, and leaves the default alone", () => {
    const { press } = setup();

    const hotkey = press({ key: "Escape" });

    expect(actionOf(hotkey)).toEqual({ type: "canvas.select", selection: { kind: "none" } });
    // A host that closes a rail on an Escape nobody cancelled still does.
    expect(hotkey?.preventDefault).toBe(false);
  });

  it("exits annotation mode on Escape instead of clearing selection", () => {
    const { press } = setup({ tool: "annotation" });

    const hotkey = press({ key: "Escape" });

    expect(actionOf(hotkey)).toEqual({ type: "canvas.setTool", tool: "select" });
    expect(hotkey?.preventDefault).toBe(true);
  });

  it("leaves the placement mode on Escape before clearing the selection", () => {
    const { press } = setup({ placementActive: true });

    expect(press({ key: "Escape" })).toEqual({ intent: { kind: "exit-placement" }, preventDefault: true });
  });

  it("dispatches canvas.undo / canvas.redo on cmd-Z / shift-cmd-Z", () => {
    const { press } = setup();

    expect(actionOf(press({ key: "z", metaKey: true }))).toEqual({ type: "canvas.undo" });
    expect(actionOf(press({ key: "z", metaKey: true, shiftKey: true }))).toEqual({ type: "canvas.redo" });
  });

  it("copies and pastes through the in-memory clipboard on cmd-C / cmd-V", () => {
    const { press } = setup();

    expect(press({ key: "c", metaKey: true })).toEqual({ intent: { kind: "copy" }, preventDefault: true });
    expect(press({ key: "v", metaKey: true })).toEqual({ intent: { kind: "paste" }, preventDefault: true });
  });

  it("moves the viewport on cmd-0 / cmd-= / cmd-minus", () => {
    const { press } = setup();

    expect(press({ key: "0", metaKey: true })?.intent).toEqual({ kind: "viewport", control: "fit" });
    expect(press({ key: "=", metaKey: true })?.intent).toEqual({ kind: "viewport", control: "zoomIn" });
    expect(press({ key: "-", metaKey: true })?.intent).toEqual({ kind: "viewport", control: "zoomOut" });
  });

  it("keeps viewport shortcuts live but blocks editing shortcuts in camera-only mode", () => {
    const { press } = setup({ cameraOnly: true });

    for (const init of [
      { key: "Delete" },
      { key: "ArrowRight" },
      { key: "z", metaKey: true },
      { key: "d", metaKey: true },
      { key: "f" },
      { key: "c" },
      { key: "e" },
      // Escape with nothing to cancel or close does nothing while the camera is locked.
      { key: "Escape" },
    ]) {
      expect(press(init)).toBeNull();
    }
    expect(press({ key: "0", metaKey: true })?.intent).toEqual({ kind: "viewport", control: "fit" });
    expect(press({ key: "=", metaKey: true })?.intent).toEqual({ kind: "viewport", control: "zoomIn" });
    expect(press({ key: "-", metaKey: true })?.intent).toEqual({ kind: "viewport", control: "zoomOut" });
  });

  it("does not bind space (the stage input mount owns space-drag panning)", () => {
    const { press } = setup();

    expect(press({ key: " " })).toBeNull();
  });
});
