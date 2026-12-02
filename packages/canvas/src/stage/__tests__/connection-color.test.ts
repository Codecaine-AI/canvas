import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen } from "@testing-library/dom";
import {
  createInteractiveCanvasState,
  reduceInteractiveCanvasState,
} from "../../state/actions";
import { mountEditor, settle, unmountEditors } from "../editor/__tests__/editor-mount";
import {
  validateInteractiveCanvasDocument,
  type InteractiveCanvasDocument,
} from "../../state/schema";

afterEach(unmountEditors);

/**
 * P1: connections carry `color?: CanvasColor` (a swatch id from the closed
 * 20-id roster) that round-trips through schema validation, is patchable via
 * canvas.updateConnection, and is wired to the shared color flyout.
 */

function makeDocument(color?: InteractiveCanvasDocument["connections"][number]["color"]): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "connection-color-doc",
    mode: "diagram",
    objects: [
      { id: "a", type: "process", text: "A", geometry: { x: 40, y: 40, width: 160, height: 96 } },
      { id: "b", type: "process", text: "B", geometry: { x: 440, y: 40, width: 160, height: 96 } },
    ],
    connections: [
      {
        id: "connection-a",
        from: { objectId: "a", anchor: "right" },
        to: { objectId: "b", anchor: "left" },
        style: "solid",
        arrow: "forward",
        ...(color ? { color } : {}),
      },
    ],
  };
}

describe("schema: connection color round-trip", () => {
  it("keeps a valid color pick through validation", () => {
    const result = validateInteractiveCanvasDocument(makeDocument("orange"));
    if (!result.ok) throw new Error("expected valid document");
    expect(result.document.connections[0]!.color).toBe("orange");
  });

  it("drops a non-roster color (e.g. a legacy raw hex) with a warning and leaves absent colors absent", () => {
    const raw = makeDocument() as unknown as Record<string, unknown>;
    (raw.connections as Array<Record<string, unknown>>)[0]!.color = "#EB7500";
    const result = validateInteractiveCanvasDocument(raw);
    if (!result.ok) throw new Error("expected valid document");
    expect(result.document.connections[0]!.color).toBeUndefined();
    expect((result.warnings ?? []).map((warning) => warning.message).join(" ")).toContain("#EB7500");

    const absent = validateInteractiveCanvasDocument(makeDocument());
    if (!absent.ok) throw new Error("expected valid document");
    expect(absent.document.connections[0]!.color).toBeUndefined();
  });
});

describe("actions: canvas.updateConnection color patch", () => {
  it("updates the connection's color and preserves everything else", () => {
    const state = createInteractiveCanvasState(makeDocument());
    const next = reduceInteractiveCanvasState(state, {
      type: "canvas.updateConnection",
      connectionId: "connection-a",
      patch: { color: "green" },
    });
    const connection = next.document.connections[0]!;
    expect(connection.color).toBe("green");
    expect(connection.from).toEqual({ objectId: "a", anchor: "right" });
    expect(connection.to).toEqual({ objectId: "b", anchor: "left" });
    expect(connection.style).toBe("solid");
  });
});

describe("editor: connector color flyout (selection toolbar)", () => {
  // The stage input mount reads the stage's layout size (clientWidth /
  // clientHeight) and its rect; the editor draws the selection toolbar once
  // the stage is measured.
  function stubStageRect() {
    const isStage = (element: HTMLElement) => element.dataset.canvasStage === "true";
    const originalWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return isStage(this) ? 1240 : (originalWidth?.get?.call(this) ?? 0);
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return isStage(this) ? 760 : (originalHeight?.get?.call(this) ?? 0);
      },
    });
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
      if (isStage(this as HTMLElement)) {
        return {
          x: 0,
          y: 0,
          left: 0,
          top: 0,
          width: 1240,
          height: 760,
          right: 1240,
          bottom: 760,
          toJSON: () => ({}),
        } as DOMRect;
      }
      return originalRect.call(this);
    };
    return () => {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      if (originalWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", originalWidth);
      if (originalHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", originalHeight);
    };
  }

  it("selecting a connector and picking a swatch patches {color} onto the connection", async () => {
    const restoreRect = stubStageRect();
    try {
      const { container, events } = await mountEditor({ document: makeDocument() });
      const changes = (): InteractiveCanvasDocument[] =>
        events.flatMap((event) => (event._tag === "DocumentChanged" ? [event.document] : []));

      // Select the connector by clicking its wide hit path (pointer-up goes to
      // window — the stage input mount's gesture-end listener lives there).
      const hitPath = container.querySelector('[data-canvas-connection-id="connection-a"]')!;
      expect(hitPath).toBeTruthy();
      fireEvent.pointerDown(hitPath, { pointerId: 1, button: 0, clientX: 320, clientY: 88 });
      await settle();
      fireEvent.pointerUp(window, { pointerId: 1, clientX: 320, clientY: 88 });
      await settle();

      // The connector selection toolbar appears; open the "Line color" flyout.
      const colorButton = await screen.findByRole("button", { name: "Line color" });
      fireEvent.click(colorButton);
      await settle();

      // The one shared 10-hue picker opens with identical swatch previews (D12).
      const picker = container.querySelector("[data-canvas-color-picker]")!;
      expect(picker).toBeTruthy();
      expect(picker.querySelectorAll("[data-canvas-color]").length).toBe(10);
      const orange = picker.querySelector('[data-canvas-color="orange"]')!;
      expect(orange).toBeTruthy();
      fireEvent.click(orange);
      await settle();

      expect(changes().at(-1)?.connections[0]?.color).toBe("orange");
    } finally {
      restoreRect();
    }
  });
});
