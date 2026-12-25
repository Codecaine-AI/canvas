import { afterEach, describe, expect, it } from "bun:test";
import { useHarfBuzz } from "@codecaine-ai/text-measure/headless";
import { setBackend, type MeasureBackend } from "../../../../text-measure/src/backend";
import { tableBackend } from "../../../../text-measure/src/table-backend";

import { mountView, settle, unmountViews } from "../../stage/__tests__/canvas-stage-test-utils";
import { mountEditor, unmountEditors } from "../../stage/editor/__tests__/editor-mount";
import { CanvasViewer } from "../../stage/viewer/CanvasViewer";
import type { InteractiveCanvasDocument } from "../../state/schema";

/**
 * Measured layout (caption bands, chips, routes) depends on the text-measure
 * backend, which a browser host switches once its bundled fonts load. The
 * viewer follows the switches (stage/text-measure-backend.ts) and hands the
 * count to the stage as `measureEpoch`, so every layer measures again. (The
 * React style provider handed out a fresh style object for the same reason.)
 */
const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "text-measure-relayout",
  mode: "diagram",
  size: { width: 900, height: 500 },
  objects: [
    {
      id: "section",
      type: "section",
      text: "A rather long section title to measure",
      geometry: { x: 0, y: 0, width: 880, height: 480 },
    },
    { id: "a", type: "process", text: "Start", geometry: { x: 80, y: 160, width: 160, height: 80 } },
    { id: "b", type: "process", text: "Finish", geometry: { x: 600, y: 160, width: 160, height: 80 } },
  ],
  connections: [{ id: "wire", from: { objectId: "a" }, to: { objectId: "b" }, label: "a measured label" }],
};

/**
 * A backend that measures every run twice as wide as the table does. The
 * bundled HarfBuzz and the table backend agree on these labels, so a switch
 * between them moves nothing to see; this one moves every measured chip.
 */
const wideBackend: MeasureBackend = {
  ...tableBackend,
  measureRun: (text, face, size, ligatures) => 2 * tableBackend.measureRun(text, face, size, ligatures),
};

const world = (container: HTMLElement) =>
  container.querySelector<HTMLElement>(".interactive-canvas-world-layer")!.innerHTML;

describe("re-layout on a text-measure backend switch", () => {
  afterEach(async () => {
    await unmountViews();
    await unmountEditors();
    await useHarfBuzz();
  });

  it("draws the board again with the new backend's measurements, as a fresh mount does", async () => {
    await useHarfBuzz();
    const viewer = await mountView(CanvasViewer, { document: board, canvasStyle: { theme: "figjam" } });
    const before = world(viewer.container);

    // No switch, no new measurements.
    await settle();
    expect(world(viewer.container)).toBe(before);

    setBackend(wideBackend);
    await settle();
    const after = world(viewer.container);
    expect(after).not.toBe(before);

    const fresh = await mountView(CanvasViewer, { document: board, canvasStyle: { theme: "figjam" } });
    expect(after).toBe(world(fresh.container));
  });

  it.each([
    { name: "viewer", mount: () => mountView(CanvasViewer, { document: board, canvasStyle: { theme: "figjam" } }) },
    { name: "editor", mount: () => mountEditor({ document: board, canvasStyle: { theme: "figjam" } }) },
  ])("the $name follows a switch made right after its first draw", async ({ mount }) => {
    await useHarfBuzz();
    let drawnBefore = "";
    const observer = new MutationObserver(() => {
      const layer = document.querySelector<HTMLElement>(".interactive-canvas-world-layer");
      if (!layer || drawnBefore) return;
      drawnBefore = layer.innerHTML;
      setBackend(wideBackend);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const early = await mount();
    await settle();
    observer.disconnect();
    expect(drawnBefore).not.toBe("");

    const fresh = await mount();
    expect(world(early.container)).not.toBe(drawnBefore);
    expect(world(early.container)).toBe(world(fresh.container));
  });

  it("the editor draws the board again too, as a fresh editor does", async () => {
    await useHarfBuzz();
    const editor = await mountEditor({ document: board, canvasStyle: { theme: "figjam" } });
    const before = world(editor.container);

    setBackend(wideBackend);
    await settle();
    const after = world(editor.container);
    expect(after).not.toBe(before);

    const fresh = await mountEditor({ document: board, canvasStyle: { theme: "figjam" } });
    expect(after).toBe(world(fresh.container));
  });
});
