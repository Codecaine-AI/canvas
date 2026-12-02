import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { SHAPE_CATALOG_ENTRIES } from "../../../objects/catalog";
import { resolveCanvasStyle } from "../../../theme/canvas-style-context";
import { ShapesPanel, ShapesPanelEvents, WatchAnimationEnd } from "./ShapesPanel.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const square = SHAPE_CATALOG_ENTRIES.find((entry) => entry.id === "shape-square")!;

describe("ShapesPanel", () => {
  test("scene: a section folds, a search narrows the grid, a pick reports both forms, close asks to close", () =>
    run(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ShapesPanel, { canvasStyle: resolveCanvasStyle(), selectedEntryId: "shape-square" });
        s.expectMount(WatchAnimationEnd())
          .expect(HtmlLocator.role("button", { name: square.label })).toHaveAttribute("aria-pressed", "true")
          .click(HtmlLocator.role("button", { name: "Icons" }))
          .expect(Locator.attr("data-shape-grid", "icons")).toBeAbsent()
          .type(HtmlLocator.role("textbox", { name: "Search shapes" }), "octagon")
          .expect(Locator.attr("data-shape-category")).toHaveCount(1)
          .click(HtmlLocator.role("button", { name: "Octagon" }))
          .emitted(
            ShapesPanelEvents.Picked({ shapeType: "octagon" }),
            ShapesPanelEvents.PickedEntry({ entry: SHAPE_CATALOG_ENTRIES.find((entry) => entry.id === "shape-octagon")! }),
          )
          .click(HtmlLocator.role("button", { name: "Close shapes panel" }))
          .emitted(ShapesPanelEvents.RequestedClose());
      }),
    ));

  test("scene: the exit animation's end reports the close as done only while exiting", () =>
    run(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ShapesPanel, { canvasStyle: resolveCanvasStyle(), exiting: true });
        s.expectMount(WatchAnimationEnd())
          .expect(Locator.attr("data-state", "closing")).toExist()
          .mounted(WatchAnimationEnd, "canvas-shapes-panel-enter")
          .mounted(WatchAnimationEnd, "canvas-shapes-panel-exit")
          .emitted(ShapesPanelEvents.ExitCompleted());
      }),
    ));
});
