import { describe, test } from "bun:test";
import { HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";

import { documentFitBounds } from "../../navigation/canvas-viewport";
import type { InteractiveCanvasDocument } from "../../state/schema";
import { StageInputResult, TrackStageInput } from "../stage-input";
import { StageHarness } from "./canvas-stage-test-utils.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "harness-scene",
  mode: "diagram",
  objects: [
    { id: "a", type: "process", text: "A", geometry: { x: 40, y: 40, width: 160, height: 80 } },
    { id: "b", type: "process", text: "B", geometry: { x: 320, y: 40, width: 160, height: 80 } },
  ],
  connections: [{ id: "wire", from: { objectId: "a" }, to: { objectId: "b" } }],
};

const world = Locator.className("interactive-canvas-world-layer");
/** Object A's button (its resize handles carry its id too). */
const objectA = Locator.and(Locator.attr("data-canvas-object-id", "a"), Locator.attr("data-canvas-object-type", "process"));
const viewport = { x: 10, y: 20, zoom: 2 };

describe("StageHarness", () => {
  test("scene: draws the stage from plain args, with the editor's selection feedback", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(StageHarness, {
        args: { document: board, viewport, selectedObjectIds: ["a"], selectedConnectionId: "wire" },
      });
      s.expect(Locator.attr("data-canvas-stage", "true")).toExist()
        .expect(world).toHaveStyle({ transform: "translate(-20px, -40px) scale(2)" })
        .expect(objectA).toHaveAttribute("data-selected", "true")
        .expect(Locator.attr("data-canvas-connection-group", "wire")).toExist()
        .expect(Locator.attr("data-canvas-connection-trim", "wire")).toExist()
        .expect(objectA).toHaveAttribute("data-editable", false)
        // The selected object's handles, from the screen feedback.
        .expect(Locator.attr("data-canvas-handle", "se")).toExist()
        .expectLazyReused();
    })));

  test("scene: with input it issues the stage input mount and follows the viewport it reports", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(StageHarness, {
        args: { document: board, viewport, input: { pointer: true, panOnPlainDrag: true } },
      });
      const args = {
        viewport,
        navigation: true,
        panOnPlainDrag: true,
        wheelZoom: false,
        pointer: true,
        clicks: false,
        objectContextMenu: false,
        canvasContextMenu: false,
        claimPrimaryPress: false,
        fitKey: "harness-scene",
        fitBounds: documentFitBounds(board),
      };
      s.expectMount(TrackStageInput(args))
        .expect(objectA).toHaveAttribute("data-editable", "true")
        .mounted(TrackStageInput, StageInputResult.ViewportChanged({ viewport: { x: 0, y: 0, zoom: 1 } }))
        .expectMount(TrackStageInput({ ...args, viewport: { x: 0, y: 0, zoom: 1 } }))
        .expect(world).toHaveStyle({ transform: "translate(0px, 0px) scale(1)" });
    })));
});
