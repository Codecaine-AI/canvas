// Annotation mode through the mounted CanvasEditor, and the pins and the
// popup on their own. The mode's pure model (the React `useAnnotateMode`
// hook) is in annotate-model.test.ts.
import { afterEach, describe, expect, it, mock } from "bun:test";
import { fireEvent, screen } from "@testing-library/dom";
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import type { InteractiveCanvasAnnotation, InteractiveCanvasDocument } from "../../../../../state/schema";
import { resolveCanvasStyle } from "../../../../../theme/canvas-style-context";
import { mountView, unmountViews } from "../../../../__tests__/canvas-stage-test-utils";
import { worldToScreen } from "../../../../viewport";
import {
  changedDocuments,
  keyDown,
  lastEditorState,
  mountEditor,
  settle,
  stubStageSize,
  unmountEditors,
} from "../../../__tests__/editor-mount";
import { AnnotationPins } from "../AnnotationPins";
import { AnnotationPopup, type AnnotationPopupProps } from "../AnnotationPopup";
import { annotationTargetLabel } from "../target-label";

const canvasDocument: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "annotate-test",
  mode: "diagram",
  objects: [
    {
      id: "object-a",
      type: "process",
      text: "Object A",
      geometry: { x: 20, y: 20, width: 200, height: 100 },
    },
    {
      id: "section-a",
      type: "section",
      text: "Section A",
      geometry: { x: 300, y: 40, width: 400, height: 300 },
    },
  ],
  connections: [],
};

let restoreSize: (() => void) | null = null;

afterEach(async () => {
  await unmountViews();
  await unmountEditors();
  restoreSize?.();
  restoreSize = null;
});

/** The editor on a measured 900x650 stage, with what a test reads from it. */
async function mountAnnotateEditor(document: InteractiveCanvasDocument = canvasDocument) {
  restoreSize = stubStageSize(900, 650);
  const { container, events } = await mountEditor({ document });
  const stage = container.querySelector("[data-canvas-stage]") as HTMLElement;
  const state = () => lastEditorState(events);
  /** The client point of a world point, under the live camera. */
  const at = (x: number, y: number) => {
    const point = worldToScreen(state().viewport, { x, y });
    return { clientX: point.x, clientY: point.y };
  };
  const objectA = () => container.querySelector('[data-canvas-object-layer] [data-canvas-object-id="object-a"]')!;
  return { container, events, stage, state, at, objectA };
}

async function press(target: Element, init: PointerEventInit) {
  fireEvent.pointerDown(target, { button: 0, pointerId: 1, ...init });
  await settle();
}

/** Types `value` into a field, as one input event. */
async function type(field: Element, value: string) {
  fireEvent.input(field, { target: { value } });
  await settle();
}

async function pressKey(field: Element, init: KeyboardEventInit) {
  fireEvent.keyDown(field, init);
  await settle();
}

/** Mounts the popup alone. The mocks get its events, as the React callback props did. */
async function mountPopup(props: AnnotationPopupProps) {
  const onSave = mock((_body: string) => {});
  const onCancel = mock(() => {});
  const onReply = mock((_body: string) => {});
  await mountView(AnnotationPopup, props, {
    onEmit: (event) => {
      if (event._tag === "RequestedSave") onSave(event.body);
      else if (event._tag === "RequestedCancel") onCancel();
      else onReply(event.body);
    },
  });
  return { onSave, onCancel, onReply };
}

describe("annotation mode authoring", () => {
  it("sets the hover highlight target and clears it when the pointer leaves", async () => {
    const { container, stage, at, objectA } = await mountAnnotateEditor();
    await keyDown({ key: "e" });

    fireEvent.pointerMove(objectA(), { pointerId: 1, ...at(40, 50) });
    await settle();
    expect(
      container.querySelector("[data-canvas-hover-highlight='true']")?.getAttribute("data-canvas-object-id"),
    ).toBe("object-a");

    fireEvent.pointerLeave(stage);
    await settle();
    expect(container.querySelector("[data-canvas-hover-highlight='true']")).toBeNull();
  });

  it("selects the object, names it in the popup, and Enter saves an agent request", async () => {
    const { container, events, state, at, objectA } = await mountAnnotateEditor();
    await keyDown({ key: "e" });

    await press(objectA(), at(40, 50));
    const textarea = screen.getByPlaceholderText("Note for the agent…") as HTMLTextAreaElement;
    expect(window.document.activeElement).toBe(textarea);
    const label = container.querySelector("[data-annotation-target-label]")!;
    expect(label.textContent).toBe("Object A");
    expect(label.getAttribute("data-annotation-target-label")).toBe("");
    // The press selected the object.
    expect(state().selection).toEqual({ kind: "objects", objectIds: ["object-a"] });
    expect(changedDocuments(events)).toEqual([]);

    await type(textarea, "Make this more concise");
    await pressKey(textarea, { key: "Enter" });

    // Enter added the agent request, and the object is selected again.
    const saved = changedDocuments(events);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.annotations).toHaveLength(1);
    expect(saved[0]!.annotations![0]).toMatchObject({
      target: { kind: "object", objectId: "object-a" },
      body: "Make this more concise",
      intent: "agent-request",
    });
    expect(state().selection).toEqual({ kind: "objects", objectIds: ["object-a"] });
    expect(screen.queryByPlaceholderText("Note for the agent…")).toBeNull();
  });

  it("Escape cancels the popup while Shift+Enter leaves it open", async () => {
    const { onSave, onCancel } = await mountPopup({ anchor: { x: 10, y: 20 }, targetLabel: "Object A" });
    const textarea = screen.getByPlaceholderText("Note for the agent…");
    await type(textarea, "Line one");
    await pressKey(textarea, { key: "Enter", shiftKey: true });
    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();

    await pressKey(textarea, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("shows quiet guidance instead of a popup after an empty-canvas click", async () => {
    const { stage, state, at, objectA } = await mountAnnotateEditor();
    // Something is selected, so the empty-canvas click has a selection to clear.
    await press(objectA(), at(120, 70));
    fireEvent.pointerUp(objectA(), { button: 0, pointerId: 1, ...at(120, 70) });
    await settle();
    expect(state().selection).toEqual({ kind: "objects", objectIds: ["object-a"] });
    await keyDown({ key: "e" });

    await press(stage, at(760, 520));

    expect(screen.getByRole("status").textContent).toBe("Click an object to pin a note");
    expect(screen.queryByPlaceholderText("Note for the agent…")).toBeNull();
    expect(state().selection).toEqual({ kind: "none" });
  });

  it("labels sections by name and falls back to the object type", () => {
    expect(annotationTargetLabel(canvasDocument.objects[1]!)).toBe('Section "Section A"');
    expect(
      annotationTargetLabel({
        ...canvasDocument.objects[0]!,
        text: "",
      }),
    ).toBe("Process");
  });
});

describe("CanvasEditor annotation authoring", () => {
  it("E enters annotation mode, click + Enter adds an agent request, and E toggles back", async () => {
    const { container, events, stage, state, at, objectA } = await mountAnnotateEditor();

    await keyDown({ key: "e" });
    expect(state().tool).toBe("annotation");
    expect(stage.style.cursor).toBe("crosshair");

    await press(objectA(), at(120, 70));
    const textarea = screen.getByPlaceholderText("Note for the agent…");
    expect(container.querySelector("[data-annotation-target-label]")?.textContent).toBe("Object A");
    expect(state().selection).toEqual({
      kind: "objects",
      objectIds: ["object-a"],
    });
    expect(container.querySelector("[data-canvas-selection-box='true']")).toBeTruthy();
    await type(textarea, "Make this more concise");
    await pressKey(textarea, { key: "Enter" });

    const latestDocument = changedDocuments(events).at(-1);
    expect(latestDocument?.annotations).toHaveLength(1);
    expect(latestDocument?.annotations?.[0]).toMatchObject({
      target: { kind: "object", objectId: "object-a" },
      body: "Make this more concise",
      intent: "agent-request",
      status: "open",
    });
    expect(state().tool).toBe("annotation");
    expect(state().selection).toEqual({
      kind: "objects",
      objectIds: ["object-a"],
    });
    expect(screen.queryByPlaceholderText("Note for the agent…")).toBeNull();

    await keyDown({ key: "e" });
    expect(state().tool).toBe("select");
  });

  it("popup Escape cancels only the popup, then a second Escape exits annotation mode", async () => {
    const { state, at, objectA } = await mountAnnotateEditor();

    await keyDown({ key: "e" });
    await press(objectA(), at(120, 70));

    await pressKey(screen.getByPlaceholderText("Note for the agent…"), { key: "Escape" });
    expect(screen.queryByPlaceholderText("Note for the agent…")).toBeNull();
    expect(state().tool).toBe("annotation");
    expect(state().selection).toEqual({
      kind: "objects",
      objectIds: ["object-a"],
    });

    await keyDown({ key: "Escape" });
    expect(state().tool).toBe("select");
  });

  it("clicking a preloaded open pin selects it and Delete removes the annotation", async () => {
    const documentWithPin: InteractiveCanvasDocument = {
      ...canvasDocument,
      annotations: [
        {
          id: "delete-me",
          target: { kind: "object", objectId: "object-a" },
          intent: "agent-request",
          body: "Remove after selection",
          status: "open",
          createdBy: "human",
          replies: [],
        },
      ],
    };
    const { container, events, state } = await mountAnnotateEditor(documentWithPin);

    const pin = container.querySelector('[data-annotation-pin="delete-me"]')!;
    fireEvent.click(pin);
    await settle();
    expect(state().selection).toEqual({
      kind: "annotation",
      annotationId: "delete-me",
    });

    await keyDown({ key: "Delete" });
    expect(container.querySelector('[data-annotation-pin="delete-me"]')).toBeNull();
    expect(changedDocuments(events).at(-1)?.annotations).toEqual([]);
    expect(state().selection).toEqual({ kind: "none" });
  });
});

describe("annotation pins", () => {
  const pinDocument: InteractiveCanvasDocument = {
    ...canvasDocument,
    annotations: [
      {
        id: "open-agent-note",
        target: { kind: "object", objectId: "object-a" },
        intent: "agent-request",
        body: "Align this with the section",
        status: "open",
        createdBy: "human",
        replies: [],
      },
      {
        id: "resolved-agent-note",
        target: { kind: "object", objectId: "object-a" },
        intent: "agent-request",
        body: "Already handled",
        status: "resolved",
        createdBy: "human",
        replies: [],
      },
      {
        id: "ordinary-note",
        target: { kind: "object", objectId: "object-a" },
        intent: "note",
        body: "A regular note",
        status: "open",
        createdBy: "human",
        replies: [],
      },
    ],
  };

  const agentThreadDocument: InteractiveCanvasDocument = {
    ...canvasDocument,
    annotations: [
      {
        id: "agent-question",
        target: { kind: "object", objectId: "object-a" },
        intent: "agent-request",
        body: "Is this the retry path?",
        status: "open",
        createdBy: "agent",
        replies: [{ id: "reply-1", author: "human", body: "yes, the retry path" }],
      },
    ],
  };

  /** A board's pins with nothing selected, as plain test data. */
  type PinsArgs = { readonly document: InteractiveCanvasDocument; readonly zoom?: number };
  const PinsHostMessage = UiSchema.TaggedEnum({ SelectedAnnotation: { annotationId: Schema.String } });
  const AnnotatePinsHost = Html.component({
    name: "AnnotatePinsHost",
    props: Schema.Struct({
      args: Schema.declare((value: unknown): value is PinsArgs => typeof value === "object" && value !== null),
    }),
    model: Schema.Null,
    message: PinsHostMessage,
  }).make({
    init: () => null,
    // The pin's click is covered by annotation-pins.test.ts and the editor test above.
    update: { SelectedAnnotation: ($) => $.model },
    view: (h) =>
      AnnotationPins(h, {
        document: h.props.args.document,
        selection: { kind: "none" },
        zoom: h.props.args.zoom,
        style: resolveCanvasStyle(),
        onSelectAnnotation: (annotationId) => PinsHostMessage.SelectedAnnotation({ annotationId }),
      }),
  });

  it("renders only open agent-request object pins at the target top-right", async () => {
    const { container } = await mountView(AnnotatePinsHost, { args: { document: pinDocument, zoom: 2 } });
    const pins = container.querySelectorAll("[data-annotation-pin]");
    expect(pins).toHaveLength(1);
    const pin = pins[0] as HTMLButtonElement;
    expect(pin.title).toBe("Align this with the section");
    expect(pin.style.left).toBe("220px");
    expect(pin.style.top).toBe("20px");
    expect(pin.style.transform).toContain("scale(0.5)");
    expect(pin.style.pointerEvents).toBe("auto");
  });

  it("gives an agent-opened thread its own pin treatment in the same pin language", async () => {
    const agentThread = await mountView(AnnotatePinsHost, { args: { document: agentThreadDocument } });
    const pin = agentThread.container.querySelector('[data-annotation-pin="agent-question"]') as HTMLButtonElement;
    // One root at a time: the pin keeps what it was drawn with.
    await agentThread.unmount();
    const requestPin = (await mountView(AnnotatePinsHost, { args: { document: pinDocument } })).container.querySelector(
      '[data-annotation-pin="open-agent-note"]',
    ) as HTMLButtonElement;

    expect(pin.dataset["annotationAuthor"]).toBe("agent");
    expect(pin.dataset["annotationTurns"]).toBe("2");
    expect(pin.textContent).toBe("?");
    expect(pin.getAttribute("aria-label")).toBe("Agent question: Is this the retry path?");
    expect(pin.title).toBe("Agent: Is this the retry path?\nYou: yes, the retry path");
    // Same pin language: only the fill and glyph differ.
    expect(pin.style.background).not.toBe(requestPin.style.background);
    expect(pin.style.width).toBe(requestPin.style.width);
    expect(pin.style.borderRadius).toBe(requestPin.style.borderRadius);
  });
});

describe("annotation thread popup", () => {
  const thread: InteractiveCanvasAnnotation = {
    id: "agent-question",
    target: { kind: "object", objectId: "object-a" },
    intent: "agent-request",
    body: "Is this the retry path?",
    status: "open",
    createdBy: "agent",
    replies: [{ id: "reply-1", author: "human", body: "yes" }],
  };

  it("renders the transcript oldest first and posts a reply on Enter", async () => {
    const { onReply, onSave } = await mountPopup({ anchor: { x: 0, y: 0 }, targetLabel: "Object A", thread });

    const turns = [...document.querySelectorAll("[data-annotation-turn]")].map((turn) => turn.textContent);
    expect(turns).toEqual(["AgentIs this the retry path?", "Youyes"]);

    const box = screen.getByLabelText("Reply to the agent");
    await type(box, "the retry path");
    await pressKey(box, { key: "Enter" });

    expect(onReply).toHaveBeenCalledWith("the retry path");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("composes an opening post when the target has no thread", async () => {
    const { onSave } = await mountPopup({ anchor: { x: 0, y: 0 }, targetLabel: "Object A" });

    expect(document.querySelector("[data-annotation-thread]")).toBeNull();
    const box = screen.getByLabelText("Note for the agent");
    await type(box, "Align this");
    await pressKey(box, { key: "Enter" });

    expect(onSave).toHaveBeenCalledWith("Align this");
  });
});
