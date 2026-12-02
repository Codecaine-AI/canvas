import { describe, expect, test } from "bun:test";
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";

import { resolveDomHit } from "../../../../stage-input";
import { resolveHit } from "../../../pipeline/interaction-pipeline";
import { canvasThemePreset } from "../../../../../theme/canvas-style";
import {
  ANNOTATION_HINT_DURATION_MS,
  EMPTY_CANVAS_HINT,
  annotatePointerDown,
  annotatePointerMove,
  annotationHintExpired,
  annotationPopupThread,
  initialAnnotateModeState,
  reconcileAnnotateMode,
  saveAnnotation,
} from "../annotate-model";

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "caption",
  mode: "diagram",
  objects: [{
    id: "icon",
    type: "icon",
    text: "Caption",
    geometry: { x: 0, y: 0, width: 100, height: 100 },
  }],
  connections: [],
};
const style = canvasThemePreset("figjam");

/** The stage DOM the annotate hit walks: an object button with its caption inside. */
function captionElement(): Element {
  const object = document.createElement("div");
  object.setAttribute("data-canvas-object-id", "icon");
  const caption = document.createElement("span");
  caption.setAttribute("data-caption", "");
  caption.textContent = "Caption";
  object.append(caption);
  return caption;
}

describe("annotate mode", () => {
  test.each([
    ["icon body", { x: 50, y: 50 }],
    ["FigJam caption", { x: 50, y: 112 }],
  ] as const)("highlights and opens an annotation popup from the %s that selection can hit", (_label, point) => {
    // Annotate takes the same hit the selection pipeline resolves.
    const hit = resolveHit(resolveDomHit(captionElement()), board, point, { canvasStyle: style });
    expect(hit).toEqual({ kind: "object", objectId: "icon" });

    const hovered = annotatePointerMove(initialAnnotateModeState, hit);
    expect(hovered.hoveredObjectId).toBe("icon");

    const { state, actions, startsHintTimer } = annotatePointerDown(hovered, { button: 0, hit, anchor: point });
    expect(state.popup).toEqual({ objectId: "icon", anchor: point });
    expect(state.hoveredObjectId).toBeNull();
    expect(actions).toEqual([{ type: "canvas.select", selection: { kind: "objects", objectIds: ["icon"] } }]);
    expect(startsHintTimer).toBe(false);
  });

  test("a press that misses every object clears the selection and shows the hint until its timer ends", () => {
    const anchor = { x: 400, y: 300 };
    const { state, actions, startsHintTimer } = annotatePointerDown(initialAnnotateModeState, {
      button: 0,
      hit: { kind: "canvas" },
      anchor,
    });
    expect(state.popup).toBeNull();
    expect(state.hint).toEqual({ anchor, message: EMPTY_CANVAS_HINT });
    expect(actions).toEqual([{ type: "canvas.select", selection: { kind: "none" } }]);
    expect(startsHintTimer).toBe(true);
    expect(ANNOTATION_HINT_DURATION_MS).toBe(1_600);
    expect(annotationHintExpired(state).hint).toBeNull();
  });

  test("a secondary press does nothing", () => {
    const step = annotatePointerDown(initialAnnotateModeState, {
      button: 2,
      hit: { kind: "object", objectId: "icon" },
      anchor: { x: 1, y: 1 },
    });
    expect(step.state).toBe(initialAnnotateModeState);
    expect(step.actions).toEqual([]);
  });

  test("saving adds an agent request and keeps the clicked object selected; an empty note does nothing", () => {
    const opened = annotatePointerDown(initialAnnotateModeState, {
      button: 0,
      hit: { kind: "object", objectId: "icon" },
      anchor: { x: 10, y: 10 },
    }).state;
    expect(saveAnnotation(opened, "   ").actions).toEqual([]);
    const saved = saveAnnotation(opened, "  Make it bigger ");
    expect(saved.state.popup).toBeNull();
    expect(saved.actions).toEqual([
      {
        type: "canvas.addAnnotation",
        target: { kind: "object", objectId: "icon" },
        body: "Make it bigger",
        intent: "agent-request",
      },
      { type: "canvas.select", selection: { kind: "objects", objectIds: ["icon"] } },
    ]);
  });

  test("leaving the mode resets it, and a popup whose object left the document closes", () => {
    const opened = annotatePointerDown(initialAnnotateModeState, {
      button: 0,
      hit: { kind: "object", objectId: "icon" },
      anchor: { x: 10, y: 10 },
    }).state;
    expect(reconcileAnnotateMode(opened, { enabled: true, document: board })).toBe(opened);
    expect(reconcileAnnotateMode(opened, { enabled: false, document: board })).toEqual(initialAnnotateModeState);
    expect(reconcileAnnotateMode(opened, { enabled: true, document: { ...board, objects: [] } }).popup).toBeNull();
  });

  test("the popup reopens the open thread already on its object", () => {
    const thread = {
      id: "a1",
      body: "Why?",
      target: { kind: "object" as const, objectId: "icon" },
      status: "open" as const,
      intent: "agent-request" as const,
      createdBy: "agent" as const,
      createdAt: "2026-12-02T00:00:00.000Z",
      replies: [],
    };
    const opened = annotatePointerDown(initialAnnotateModeState, {
      button: 0,
      hit: { kind: "object", objectId: "icon" },
      anchor: { x: 10, y: 10 },
    }).state;
    expect(annotationPopupThread(opened, { ...board, annotations: [thread] })).toEqual(thread);
    expect(annotationPopupThread(opened, { ...board, annotations: [{ ...thread, status: "resolved" }] })).toBeUndefined();
  });
});
