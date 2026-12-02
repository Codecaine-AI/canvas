import { afterEach, describe, expect, it } from "bun:test";
import { within } from "@testing-library/dom";
import { FIGJAM_CANVAS_STYLE } from "../../../theme/canvas-style";
import syntheticCanvas from "../../../__tests__/__fixtures__/synthetic.json";
import {
  CanvasViewer,
  containerViewBounds,
  fitBounds,
  fitDocument,
  resolveShapeColors,
  type InteractiveCanvasDocument,
} from "../../../index";
import { mountView, unmountViews } from "../../__tests__/canvas-stage-test-utils";

const syntheticCanvasDocument = syntheticCanvas as InteractiveCanvasDocument;

afterEach(unmountViews);

/**
 * happy-dom performs no real layout, so the viewer's stage has no size by
 * default. Give the shell and the stage a layout size and a client rect
 * (scoped + restored), so CanvasViewer's stage input mount measures a stable,
 * realistic screen size and fits the board to it.
 */
async function withMeasuredShell<T>(width: number, height: number, run: () => Promise<T>): Promise<T> {
  const isStage = (element: HTMLElement) =>
    element.classList.contains("interactive-canvas-shell") || element.dataset["canvasStage"] === "true";
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const originalWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    if (!isStage(this)) return originalRect.call(this);
    return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) } as DOMRect;
  };
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return isStage(this) ? width : (originalWidth?.get?.call(this) ?? 0);
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return isStage(this) ? height : (originalHeight?.get?.call(this) ?? 0);
    },
  });
  try {
    return await run();
  } finally {
    HTMLElement.prototype.getBoundingClientRect = originalRect;
    if (originalWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", originalWidth);
    if (originalHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", originalHeight);
  }
}

const SCREEN = { width: 960, height: 360 };

/**
 * W6 — sections are the only grouping object, and view cropping is
 * section-only. The shared synthetic canvas no longer contains sections
 * (its old containers are now plain rectangles), so the crop tests use a
 * dedicated fixture: a section whose membership is recorded parentId links,
 * including a nested section, plus an unrelated far-away object that must be
 * excluded from the cropped bounds.
 */
function makeSectionViewDocument(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "section-view-crop-doc",
    mode: "diagram",
    size: { width: 2400, height: 900 },
    viewport: { x: 0, y: 0, zoom: 1 },
    objects: [
      {
        id: "input-context",
        type: "section",
        text: "Input Context",
        color: "blue",
        parentId: null,
        geometry: { x: 100, y: 100, width: 400, height: 300 },
      },
      {
        id: "member-process",
        type: "process",
        text: "Member Process",
        parentId: "input-context",
        geometry: { x: 140, y: 160, width: 160, height: 80 },
      },
      {
        // Extends past the section's own geometry so the cropped bounds must
        // be the union of section + descendants, not the section frame alone.
        id: "overflowing-member",
        type: "process",
        text: "Overflowing Member",
        parentId: "input-context",
        geometry: { x: 420, y: 320, width: 200, height: 120 },
      },
      {
        id: "nested-section",
        type: "section",
        text: "Nested",
        color: "green",
        parentId: "input-context",
        geometry: { x: 160, y: 260, width: 200, height: 120 },
      },
      {
        // Transitive descendant (child of the nested section).
        id: "deep-member",
        type: "sticky",
        text: "",
        parentId: "nested-section",
        geometry: { x: 180, y: 280, width: 120, height: 80 },
      },
      {
        // Not a member: parentId is null, so it stays out of the cropped view
        // even though a geometric-capture pass might have grabbed a far-away
        // object; membership is the recorded parentId chain only.
        id: "outsider",
        type: "process",
        text: "Outsider",
        parentId: null,
        geometry: { x: 1800, y: 600, width: 160, height: 80 },
      },
      {
        id: "plain-rectangle",
        type: "rectangle",
        text: "Plain Rectangle",
        parentId: null,
        geometry: { x: 1400, y: 100, width: 200, height: 120 },
      },
    ],
    connections: [],
  };
}

describe("CanvasViewer view cropping", () => {
  it("renders every object at raw world px coordinates under one transformed world layer", () =>
    withMeasuredShell(SCREEN.width, SCREEN.height, async () => {
      const { container } = await mountView(CanvasViewer, { document: syntheticCanvasDocument });

      const worldLayer = container.querySelector(".interactive-canvas-world-layer") as HTMLElement | null;
      expect(worldLayer).toBeTruthy();
      expect(worldLayer!.style.transform).toMatch(/^translate\(.+\) scale\(.+\)$/);

      for (const object of syntheticCanvasDocument.objects) {
        const node = container.querySelector(`[data-canvas-object-id="${object.id}"]`) as HTMLElement | null;
        expect(node).toBeTruthy();
        expect(node!.style.left).toBe(`${object.geometry.x}px`);
        expect(node!.style.top).toBe(`${object.geometry.y}px`);
        expect(node!.style.width).toBe(`${object.geometry.width}px`);
        expect(node!.style.height).toBe(`${object.geometry.height}px`);
      }
    }));

  it("fits the viewport to the full document when no view is set", () =>
    withMeasuredShell(SCREEN.width, SCREEN.height, async () => {
      const { container } = await mountView(CanvasViewer, { document: syntheticCanvasDocument });

      const expected = fitDocument(syntheticCanvasDocument, SCREEN);
      const worldLayer = container.querySelector(".interactive-canvas-world-layer") as HTMLElement;
      const expectedTransform = `translate(${-expected.x * expected.zoom}px, ${-expected.y * expected.zoom}px) scale(${expected.zoom})`;
      expect(worldLayer.style.transform).toBe(expectedTransform);
    }));

  it("crops the viewport to a section plus its transitive parentId descendants when view is set", () =>
    withMeasuredShell(SCREEN.width, SCREEN.height, async () => {
      const document = makeSectionViewDocument();
      const bounds = containerViewBounds(document, "input-context");
      expect(bounds).toBeTruthy();

      // Membership is the recorded parentId chain: the bounds must cover the
      // descendant that overflows the section frame (via nested section too)
      // but never reach the unparented outsider.
      const overflowing = document.objects.find((o) => o.id === "overflowing-member")!;
      expect(bounds!.x + bounds!.width).toBeGreaterThanOrEqual(
        overflowing.geometry.x + overflowing.geometry.width,
      );
      const outsider = document.objects.find((o) => o.id === "outsider")!;
      expect(bounds!.x + bounds!.width).toBeLessThan(outsider.geometry.x);

      const expected = fitBounds(bounds!, SCREEN);
      const { container } = await mountView(CanvasViewer, { document, view: "input-context" });

      const worldLayer = container.querySelector(".interactive-canvas-world-layer") as HTMLElement;
      const expectedTransform = `translate(${-expected.x * expected.zoom}px, ${-expected.y * expected.zoom}px) scale(${expected.zoom})`;
      expect(worldLayer.style.transform).toBe(expectedTransform);

      // Sanity: cropped zoom should differ from the full-document fit.
      const fullFit = fitDocument(document, SCREEN);
      expect(expected.zoom).not.toBeCloseTo(fullFit.zoom, 5);
    }));

  it("crops a nested section's view to just its own descendants", () =>
    withMeasuredShell(SCREEN.width, SCREEN.height, async () => {
      const document = makeSectionViewDocument();
      const bounds = containerViewBounds(document, "nested-section");
      expect(bounds).toBeTruthy();

      // Covers its own child but not the parent section's other members.
      const deepMember = document.objects.find((o) => o.id === "deep-member")!;
      expect(bounds!.x).toBeLessThanOrEqual(deepMember.geometry.x);
      const overflowing = document.objects.find((o) => o.id === "overflowing-member")!;
      expect(bounds!.x + bounds!.width).toBeLessThan(
        overflowing.geometry.x + overflowing.geometry.width,
      );

      const expected = fitBounds(bounds!, SCREEN);
      const { container } = await mountView(CanvasViewer, { document, view: "nested-section" });
      const worldLayer = container.querySelector(".interactive-canvas-world-layer") as HTMLElement;
      const expectedTransform = `translate(${-expected.x * expected.zoom}px, ${-expected.y * expected.zoom}px) scale(${expected.zoom})`;
      expect(worldLayer.style.transform).toBe(expectedTransform);
    }));

  it("falls back to the full document and shows a warning badge when view references an unknown id", () =>
    withMeasuredShell(SCREEN.width, SCREEN.height, async () => {
      const { container } = await mountView(CanvasViewer, { document: syntheticCanvasDocument, view: "does-not-exist" });

      expect(within(container).getByText("View not found: does-not-exist")).toBeTruthy();

      const expected = fitDocument(syntheticCanvasDocument, SCREEN);
      const worldLayer = container.querySelector(".interactive-canvas-world-layer") as HTMLElement;
      const expectedTransform = `translate(${-expected.x * expected.zoom}px, ${-expected.y * expected.zoom}px) scale(${expected.zoom})`;
      expect(worldLayer.style.transform).toBe(expectedTransform);
    }));

  it("treats a non-section id (e.g. a rectangle) as view-not-found — view cropping is section-only", () =>
    withMeasuredShell(SCREEN.width, SCREEN.height, async () => {
      // "input-context" in the synthetic canvas is now a plain rectangle
      // (the legacy container type is gone), so it is not a legal view target.
      expect(containerViewBounds(syntheticCanvasDocument, "input-context")).toBeNull();

      const { container } = await mountView(CanvasViewer, { document: syntheticCanvasDocument, view: "input-context" });

      expect(within(container).getByText("View not found: input-context")).toBeTruthy();

      const expected = fitDocument(syntheticCanvasDocument, SCREEN);
      const worldLayer = container.querySelector(".interactive-canvas-world-layer") as HTMLElement;
      const expectedTransform = `translate(${-expected.x * expected.zoom}px, ${-expected.y * expected.zoom}px) scale(${expected.zoom})`;
      expect(worldLayer.style.transform).toBe(expectedTransform);
    }));

});

function makeExpandedVocabDocument(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "expanded-vocab-render-doc",
    mode: "diagram",
    size: { width: 800, height: 400 },
    viewport: { x: 0, y: 0, zoom: 1 },
    objects: [
      {
        id: "doc-a",
        type: "icon",
        icon: "document",
        text: "Doc A",
        geometry: { x: 0, y: 0, width: 160, height: 128 },
        color: "violet",
        style: { shape: "icon" },
      },
      {
        id: "person-a",
        type: "icon",
        icon: "human",
        text: "Person A",
        color: "green",
        geometry: { x: 200, y: 0, width: 128, height: 144 },
        style: { shape: "icon" },
      },
      {
        id: "person-compact",
        type: "icon",
        icon: "human",
        text: "Compact Person",
        color: "green",
        geometry: { x: 200, y: 200, width: 128, height: 80 },
        style: { shape: "icon" },
      },
      {
        id: "database-a",
        type: "icon",
        icon: "memory",
        text: "Database A",
        geometry: { x: 400, y: 0, width: 144, height: 128 },
        color: "violet",
        style: { shape: "icon" },
      },
      {
        id: "chat-a",
        type: "icon",
        icon: "message",
        text: "Chat A\nHello there",
        color: "blue",
        geometry: { x: 600, y: 0, width: 176, height: 112 },
        style: { shape: "icon" },
      },
      {
        id: "chat-compact",
        type: "icon",
        icon: "message",
        text: "Compact Chat\nHello there",
        color: "blue",
        geometry: { x: 600, y: 200, width: 176, height: 80 },
        style: { shape: "icon" },
      },
    ],
    connections: [],
  };
}

describe("CanvasViewer: expanded shape vocabulary rendering (checkpoint 5)", () => {
  it("renders the migrated vocabulary as icon objects", () =>
    withMeasuredShell(SCREEN.width, SCREEN.height, async () => {
      const { container } = await mountView(CanvasViewer, { canvasStyle: FIGJAM_CANVAS_STYLE, document: makeExpandedVocabDocument() });

      expect(
        container.querySelector('[data-canvas-object-id="doc-a"].interactive-canvas-object-icon'),
      ).toBeTruthy();
      expect(
        container.querySelector('[data-canvas-object-id="person-a"].interactive-canvas-object-icon'),
      ).toBeTruthy();
      expect(
        container.querySelector(
          '[data-canvas-object-id="database-a"].interactive-canvas-object-icon',
        ),
      ).toBeTruthy();
      expect(
        container.querySelector('[data-canvas-object-id="chat-a"].interactive-canvas-object-icon'),
      ).toBeTruthy();
    }));

  it("renders the human, memory and message glyphs with their palette fills", () =>
    withMeasuredShell(SCREEN.width, SCREEN.height, async () => {
      const { container } = await mountView(CanvasViewer, { canvasStyle: FIGJAM_CANVAS_STYLE, document: makeExpandedVocabDocument() });

      const personSvg = container.querySelector('[data-canvas-object-id="person-a"] [data-canvas-icon-glyph="human"]');
      const databaseSvg = container.querySelector('[data-canvas-icon-glyph="memory"]');
      const chatSvg = container.querySelector('[data-canvas-object-id="chat-a"] [data-canvas-icon-glyph="message"]');
      expect(personSvg).toBeTruthy();
      expect(databaseSvg).toBeTruthy();
      expect(chatSvg).toBeTruthy();

      const greenSoft = resolveShapeColors("green");
      const violetSoft = resolveShapeColors("violet");
      const blueSoft = resolveShapeColors("blue");

      const personFillLayer = personSvg!.querySelector("[data-canvas-icon-fill-layer]");
      expect(personSvg!.querySelector("rect")).toBeNull();
      expect(personFillLayer?.getAttribute("stroke")).toBe("none");
      const personFill = personFillLayer?.getAttribute("fill");
      expect(personFill).toBe(greenSoft.fill);

      const databaseFill = databaseSvg!.querySelector("[data-canvas-icon-fill-layer]")?.getAttribute("fill");
      expect(databaseFill).toBe(violetSoft.fill);

      const chatFillLayer = chatSvg!.querySelector("[data-canvas-icon-fill-layer]");
      expect(chatSvg!.querySelector("rect")).toBeNull();
      expect(chatFillLayer?.getAttribute("stroke")).toBe("none");
      const chatFill = chatFillLayer?.getAttribute("fill");
      expect(chatFill).toBe(blueSoft.fill);
    }));

  it("renders compact person text and chat's unified below-glyph text", () =>
    withMeasuredShell(SCREEN.width, SCREEN.height, async () => {
      const { container } = await mountView(CanvasViewer, { canvasStyle: FIGJAM_CANVAS_STYLE, document: makeExpandedVocabDocument() });

      const tallPerson = container.querySelector('[data-canvas-object-id="person-a"]');
      expect(tallPerson?.querySelector(".interactive-canvas-label-below-icon")?.textContent).toContain("Person A");

      const compactPerson = container.querySelector('[data-canvas-object-id="person-compact"]');
      expect(compactPerson?.querySelector(".interactive-canvas-label-below-icon")?.textContent).toContain("Compact Person");

      const chat = container.querySelector('[data-canvas-object-id="chat-a"]');
      expect(chat?.querySelector(".interactive-canvas-label-below-icon")?.textContent).toContain("Hello there");

      const compactChat = container.querySelector('[data-canvas-object-id="chat-compact"]');
      expect(compactChat?.querySelector(".interactive-canvas-label-below-icon")?.textContent).toContain("Compact Chat");
      expect(compactChat?.querySelector(".interactive-canvas-label-below-icon")?.textContent).toContain("Hello there");
    }));

  it("renders a document as a vector glyph inside its icon", () =>
    withMeasuredShell(SCREEN.width, SCREEN.height, async () => {
      const { container } = await mountView(CanvasViewer, { canvasStyle: FIGJAM_CANVAS_STYLE, document: makeExpandedVocabDocument() });
      const node = container.querySelector('[data-canvas-object-id="doc-a"]') as HTMLElement | null;
      expect(node).toBeTruthy();
      expect(node!.className).toContain("interactive-canvas-object-icon");
      const glyph = node!.querySelector('svg[data-canvas-icon-glyph="document"]');
      expect(glyph?.querySelector("[data-canvas-icon-ink-layer] path")).toBeTruthy();
    }));
});
