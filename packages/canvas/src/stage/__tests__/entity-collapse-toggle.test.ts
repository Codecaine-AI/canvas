/**
 * The collapse toggle on an entity card's head, in the two hosts that draw a
 * board: the editor stores the flip on the object, as one undoable edit that
 * reaches the host's save; the read-only viewer flips the card in its own
 * state and leaves the document it was given alone.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent } from "@testing-library/dom";

import type { InteractiveCanvasDocument } from "../../state/schema";
import {
  changedDocuments,
  keyDown,
  mountEditor,
  settle as settleEditor,
  unmountEditors,
} from "../editor/__tests__/editor-mount";
import { CanvasViewer, type CanvasViewerEvents } from "../viewer/CanvasViewer";
import { mountView, settle as settleView, unmountViews } from "./canvas-stage-test-utils";

afterEach(async () => {
  await unmountEditors();
  await unmountViews();
});

function board(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "entity-toggle",
    mode: "diagram",
    objects: [
      {
        id: "runs",
        type: "entity",
        text: "agent_runs",
        geometry: { x: 96, y: 96, width: 240, height: 100 },
        rows: [
          { id: "id", name: "id", type: "text", key: "PK" },
          { id: "parent", name: "parent_run_id", type: "text", key: "FK" },
        ],
      },
      { id: "note", type: "process", text: "Note", geometry: { x: 480, y: 96, width: 160, height: 96 } },
    ],
    connections: [{ id: "reads", from: { objectId: "note" }, to: { objectId: "runs", rowId: "id" } }],
  };
}

const toggleOf = (container: HTMLElement): Element => {
  const toggle = container.querySelector('[data-canvas-entity-toggle="runs"]');
  if (!toggle) throw new Error("the card draws no collapse toggle");
  return toggle;
};

/** Whether the stage draws the card as the collapsed pill. */
const drawsPill = (container: HTMLElement): boolean =>
  container.querySelector('[data-canvas-object-id="runs"]')?.getAttribute("data-canvas-entity-collapsed") === "true";

/** A primary press on the toggle, its release, and the click that ends `dx` px away. */
async function clickToggle(container: HTMLElement, settle: () => Promise<void>, dx = 0): Promise<void> {
  const toggle = toggleOf(container);
  fireEvent.pointerDown(toggle, { button: 0, pointerId: 1, clientX: 300, clientY: 110 });
  await settle();
  fireEvent.pointerUp(window, { button: 0, pointerId: 1, clientX: 300 + dx, clientY: 110 });
  await settle();
  fireEvent.click(toggleOf(container), { button: 0, clientX: 300 + dx, clientY: 110 });
  await settle();
}

describe("entity collapse toggle", () => {
  it("in the editor: stores collapsed on the card as one edit the host saves, and undo restores it", async () => {
    const { container, events } = await mountEditor({ document: board() });
    expect(drawsPill(container)).toBe(false);

    await clickToggle(container, settleEditor);

    const collapsed = changedDocuments(events).at(-1)!.objects.find((object) => object.id === "runs")!;
    expect(collapsed.collapsed).toBe(true);
    // The stored box is the pill's, at the card's own corner.
    expect(collapsed.geometry).toMatchObject({ x: 96, y: 96, height: 32 });
    expect(collapsed.rows).toHaveLength(2);
    expect(drawsPill(container)).toBe(true);

    await clickToggle(container, settleEditor);
    const expanded = changedDocuments(events).at(-1)!.objects.find((object) => object.id === "runs")!;
    expect(expanded.collapsed).toBeUndefined();
    expect(drawsPill(container)).toBe(false);

    await keyDown({ key: "z", metaKey: true });
    expect(changedDocuments(events).at(-1)!.objects.find((object) => object.id === "runs")!.collapsed).toBe(true);
  });

  it("in the editor: a drag that started on the toggle, and a camera-only editor, leave the card as it is", async () => {
    const dragged = await mountEditor({ document: board() });
    await clickToggle(dragged.container, settleEditor, 60);
    expect(drawsPill(dragged.container)).toBe(false);
    expect(changedDocuments(dragged.events).some((document) =>
      document.objects.some((object) => object.collapsed))).toBe(false);
    await unmountEditors();

    const locked = await mountEditor({ document: board(), cameraOnly: true });
    await clickToggle(locked.container, settleEditor);
    expect(drawsPill(locked.container)).toBe(false);
    expect(changedDocuments(locked.events)).toEqual([]);
  });

  it("in the read-only viewer: flips the card in view state only, with no event and no change to the document", async () => {
    const document = board();
    const given = structuredClone(document);
    const events: CanvasViewerEvents[] = [];
    const view = await mountView(
      CanvasViewer,
      { document, interactive: true, bare: true, selectable: true },
      { onEmit: (event) => void events.push(event) },
    );
    expect(drawsPill(view.container)).toBe(false);

    await clickToggle(view.container, settleView);

    expect(drawsPill(view.container)).toBe(true);
    // Not a selection, not a change: the host hears nothing and its document is as given.
    expect(events).toEqual([]);
    expect(document).toEqual(given);

    await clickToggle(view.container, settleView);
    expect(drawsPill(view.container)).toBe(false);

    // The flips belong to the document they were made on.
    await clickToggle(view.container, settleView);
    expect(drawsPill(view.container)).toBe(true);
    await view.setProps({ document: { ...document, id: "another-board" }, interactive: true, bare: true });
    expect(drawsPill(view.container)).toBe(false);
  });

  it("in the read-only viewer: a card the document stores collapsed opens, and the document still says collapsed", async () => {
    const document = board();
    document.objects[0] = { ...document.objects[0]!, collapsed: true };
    const view = await mountView(CanvasViewer, { document, bare: true });
    expect(drawsPill(view.container)).toBe(true);

    await clickToggle(view.container, settleView);

    expect(drawsPill(view.container)).toBe(false);
    expect(document.objects[0]!.collapsed).toBe(true);
  });
});
