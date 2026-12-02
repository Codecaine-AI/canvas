/**
 * The annotation pins: one chip per open agent request on a live object, the
 * agent's questions marked apart, a transcript title once a thread has
 * replies, and a click that asks to select its thread.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen } from "@testing-library/dom";
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
import type { InteractiveCanvasDocument } from "../../../../../state/schema";
import { CanvasSelectionSchema } from "../../../../../state/schema/schemas";
import { resolveCanvasStyle } from "../../../../../theme/canvas-style-context";
import { AnnotationPins } from "../AnnotationPins";

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "pins",
  mode: "diagram",
  objects: [{ id: "p1", type: "process", text: "Step", geometry: { x: 100, y: 40, width: 160, height: 96 } }],
  connections: [],
  annotations: [
    {
      id: "a1",
      target: { kind: "object", objectId: "p1" },
      intent: "agent-request",
      body: "Make it red",
      status: "open",
      createdBy: "human",
      replies: [],
    },
    {
      id: "a2",
      target: { kind: "object", objectId: "p1" },
      intent: "agent-request",
      body: "Which red?",
      status: "open",
      createdBy: "agent",
      replies: [{ id: "r1", author: "human", body: "Brand red", createdAt: "2026-12-02T00:00:00.000Z" }],
    },
    // Not pinned: resolved, or on an object that is gone.
    { id: "a3", target: { kind: "object", objectId: "p1" }, intent: "agent-request", body: "Old", status: "resolved", createdBy: "human", replies: [] },
    { id: "a4", target: { kind: "object", objectId: "gone" }, intent: "agent-request", body: "Lost", status: "open", createdBy: "human", replies: [] },
  ],
};

const PinsHostMessage = UiSchema.TaggedEnum({ SelectedAnnotation: { annotationId: Schema.String } });

const PinsHost = Html.component({
  name: "PinsHost",
  model: Schema.Struct({ selection: CanvasSelectionSchema }),
  message: PinsHostMessage,
}).make({
  init: () => ({ selection: { kind: "none" as const } }),
  update: {
    SelectedAnnotation: ($, { annotationId }) => $.evolve({ selection: { kind: "annotation", annotationId } }),
  },
  view: (h, model) =>
    AnnotationPins(h, {
      document: board,
      selection: model.selection,
      zoom: 2,
      style: resolveCanvasStyle(),
      onSelectAnnotation: (annotationId) => PinsHostMessage.SelectedAnnotation({ annotationId }),
    }),
});

let scope: Scope.Closeable | undefined;

afterEach(async () => {
  if (scope) await Effect.runPromise(Scope.close(scope, Exit.void));
  scope = undefined;
  document.body.innerHTML = "";
});

describe("AnnotationPins", () => {
  it("pins each open request on a live object, and a click selects its thread", async () => {
    const node = document.createElement("div");
    document.body.append(node);
    scope = Scope.makeUnsafe("sequential");
    await Effect.runPromise(BrowserHost.mountEffect(PinsHost, {}, node, { head: false }).pipe(Scope.provide(scope)));

    const group = screen.getByRole("group", { name: "Annotation threads" });
    expect(group.getAttribute("data-canvas-chrome")).toBe("true");
    const note = screen.getByRole("button", { name: "Agent note: Make it red" });
    const question = screen.getByRole("button", { name: "Agent question: Which red?" });
    expect(group.querySelectorAll("[data-annotation-pin]")).toHaveLength(2);

    expect(note.textContent).toBe("◉");
    expect(note.getAttribute("title")).toBe("Make it red");
    expect(note.getAttribute("data-annotation-turns")).toBe("1");
    expect(note.style.left).toBe("260px");
    expect(note.style.top).toBe("40px");
    expect(note.style.transform).toBe("translate(-50%, -50%) scale(0.5)");
    expect(question.textContent).toBe("?");
    expect(question.getAttribute("data-annotation-author")).toBe("agent");
    expect(question.getAttribute("title")).toBe("Agent: Which red?\nYou: Brand red");

    expect(question.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(question);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(question.getAttribute("aria-pressed")).toBe("true");
    expect(note.getAttribute("aria-pressed")).toBe("false");
  });
});
