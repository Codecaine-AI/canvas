import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Effect, type Scope } from "effect";
import { ZoomControls, ZoomControlsEvents } from "./ZoomControls.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

describe("ZoomControls", () => {
  test("scene: the pill asks to zoom, shows the rounded level and labels each button on hover", () =>
    run(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ZoomControls, { zoomPercent: 1.254 });
        s.expect(HtmlLocator.role("group", { name: "Zoom controls" })).toExist()
          .expect(HtmlLocator.role("button", { name: "Zoom level 125%" })).toHaveText("125%")
          .fire(HtmlLocator.role("button", { name: "Zoom in" }), "pointerenter")
          .expect(HtmlLocator.role("tooltip")).toHaveText("Zoom in")
          .click(HtmlLocator.role("button", { name: "Zoom in" }))
          .emitted(ZoomControlsEvents.RequestedZoomIn())
          .expect(HtmlLocator.role("tooltip")).toBeAbsent()
          .click(HtmlLocator.role("button", { name: "Zoom out" }))
          .emitted(ZoomControlsEvents.RequestedZoomOut())
          .click(HtmlLocator.role("button", { name: "Zoom level 125%" }))
          .emitted(ZoomControlsEvents.ZoomPercentClicked());
      }),
    ));
});
