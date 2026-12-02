import { afterEach, expect, test } from "bun:test";

import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../../state/schema";
import { mountStage, unmountViews } from "./canvas-stage-test-utils";

afterEach(unmountViews);

/**
 * A board whose first object counts how often its text is read: an object
 * view reads it every time the object layer is drawn.
 */
function countedBoard() {
  let reads = 0;
  const counted = { id: "a", type: "process", geometry: { x: 40, y: 40, width: 160, height: 80 } } as InteractiveCanvasObject;
  Object.defineProperty(counted, "text", {
    enumerable: true,
    get: () => {
      reads += 1;
      return "A";
    },
  });
  const board: InteractiveCanvasDocument = {
    schemaVersion: 1,
    id: "layers",
    mode: "diagram",
    objects: [
      counted,
      { id: "b", type: "process", text: "B", geometry: { x: 320, y: 40, width: 160, height: 80 } },
      { id: "s", type: "section", text: "S", geometry: { x: 0, y: 0, width: 600, height: 300 } },
    ],
    connections: [{ id: "wire", from: { objectId: "a" }, to: { objectId: "b" } }],
  };
  return { board, reads: () => reads };
}

// The stage's frame budget rests on this: a pan or a zoom moves the world
// with one transform and draws no object again. React drew every object on
// every viewport change.
test("a pan and a zoom draw the objects once; a selection draws them again", async () => {
  const { board, reads } = countedBoard();
  const args = { document: board, viewport: { x: 0, y: 0, zoom: 1 }, feedback: "none" } as const;
  const stage = await mountStage(args);
  const world = stage.container.querySelector<HTMLElement>(".interactive-canvas-world-layer")!;
  expect(reads()).toBeGreaterThan(0);
  // New props are compared with the old ones by structure, which reads every
  // field once per object (the hash is kept). This render takes that read.
  await stage.rerender({ ...args });
  const drawn = reads();

  await stage.rerender({ ...args, viewport: { x: 120, y: -40, zoom: 1 } });
  expect(world.style.transform).toBe("translate(-120px, 40px) scale(1)");
  expect(reads()).toBe(drawn);

  await stage.rerender({ ...args, viewport: { x: 120, y: -40, zoom: 0.25 } });
  expect(world.style.transform).toBe("translate(-30px, 10px) scale(0.25)");
  expect(reads()).toBe(drawn);
  // The title chip counter-scales when zoomed out: its layer followed the zoom.
  const chip = stage.container.querySelector<HTMLElement>("[data-canvas-section-title-chip='s']")!;
  expect(chip.style.transform).toContain("scale(");

  await stage.rerender({ ...args, viewport: { x: 120, y: -40, zoom: 0.25 }, selectedObjectIds: ["a"] });
  expect(reads()).toBeGreaterThan(drawn);
  expect(stage.container.querySelector("[data-canvas-object-id='a']")?.getAttribute("data-selected")).toBe("true");
});

// A drag changes the document on every frame, and the drop changes it once
// more. The reducer keeps the identity of every object a change leaves alone,
// and from the second change on the object layer draws only the others again.
// (Any render with no object change, such as a pan, forgets the objects it
// did not ask for, so the first change after one draws them all.)
test("a run of document changes draws again only the objects each one changes", async () => {
  const { board, reads } = countedBoard();
  // No connectors: routing one reads the text of both of its ends.
  const still: InteractiveCanvasDocument = { ...board, connections: [] };
  const moved = (x: number): InteractiveCanvasDocument => ({
    ...still,
    objects: still.objects.map((object) =>
      object.id === "b" ? { ...object, geometry: { ...object.geometry, x } } : object,
    ),
  });
  const args = { viewport: { x: 0, y: 0, zoom: 1 }, feedback: "none" } as const;
  const stage = await mountStage({ ...args, document: still });
  const b = () => stage.container.querySelector<HTMLElement>("[data-canvas-object-id='b']")!;

  await stage.rerender({ ...args, document: moved(340) });
  expect(b().style.left).toBe("340px");
  const drawn = reads();

  await stage.rerender({ ...args, document: moved(360) });
  expect(b().style.left).toBe("360px");
  expect(reads()).toBe(drawn);

  // What an object is drawn with is part of it: the drop target is drawn again, and marked.
  await stage.rerender({ ...args, document: moved(380), interactionOverlay: { dropTargetId: "a" } });
  expect(b().style.left).toBe("380px");
  expect(reads()).toBeGreaterThan(drawn);
  expect(stage.container.querySelector("[data-canvas-object-id='a']")?.getAttribute("data-drop-target")).toBe("true");
});
