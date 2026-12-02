/**
 * The overlay test host as a scene: the slot editor seats its textarea with
 * the slot's line box, typing reaches the host's draft, and Enter records a
 * commit of that draft.
 */
import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { objectDefFor } from "../../../../../objects/object-def";
import { resolveTextSlot, slotLineHeightPx } from "../../../../../objects/text-slots";
import type { InteractiveCanvasObject } from "../../../../../state/schema";
import { resolveCanvasStyle } from "../../../../../theme/canvas-style-context";
import { SeatTextEditor } from "../focus-mounts";
import { OverlayHost } from "./overlay-host";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const style = resolveCanvasStyle();
const PROCESS: InteractiveCanvasObject = {
  id: "p1",
  type: "process",
  text: "Step",
  geometry: { x: 100, y: 200, width: 220, height: 140 },
  style: { shape: "rounded-rect" },
};
const lineBox = slotLineHeightPx(resolveTextSlot(objectDefFor(PROCESS)!.textSlot!, PROCESS, 1, { canvasStyle: style }).typography);

describe("OverlayHost", () => {
  test("scene: the slot editor seats, edits the host draft and commits it on Enter", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(OverlayHost, { target: PROCESS, initialValue: "Step", style, zoom: 1, atRest: "none" });
      const textarea = HtmlLocator.role("textbox", { name: "Object text" });
      s.expectMount(SeatTextEditor({ value: "Step", selectOnFocus: true, fitMinHeightPx: lineBox }))
        .expect(textarea).toHaveValue("Step")
        .type(textarea, "Renamed")
        .expectMount(SeatTextEditor({ value: "Renamed", selectOnFocus: true, fitMinHeightPx: lineBox }))
        .keydown(textarea, "Enter")
        .expectDefaultPrevented()
        .expect(Locator.attr("data-host-commits", JSON.stringify(["Renamed"]))).toExist();
    })));
});
