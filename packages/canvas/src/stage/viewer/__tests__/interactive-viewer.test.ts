import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, within } from "@testing-library/dom";

import type { InteractiveCanvasDocument } from "../../../state/schema";
import { mountView, settle, unmountViews } from "../../__tests__/canvas-stage-test-utils";
import { CanvasViewer } from "../CanvasViewer";

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "interactive-viewer-test",
  mode: "diagram",
  size: { width: 1000, height: 600 },
  viewport: { x: 0, y: 0, zoom: 1 },
  objects: [
    {
      id: "focus-section",
      type: "section",
      text: "Focus",
      geometry: { x: 100, y: 100, width: 500, height: 300 },
      color: "blue",
    },
    {
      id: "child",
      type: "process",
      text: "Child",
      parentId: "focus-section",
      geometry: { x: 240, y: 210, width: 180, height: 80 },
    },
  ],
  connections: [],
};

afterEach(unmountViews);

const isStage = (element: HTMLElement) =>
  element.classList.contains("interactive-canvas-shell") || element.dataset.canvasStage === "true";

async function withMeasuredStage(run: () => Promise<void>) {
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    if (isStage(this as HTMLElement)) {
      return {
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        width: 960,
        height: 540,
        right: 960,
        bottom: 540,
        toJSON: () => ({}),
      } as DOMRect;
    }
    return originalRect.call(this);
  };
  try {
    await run();
  } finally {
    HTMLElement.prototype.getBoundingClientRect = originalRect;
  }
}

function zoomLabel(container: HTMLElement) {
  return within(container).getByRole("button", { name: /^Zoom level/ }).getAttribute("aria-label");
}

describe("CanvasViewer navigation", () => {
  it("enables bare section-focused zoom without mounting editor mutation surfaces", () =>
    withMeasuredStage(async () => {
      const { container } = await mountView(CanvasViewer, {
        document: board,
        view: "focus-section",
        interactive: true,
        bare: true,
      });

      expect(container.querySelector("[data-canvas-viewer-interactive='true']")).toBeTruthy();
      expect(container.querySelector("[data-canvas-viewer-controls='true']")).toBeTruthy();
      expect(container.textContent).not.toContain("Interactive Canvas");

      const worldLayer = container.querySelector(".interactive-canvas-world-layer") as HTMLElement;
      const initialTransform = worldLayer.style.transform;
      fireEvent.click(within(container).getByRole("button", { name: "Zoom in" }));
      await settle();
      expect(worldLayer.style.transform).not.toBe(initialTransform);

      expect(container.querySelector("[data-canvas-dock]")).toBeNull();
      expect(container.querySelector("[data-selection-toolbar]")).toBeNull();
    }));
});

describe("CanvasViewer fit on open", () => {
  it("fits to the stage's layout size while a host animation scales it down", async () => {
    const originalRect = HTMLElement.prototype.getBoundingClientRect;
    const originalWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    // Mid-animation the stage's rect is a tenth of its laid-out size.
    HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
      if (!isStage(this)) return originalRect.call(this);
      return { x: 0, y: 0, left: 0, top: 0, width: 96, height: 54, right: 96, bottom: 54, toJSON: () => ({}) } as DOMRect;
    };
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get() { return isStage(this) ? 960 : 0; },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get() { return isStage(this) ? 540 : 0; },
    });
    try {
      const { container } = await mountView(CanvasViewer, { document: board, interactive: true, bare: true });
      // 540 / (600 + 2 * 48 padding) at 960x540; the scaled rect bottoms out at 10%.
      expect(zoomLabel(container)).toBe("Zoom level 78%");
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalRect;
      if (originalWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", originalWidth);
      if (originalHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", originalHeight);
    }
  });
});

describe("CanvasViewer wheel zoom", () => {
  // Wheel deltas commit through a rAF coalescer: `settle` waits for the frame
  // and the render after it, so the assertion sees the committed viewport.
  it("zooms on a plain wheel when wheelZoom is set, and pans without it", () =>
    withMeasuredStage(async () => {
      const zoomed = await mountView(CanvasViewer, {
        document: board,
        interactive: true,
        wheelZoom: true,
        bare: true,
      });
      const zoomStage = zoomed.container.querySelector("[data-canvas-stage='true']") as HTMLElement;
      const before = zoomLabel(zoomed.container);
      fireEvent.wheel(zoomStage, { deltaY: -100, clientX: 480, clientY: 270 });
      await settle();
      expect(zoomLabel(zoomed.container)).not.toBe(before);
      await zoomed.unmount();

      const panned = await mountView(CanvasViewer, { document: board, interactive: true, bare: true });
      const panStage = panned.container.querySelector("[data-canvas-stage='true']") as HTMLElement;
      const worldLayer = panned.container.querySelector(".interactive-canvas-world-layer") as HTMLElement;
      const zoomBefore = zoomLabel(panned.container);
      const transformBefore = worldLayer.style.transform;
      fireEvent.wheel(panStage, { deltaY: -100, clientX: 480, clientY: 270 });
      await settle();
      expect(zoomLabel(panned.container)).toBe(zoomBefore);
      expect(worldLayer.style.transform).not.toBe(transformBefore);
    }));
});
