import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import type { InteractiveCanvasDocument } from "../../../../state/schema";
import { resolveCanvasStyle } from "../../../../theme/canvas-style-context";
import { Inspector, InspectorEvents, InspectorMessage, type InspectorProps } from "./Inspector";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const document: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "inspector-story",
  mode: "diagram",
  objects: [
    { id: "p1", type: "process", text: "Step", geometry: { x: 0, y: 0, width: 160, height: 96 } },
    { id: "p2", type: "process", text: "Next", geometry: { x: 320, y: 0, width: 160, height: 96 } },
  ],
  connections: [],
};

const props = (objectId: string): InspectorProps => ({
  document,
  selection: { kind: "objects", objectIds: [objectId] },
  style: resolveCanvasStyle(),
});

describe("Inspector", () => {
  test("story: a typed size applies on Enter as one resize, and Escape drops the draft", () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(Inspector, props("p1"));
      s.send(InspectorMessage.UpdatedSize({ field: "width", value: "200" }));
      expect(s.model.widthDraft).toEqual({ objectId: "p1", value: "200" });
      s.send(InspectorMessage.PressedSizeKey({ field: "width", key: "Enter" }))
        .emitted(InspectorEvents.RequestedAction({
          action: { type: "canvas.resizeObject", objectId: "p1", width: 200, height: 96 },
        }));
      expect(s.model.widthDraft).toBeNull();

      s.send(InspectorMessage.UpdatedSize({ field: "height", value: "300" }))
        .send(InspectorMessage.PressedSizeKey({ field: "height", key: "Escape" }));
      expect(s.model.heightDraft).toBeNull();
      // A blur with no draft applies nothing.
      s.send(InspectorMessage.BlurredSize({ field: "height" }));
    })));

  test("story: a draft belongs to its object, so another selection does not apply it", () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(Inspector, props("p1"));
      s.send(InspectorMessage.UpdatedSize({ field: "width", value: "240" }))
        .props(props("p2"))
        .send(InspectorMessage.BlurredSize({ field: "width" }));
      expect(s.model.widthDraft).toEqual({ objectId: "p1", value: "240" });
      // A value that is not a new positive number applies nothing either.
      s.send(InspectorMessage.UpdatedSize({ field: "width", value: "0" }))
        .send(InspectorMessage.BlurredSize({ field: "width" }));
      expect(s.model.widthDraft).toBeNull();
    })));

  test("story: the annotation composer files a trimmed agent request and clears", () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(Inspector, props("p1"));
      s.send(InspectorMessage.UpdatedAnnotationBody({ body: "  Make it red " }))
        .send(InspectorMessage.ClickedAnnotate())
        .emitted(InspectorEvents.RequestedAction({
          action: {
            type: "canvas.addAnnotation",
            target: { kind: "object", objectId: "p1" },
            body: "Make it red",
            intent: "agent-request",
          },
        }));
      expect(s.model.annotationBody).toBe("");
    })));

  test("story: nudges, swatches and delete request their canvas changes", () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(Inspector, props("p1"));
      s.send(InspectorMessage.ClickedMoveLeft())
        .emitted(InspectorEvents.RequestedAction({ action: { type: "canvas.moveSelection", dx: -16, dy: 0 } }))
        .send(InspectorMessage.ClickedMoveDown())
        .emitted(InspectorEvents.RequestedAction({ action: { type: "canvas.moveSelection", dx: 0, dy: 16 } }))
        .send(InspectorMessage.ClickedColorSwatch({ color: "red" }))
        .emitted(InspectorEvents.RequestedColor({ color: "red" }))
        .send(InspectorMessage.ClickedDelete())
        .emitted(InspectorEvents.RequestedAction({ action: { type: "canvas.deleteSelection" } }));
    })));
});
