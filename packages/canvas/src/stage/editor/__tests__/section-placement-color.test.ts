/**
 * Studio places a section with the same color chooser as place_section
 * (board/section-colors.ts): a section dropped into a gray section never
 * comes out gray, so the nest reads as a level, and never takes a sibling
 * section's color, so the groups read apart.
 */
import { afterEach, describe, expect, it } from "bun:test";
import type { InteractiveCanvasDocument } from "../../../state/schema";
import { worldToScreen } from "../../viewport";
import {
  changedDocuments,
  keyDown,
  lastEditorState,
  mountEditor,
  pointerClick,
  stubStageSize,
  unmountEditors,
} from "./editor-mount";

const STAGE_WIDTH = 1200;
const STAGE_HEIGHT = 900;

function boardDocument(extra: InteractiveCanvasDocument["objects"] = []): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "section-placement-color",
    mode: "diagram",
    objects: [
      { id: "page", type: "section", text: "Page", color: "white", parentId: null, geometry: { x: 0, y: 0, width: 1200, height: 900 } },
      { id: "pack", type: "section", text: "Pack", color: "gray", parentId: "page", geometry: { x: 40, y: 40, width: 1100, height: 800 } },
      ...extra,
    ],
    connections: [],
  };
}

describe("Studio section placement", () => {
  afterEach(unmountEditors);

  it("a section placed inside a gray section takes another color", async () => {
    const restoreSize = stubStageSize(STAGE_WIDTH, STAGE_HEIGHT);
    try {
      const { container, events } = await mountEditor({ document: boardDocument() });
      const stage = container.querySelector("[data-canvas-stage]") as HTMLElement;
      await keyDown({ key: "a" });
      expect(lastEditorState(events).tool).toBe("section");
      const point = worldToScreen(lastEditorState(events).viewport, { x: 500, y: 420 });
      await pointerClick(stage, { clientX: point.x, clientY: point.y });

      const placed = changedDocuments(events).at(-1)!.objects.find((object) => !["page", "pack"].includes(object.id));
      expect(placed).toMatchObject({ type: "section", parentId: "pack" });
      expect(placed!.color).not.toBe("gray");
    } finally {
      restoreSize();
    }
  });

  it("a section placed beside a blue sibling in a gray section takes neither color", async () => {
    const restoreSize = stubStageSize(STAGE_WIDTH, STAGE_HEIGHT);
    try {
      const rounds = { id: "rounds", type: "section", text: "Rounds", color: "blue", parentId: "pack", geometry: { x: 80, y: 120, width: 360, height: 240 } } as const;
      const { container, events } = await mountEditor({ document: boardDocument([rounds]) });
      const stage = container.querySelector("[data-canvas-stage]") as HTMLElement;
      await keyDown({ key: "a" });
      const point = worldToScreen(lastEditorState(events).viewport, { x: 700, y: 520 });
      await pointerClick(stage, { clientX: point.x, clientY: point.y });

      const placed = changedDocuments(events).at(-1)!.objects.find((object) => !["page", "pack", "rounds"].includes(object.id));
      expect(placed).toMatchObject({ type: "section", parentId: "pack" });
      expect(["gray", "blue"]).not.toContain(placed!.color);
    } finally {
      restoreSize();
    }
  });
});
