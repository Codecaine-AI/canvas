import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mountStage, mountView, settle, unmountViews, type StageTestArgs } from "./canvas-stage-test-utils";
import { CanvasStage, resolveStageStyle, StageMarkerScope } from "../CanvasStage";
import { InteractionFeedbackScreen } from "../editor/pipeline/InteractionFeedback";
import { ANCHOR_DOT_OFFSET_PX, ANCHOR_DOTS_MIN_ZOOM } from "../../connectors/AnchorDots";
import { connectionBoundsForObject } from "../../objects/geometry";
import { CONNECTOR_END_GAP_PX } from "../../connectors/routing";
import { FIGJAM_CANVAS_STYLE } from "../../theme/__tests__/figjam";
import type { CanvasStyleInput } from "../../theme/canvas-style";
import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../../state/schema";

afterEach(unmountViews);

/** The React `onStagePointerEvent` handler: the stage reports pointer input. */
const pointer = { pointer: true } as const;

const render = (args: StageTestArgs) => mountStage(args);

const QuickConnectMessage = UiSchema.TaggedEnum({
  ChangedHoveredAnchor: {
    port: Schema.NullOr(
      Schema.Struct({ objectId: Schema.String, anchor: Schema.Literals(["top", "right", "bottom", "left"]) }),
    ),
  },
});
type QuickConnectMessage = typeof QuickConnectMessage.Type;

/**
 * A selected object's stage with the editor's screen feedback, keeping the
 * hovered anchor dot the way the editor does (the React stage kept it in its
 * own state): hovering a dot draws the quick-connect preview.
 */
function mountQuickConnect(objects: InteractiveCanvasObject[], selectedObjectIds: string[], canvasStyle?: CanvasStyleInput) {
  const board = makeDocument(objects);
  const viewport = { x: 0, y: 0, zoom: 1 };
  const style = resolveStageStyle(canvasStyle);
  const QuickConnectHost = Html.component({
    name: "QuickConnectHost",
    model: Schema.Struct({ hovered: QuickConnectMessage.cases.ChangedHoveredAnchor.fields.port }),
    message: QuickConnectMessage,
  }).make({
    init: () => ({ hovered: null }),
    update: { ChangedHoveredAnchor: ($, { port }) => $.evolve({ hovered: port }) },
    view: (h, model) =>
      CanvasStage(h, {
        document: board,
        viewport,
        style,
        selectedObjectIds,
        editable: true,
        overlay: InteractionFeedbackScreen<QuickConnectMessage>(h, {
          document: board,
          viewport,
          style,
          selectedObjectIds,
          interactionEnabled: true,
          markerScope: StageMarkerScope(h, board.id),
          hoveredAnchorDot: model.hovered,
          onHoveredAnchorChange: (port) => QuickConnectMessage.ChangedHoveredAnchor({ port }),
        }),
      }),
  });
  return mountView(QuickConnectHost, {});
}

function makeDocument(objects: InteractiveCanvasObject[]): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "anchor-dots-doc",
    mode: "diagram",
    objects,
    connections: [],
  };
}

const triangle: InteractiveCanvasObject = {
  id: "tri",
  type: "triangle",
  text: "Tri",
  geometry: { x: 0, y: 0, width: 100, height: 100 },
  style: { shape: "triangle" },
};

const rect: InteractiveCanvasObject = {
  id: "rect",
  type: "process",
  text: "Rect",
  geometry: { x: 300, y: 0, width: 100, height: 100 },
};

const iconWithBelowLabel: InteractiveCanvasObject = {
  id: "icon-with-label",
  type: "icon",
  icon: "users",
  text: "Interviewee Response",
  geometry: { x: 10, y: 20, width: 87, height: 87 },
};

function dots(container: HTMLElement, objectId: string): HTMLElement[] {
  return Array.from(
    container.querySelectorAll(`[data-canvas-object-id="${objectId}"][data-canvas-port]`),
  ) as HTMLElement[];
}

function lastPointOf(path: string): { x: number; y: number } {
  const numbers = [...path.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
  return { x: numbers[numbers.length - 2]!, y: numbers[numbers.length - 1]! };
}

function expectClose(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThan(1e-6);
}

function packageSourceFiles(dir = join(import.meta.dir, "../../../..")): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "dist", "__tests__", "__fixtures__"].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (path.endsWith(join("canvas", "src", "vendor"))) continue;
    if (entry.isDirectory()) {
      files.push(...packageSourceFiles(path));
    } else if (/\.(?:css|html|js|ts|tsx)$/.test(entry.name) && !/\.test\.[jt]sx?$/.test(entry.name)) {
      files.push(path);
    }
  }
  return files;
}

describe("AnchorDots (P3 — D5/D15)", () => {
  it("places dots 20 screen px outside the object bounds at edge midpoints", async () => {
    const { container } = await render({ document: makeDocument([rect]), viewport: { x: 0, y: 0, zoom: 2 }, selectedObjectIds: ["rect"], input: pointer });
    const left = dots(container, "rect").find(
      (dot) => dot.getAttribute("data-canvas-port") === "left",
    );
    const top = dots(container, "rect").find(
      (dot) => dot.getAttribute("data-canvas-port") === "top",
    );
    expect(left).toBeDefined();
    expect(top).toBeDefined();
    expect(left!.style.left).toBe(`${rect.geometry.x * 2 - ANCHOR_DOT_OFFSET_PX}px`);
    expect(left!.style.top).toBe(`${(rect.geometry.y + rect.geometry.height / 2) * 2}px`);
    expect(top!.style.left).toBe(`${(rect.geometry.x + rect.geometry.width / 2) * 2}px`);
    expect(top!.style.top).toBe(`${rect.geometry.y * 2 - ANCHOR_DOT_OFFSET_PX}px`);
    expect(left!.style.width).toBe("28px");
    expect(left!.style.height).toBe("28px");
  });

  it("places the bottom dot outside the full visual bounds for below-slot labels", async () => {
    const { container } = await render({ document: makeDocument([iconWithBelowLabel]), viewport: { x: 0, y: 0, zoom: 1 }, selectedObjectIds: ["icon-with-label"], input: pointer });
    const bottom = dots(container, "icon-with-label").find(
      (dot) => dot.getAttribute("data-canvas-port") === "bottom",
    );
    const visualBounds = connectionBoundsForObject(iconWithBelowLabel);
    expect(bottom).toBeDefined();
    expect(bottom!.style.left).toBe(`${visualBounds.x + visualBounds.width / 2}px`);
    expect(bottom!.style.top).toBe(`${visualBounds.y + visualBounds.height + ANCHOR_DOT_OFFSET_PX}px`);
    expect(Number.parseFloat(bottom!.style.top)).toBeGreaterThan(
      iconWithBelowLabel.geometry.y + iconWithBelowLabel.geometry.height + ANCHOR_DOT_OFFSET_PX,
    );
  });

  it("previews quick-connect on dot hover and clears it on unhover", async () => {
    const { container } = await mountQuickConnect([rect], ["rect"], FIGJAM_CANVAS_STYLE);
    const right = dots(container, "rect").find(
      (dot) => dot.getAttribute("data-canvas-port") === "right",
    );
    expect(right).toBeDefined();
    expect(right!.style.cursor).toBe("default");

    fireEvent.pointerEnter(right!);
    await settle();

    const ghost = container.querySelector("[data-canvas-quick-connect-ghost]") as HTMLElement;
    expect(ghost).toBeTruthy();
    expect(ghost.style.opacity).toBe("0.35");
    expect(ghost.style.pointerEvents).toBe("none");
    expect(ghost.querySelector('[data-canvas-object-id="rect-quick-connect-ghost"]')).toBeTruthy();

    const previewPath = container.querySelector("[data-canvas-connector-preview-path]") as SVGPathElement;
    expect(previewPath).toBeTruthy();
    expect(previewPath.getAttribute("stroke")).toBe("#757575");
    expect(previewPath.getAttribute("opacity")).toBe("0.6");
    // Ghost sits half a source-width away (quickConnectClickPoint gap / 2);
    // the drawn end stops CONNECTOR_END_GAP_PX short of its near edge.
    expect(previewPath.getAttribute("d")).toBe("M 410 50 L 450 50");
    expect(previewPath.getAttribute("marker-end")).toMatch(/^url\(#anchor-dots-doc-.+-arrow-forward\)$/);

    fireEvent.pointerLeave(right!);
    await settle();

    expect(container.querySelector("[data-canvas-quick-connect-ghost]")).toBeNull();
    expect(container.querySelector("[data-canvas-connector-preview-path]")).toBeNull();
  });

  it("terminates quick-connect hover preview at the ghost's near edge", async () => {
    const { container } = await mountQuickConnect([rect], ["rect"]);
    const right = dots(container, "rect").find(
      (dot) => dot.getAttribute("data-canvas-port") === "right",
    );
    expect(right).toBeDefined();

    fireEvent.pointerEnter(right!);
    await settle();

    const ghostWrapper = container.querySelector(
      "[data-canvas-quick-connect-ghost]",
    ) as HTMLElement;
    const ghostObject = ghostWrapper.querySelector(
      '[data-canvas-object-id="rect-quick-connect-ghost"]',
    ) as HTMLElement;
    const previewPath = container.querySelector("[data-canvas-connector-preview-path]") as SVGPathElement;
    const renderedEnd = lastPointOf(previewPath.getAttribute("d")!);
    // Screen position lives on the zoom-scaled wrapper; the object inside is
    // world-sized at 0,0 (zoom is 1 here, so no scale factor to apply).
    const ghostLeft = Number.parseFloat(ghostWrapper.style.left);
    const ghostCenter = ghostLeft + Number.parseFloat(ghostObject.style.width) / 2;

    expectClose(renderedEnd.x, ghostLeft - CONNECTOR_END_GAP_PX);
    expectClose(renderedEnd.y, rect.geometry.y + rect.geometry.height / 2);
    expect(Math.abs(renderedEnd.x - ghostCenter)).toBeGreaterThan(CONNECTOR_END_GAP_PX);
  });

  it("makes select-mode dots hidden and inert below the zoom gate", async () => {
    const below = await render({ document: makeDocument([triangle]), viewport: { x: 0, y: 0, zoom: ANCHOR_DOTS_MIN_ZOOM / 2 }, selectedObjectIds: ["tri"], input: pointer });
    const hiddenDots = dots(below.container as HTMLElement, "tri");
    expect(hiddenDots.length).toBe(4);
    for (const dot of hiddenDots) {
      expect(dot.style.opacity).toBe("0");
      expect(dot.style.pointerEvents).toBe("none");
    }
    await below.unmount();

    const above = await render({ document: makeDocument([triangle]), viewport: { x: 0, y: 0, zoom: ANCHOR_DOTS_MIN_ZOOM }, selectedObjectIds: ["tri"], input: pointer });
    for (const dot of dots(above.container as HTMLElement, "tri")) {
      expect(dot.style.opacity).toBe("1");
      expect(dot.style.pointerEvents).toBe("auto");
    }
  });

  it("renders 4 dots per selected object in a multi-selection", async () => {
    const { container } = await render({ document: makeDocument([triangle, rect]), viewport: { x: 0, y: 0, zoom: 1 }, selectedObjectIds: ["tri", "rect"], input: pointer });
    expect(dots(container as HTMLElement, "tri").length).toBe(4);
    expect(dots(container as HTMLElement, "rect").length).toBe(4);
  });

  it("renders connector-mode dots for an unselected hovered object only", async () => {
    const { container } = await render({ document: makeDocument([triangle, rect]), viewport: { x: 0, y: 0, zoom: 1 }, selectedObjectIds: ["tri"], activeTool: "connector", hoveredObjectId: "rect", input: pointer });

    expect(dots(container as HTMLElement, "rect").length).toBe(4);
    expect(dots(container as HTMLElement, "tri").length).toBe(0);
  });

  it("keeps connector-mode hovered dots visible and interactive below the select-mode zoom gate", async () => {
    const { container } = await render({ document: makeDocument([rect]), viewport: { x: 0, y: 0, zoom: 0.25 }, activeTool: "connector", hoveredObjectId: "rect", input: pointer });

    const visibleDots = dots(container as HTMLElement, "rect");
    expect(visibleDots.length).toBe(4);
    for (const dot of visibleDots) {
      expect(dot.style.opacity).toBe("1");
      expect(dot.style.pointerEvents).toBe("auto");
    }
  });

  it("keeps select-mode dots driven by selection rather than hover", async () => {
    const { container } = await render({ document: makeDocument([triangle, rect]), viewport: { x: 0, y: 0, zoom: 1 }, selectedObjectIds: ["tri"], activeTool: "select", hoveredObjectId: "rect", input: pointer });

    expect(dots(container as HTMLElement, "tri").length).toBe(4);
    expect(dots(container as HTMLElement, "rect").length).toBe(0);
  });

  it("keeps select-mode selected dots hidden below the zoom gate", async () => {
    const { container } = await render({ document: makeDocument([rect]), viewport: { x: 0, y: 0, zoom: 0.25 }, selectedObjectIds: ["rect"], activeTool: "select", hoveredObjectId: "rect", input: pointer });

    const hiddenDots = dots(container as HTMLElement, "rect");
    expect(hiddenDots.length).toBe(4);
    for (const dot of hiddenDots) {
      expect(dot.style.opacity).toBe("0");
    }
  });

  it("renders the hover highlight only for idle connector-mode hover", async () => {
    const connector = await render({ document: makeDocument([rect]), viewport: { x: 0, y: 0, zoom: 1 }, activeTool: "connector", hoveredObjectId: "rect", input: pointer });

    const highlight = connector.container.querySelector(
      "[data-canvas-hover-highlight]",
    ) as HTMLElement;
    expect(highlight).toBeTruthy();
    expect(highlight.getAttribute("data-canvas-object-id")).toBe("rect");
    expect(highlight.style.left).toBe(`${rect.geometry.x - 3}px`);
    expect(highlight.style.top).toBe(`${rect.geometry.y - 3}px`);
    await connector.unmount();

    const select = await render({ document: makeDocument([rect]), viewport: { x: 0, y: 0, zoom: 1 }, activeTool: "select", hoveredObjectId: "rect", input: pointer });
    expect(select.container.querySelector("[data-canvas-hover-highlight]")).toBeNull();
  });

  it("does not show dots for an unselected object on hover", async () => {
    const { container } = await render({ document: makeDocument([rect]), viewport: { x: 0, y: 0, zoom: 1 }, input: pointer });
    expect(dots(container as HTMLElement, "rect").length).toBe(0);

    const object = container.querySelector('[data-canvas-object-id="rect"]') as HTMLElement;
    fireEvent.pointerMove(object);
    await settle();
    expect(dots(container as HTMLElement, "rect").length).toBe(0);
  });

  it("confines the crosshair cursor to connector and annotation modes", async () => {
    const uses = packageSourceFiles().filter((file) => readFileSync(file, "utf8").includes("crosshair"));
    expect(uses.sort()).toEqual([
      join(import.meta.dir, "../CanvasStage.ts"),
      join(import.meta.dir, "../editor/CanvasEditor.ts"),
    ]);
  });
});
