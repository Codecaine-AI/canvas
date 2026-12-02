/**
 * The plain in-place editors' keys: the slot textarea commits on Enter,
 * keeps Shift+Enter as a new line, cancels on Escape and commits on blur;
 * the section title input commits on Enter. Every editor root is chrome, so
 * the stage input mount leaves its presses alone.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen } from "@testing-library/dom";
import type { InteractiveCanvasObject } from "../../../../../state/schema";
import { resolveCanvasStyle } from "../../../../../theme/canvas-style-context";
import { mountOverlay, settle, unmountOverlays } from "./overlay-host";

afterEach(async () => {
  await unmountOverlays();
});

const style = resolveCanvasStyle();

const PROCESS: InteractiveCanvasObject = {
  id: "p1",
  type: "process",
  text: "Step",
  geometry: { x: 100, y: 200, width: 220, height: 140 },
  style: { shape: "rounded-rect" },
};

const SECTION: InteractiveCanvasObject = {
  id: "se1",
  type: "section",
  text: "Area",
  color: "gray",
  geometry: { x: 40, y: 40, width: 480, height: 360 },
  style: { shape: "section" },
};

/** A keydown on `element`; returns whether its default stayed allowed. */
function keyDown(element: HTMLElement, init: KeyboardEventInit & { key: string }): boolean {
  return element.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
}

describe("the plain in-place editors", () => {
  it("the slot textarea edits the draft, commits on Enter and blur, keeps Shift+Enter, and cancels on Escape", async () => {
    const view = await mountOverlay({ target: PROCESS, style });
    const textarea = screen.getByRole("textbox", { name: "Object text" }) as HTMLTextAreaElement;
    expect(textarea.closest("[data-canvas-chrome='true']")).not.toBeNull();
    expect(textarea.value).toBe("Step");

    fireEvent.input(textarea, { target: { value: "Renamed" } });
    await settle();
    expect(keyDown(textarea, { key: "Enter", shiftKey: true })).toBe(true);
    await settle();
    expect(view.commits()).toEqual([]);
    expect(keyDown(textarea, { key: "Enter" })).toBe(false);
    await settle();
    expect(view.commits()).toEqual(["Renamed"]);

    expect(keyDown(textarea, { key: "Escape" })).toBe(false);
    await settle();
    expect(view.cancels()).toBe(1);

    fireEvent.blur(textarea);
    await settle();
    expect(view.commits()).toEqual(["Renamed", "Renamed"]);
  });

  it("the section title input sits in the title chip slot and commits on Enter", async () => {
    const view = await mountOverlay({ target: SECTION, style });
    const input = screen.getByRole("textbox", { name: "Section title" }) as HTMLInputElement;
    expect(input.getAttribute("data-canvas-section-title-editor")).toBe("se1");
    expect(input.getAttribute("data-canvas-text-slot")).toBe("title-chip");
    expect(input.getAttribute("data-canvas-chrome")).toBe("true");
    expect(input.getAttribute("placeholder")).toBe("Add text");

    fireEvent.input(input, { target: { value: "Payments" } });
    await settle();
    expect(keyDown(input, { key: "Enter", shiftKey: true })).toBe(false);
    await settle();
    expect(view.commits()).toEqual(["Payments"]);
    expect(keyDown(input, { key: "Escape" })).toBe(false);
    await settle();
    expect(view.cancels()).toBe(1);
  });
});
