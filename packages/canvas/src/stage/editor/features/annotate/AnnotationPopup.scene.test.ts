import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import type { InteractiveCanvasAnnotation } from "../../../../state/schema";
import { FocusOnMount } from "../text-editing/focus-mounts";
import { AnnotationPopup, AnnotationPopupEvents } from "./AnnotationPopup";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const thread: InteractiveCanvasAnnotation = {
  id: "a1",
  target: { kind: "object", objectId: "p1" },
  intent: "agent-request",
  body: "Make it bigger",
  status: "open",
  createdBy: "human",
  replies: [{ id: "r1", author: "agent", body: "How much bigger?", createdAt: "2026-12-02T00:00:00.000Z" }],
};

describe("AnnotationPopup", () => {
  test("scene: a new note posts on Enter, Shift+Enter keeps typing, and Escape cancels", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(AnnotationPopup, { anchor: { x: 100, y: 40 }, targetLabel: "Checkout" });
      const note = HtmlLocator.role("textbox", { name: "Note for the agent" });
      s.expectMount(FocusOnMount())
        .expect(Locator.text("Checkout")).toExist()
        .expect(HtmlLocator.role("list", { name: "Annotation thread" })).toBeAbsent()
        // An empty note posts nothing.
        .keydown(note, "Enter")
        .type(note, "Make it red")
        .keydown(note, "Enter", { shift: true })
        .expectIgnored()
        .keydown(note, "Enter")
        .expectDefaultPrevented()
        .emitted(AnnotationPopupEvents.RequestedSave({ body: "Make it red" }))
        .keydown(note, "Escape")
        .emitted(AnnotationPopupEvents.RequestedCancel());
    })));

  test("scene: on an open thread it shows the conversation and posts a reply, then clears the box", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(AnnotationPopup, { anchor: { x: 0, y: 0 }, targetLabel: "Checkout", thread });
      const reply = HtmlLocator.role("textbox", { name: "Reply to the agent" });
      s.expectMount(FocusOnMount())
        .expect(HtmlLocator.role("listitem")).toHaveCount(2)
        .expect(Locator.text("How much bigger?")).toExist()
        .type(reply, "Twice")
        .keydown(reply, "Enter")
        .emitted(AnnotationPopupEvents.RequestedReply({ body: "Twice" }))
        .expect(reply).toHaveValue("");
    })));
});
