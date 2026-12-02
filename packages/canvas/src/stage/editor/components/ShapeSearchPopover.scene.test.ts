import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { resolveCanvasStyle } from "../../../theme/canvas-style-context";
import { ShapeSearchPopover, ShapeSearchPopoverEvents } from "./ShapeSearchPopover.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

describe("ShapeSearchPopover", () => {
  test("scene: typing filters by label and keyword, a click picks the shape type", () =>
    run(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ShapeSearchPopover, { canvasStyle: resolveCanvasStyle() });
        s.expect(HtmlLocator.role("dialog", { name: "Search for a shape" })).toExist()
          .type(HtmlLocator.role("textbox", { name: "Search for a shape" }), "subroutine")
          .expect(Locator.attr("data-shape-entry")).toHaveCount(1)
          .click(HtmlLocator.role("button", { name: "Predefined process" }))
          .emitted(ShapeSearchPopoverEvents.Picked({ shapeType: "predefined-process" }))
          .type(HtmlLocator.role("textbox", { name: "Search for a shape" }), "zzz")
          .expect(Locator.text("No shapes found")).toExist();
      }),
    ));
});
