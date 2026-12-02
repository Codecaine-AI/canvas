import { describe, expect, test } from "bun:test";
import { HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";

import { AnchorDot, AnchorDotEvents, HIT_TARGET_PX, type AnchorDotProps } from "./AnchorDots.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props: AnchorDotProps = {
  objectId: "a",
  anchor: "right",
  x: 140,
  y: 30,
  interactive: true,
  visible: true,
  active: false,
  accent: "#0d99ff",
  surface: "#ffffff",
};
const port = Locator.attr("data-canvas-port", "right");
const dot = Locator.and(Locator.attr("aria-hidden", "true"), Locator.tag("div"));
const arrow = Locator.tag("span");

describe("AnchorDot", () => {
  test("scene: at rest a small ringed dot with the port's hit attributes and no arrow", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(AnchorDot, props);
      s.expect(port).toHaveAttribute("data-canvas-object-id", "a")
        .expect(port).toHaveStyle({ left: "140px", top: "30px", pointerEvents: "auto", opacity: "1" })
        .expect(dot).toHaveStyle({ width: "10px", border: "1.5px solid #0d99ff" })
        .expect(arrow).toBeAbsent();
    })));

  test("scene: hover grows the dot, shows the arrow and reports the port; leaving reports null", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(AnchorDot, props);
      s.fire(port, "pointerenter")
        .emitted(AnchorDotEvents.HoveredAnchorChanged({ port: { objectId: "a", anchor: "right" } }))
        .expect(arrow).toExist()
        .expect(arrow).toHaveStyle({ transform: "rotate(45deg)" })
        .fire(port, "pointerleave")
        .emitted(AnchorDotEvents.HoveredAnchorChanged({ port: null }))
        .expect(arrow).toBeAbsent();
    })));

  test("scene: a press fills the dot until the pointer is released anywhere", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(AnchorDot, props);
      s.fire(port, "pointerdown")
        .emitted(AnchorDotEvents.HoveredAnchorChanged({ port: null }))
        .expect(dot).toHaveStyle({ background: "#0d99ff", width: `${HIT_TARGET_PX}px` })
        .expect(arrow).toHaveStyle({ borderTop: "2px solid #ffffff" });
      expect(s.subscriptions.length).toBe(2);
      s.fireDocument("pointerup").expect(arrow).toBeAbsent();
      expect(s.subscriptions).toEqual([]);
    })));

  test("scene: the pulled port renders pressed; below the zoom gate the dot is hidden and inert", () =>
    run(Effect.gen(function*() {
      const s = yield* HtmlScene.make(AnchorDot, { ...props, active: true });
      s.expect(arrow).toExist()
        .props({ ...props, visible: false })
        .expect(port).toHaveStyle({ pointerEvents: "none", opacity: "0" });
    })));
});
