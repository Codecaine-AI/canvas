import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen } from "@testing-library/dom";
import type { InteractiveCanvasDocument } from "../../../state/schema";
import { mountEditor, settle, unmountEditors } from "./editor-mount";

// The editor mounted for real in the happy-dom document, with its chrome
// children and both mounts running: DOM pointer events reach the stage input
// mount and window keys reach the keyboard mount.

afterEach(unmountEditors);

function board(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "editor-mount-doc",
    mode: "diagram",
    objects: [
      { id: "a", type: "process", text: "Alpha", geometry: { x: 96, y: 96, width: 160, height: 96 } },
      { id: "b", type: "process", text: "Beta", geometry: { x: 480, y: 96, width: 160, height: 96 } },
    ],
    connections: [],
  };
}

function objectButton(container: HTMLElement, id: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(`button[data-canvas-object-id="${id}"]`);
  if (!element) throw new Error(`no object button for ${id}`);
  return element;
}

async function click(target: Element, clientX: number, clientY: number): Promise<void> {
  fireEvent.pointerDown(target, { button: 0, pointerId: 1, clientX, clientY });
  await settle();
  fireEvent.pointerUp(window, { button: 0, pointerId: 1, clientX, clientY });
  await settle();
}

describe("CanvasEditor mounted in a host", () => {
  it("draws the stage, the chrome and the host's overlay, and reports the editor state on mount", async () => {
    const { container, events } = await mountEditor(
      { document: board(), editableTitle: true, hasTopBarActions: true },
      { screenOverlay: "Host overlay", topBarActions: "Share" },
    );

    expect(container.querySelector('[data-canvas-stage="true"]')).not.toBeNull();
    expect(screen.getByRole("toolbar", { name: "FigJam tools" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Zoom controls" })).toBeTruthy();
    // The board has no title, so the top bar shows its id.
    expect(screen.getByRole("button", { name: "editor-mount-doc" })).toBeTruthy();
    // The host's overlay sits in the stage's screen overlay, after the editor's own feedback.
    expect(container.querySelector(".interactive-canvas-overlay")?.lastElementChild).toBe(screen.getByTestId("host-overlay"));
    expect(screen.getByTestId("host-overlay").textContent).toBe("Host overlay");
    // The actions card holds the host's topBarActions content.
    expect(screen.getByRole("button", { name: "Share" }).parentElement?.className).toContain(
      "pointer-events-auto flex items-center gap-1",
    );
    expect(events.map((event) => event._tag)).toEqual(["EditorStateChanged"]);
  });

  it("draws no actions card when the host fills no topBarActions slot", async () => {
    await mountEditor({ document: board() });

    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    // The title card is the top bar's only card.
    expect(document.querySelectorAll(".pointer-events-none.absolute.inset-x-0.top-0 > div")).toHaveLength(1);
  });

  it("selects on a press, deletes on Delete, and undoes on cmd-Z", async () => {
    const { container, events } = await mountEditor({ document: board() });

    await click(objectButton(container, "a"), 150, 140);
    expect(objectButton(container, "a").getAttribute("data-selected")).toBe("true");
    expect(events.at(-1)).toMatchObject({
      _tag: "EditorStateChanged",
      selection: { kind: "objects", objectIds: ["a"] },
    });

    fireEvent.keyDown(window, { key: "Delete" });
    await settle();
    expect(container.querySelector('button[data-canvas-object-id="a"]')).toBeNull();
    const deleted = events.filter((event) => event._tag === "DocumentChanged").at(-1);
    expect(deleted?._tag === "DocumentChanged" ? deleted.document.objects.map((object) => object.id) : null).toEqual(["b"]);

    fireEvent.keyDown(window, { key: "z", metaKey: true });
    await settle();
    expect(container.querySelector('button[data-canvas-object-id="a"]')).not.toBeNull();
  });

  it("keeps hotkeys away from a focused form control", async () => {
    const { container } = await mountEditor({ document: board() });
    await click(objectButton(container, "a"), 150, 140);
    const slider = document.createElement("input");
    slider.type = "range";
    document.body.append(slider);
    slider.focus();

    const notCancelled = fireEvent.keyDown(slider, { key: "Delete" });
    await settle();

    expect(notCancelled).toBe(true);
    expect(container.querySelector('button[data-canvas-object-id="a"]')).not.toBeNull();
  });

  it("opens the Shapes panel on S, and Escape closes it", async () => {
    const { container } = await mountEditor({ document: board() });

    fireEvent.keyDown(window, { key: "s" });
    await settle();
    expect(container.querySelector("[data-shapes-panel]")).not.toBeNull();

    fireEvent.keyDown(window, { key: "Escape" });
    await settle();
    expect(container.querySelector("[data-shapes-panel]")?.getAttribute("data-state")).toBe("closing");
  });

  it("locks editing while cameraOnly, and unlocks when the host lifts it", async () => {
    const { container, setProps } = await mountEditor({ document: board(), cameraOnly: true });
    const stage = container.querySelector('[data-canvas-stage="true"]');
    expect(stage?.getAttribute("data-canvas-hand-tool")).toBe("true");

    fireEvent.keyDown(window, { key: "s" });
    await settle();
    expect(container.querySelector("[data-shapes-panel]")).toBeNull();

    await setProps({ document: board(), cameraOnly: false });
    expect(stage?.getAttribute("data-canvas-select-tool")).toBe("true");
  });
});
