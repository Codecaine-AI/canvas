/**
 * InteractionFeedbackScreen: the selection trim, the anchor dots and the
 * quick-connect preview a hovered dot asks for, and the snap guides.
 */
import { afterEach, describe, expect, it } from "bun:test";
import type { View } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Scope, Schema } from "effect";

import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../../../../state/schema";
import { resolveCanvasStyle } from "../../../../theme/canvas-style-context";
import { InteractionFeedbackScreen, type InteractionFeedbackScreenArgs } from "../InteractionFeedback";


/** Draws a view function inside a tiny root component on the test DOM and returns the root's wrapper `<div>`. */
async function renderView(view: (h: Html.H<never>) => View.Content<never>): Promise<HTMLElement> {
  const Harness = Html.component({ name: "Harness", model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: {},
    view: (h) => h.div(view(h)),
  });
  const node = document.createElement("div");
  document.body.append(node);
  const scope = Scope.makeUnsafe("sequential");
  await Effect.runPromise(BrowserHost.mountEffect(Harness, {}, node, { head: false, key: `view-${++mounts}` }).pipe(Scope.provide(scope)));
  cleanups.push(async () => {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    node.remove();
  });
  return node.firstElementChild as HTMLElement;
}

const cleanups: Array<() => Promise<void>> = [];
let mounts = 0;

/** Unmounts every view a test drew. */
async function unmountViews(): Promise<void> {
  for (const cleanup of cleanups.splice(0)) await cleanup();
}

afterEach(unmountViews);

const box = (id: string, x: number): InteractiveCanvasObject => ({
  id,
  type: "process",
  text: id,
  geometry: { x, y: 0, width: 100, height: 60 },
});
const board = {
  id: "doc",
  title: "doc",
  objects: [box("a", 0), box("b", 300)],
  connections: [],
  annotations: [],
} as unknown as InteractiveCanvasDocument;

const draw = (args: Partial<InteractionFeedbackScreenArgs<never>>) =>
  renderView((h) =>
    h.div.children(
      InteractionFeedbackScreen(h, {
        document: board,
        viewport: { x: 0, y: 0, zoom: 1 },
        style: resolveCanvasStyle(),
        markerScope: "doc-s1",
        interactionEnabled: true,
        activeTool: "select",
        ...args,
      }),
    ),
  );

describe("InteractionFeedbackScreen", () => {
  it("draws single-selection resize handles and the selected object's four anchor dots", async () => {
    const node = await draw({ selectedObjectIds: ["a"] });
    const handles = [...node.querySelectorAll("[data-canvas-handle]")].map((el) => el.getAttribute("data-canvas-handle"));
    expect(handles.sort()).toEqual(["e", "n", "ne", "nw", "s", "se", "sw", "w"]);
    const ports = [...node.querySelectorAll("[data-canvas-port]")].map((el) => el.getAttribute("data-canvas-port"));
    expect(ports).toEqual(["top", "bottom", "left", "right"]);
    expect(node.querySelector("[data-canvas-object-id='a'][data-canvas-port='right']")).not.toBeNull();
  });

  it("makes handles inert and drops the dots under the hand tool", async () => {
    const node = await draw({ selectedObjectIds: ["a"], activeTool: "hand" });
    const corner = node.querySelector<HTMLElement>("[data-canvas-handle='nw']")!;
    expect(corner.getAttribute("style")).toContain("pointer-events:none");
    expect(node.querySelector("[data-canvas-port]")).toBeNull();
  });

  it("previews a quick connect from the hovered dot, and ignores a port whose object shows no dots", async () => {
    const hovered = await draw({ selectedObjectIds: ["a"], hoveredAnchorDot: { objectId: "a", anchor: "right" } });
    const path = hovered.querySelector("[data-canvas-connector-preview-path]")!;
    expect(path.getAttribute("marker-end")).toBe("url(#doc-s1-arrow-forward)");
    expect(hovered.querySelector("[data-canvas-quick-connect-ghost]")).not.toBeNull();

    const stale = await draw({ selectedObjectIds: ["b"], hoveredAnchorDot: { objectId: "a", anchor: "right" } });
    expect(stale.querySelector("[data-canvas-connector-preview-path]")).toBeNull();
  });

  it("draws alignment guides, distribution guides and one spacing chip per equal gap", async () => {
    const node = await draw({
      interactionOverlay: {
        guides: [
          { axis: "x", position: 50, span: { start: 0, end: 200 } },
          { axis: "y", position: 30, span: { start: 0, end: 400 } },
        ],
        distributionGuides: [{ x1: 100, y1: 30, x2: 300, y2: 30 }],
        spacing: [
          { axis: "x", gap: 199.6, segments: [{ start: 100, end: 300, cross: 30 }, { start: 400, end: 600, cross: 30 }] },
          { axis: "x", gap: 20, segments: [{ start: 0, end: 20, cross: 90 }] },
        ],
      },
    });
    expect([...node.querySelectorAll("[data-canvas-snap-guide]")].map((el) => el.getAttribute("data-canvas-snap-guide"))).toEqual(["x", "y"]);
    expect(node.querySelectorAll("[data-canvas-distribution-guide]").length).toBe(1);
    expect([...node.querySelectorAll("[data-canvas-spacing-chip]")].map((el) => el.textContent)).toEqual(["200", "200", "20"]);
  });
});
