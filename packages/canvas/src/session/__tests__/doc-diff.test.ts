import { describe, expect, test } from "bun:test";

import { applyAgentPatchOperations } from "../../state/actions";
import type {
  InteractiveCanvasConnection,
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
} from "../../state/schema";

import { diffDocuments } from "../../board/doc-diff";
import { box, connect, makeDocument } from "./synthetic";

describe("diffDocuments", () => {
  test("emits a changed description before entity operations", () => {
    const baseline = {
      ...makeDocument([box("updated", 0, 0)]),
      description: "Before",
    };
    const draft = {
      ...makeDocument([{ ...box("updated", 0, 0), text: "After" }]),
      description: "After",
    };

    expect(diffDocuments(baseline, draft)).toEqual([
      { type: "updateDescription", description: "After" },
      { type: "updateObject", objectId: "updated", patch: { text: "After" } },
    ]);
  });

  test("emits minimal object add, update, and remove operations without parentId", () => {
    const baseline = makeDocument([
      box("removed", 0, 0),
      { ...box("updated", 192, 0), text: "Before", color: "gray", parentId: "old-section" },
      box("kept", 384, 0),
    ]);
    const draft = makeDocument([
      box("kept", 384, 0),
      { ...box("added", 576, 0), parentId: "new-section", color: "green" },
      { ...box("updated", 192, 0), text: "After", color: "gray", parentId: "new-section" },
    ]);

    const operations = diffDocuments(baseline, draft);

    expect(operations).toEqual([
      {
        type: "addObject",
        object: {
          id: "added",
          type: "rectangle",
          text: "added",
          color: "green",
          geometry: { x: 576, y: 0, width: 160, height: 96 },
        },
      },
      { type: "updateObject", objectId: "updated", patch: { text: "After" } },
      { type: "removeObject", objectId: "removed" },
    ]);
    expect(JSON.stringify(operations)).not.toContain("parentId");

    // A type change alone is an update (terminators must survive accept).
    expect(diffDocuments(
      makeDocument([box("a", 0, 0)]),
      makeDocument([{ ...box("a", 0, 0), type: "ellipse" as const }]),
    )).toEqual([
      { type: "updateObject", objectId: "a", patch: { type: "ellipse" } },
    ]);
  });

  test("carries waypoint steering on updateConnection and addConnection as deep copies", () => {
    const baselineConnection: InteractiveCanvasConnection = {
      ...connect("existing", "a", "b"),
      label: "Before",
      style: "solid",
      color: "gray",
      waypoints: [[80, 112]],
    };
    const draftConnection: InteractiveCanvasConnection = {
      ...connect("existing", "a", "b"),
      label: "After",
      style: "dashed",
      color: "blue",
      waypoints: [[320, 240]],
    };
    const addedConnection: InteractiveCanvasConnection = {
      ...connect("added", "b", "a"),
      label: "New",
      waypoints: [[256, 128]],
    };
    const baseline = makeDocument([box("a", 0, 0), box("b", 192, 0)], [baselineConnection]);
    const draft = makeDocument(
      [box("a", 0, 0), box("b", 192, 0)],
      [draftConnection, addedConnection],
    );

    const operations = diffDocuments(baseline, draft);

    expect(operations).toEqual([
      {
        type: "updateConnection",
        connectionId: "existing",
        patch: { label: "After", style: "dashed", color: "blue", waypoints: [[320, 240]] },
      },
      {
        type: "addConnection",
        connection: {
          id: "added",
          from: { objectId: "b" },
          to: { objectId: "a" },
          label: "New",
          waypoints: [[256, 128]],
        },
      },
    ]);
    // Deep copies: emitted waypoints never alias the draft's arrays.
    const [update, add] = operations as [
      Extract<(typeof operations)[number], { type: "updateConnection" }>,
      Extract<(typeof operations)[number], { type: "addConnection" }>,
    ];
    expect(update.patch.waypoints).not.toBe(draftConnection.waypoints);
    expect(update.patch.waypoints![0]).not.toBe(draftConnection.waypoints![0]);
    expect(add.connection.waypoints).not.toBe(addedConnection.waypoints);
    expect(add.connection.waypoints![0]).not.toBe(addedConnection.waypoints![0]);

    // A waypoint-only change emits exactly one update carrying only the waypoints.
    expect(diffDocuments(
      makeDocument(
        [box("a", 0, 0), box("b", 192, 0)],
        [{ ...connect("steered", "a", "b"), waypoints: [[80, 112]] }],
      ),
      makeDocument(
        [box("a", 0, 0), box("b", 192, 0)],
        [{ ...connect("steered", "a", "b"), waypoints: [[320, 240], [400, 240]] }],
      ),
    )).toEqual([
      {
        type: "updateConnection",
        connectionId: "steered",
        patch: { waypoints: [[320, 240], [400, 240]] },
      },
    ]);

    // An added connection carries its labelPosition, deep-copied.
    const pinnedConnection: InteractiveCanvasConnection = {
      ...connect("pinned", "a", "b"),
      label: "handoff",
      labelPosition: { along: 0.75, offset: 20 },
    };
    const pinnedOperations = diffDocuments(
      makeDocument([box("a", 0, 0), box("b", 192, 0)]),
      makeDocument([box("a", 0, 0), box("b", 192, 0)], [pinnedConnection]),
    );
    const pinnedAdd = pinnedOperations[0] as Extract<(typeof pinnedOperations)[number], { type: "addConnection" }>;
    expect(pinnedAdd.type).toBe("addConnection");
    expect(pinnedAdd.connection.labelPosition).toEqual({ along: 0.75, offset: 20 });
    expect(pinnedAdd.connection.labelPosition).not.toBe(pinnedConnection.labelPosition);
  });

  test("clearing waypoints emits a null, the clear that survives the JSON wire", () => {
    const baseline = makeDocument(
      [box("a", 0, 0), box("b", 192, 0)],
      [{ ...connect("steered", "a", "b"), waypoints: [[80, 112]] }],
    );
    const draft = makeDocument(
      [box("a", 0, 0), box("b", 192, 0)],
      [connect("steered", "a", "b")],
    );

    const operations = diffDocuments(baseline, draft);

    expect(operations).toHaveLength(1);
    const operation = operations[0] as Extract<
      (typeof operations)[number],
      { type: "updateConnection" }
    >;
    expect(operation.type).toBe("updateConnection");
    expect(operation.connectionId).toBe("steered");
    // An own undefined would be dropped by JSON on the way to the reducer;
    // the reducer reads the null as "clear the stored steering".
    expect(operation.patch).toEqual({ waypoints: null });
  });

  test("a labelPosition pin diffs like any other authored channel", () => {
    const baseline = makeDocument(
      [box("a", 0, 0), box("b", 192, 0)],
      [{ ...connect("pinned", "a", "b"), label: "handoff" }],
    );
    const draft = makeDocument(
      [box("a", 0, 0), box("b", 192, 0)],
      [{ ...connect("pinned", "a", "b"), label: "handoff", labelPosition: { along: 0.3, offset: -16 } }],
    );

    expect(diffDocuments(baseline, draft)).toEqual([
      {
        type: "updateConnection",
        connectionId: "pinned",
        patch: { labelPosition: { along: 0.3, offset: -16 } },
      },
    ]);
  });

  test("clearing a labelPosition emits a null, the clear that survives the JSON wire", () => {
    const baseline = makeDocument(
      [box("a", 0, 0), box("b", 192, 0)],
      [{ ...connect("pinned", "a", "b"), labelPosition: { along: 0.3 } }],
    );
    const draft = makeDocument(
      [box("a", 0, 0), box("b", 192, 0)],
      [connect("pinned", "a", "b")],
    );

    const operations = diffDocuments(baseline, draft);
    expect(operations).toHaveLength(1);
    const operation = operations[0] as Extract<
      (typeof operations)[number],
      { type: "updateConnection" }
    >;
    expect(operation.patch).toEqual({ labelPosition: null });
  });

  test("orders operation categories deterministically", () => {
    const baseline = makeDocument(
      [box("removed", 0, 0), box("updated", 192, 0), box("kept", 384, 0)],
      [
        { ...connect("changed-connection", "updated", "kept"), label: "Before" },
        connect("removed-connection", "kept", "removed"),
      ],
    );
    const draft = makeDocument(
      [box("kept", 384, 0), box("added", 576, 0), { ...box("updated", 192, 0), text: "After" }],
      [
        { ...connect("changed-connection", "updated", "kept"), label: "After" },
        connect("added-connection", "added", "kept"),
      ],
    );
    expect(diffDocuments(baseline, draft).map((operation) => operation.type)).toEqual([
      "addObject",
      "updateObject",
      "updateConnection",
      "removeConnection",
      "removeObject",
      "addConnection",
    ]);
  });

  test("emits annotation-thread operations last, after every entity operation", () => {
    const baseline = makeDocument([box("kept", 0, 0)]);
    const draft = makeDocument([box("kept", 0, 0), box("added", 320, 0)]);
    draft.annotations = [{
      id: "annotation-1",
      target: { kind: "object", objectId: "added" },
      intent: "agent-request",
      body: "Is this the retry path?",
      status: "open",
      createdBy: "agent",
      replies: [],
    }];

    expect(diffDocuments(baseline, draft).map((operation) => operation.type)).toEqual([
      "addObject",
      "addAnnotation",
    ]);
  });

  test("emits new replies oldest first and a status move for an existing thread", () => {
    const baseline = makeDocument([box("kept", 0, 0)]);
    baseline.annotations = [{
      id: "annotation-1",
      target: { kind: "object", objectId: "kept" },
      intent: "agent-request",
      body: "Split this into two steps",
      status: "open",
      createdBy: "human",
      replies: [{ id: "reply-1", author: "human", body: "prep and run" }],
    }];
    const draft = structuredClone(baseline);
    draft.annotations![0] = {
      ...draft.annotations![0]!,
      status: "applied",
      replies: [
        ...draft.annotations![0]!.replies,
        { id: "reply-2", author: "agent", body: "Split into prep and run" },
      ],
    };

    expect(diffDocuments(baseline, draft)).toEqual([
      {
        type: "appendAnnotationReply",
        annotationId: "annotation-1",
        reply: { id: "reply-2", author: "agent", body: "Split into prep and run" },
      },
      { type: "setAnnotationStatus", annotationId: "annotation-1", status: "applied" },
    ]);
  });

  test("emits nothing for a thread the draft dropped — it rides its target's removal", () => {
    const baseline = makeDocument([box("kept", 0, 0)]);
    baseline.annotations = [{
      id: "annotation-1",
      target: { kind: "object", objectId: "kept" },
      intent: "agent-request",
      body: "Before",
      status: "open",
      createdBy: "human",
      replies: [],
    }];
    const draft = structuredClone(baseline);
    draft.annotations = [];

    expect(diffDocuments(baseline, draft)).toEqual([]);
  });

  test("returns an empty operation list for an unchanged document", () => {
    const baseline = makeDocument(
      [{ ...box("a", 0, 0), style: { strokeWidth: 4 } }, box("b", 192, 0)],
      [{ ...connect("connection", "a", "b"), waypoints: [[80, 112]] }],
    );
    const draft = structuredClone(baseline);

    expect(diffDocuments(baseline, draft)).toEqual([]);

    // A matching description emits no description operation.
    const described = { ...makeDocument([box("kept", 0, 0)]), description: "Same account" };
    expect(diffDocuments(described, structuredClone(described))).toEqual([]);

    // Structurally equal waypoints in independently built arrays are unchanged.
    const steered = () => makeDocument(
      [box("a", 0, 0), box("b", 192, 0)],
      [{ ...connect("steered", "a", "b"), waypoints: [[80, 112], [160, 112]] }],
    );
    expect(diffDocuments(steered(), steered())).toEqual([]);
  });

  test("does not emit empty patches when only excluded fields change", () => {
    const baseline = makeDocument(
      [{ ...box("a", 0, 0), parentId: "old-section" }, box("b", 192, 0)],
      [connect("connection", "a", "b")],
    );
    const draft = makeDocument(
      [{ ...box("a", 0, 0), parentId: "new-section" }, box("b", 192, 0)],
      [connect("connection", "a", "b")],
    );

    expect(diffDocuments(baseline, draft)).toEqual([]);
  });

  // Studio's Accept replays the diff through the patch reducer, so a field
  // the diff leaves out is a field Accept loses.
  describe("data-model fields round-trip through the patch reducer", () => {
    const card = (id: string, x: number, fields: Partial<InteractiveCanvasObject>): InteractiveCanvasObject => ({
      ...box(id, x, 0, 200, 100, "entity"),
      rows: [],
      ...fields,
    });
    const baseline = (): InteractiveCanvasDocument => ({
      ...makeDocument(
        [
          card("runs", 0, {
            rows: [
              { id: "id", name: "id", type: "text", key: "PK" },
              { id: "parent", name: "parent_run_id", type: "text", key: "FK", optional: true },
            ],
            stereotype: "table",
            methods: ["close(): void"],
            stateShapeRef: "docs://runs",
            collapsed: true,
          }),
          card("sessions", 400, { rows: [{ id: "run_id", name: "run_id", type: "text", key: "FK" }] }),
        ],
        [
          {
            id: "owns",
            from: { objectId: "sessions", rowId: "run_id", anchor: "left" },
            to: { objectId: "runs", rowId: "id", anchor: "right" },
            cardinality: { from: "0..*", to: "1" },
          },
          connect("plain", "sessions", "runs"),
        ],
      ),
      cardinalityNotation: "crows-foot",
    });
    /** `draft` as a file holds it: no own undefined, and no derived membership. */
    const asSaved = (document: InteractiveCanvasDocument) => {
      const saved = JSON.parse(JSON.stringify(document)) as InteractiveCanvasDocument;
      return { ...saved, objects: saved.objects.map(({ parentId: _derived, ...object }) => object) };
    };
    const replayed = (from: InteractiveCanvasDocument, to: InteractiveCanvasDocument) => {
      // The patch crosses JSON on its way to the reducer, as an accepted proposal does.
      const operations = JSON.parse(JSON.stringify(diffDocuments(from, to))) as ReturnType<typeof diffDocuments>;
      const result = applyAgentPatchOperations(from, operations);
      expect(result.skipped).toEqual([]);
      return result.document;
    };

    test("every changed entity, row-end, cardinality and notation field lands", () => {
      const draft: InteractiveCanvasDocument = {
        ...baseline(),
        cardinalityNotation: "text",
        objects: [
          card("runs", 0, {
            // A row renamed, a row added in front, the rows reordered.
            rows: [
              { id: "created", name: "created_at", type: "timestamp" },
              { id: "parent", name: "parent_id", type: "text", key: "FK" },
              { id: "id", name: "id", type: "text", key: "PK" },
            ],
            stereotype: "struct",
            methods: ["close(): void", "reopen(): void"],
            stateShapeRef: "docs://agent-runs",
          }),
          card("sessions", 400, { rows: [{ id: "run_id", name: "run_id", type: "text", key: "FK" }], collapsed: true }),
          card("events", 800, { rows: [{ id: "run", name: "run_id", key: "FK" }], stereotype: "table" }),
        ],
        connections: [
          {
            id: "owns",
            from: { objectId: "sessions", rowId: "run_id", anchor: "right" },
            to: { objectId: "runs", rowId: "parent" },
            cardinality: { to: "0..1" },
          },
          {
            id: "plain",
            from: { objectId: "sessions" },
            to: { objectId: "runs", rowId: "id" },
            cardinality: { from: "1..*", to: "1" },
          },
          {
            id: "recursive",
            from: { objectId: "runs", rowId: "parent" },
            to: { objectId: "runs", rowId: "id" },
            cardinality: { from: "0..*", to: "0..1" },
          },
        ],
      };

      const landed = replayed(baseline(), draft);

      expect(asSaved(landed)).toEqual(asSaved(draft));
      expect(diffDocuments(landed, draft)).toEqual([]);
    });

    test("every cleared field is cleared, and an untouched board emits nothing", () => {
      const draft: InteractiveCanvasDocument = (() => {
        const { cardinalityNotation: _cleared, ...document } = baseline();
        return {
          ...document,
          objects: [
            card("runs", 0, { rows: [] }),
            card("sessions", 400, { rows: [{ id: "run_id", name: "run_id", type: "text", key: "FK" }] }),
          ],
          connections: [connect("owns", "sessions", "runs"), connect("plain", "sessions", "runs")],
        };
      })();

      expect(diffDocuments(baseline(), draft)).toEqual([
        { type: "updateBoardMeta", meta: { cardinalityNotation: null } },
        {
          type: "updateObject",
          objectId: "runs",
          patch: { stereotype: null, rows: [], methods: null, collapsed: null, stateShapeRef: null },
        },
        {
          type: "updateConnection",
          connectionId: "owns",
          patch: { cardinality: null, from: { objectId: "sessions" }, to: { objectId: "runs" } },
        },
      ]);
      expect(asSaved(replayed(baseline(), draft))).toEqual(asSaved(draft));
      expect(diffDocuments(baseline(), baseline())).toEqual([]);
    });
  });
});
