/**
 * applyAgentPatchOperations: the pure fold of a patch onto a document, as a
 * host with no reducer calls it (`@codecaine-ai/canvas/actions`). The reducer
 * path (`canvas.applyAgentPatch`) is covered in agent-patch.test.ts; these
 * cases own what only the pure function promises: the applied and skipped
 * lists, an input document left as it was, and the entity, row-end,
 * cardinality and board-metadata fields a data-model patch carries.
 */
import { describe, expect, it } from "bun:test";

import { applyAgentPatchOperations, type CanvasAgentPatchOperation } from "../actions";
import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../schema";

function entity(id: string, x: number, rows: InteractiveCanvasObject["rows"]): InteractiveCanvasObject {
  return { id, type: "entity", text: id, geometry: { x, y: 0, width: 200, height: 100 }, rows };
}

function board(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "pure-patch",
    title: "Runs",
    mode: "diagram",
    objects: [
      entity("runs", 0, [
        { id: "id", name: "id", type: "text", key: "PK" },
        { id: "parent", name: "parent_run_id", type: "text", key: "FK", optional: true },
      ]),
      entity("sessions", 400, [{ id: "run_id", name: "run_id", type: "text", key: "FK" }]),
    ],
    connections: [{ id: "owns", from: { objectId: "sessions" }, to: { objectId: "runs" } }],
  };
}

describe("applyAgentPatchOperations", () => {
  it("applies each operation in order, and names each skipped one with its position and reason", () => {
    const document = board();
    const operations: CanvasAgentPatchOperation[] = [
      { type: "updateObject", objectId: "ghost", patch: { text: "Nobody" } },
      { type: "updateTitle", title: "Agent runs" },
      { type: "addObject", object: entity("runs", 800, []) },
      { type: "addConnection", connection: { id: "dangling", from: { objectId: "runs" }, to: { objectId: "ghost" } } },
      { type: "removeConnection", connectionId: "owns" },
      { type: "updateTitle", title: "   " },
    ];

    const result = applyAgentPatchOperations(document, operations);

    expect(result.document.title).toBe("Agent runs");
    expect(result.document.connections).toEqual([]);
    expect(result.document.objects.map((object) => object.id)).toEqual(["runs", "sessions"]);
    expect(result.applied).toEqual([operations[1]!, operations[4]!]);
    expect(result.skipped).toEqual([
      { index: 0, operation: operations[0]!, reason: 'no object "ghost" on the board' },
      { index: 2, operation: operations[2]!, reason: 'object id "runs" is already on the board' },
      {
        index: 3,
        operation: operations[3]!,
        reason: 'connection "dangling" ends on "ghost", which is not on the board',
      },
      { index: 5, operation: operations[5]!, reason: "the title is empty: a board is never left nameless" },
    ]);
    expect(result.changedObjectIds).toEqual([]);
    expect(result.changedConnectionIds).toEqual(["owns"]);
    expect(result.changedAnnotationIds).toEqual([]);
  });

  it("skips a repoint to an object that is not on the board", () => {
    const document = board();
    const result = applyAgentPatchOperations(document, [
      { type: "updateConnection", connectionId: "owns", patch: { to: { objectId: "ghost" } } },
    ]);

    expect(result.document).toBe(document);
    expect(result.applied).toEqual([]);
    expect(result.skipped.map(({ index, reason }) => [index, reason])).toEqual([
      [0, 'connection "owns" would end on "ghost", which is not on the board'],
    ]);
  });

  it("leaves the input document as it was, and returns it when nothing changes", () => {
    const document = board();
    const before = structuredClone(document);

    const changed = applyAgentPatchOperations(document, [
      { type: "updateObject", objectId: "runs", patch: { collapsed: true } },
      { type: "removeObject", objectId: "sessions" },
    ]);
    expect(document).toEqual(before);
    expect(changed.document).not.toBe(document);
    // The removal takes the wire on the removed card with it.
    expect(changed.changedObjectIds).toEqual(["runs", "sessions"]);
    expect(changed.changedConnectionIds).toEqual(["owns"]);

    // An operation the document already satisfies applied, and changed nothing.
    const settled = applyAgentPatchOperations(document, [{ type: "updateTitle", title: "Runs" }]);
    expect(settled.document).toBe(document);
    expect(settled.applied).toHaveLength(1);
    expect(settled.skipped).toEqual([]);

    const refused = applyAgentPatchOperations(document, [{ type: "removeObject", objectId: "ghost" }]);
    expect(refused.document).toBe(document);
    expect(refused.applied).toEqual([]);
    expect(refused.skipped.map((skip) => skip.index)).toEqual([0]);
  });

  it("writes an entity card's fields, a wire's row ends and marks, and the board's notation, and clears each on null", () => {
    const set = applyAgentPatchOperations(board(), [
      { type: "updateBoardMeta", meta: { family: "data-model", cardinalityNotation: "crows-foot" } },
      {
        type: "updateObject",
        objectId: "runs",
        patch: {
          rows: [
            { id: "parent", name: "parent_id", type: "text", key: "FK" },
            { id: "id", name: "id", type: "text", key: "PK" },
          ],
          collapsed: true,
          stereotype: "table",
          methods: ["close(): void"],
          stateShapeRef: "docs://runs",
        },
      },
      {
        type: "updateConnection",
        connectionId: "owns",
        patch: {
          from: { objectId: "sessions", rowId: "run_id", anchor: "left" },
          to: { objectId: "runs", rowId: "id", anchor: "right" },
          cardinality: { from: "0..*", to: "1" },
        },
      },
      {
        type: "addConnection",
        connection: {
          id: "parent-of",
          from: { objectId: "runs", rowId: "parent" },
          to: { objectId: "runs", rowId: "id" },
          cardinality: { from: "0..*", to: "0..1" },
        },
      },
    ]);

    expect(set.skipped).toEqual([]);
    expect(set.document.family).toBe("data-model");
    expect(set.document.cardinalityNotation).toBe("crows-foot");
    const runs = set.document.objects.find((object) => object.id === "runs")!;
    expect(runs.rows?.map((row) => `${row.id}:${row.name}`)).toEqual(["parent:parent_id", "id:id"]);
    expect(runs).toMatchObject({
      collapsed: true,
      stereotype: "table",
      methods: ["close(): void"],
      stateShapeRef: "docs://runs",
    });
    expect(set.document.connections).toEqual([
      {
        id: "owns",
        from: { objectId: "sessions", rowId: "run_id", anchor: "left" },
        to: { objectId: "runs", rowId: "id", anchor: "right" },
        cardinality: { from: "0..*", to: "1" },
      },
      {
        id: "parent-of",
        from: { objectId: "runs", rowId: "parent" },
        to: { objectId: "runs", rowId: "id" },
        cardinality: { from: "0..*", to: "0..1" },
      },
    ]);

    // The clears, as they cross JSON: null.
    const cleared = applyAgentPatchOperations(set.document, JSON.parse(JSON.stringify([
      { type: "updateBoardMeta", meta: { cardinalityNotation: null } },
      {
        type: "updateObject",
        objectId: "runs",
        patch: { collapsed: null, stereotype: null, methods: null, stateShapeRef: null },
      },
      { type: "updateConnection", connectionId: "owns", patch: { cardinality: null } },
    ])) as CanvasAgentPatchOperation[]);

    const saved = JSON.parse(JSON.stringify(cleared.document)) as InteractiveCanvasDocument;
    // The family was not named, so it stays.
    expect(saved.family).toBe("data-model");
    expect("cardinalityNotation" in saved).toBe(false);
    const savedRuns = saved.objects.find((object) => object.id === "runs")!;
    expect(Object.keys(savedRuns).sort()).toEqual(["geometry", "id", "parentId", "rows", "text", "type"]);
    expect("cardinality" in saved.connections.find((connection) => connection.id === "owns")!).toBe(false);
  });
});
