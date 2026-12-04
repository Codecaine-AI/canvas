/**
 * Self-loops in the document model: a connection whose two ends are on one
 * object loads, and every write path keeps it (the validator, a Studio
 * connect, and an agent patch).
 */
import { describe, expect, it } from "bun:test";

import { createInteractiveCanvasState, reduceInteractiveCanvasState } from "../actions";
import { validateInteractiveCanvasDocument, type InteractiveCanvasDocument } from "../schema";

function document(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "self-loop-state",
    mode: "diagram",
    objects: [
      { id: "idle", type: "process", text: "Idle", geometry: { x: 0, y: 0, width: 160, height: 80 } },
      {
        id: "runs",
        type: "entity",
        text: "agent_runs",
        geometry: { x: 320, y: 0, width: 240, height: 128 },
        rows: [
          { id: "r1", name: "id", type: "text", key: "PK" },
          { id: "r2", name: "parent_run_id", type: "text", key: "FK", optional: true },
        ],
      },
    ],
    connections: [],
  };
}

describe("self-loops in the document", () => {
  it("loads a state loop and a row-to-row loop with every field kept", () => {
    const stored = {
      ...document(),
      connections: [
        { id: "retry", from: { objectId: "idle" }, to: { objectId: "idle" }, label: "retry" },
        {
          id: "parent",
          from: { objectId: "runs", rowId: "r2", anchor: "right" },
          to: { objectId: "runs", rowId: "r1", anchor: "right" },
          cardinality: { from: "0..*", to: "0..1" },
        },
      ],
    };
    const result = validateInteractiveCanvasDocument(stored);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [retry, parent] = result.document.connections;
    expect(retry).toMatchObject({ id: "retry", from: { objectId: "idle" }, to: { objectId: "idle" }, label: "retry" });
    expect(parent).toMatchObject({
      id: "parent",
      from: { objectId: "runs", rowId: "r2", anchor: "right" },
      to: { objectId: "runs", rowId: "r1", anchor: "right" },
      cardinality: { from: "0..*", to: "0..1" },
    });
  });

  it("adds a connection from an object to itself", () => {
    const state = reduceInteractiveCanvasState(createInteractiveCanvasState(document()), {
      type: "canvas.addConnection",
      fromObjectId: "idle",
      toObjectId: "idle",
      label: "retry",
    });
    expect(state.document.connections).toHaveLength(1);
    expect(state.document.connections[0]).toMatchObject({
      from: { objectId: "idle" },
      to: { objectId: "idle" },
      label: "retry",
    });
  });

  it("keeps a self-loop an agent patch adds, row ends included", () => {
    const state = reduceInteractiveCanvasState(createInteractiveCanvasState(document()), {
      type: "canvas.applyAgentPatch",
      operations: [
        { type: "addConnection", connection: { id: "retry", from: { objectId: "idle" }, to: { objectId: "idle" } } },
        {
          type: "addConnection",
          connection: {
            id: "parent",
            from: { objectId: "runs", rowId: "r2" },
            to: { objectId: "runs", rowId: "r1" },
          },
        },
      ],
    });
    expect(state.document.connections.map((connection) => [connection.id, connection.from.objectId, connection.to.objectId])).toEqual([
      ["retry", "idle", "idle"],
      ["parent", "runs", "runs"],
    ]);
  });
});
