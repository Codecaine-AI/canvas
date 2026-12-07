import { describe, expect, test } from "bun:test";
import { checkPlaceIds, type PlaceTestElement } from "@codecaine-ai/design-system/place";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";

import { documentFitBounds } from "../../navigation/canvas-viewport";
import type { InteractiveCanvasDocument } from "../../state/schema";
import { StageInputResult, TrackStageInput, type StageDomHit } from "../stage-input";
import { containerViewBounds, fitBounds, fitDocument } from "../viewport";
import { CanvasViewer, CanvasViewerEvents, MeasureShell } from "./CanvasViewer.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "viewer-scene",
  mode: "diagram",
  size: { width: 1000, height: 600 },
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

const world = Locator.className("interactive-canvas-world-layer");
const stage = Locator.attr("data-canvas-stage", "true");
const child = Locator.attr("data-canvas-object-id", "child");
const controls = HtmlLocator.role("group", { name: "Canvas navigation" });
const zoomLevel = HtmlLocator.role("button", { name: /^Zoom level/ });

/** The stage input mount's args for a viewer of `board`. */
const input = (overrides: Partial<Parameters<typeof TrackStageInput>[0]> = {}) =>
  TrackStageInput({
    viewport: { x: 0, y: 0, zoom: 1 },
    navigation: false,
    panOnPlainDrag: false,
    wheelZoom: false,
    pointer: false,
    clicks: true,
    objectContextMenu: false,
    canvasContextMenu: false,
    claimPrimaryPress: false,
    fitKey: "viewer-scene:",
    fitBounds: documentFitBounds(board),
    ...overrides,
  });

/** A static viewer draws, and hands the mount, its own fit: to the measured shell, or to 960x360 before a measure. */
const UNMEASURED = { width: 960, height: 360 };
const staticFit = fitDocument(board, UNMEASURED);

const point = { x: 10, y: 20 };
const mouse = (hit: StageDomHit) => ({
  client: point,
  screen: point,
  world: point,
  button: 0,
  buttons: 0,
  modifiers: { shift: false, alt: false, meta: false, ctrl: false },
  hit,
});
const objectHit: StageDomHit = { kind: "object", objectId: "child", objectType: "process" };
// documentBounds with its default 80px padding: what the React callbacks got.
const bounds = { x: -80, y: -80, width: 1160, height: 760 };

describe("CanvasViewer", () => {
  test("scene: each object, a section or a shape, names its board object to a screen capture", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(CanvasViewer, { document: board, bare: true });
      s.expectMount(MeasureShell()).expectMount(input({ viewport: staticFit }));
      // A section's title chip also names its object, but it is a label, not the object body.
      const bodies = s.all(Locator.attr("data-canvas-object-id"))
        .filter((node) => node.attrs?.["data-canvas-section-title-chip"] === undefined);
      expect(bodies.map((node) => node.attrs?.id)).toEqual([
        "canvas-object:focus-section",
        "canvas-object:child",
      ]);
      expect(checkPlaceIds(s.root as PlaceTestElement)).toEqual([]);
    })));

  test("scene: a static bare viewer fits to its measured shell, with no navigation", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(CanvasViewer, { document: board, bare: true });
      s.expectMount(MeasureShell())
        .expectMount(input({ viewport: staticFit }))
        .expect(controls).toBeAbsent()
        .expect(Locator.attr("data-canvas-viewer-interactive")).toBeAbsent()
        .expect(child).toHaveAttribute("data-editable", false)
        // Before a measure, the default 960x360 screen: 360 / (600 + 2 * 48).
        .expect(world).toHaveStyle({ transform: /scale\(0\.517\d+\)$/ })
        .mounted(MeasureShell, { width: 960, height: 540 })
        // 540 / 696 at 960x540.
        .expect(world).toHaveStyle({ transform: /scale\(0\.775\d+\)$/ })
        .expect(stage).toHaveStyle({ cursor: false, touchAction: false });
    })));

  test("scene: a named view fits to its section, and a missing one says so", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(CanvasViewer, { document: board, bare: true, view: "focus-section" });
      s.expectMount(MeasureShell())
        .expectMount(
          input({
            viewport: fitBounds(containerViewBounds(board, "focus-section")!, UNMEASURED),
            fitKey: "viewer-scene:focus-section",
            fitBounds: containerViewBounds(board, "focus-section")!,
          }),
        )
        .mounted(MeasureShell, { width: 960, height: 540 })
        // The section with 32px of view padding and 48px of fit padding: 540 / (364 + 96) caps at 1.
        .expect(world).toHaveStyle({ transform: /scale\(1\)$/ })
        .expect(HtmlLocator.role("status")).toBeAbsent();

      const missing = yield* HtmlScene.make(CanvasViewer, { document: board, bare: true, view: "nowhere" });
      missing.expectMount(MeasureShell())
        .expectMount(input({ viewport: staticFit, fitKey: "viewer-scene:nowhere" }))
        .expect(HtmlLocator.role("status")).toHaveText("View not found: nowhere");
    })));

  test("scene: an interactive viewer follows the stage input mount and its own controls", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(CanvasViewer, { document: board, bare: true, interactive: true });
      const navigating = { navigation: true, panOnPlainDrag: true };
      s.expectMount(MeasureShell())
        .expectMount(input(navigating))
        .expect(Locator.attr("data-canvas-viewer-interactive", "true")).toExist()
        .expect(controls).toExist()
        .expect(stage).toHaveStyle({ cursor: "grab", touchAction: "none" })
        .expect(zoomLevel).toHaveAttribute("aria-label", "Zoom level 100%")
        .mounted(TrackStageInput, StageInputResult.Measured({ width: 960, height: 540 }))
        .mounted(TrackStageInput, StageInputResult.ViewportChanged({ viewport: { x: -100, y: -50, zoom: 0.5 } }))
        // The viewport the mount reported is the one drawn, and the one the mount gets back.
        .expectMount(input({ ...navigating, viewport: { x: -100, y: -50, zoom: 0.5 } }))
        .expect(world).toHaveStyle({ transform: "translate(50px, 25px) scale(0.5)" })
        .expect(zoomLevel).toHaveAttribute("aria-label", "Zoom level 50%")
        .expect(zoomLevel).toHaveText("50%")
        // A pan in flight shows the grabbing cursor.
        .mounted(TrackStageInput, StageInputResult.PanStarted())
        .expect(stage).toHaveStyle({ cursor: "grabbing" })
        .mounted(TrackStageInput, StageInputResult.PanEnded())
        .expect(stage).toHaveStyle({ cursor: "grab" })
        // The controls zoom around the stage's center (480, 270).
        .click(HtmlLocator.role("button", { name: "Zoom in" }))
        .expect(zoomLevel).toHaveAttribute("aria-label", "Zoom level 60%")
        .click(HtmlLocator.role("button", { name: "Zoom out" }))
        .expect(zoomLevel).toHaveAttribute("aria-label", "Zoom level 50%")
        .click(zoomLevel)
        .expect(zoomLevel).toHaveAttribute("aria-label", "Zoom level 100%")
        .click(HtmlLocator.role("button", { name: "Fit canvas" }))
        // 540 / (600 + 2 * 48) at 960x540.
        .expect(zoomLevel).toHaveAttribute("aria-label", "Zoom level 78%");
    })));

  test("scene: clicks and context menus on the stage come out as events", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(CanvasViewer, {
        document: board,
        bare: true,
        selectable: true,
        objectContextMenu: true,
        canvasContextMenu: true,
      });
      s.expectMount(MeasureShell())
        .expectMount(input({ viewport: staticFit, objectContextMenu: true, canvasContextMenu: true }))
        .expect(child).toHaveAttribute("data-editable", "true")
        .mounted(TrackStageInput, StageInputResult.Clicked(mouse(objectHit)))
        .emitted(CanvasViewerEvents.ObjectSelected({ objectId: "child" }))
        .mounted(
          TrackStageInput,
          StageInputResult.Clicked(mouse({ kind: "section-title-chip", sectionId: "focus-section", objectId: "focus-section" })),
        )
        .emitted(CanvasViewerEvents.ObjectSelected({ objectId: "focus-section" }))
        .mounted(TrackStageInput, StageInputResult.Clicked(mouse({ kind: "object-layer" })))
        .emitted(CanvasViewerEvents.CanvasSelected())
        .mounted(TrackStageInput, StageInputResult.ContextMenu(mouse(objectHit)))
        .emitted(CanvasViewerEvents.ObjectContextMenuOpened({ objectId: "child", clientX: 10, clientY: 20, bounds }))
        .mounted(TrackStageInput, StageInputResult.ContextMenu(mouse({ kind: "object-layer" })))
        .emitted(CanvasViewerEvents.CanvasContextMenuOpened({ clientX: 10, clientY: 20, bounds }));
    })));

  test("scene: the same state draws no stage layer again", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(CanvasViewer, {
        document: board,
        bare: true,
        interactive: true,
        // A partial style: it resolves to the same style object on every render.
        canvasStyle: { theme: "figjam" },
      });
      s.expectMount(MeasureShell())
        .expectMount(input({ navigation: true, panOnPlainDrag: true }))
        .expectLazyReused()
        .mounted(TrackStageInput, StageInputResult.ViewportChanged({ viewport: { x: 30, y: 40, zoom: 0.5 } }))
        .expectLazyReused();
    })));

  test("scene: the card trim shows the board's title, counts and annotations", () =>
    run(Effect.gen(function*() {
      const annotated: InteractiveCanvasDocument = {
        ...board,
        title: "Checkout flow",
        annotations: [
          {
            id: "a1",
            target: { kind: "object", objectId: "child" },
            intent: "agent-request",
            body: "Rename this",
            status: "open",
            createdBy: "human",
            replies: [],
          },
        ],
      };
      const s = yield* HtmlScene.make(CanvasViewer, { document: annotated, className: "host-class" });
      s.expectMount(MeasureShell())
        .expectMount(input({ viewport: staticFit, fitBounds: documentFitBounds(annotated) }))
        .expect(Locator.and(Locator.tag("section"), Locator.className("host-class"))).toHaveAttributes({
          "data-mdx-block": "Canvas",
          "data-docs-block-type": "canvas",
          "data-source-id": "viewer-scene",
        })
        .expect(Locator.text("Interactive Canvas")).toExist()
        .expect(Locator.text("Checkout flow")).toExist()
        .expect(Locator.text("2 objects")).toExist()
        .expect(Locator.text("0 connectors")).toExist()
        .expect(Locator.text("1 annotations")).toExist()
        .expect(Locator.text("Agent request")).toExist()
        .expect(Locator.text(" on child: ")).toExist()
        .expect(Locator.text("Rename this")).toExist()
        .expect(Locator.className("interactive-canvas-shell")).toHaveStyle({ minHeight: "360px", aspectRatio: "1000 / 600" });
    })));
});
