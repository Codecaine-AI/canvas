import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Effect, type Scope } from "effect";
import { CanvasDock, CanvasDockEvents } from "./CanvasDock.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

describe("CanvasDock", () => {
  test("scene: hover shows the shortcut tooltip; the shapes button asks to open the panel, then selects", () =>
    run(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(CanvasDock, { activeTool: "select" });
        s.expect(HtmlLocator.role("toolbar", { name: "FigJam tools" })).toExist()
          .expect(HtmlLocator.role("button", { name: "Select" })).toHaveAttribute("aria-pressed", "true")
          .expect(HtmlLocator.role("tooltip")).toBeAbsent()
          .fire(HtmlLocator.role("button", { name: "Hand" }), "pointerenter")
          .expect(HtmlLocator.role("tooltip")).toHaveText("Hand — F")
          .click(HtmlLocator.role("button", { name: "Shapes" }))
          .emitted(CanvasDockEvents.RequestedOpenShapes(), CanvasDockEvents.SelectedTool({ tool: "shapes" }));
      }),
    ));
});
