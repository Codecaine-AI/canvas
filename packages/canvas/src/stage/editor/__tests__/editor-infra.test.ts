import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import type { InteractiveCanvasDocument } from "../../../state/schema";
import { worldToScreen, type ViewportState } from "../../viewport";
import {
  keyDown,
  lastEditorState,
  mountEditor,
  pointerClick,
  settle,
  settleFrame,
  stubStageSize,
  unmountEditors,
} from "./editor-mount";

const STAGE_WIDTH = 800;
const STAGE_HEIGHT = 600;

function editorDocument(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "editor-infra-test",
    mode: "diagram",
    size: { width: STAGE_WIDTH, height: STAGE_HEIGHT },
    objects: [
      {
        id: "a",
        type: "process",
        text: "First",
        geometry: { x: 120, y: 140, width: 120, height: 80 },
      },
      {
        id: "b",
        type: "process",
        text: "Second",
        geometry: { x: 420, y: 320, width: 120, height: 80 },
      },
    ],
    connections: [],
  };
}

function objectCenter(document: InteractiveCanvasDocument, objectId: string, viewport: ViewportState) {
  const object = document.objects.find((item) => item.id === objectId);
  if (!object) throw new Error(`Missing object ${objectId}`);
  const point = worldToScreen(viewport, {
    x: object.geometry.x + object.geometry.width / 2,
    y: object.geometry.y + object.geometry.height / 2,
  });
  return { clientX: point.x, clientY: point.y };
}

describe("CanvasEditor infrastructure", () => {
  afterEach(unmountEditors);

  it("locks document interactions while preserving pan/zoom, then restores select editing", async () => {
    const restoreSize = stubStageSize(STAGE_WIDTH, STAGE_HEIGHT);
    try {
      const document = editorDocument();
      const { container, events, setProps } = await mountEditor({ document });
      const state = () => lastEditorState(events);

      const stage = container.querySelector("[data-canvas-stage]") as HTMLElement;
      const firstObject = () => container.querySelector('[data-canvas-object-layer] [data-canvas-object-id="a"]')!;
      const secondObject = () => container.querySelector('[data-canvas-object-layer] [data-canvas-object-id="b"]')!;

      await pointerClick(firstObject(), { ...objectCenter(document, "a", state().viewport), pointerId: 1 });
      expect(state().selection).toEqual({ kind: "objects", objectIds: ["a"] });
      expect(container.querySelector("[data-selection-toolbar]")).toBeTruthy();

      fireEvent.click(container.querySelector('[data-toolbar-action="color"]')!);
      await settle();
      expect(container.querySelector("[data-canvas-color]")).toBeTruthy();

      await setProps({ document, cameraOnly: true });

      expect(state().tool).toBe("hand");
      expect(container.querySelector("[data-selection-toolbar]")).toBeNull();
      await pointerClick(secondObject(), { ...objectCenter(document, "b", state().viewport), pointerId: 2 });
      await keyDown({ key: "Delete" });
      expect(state().selection).toEqual({ kind: "objects", objectIds: ["a"] });
      expect(container.querySelectorAll("[data-canvas-object-layer] [data-canvas-object-id]")).toHaveLength(2);

      const beforePan = state().viewport;
      fireEvent.pointerDown(stage, { button: 0, pointerId: 3, clientX: 400, clientY: 300 });
      fireEvent.pointerMove(stage, { pointerId: 3, clientX: 460, clientY: 340 });
      await settleFrame();
      fireEvent.pointerUp(stage, { button: 0, pointerId: 3, clientX: 460, clientY: 340 });
      await settleFrame();
      const afterPan = state().viewport;
      expect(afterPan.x).not.toBe(beforePan.x);
      expect(afterPan.y).not.toBe(beforePan.y);

      const beforeZoom = afterPan.zoom;
      await keyDown({ key: "=", metaKey: true });
      expect(state().viewport.zoom).toBeGreaterThan(beforeZoom);

      await setProps({ document, cameraOnly: false });

      expect(state().tool).toBe("select");
      expect(container.querySelector("[data-selection-toolbar]")).toBeTruthy();
      expect(container.querySelector("[data-canvas-color]")).toBeNull();
      await pointerClick(secondObject(), { ...objectCenter(document, "b", state().viewport), pointerId: 4 });
      expect(state().selection).toEqual({ kind: "objects", objectIds: ["b"] });
    } finally {
      restoreSize();
    }
  });

  it("appends caller overlays after the editor feedback in each stage slot", async () => {
    const { container } = await mountEditor(
      { document: editorDocument() },
      { worldOverlay: true, screenOverlay: "Screen extra" },
    );

    const worldExtra = container.querySelector('[data-testid="host-world-overlay"]')!;
    const screenExtra = container.querySelector('[data-testid="host-overlay"]')!;
    const worldLayer = worldExtra.closest("[data-canvas-world-overlay-layer]")!;
    const screenLayer = screenExtra.closest(".interactive-canvas-overlay")!;

    expect(worldLayer.lastElementChild).toBe(worldExtra);
    expect(screenLayer.lastElementChild).toBe(screenExtra);
  });

  it("reports tool-only changes through EditorStateChanged", async () => {
    const { container, events } = await mountEditor({ document: editorDocument() });

    expect(lastEditorState(events).tool).toBe("select");
    events.length = 0;
    fireEvent.click(container.querySelector('[data-dock-tool="hand"]')!);
    await settle();

    expect(events.filter((event) => event._tag === "EditorStateChanged")).toHaveLength(1);
    expect(lastEditorState(events).tool).toBe("hand");
  });
});
