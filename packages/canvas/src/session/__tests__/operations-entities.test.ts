/**
 * The entity-card gestures (`place_entity`, `edit_rows`) and what the edge
 * gestures add for a data model: row ends on `connect` and
 * `change_connection`, cardinality marks on `connect` and `style_edge`.
 */
import { describe, expect, test } from "bun:test";

import { entityCardBounds } from "../../objects/entity/layout";
import { connectionArrow } from "../../state/schema";
import type { InteractiveCanvasConnection, InteractiveCanvasObject } from "../../state/schema";

import { makeTestSession, runOp } from "./helpers";
import { box, makeDocument } from "./synthetic";

type Session = ReturnType<typeof makeTestSession>;

function objectOf(session: Session, id: string): InteractiveCanvasObject {
  const found = session.draft.objects.find((object) => object.id === id);
  if (!found) throw new Error(`no object ${id} on the draft`);
  return found;
}

function edgeOf(session: Session, id: string): InteractiveCanvasConnection {
  const found = session.draft.connections.find((connection) => connection.id === id);
  if (!found) throw new Error(`no connection ${id} on the draft`);
  return found;
}

const rowIds = (session: Session, id: string) => (objectOf(session, id).rows ?? []).map((row) => row.id);

/** A frame with a plain box, and the two cards of a runs/sessions model. */
function modelSession(): Session {
  const session = makeTestSession(
    makeDocument([
      { ...box("frame", 0, 0, 1400, 900, "section"), text: "Frame" },
      { ...box("note", 80, 600, 200, 100), parentId: "frame" },
    ]),
    ["frame"],
  );
  runOp(session, "place_entity", {
    id: "runs",
    text: "agent_runs",
    at: [80, 120],
    rows: [
      { name: "id", type: "text", key: "PK" },
      { name: "parent run id", type: "text", key: "FK", optional: true },
      { id: "st", name: "status", type: '"open" | "done"' },
    ],
  });
  runOp(session, "place_entity", {
    id: "sessions",
    text: "harness_sessions",
    at: [600, 120],
    rows: [{ name: "id", type: "text", key: "PK" }, { name: "run_id", type: "text", key: "FK" }],
  });
  return session;
}

describe("place_entity", () => {
  test("stores the rows with a fixed id each, and lands at the size the rows give", () => {
    const session = modelSession();
    const runs = objectOf(session, "runs");

    // A row with no id takes its name as its id; a named id is kept.
    expect(runs.rows).toEqual([
      { id: "id", name: "id", type: "text", key: "PK" },
      { id: "parent_run_id", name: "parent run id", type: "text", key: "FK", optional: true },
      { id: "st", name: "status", type: '"open" | "done"' },
    ]);
    expect(runs.type).toBe("entity");
    expect(runs.text).toBe("agent_runs");
    expect(runs.geometry).toEqual(entityCardBounds(runs));
    expect({ x: runs.geometry.x, y: runs.geometry.y }).toEqual({ x: 80, y: 120 });
  });

  test("carries the stereotype, methods, state-shape link and the collapsed pill", () => {
    const session = modelSession();
    const result = runOp(session, "place_entity", {
      id: "event",
      text: "Event",
      at: [80, 400],
      rows: [{ name: "at", type: "timestamp" }, { name: "at", type: "timestamp" }],
      stereotype: " struct ",
      methods: ["emit(): void"],
      stateShapeRef: "docs://event",
      collapsed: true,
    });

    expect(result.text).toContain('"Event" · 2 rows · collapsed');
    const event = objectOf(session, "event");
    expect(event).toMatchObject({
      stereotype: "struct",
      methods: ["emit(): void"],
      stateShapeRef: "docs://event",
      collapsed: true,
    });
    // Two rows with one name still get one id each.
    expect(rowIds(session, "event")).toEqual(["at", "at-2"]);
    expect(event.geometry.height).toBe(32);
  });

  test("refuses a taken id and a row id used twice, and places nothing", () => {
    const session = modelSession();

    const taken = runOp(session, "place_entity", { id: "runs", text: "Again", at: [80, 400], rows: [] });
    expect(taken.isError).toBe(true);
    const repeated = runOp(session, "place_entity", {
      id: "dup",
      text: "Dup",
      at: [80, 400],
      rows: [{ id: "k", name: "a" }, { id: "k", name: "b" }],
    });

    expect(repeated.text).toBe(
      'ERROR · place_entity — rows repeat the id "k" — each row id appears once in a card.',
    );
    expect(session.draft.objects.some((object) => object.id === "dup")).toBe(false);
  });
});

describe("edit_rows", () => {
  test("applies remove, update, add and move in that order, and keeps each kept row's id", () => {
    const session = modelSession();

    const result = runOp(session, "edit_rows", {
      id: "runs",
      remove: ["id"],
      update: [{ row: "st", name: "state", type: "", key: "FK" }, { row: "parent_run_id", optional: false }],
      add: [{ id: "id", name: "run_id", key: "PK" }, { name: "created_at", type: "timestamp", before: "st" }],
      move: [{ row: "id", before: "parent_run_id" }],
    });

    expect(result.isError).toBeFalsy();
    expect(result.text).toContain("APPLIED · edit_rows runs · −1 · ~2 · +2 · moved 1 · 4 rows");
    const runs = objectOf(session, "runs");
    expect(runs.rows).toEqual([
      { id: "id", name: "run_id", key: "PK" },
      { id: "parent_run_id", name: "parent run id", type: "text", key: "FK" },
      { id: "created_at", name: "created_at", type: "timestamp" },
      { id: "st", name: "state", key: "FK" },
    ]);
    expect(runs.geometry).toEqual(entityCardBounds(runs));
  });

  test("a wire stays on a row that is renamed or moved, and leaves a removed row for the card edge", () => {
    const session = modelSession();
    runOp(session, "connect", {
      id: "owns",
      from: { objectId: "sessions", rowId: "run_id", anchor: "left" },
      to: { objectId: "runs", rowId: "id", anchor: "right" },
    });
    runOp(session, "connect", {
      id: "parent",
      from: { objectId: "runs", rowId: "parent_run_id" },
      to: { objectId: "runs", rowId: "st" },
    });

    runOp(session, "edit_rows", {
      id: "runs",
      update: [{ row: "id", name: "run_id" }],
      move: [{ row: "id" }],
    });
    expect(edgeOf(session, "owns").to).toEqual({ objectId: "runs", rowId: "id", anchor: "right" });

    const removed = runOp(session, "edit_rows", { id: "runs", remove: ["id", "st"] });

    expect(removed.text).toContain("owns was on a removed row: it now meets the card edge of runs");
    expect(edgeOf(session, "owns")).toMatchObject({
      from: { objectId: "sessions", rowId: "run_id", anchor: "left" },
      to: { objectId: "runs", anchor: "right" },
    });
    expect("rowId" in edgeOf(session, "owns").to).toBe(false);
    // Only the end on the removed row lets go.
    expect(edgeOf(session, "parent").from).toEqual({ objectId: "runs", rowId: "parent_run_id" });
    expect(edgeOf(session, "parent").to).toEqual({ objectId: "runs" });
  });

  test("collapsed draws the pill and keeps the rows, and false draws them again", () => {
    const session = modelSession();
    const expanded = objectOf(session, "runs").geometry;

    const collapsed = runOp(session, "edit_rows", { id: "runs", collapsed: true, remove: null, add: null });
    expect(collapsed.text).toContain("APPLIED · edit_rows runs · collapsed · 3 rows");
    expect(objectOf(session, "runs").collapsed).toBe(true);
    expect(objectOf(session, "runs").geometry.height).toBe(32);
    expect(rowIds(session, "runs")).toEqual(["id", "parent_run_id", "st"]);

    const again = runOp(session, "edit_rows", { id: "runs", collapsed: true });
    expect(again.text).toStartWith("NO-OP · edit_rows runs");

    runOp(session, "edit_rows", { id: "runs", collapsed: false });
    expect(objectOf(session, "runs").collapsed).toBeUndefined();
    expect(objectOf(session, "runs").geometry).toEqual(expanded);
  });

  test("sets and removes the stereotype and the methods", () => {
    const session = modelSession();

    runOp(session, "edit_rows", { id: "runs", stereotype: "table", methods: ["close(): void"] });
    expect(objectOf(session, "runs")).toMatchObject({ stereotype: "table", methods: ["close(): void"] });

    runOp(session, "edit_rows", { id: "runs", stereotype: "", methods: [] });
    expect(objectOf(session, "runs").stereotype).toBeUndefined();
    expect(objectOf(session, "runs").methods).toBeUndefined();
  });

  test.each([
    ["a row the card does not have", { id: "runs", remove: ["ghost"] }, 'remove "ghost" is not a row of this card — its rows are id, parent_run_id, st.'],
    ["an added id the card has", { id: "runs", add: [{ id: "st", name: "state" }] }, 'add.id "st" is already a row of this card — change that row with update, or pick another id.'],
    ["a move in front of itself", { id: "runs", move: [{ row: "st", before: "st" }] }, 'move.before "st" is the row itself — name the row it goes in front of.'],
    ["no change at all", { id: "runs", collapsed: null }, "edit_rows needs a change — send remove, update, add, move, collapsed, stereotype or methods."],
    ["a box that is not a card", { id: "note", collapsed: true }, 'id "note" is a rectangle, not an entity card — edit_rows changes the rows of a card that place_entity made; update_text writes the words on every other kind.'],
  ])("refuses %s and changes nothing", (_name, params, message) => {
    const session = modelSession();
    const before = session.draft;

    const result = runOp(session, "edit_rows", params);

    expect(result.text).toBe(`ERROR · edit_rows — ${message}`);
    expect(session.draft).toBe(before);
  });
});

describe("row ends and cardinality on the edge gestures", () => {
  test("connect stores each end's row and mark, and a marked edge draws no arrowhead of its own", () => {
    const session = modelSession();

    const result = runOp(session, "connect", {
      id: "owns",
      from: { objectId: "sessions", rowId: "run_id", anchor: "left" },
      to: { objectId: "runs", rowId: "id", anchor: "right" },
      cardinality: { from: "0..*", to: "1" },
    });

    expect(result.text).toContain("APPLIED · connect owns sessions.run_id→runs.id 0..*→1");
    const owns = edgeOf(session, "owns");
    expect(owns).toEqual({
      id: "owns",
      from: { objectId: "sessions", rowId: "run_id", anchor: "left" },
      to: { objectId: "runs", rowId: "id", anchor: "right" },
      cardinality: { from: "0..*", to: "1" },
    });
    expect(connectionArrow(owns)).toBe("none");

    // A second relation between the same two cards on other rows is not a duplicate.
    const second = runOp(session, "connect", {
      id: "also",
      from: { objectId: "sessions", rowId: "id" },
      to: { objectId: "runs", rowId: "st" },
    });
    expect(second.text).not.toContain("possible duplicate");
  });

  test("connect draws a recursive key as a self-loop between two rows of one card", () => {
    const session = modelSession();

    const result = runOp(session, "connect", {
      id: "parent",
      from: { objectId: "runs", rowId: "parent_run_id" },
      to: { objectId: "runs", rowId: "id" },
      cardinality: { from: "0..*", to: "0..1" },
    });

    expect(result.isError).toBeFalsy();
    expect(result.text).toContain("+ parent  runs → runs  row parent_run_id→id  cardinality 0..*→0..1");
    // The routed loop leaves and enters on one side of the card.
    expect(result.text).toMatch(/parent {2}anchors (left→left|right→right)/);
  });

  test.each([
    ["a row the card does not have", { objectId: "runs", rowId: "ghost" }, 'to.rowId "ghost" is not a row of "runs" — its rows are id, parent_run_id, st.'],
    ["a row on a box that is not a card", { objectId: "note", rowId: "id" }, 'to.rowId "id" needs an entity card, and "note" is a rectangle — leave rowId out to meet the object, or place the record with place_entity.'],
    ["a row end on the top side", { objectId: "runs", rowId: "id", anchor: "top" }, 'to.anchor "top" cannot hold a row end — a row end attaches on "left" or "right"; omit anchor for the side that faces the other end.'],
    ["a row end with a position", { objectId: "runs", rowId: "id", position: [1, 0.5] }, "to.position cannot go with rowId — the row decides where on the side the end lands."],
  ])("connect and change_connection refuse %s", (_name, to, message) => {
    const session = modelSession();
    runOp(session, "connect", { id: "plain", from: { objectId: "sessions" }, to: { objectId: "runs" } });

    const connected = runOp(session, "connect", { id: "bad", from: { objectId: "sessions" }, to });
    const repointed = runOp(session, "change_connection", { id: "plain", patch: { to } });

    expect(connected.text).toBe(`ERROR · connect — ${message}`);
    expect(repointed.text).toBe(`ERROR · change_connection — ${message}`);
    expect(edgeOf(session, "plain").to).toEqual({ objectId: "runs" });
  });

  test("change_connection moves an end to another row, and an end sent with no row leaves its row", () => {
    const session = modelSession();
    runOp(session, "connect", {
      id: "owns",
      from: { objectId: "sessions", rowId: "run_id" },
      to: { objectId: "runs", rowId: "id" },
    });

    const moved = runOp(session, "change_connection", {
      id: "owns",
      patch: { to: { objectId: "runs", rowId: "st", anchor: "right" } },
    });
    expect(moved.text).toContain("owns  row run_id→id → run_id→st");
    expect(edgeOf(session, "owns").to).toEqual({ objectId: "runs", rowId: "st", anchor: "right" });
    expect(edgeOf(session, "owns").from).toEqual({ objectId: "sessions", rowId: "run_id" });

    runOp(session, "change_connection", { id: "owns", patch: { to: { objectId: "runs" } } });
    expect(edgeOf(session, "owns").to).toEqual({ objectId: "runs" });
  });

  test("style_edge changes the named end's mark, keeps the other, and removes a mark on none", () => {
    const session = modelSession();
    runOp(session, "connect", {
      id: "owns",
      from: { objectId: "sessions" },
      to: { objectId: "runs" },
      cardinality: { from: "0..*", to: "1" },
    });

    const changed = runOp(session, "style_edge", { id: "owns", patch: { cardinality: { to: "1..*" } } });
    expect(changed.text).toContain("owns  cardinality 0..*→1 → 0..*→1..*");
    expect(edgeOf(session, "owns").cardinality).toEqual({ from: "0..*", to: "1..*" });

    runOp(session, "style_edge", { id: "owns", patch: { cardinality: { from: "none" }, arrow: "forward" } });
    expect(edgeOf(session, "owns").cardinality).toEqual({ to: "1..*" });
    expect(edgeOf(session, "owns").arrow).toBe("forward");

    // With no mark left the field is gone, and the edge draws its forward arrow again.
    runOp(session, "style_edge", { id: "owns", patch: { cardinality: { to: "none" } } });
    expect(edgeOf(session, "owns").cardinality).toBeUndefined();
  });
});

describe("gestures an entity card does not take", () => {
  test.each([
    ["resize", { id: "runs", width: 400 }, "it is as large as its rows, so it takes no size"],
    ["change_color", { id: "runs", color: "blue" }, "takes no color"],
    ["change_shape", { id: "runs", patch: { type: "rectangle" } }, "a record is not a shape to swap"],
  ] as const)("%s refuses the card and names edit_rows or the reason", (tool, params, reason) => {
    const session = modelSession();
    const before = session.draft;

    const result = runOp(session, tool, params);

    expect(result.isError).toBe(true);
    expect(result.text).toContain('id "runs" is an entity card');
    expect(result.text).toContain(reason);
    expect(session.draft).toBe(before);
  });

  test("clone copies the card with its rows and their ids, and update_text renames it at its new size", () => {
    const session = modelSession();

    runOp(session, "clone", { sourceId: "sessions", id: "archive", at: [600, 500], text: "archived_sessions" });
    const copy = objectOf(session, "archive");
    expect(copy.rows).toEqual(objectOf(session, "sessions").rows);
    expect(copy.rows).not.toBe(objectOf(session, "sessions").rows);

    runOp(session, "update_text", { id: "archive", text: "a_much_longer_archived_sessions_table_name" });
    const renamed = objectOf(session, "archive");
    expect(renamed.geometry).toEqual(entityCardBounds(renamed));
    expect(renamed.geometry.width).toBeGreaterThan(copy.geometry.width);
  });
});
