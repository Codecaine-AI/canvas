/// <reference types="bun" />

import { afterEach, expect, it } from "bun:test";
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas";
import { canvasThemePreset, normalizeCanvasStyleSettings } from "@codecaine-ai/canvas/style";
import { BrowserHost } from "@effect/ui/html";

import { mount, settle, unmountAll } from "@/test-support/mount";
import { EditorPage } from "../../index.ts";

afterEach(unmountAll);

const WIDTH = 800;
const HEIGHT = 600;

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "fixture-flow",
  title: "Flow",
  mode: "diagram",
  size: { width: WIDTH, height: HEIGHT },
  viewport: { x: 0, y: 0, zoom: 1 },
  objects: [{ id: "done", type: "process", text: "Done", geometry: { x: 340, y: 260, width: 120, height: 80 } }],
  connections: [],
  annotations: [],
};

/** happy-dom performs no layout: give the stage a size, so the editor places the selection toolbar. */
function stubStageSize(): () => void {
  const isStage = (element: HTMLElement) => element.dataset["canvasStage"] === "true";
  const proto = HTMLElement.prototype;
  const rect = proto.getBoundingClientRect;
  const width = Object.getOwnPropertyDescriptor(proto, "clientWidth");
  const height = Object.getOwnPropertyDescriptor(proto, "clientHeight");
  proto.getBoundingClientRect = function getBoundingClientRect() {
    if (!isStage(this)) return rect.call(this);
    return { x: 0, y: 0, left: 0, top: 0, width: WIDTH, height: HEIGHT, right: WIDTH, bottom: HEIGHT, toJSON: () => ({}) } as DOMRect;
  };
  Object.defineProperty(proto, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return isStage(this) ? WIDTH : (width?.get?.call(this) ?? 0);
    },
  });
  Object.defineProperty(proto, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return isStage(this) ? HEIGHT : (height?.get?.call(this) ?? 0);
    },
  });
  return () => {
    proto.getBoundingClientRect = rect;
    if (width) Object.defineProperty(proto, "clientWidth", width);
    if (height) Object.defineProperty(proto, "clientHeight", height);
  };
}

/** A press and release, then the click, as a mouse click sends them. */
async function click(target: Element, at: { clientX: number; clientY: number }): Promise<void> {
  const init = { bubbles: true, cancelable: true, button: 0, pointerId: 1, ...at };
  target.dispatchEvent(new PointerEvent("pointerdown", init));
  await settle(10);
  target.dispatchEvent(new PointerEvent("pointerup", init));
  target.dispatchEvent(new MouseEvent("click", init));
  await settle(10);
}

const selectionToolbar = (node: HTMLElement) => node.querySelector('[role="toolbar"][aria-label="shape selection toolbar"]');

it("pressing Keep mine on the disk-conflict notice clears the selection, as a press on the board does", async () => {
  const restore = stubStageSize();
  try {
    const { node } = await mount((root, onEmit) =>
      BrowserHost.mountEffect(
        EditorPage,
        {
          isLocalBoard: true,
          document: board,
          documentRevision: "0",
          activeDocument: null,
          settings: normalizeCanvasStyleSettings(null),
          style: canvasThemePreset("schematic-light"),
          overrides: {},
          showStyle: false,
          showInspector: false,
          diskConflict: true,
          projectSaveIssue: null,
          devPages: false,
        },
        root,
        { head: false, onEmit },
      )
    );
    const shape = node.querySelector('[data-canvas-object-layer] [data-canvas-object-id="done"]')!;
    // The board fills the stage at zoom 1, so the shape's center is the stage's.
    await click(shape, { clientX: 400, clientY: 300 });
    expect(selectionToolbar(node)).not.toBeNull();

    const keepMine = [...node.querySelectorAll("button")].find((button) => button.textContent === "Keep mine")!;
    await click(keepMine, { clientX: 400, clientY: 16 });
    expect(selectionToolbar(node)).toBeNull();
  } finally {
    restore();
  }
});
