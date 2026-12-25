import { expect, test } from "bun:test";
import {
  createInteractiveCanvasState,
  reduceInteractiveCanvasState,
  type CanvasAction,
} from "@codecaine-ai/canvas/actions";
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";

const document: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "cascade",
  mode: "diagram",
  objects: [
    { id: "a", type: "rectangle", text: "", geometry: { x: 0, y: 0, width: 100, height: 100 } },
    { id: "b", type: "rectangle", text: "", geometry: { x: 300, y: 0, width: 100, height: 100 } },
    { id: "c", type: "rectangle", text: "", geometry: { x: 600, y: 0, width: 100, height: 100 } },
  ],
  connections: [
    { id: "ab", from: { objectId: "a", anchor: "right" }, to: { objectId: "b", anchor: "left" } },
    { id: "bc", from: { objectId: "b", anchor: "right" }, to: { objectId: "c", anchor: "left" } },
  ],
  annotations: [
    { id: "on-ab", target: { kind: "connection", connectionId: "ab" }, body: "A note on AB", createdBy: "human", intent: "note", status: "open", replies: [] },
    { id: "on-bc", target: { kind: "connection", connectionId: "bc" }, body: "A note on BC", createdBy: "human", intent: "note", status: "open", replies: [] },
  ],
};

test.each([
  ["deleting the connector", { kind: "connection", connectionId: "ab" }],
  ["deleting its endpoint", { kind: "objects", objectIds: ["a"] }],
] as const)("%s removes its annotation without removing other annotations", (_name, selection) => {
  const initial = createInteractiveCanvasState(document);
  const selected = reduceInteractiveCanvasState(initial, {
    type: "canvas.select",
    selection: selection.kind === "connection"
      ? selection
      : { kind: "objects", objectIds: [...selection.objectIds] },
  });
  const deleted = reduceInteractiveCanvasState(selected, { type: "canvas.deleteSelection" });
  expect(deleted.document.connections.map(({ id }) => id)).toEqual(["bc"]);
  expect(deleted.document.annotations?.map(({ id }) => id)).toEqual(["on-bc"]);

  const undone = reduceInteractiveCanvasState(deleted, { type: "canvas.undo" });
  expect(undone.document).toEqual(initial.document);

  const redone = reduceInteractiveCanvasState(undone, { type: "canvas.redo" });
  expect(redone.document).toEqual(deleted.document);
});

test("deleting an endpoint reports the removed object and connector annotations", () => {
  const initial = createInteractiveCanvasState({
    ...document,
    annotations: [
      ...(document.annotations ?? []),
      { id: "on-a", target: { kind: "object", objectId: "a" }, body: "A note on A", createdBy: "human", intent: "note", status: "open", replies: [] },
      { id: "on-b", target: { kind: "object", objectId: "b" }, body: "A note on B", createdBy: "human", intent: "note", status: "open", replies: [] },
    ],
  });
  const selected = reduceInteractiveCanvasState(initial, {
    type: "canvas.select",
    selection: { kind: "objects", objectIds: ["a"] },
  });
  const deleted = reduceInteractiveCanvasState(selected, { type: "canvas.deleteSelection" });

  expect(deleted.document.annotations?.map(({ id }) => id)).toEqual(["on-bc", "on-b"]);
  expect(deleted.lastChange?.changedAnnotationIds).toEqual(["on-ab", "on-a"]);
  expect(deleted.lastChange?.changedConnectionIds).toEqual(["ab"]);
});

test.each<[string, CanvasAction]>([
  ["the delete key", { type: "canvas.deleteSelection" }],
  ["a connector delete", { type: "canvas.deleteConnection", connectionId: "ab" }],
  ["an agent connector delete", {
    type: "canvas.applyAgentPatch", operations: [{ type: "removeConnection", connectionId: "ab" }],
  }],
  ["an agent object delete", {
    type: "canvas.applyAgentPatch", operations: [{ type: "removeObject", objectId: "a" }],
  }],
])("%s reports the connector and the note it removed", (_name, action) => {
  const selected = reduceInteractiveCanvasState(createInteractiveCanvasState(document), {
    type: "canvas.select",
    selection: { kind: "connection", connectionId: "ab" },
  });

  const deleted = reduceInteractiveCanvasState(selected, action);

  expect(deleted.lastChange?.changedConnectionIds).toEqual(["ab"]);
  expect(deleted.lastChange?.changedAnnotationIds).toEqual(["on-ab"]);
});
