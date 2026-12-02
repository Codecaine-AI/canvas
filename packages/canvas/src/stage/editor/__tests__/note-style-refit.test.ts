/**
 * A sticky text style change refits the board's card notes in one undo step
 * (CanvasEditor, objects/sticky/note-fit.ts).
 */
import { afterEach, describe, expect, it } from "bun:test";
import type { InteractiveCanvasDocument } from "../../../state/schema";
import { noteNeededHeight } from "../../../objects/sticky/note-fit";
import { canvasThemePreset } from "../../../theme/canvas-style";
import { changedDocuments, keyDown, mountEditor, unmountEditors } from "./editor-mount";

afterEach(unmountEditors);

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "note-style-refit",
  mode: "diagram",
  objects: [
    {
      id: "note",
      type: "sticky",
      text: "one\ntwo\nthree",
      color: "yellow",
      geometry: { x: 80, y: 80, width: 240, height: 100 },
      style: { shape: "note" },
    },
  ],
  connections: [],
};

const SMALL = { theme: "schematic-light", stickyFontSizePx: 16, stickyLineHeightPx: 24 } as const;
const LARGE = { theme: "schematic-light", stickyFontSizePx: 32, stickyLineHeightPx: 48 } as const;

describe("CanvasEditor · sticky text style change", () => {
  it("refits every card note to the new text size, and one undo restores it", async () => {
    const { events, setProps } = await mountEditor({ document: board, canvasStyle: SMALL });
    // Opening the board does not refit it.
    expect(changedDocuments(events)).toEqual([]);

    await setProps({ document: board, canvasStyle: LARGE });
    const refit = changedDocuments(events).at(-1)!.objects[0]!;
    const needed = noteNeededHeight(refit, { ...canvasThemePreset("schematic-light"), ...LARGE })!;
    expect(needed).toBeGreaterThan(100);
    expect(refit.geometry).toEqual({ x: 80, y: 80, width: 240, height: needed });

    await keyDown({ key: "z", metaKey: true });
    expect(changedDocuments(events).at(-1)!.objects[0]!.geometry.height).toBe(100);
  });
});
