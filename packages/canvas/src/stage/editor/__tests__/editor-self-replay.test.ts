import { afterEach, describe, expect, it } from "bun:test";
import { MessageLog } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { fireEvent } from "@testing-library/dom";
import type { InteractiveCanvasDocument } from "../../../state/schema";
import { CanvasEditor } from "../CanvasEditor";
import { mountEditor, settle, stubStageSize, unmountEditors } from "./editor-mount";

// The DevTools self-replay: the dev build sends each MessageLog entry as a
// Wire frame, and Story.fromLog re-runs the logged messages through `update`.
// The editor's Model must be a pure function of that log, so a recorded
// press, drag and release replays to the Model the live editor reached.

let restoreStage: (() => void) | undefined;
afterEach(async () => {
  restoreStage?.();
  restoreStage = undefined;
  await unmountEditors();
});

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "self-replay-doc",
  mode: "diagram",
  objects: [{ id: "a", type: "process", text: "Alpha", geometry: { x: 96, y: 96, width: 160, height: 96 } }],
  connections: [],
};

describe("CanvasEditor self-replay", () => {
  it("replays a recorded PressedStage, DraggedStage and ReleasedStage from Wire frames to the live Model", async () => {
    restoreStage = stubStageSize(800, 600);
    const log = MessageLog.makeMemory();
    const { container } = await mountEditor({ document: board }, {}, log);
    const object = container.querySelector<HTMLElement>('button[data-canvas-object-id="a"]');
    if (!object) throw new Error("no object button for a");

    fireEvent.pointerDown(object, { button: 0, buttons: 1, pointerId: 1, clientX: 150, clientY: 140, ctrlKey: false });
    await settle();
    fireEvent.pointerMove(window, { button: 0, buttons: 1, pointerId: 1, clientX: 190, clientY: 170 });
    await settle();
    fireEvent.pointerUp(window, { button: 0, pointerId: 1, clientX: 190, clientY: 170 });
    await settle();

    // The frames as the DevTools layer sends them: encoded, then JSON.
    const encoder = MessageLog.makeEncoder();
    const frames = log.entries().map((entry) => JSON.parse(JSON.stringify(encoder.encode(entry))));
    const tags = frames.flatMap((frame) =>
      frame._tag === "Update" && frame.component === "CanvasEditor" ? [frame.message._tag] : [],
    );
    expect(tags).toContain("PressedStage");
    expect(tags).toContain("DraggedStage");

    const path = frames.find((frame) => frame.component === "CanvasEditor")?.path;
    const replay = Story.fromLog(CanvasEditor, frames, { path });
    expect(replay.divergence).toBeUndefined();
    expect(replay.replayed).toBeGreaterThan(0);
  });
});
