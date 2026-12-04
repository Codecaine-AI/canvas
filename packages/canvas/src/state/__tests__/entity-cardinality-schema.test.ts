/**
 * The entity object, row ends, cardinality marks and the board's cardinality
 * notation, through the document validator (state/schema/validate.ts).
 */
import { describe, expect, it } from "bun:test";

import { CANVAS_CARDINALITIES, cardinalityNotationOf, connectionArrow, validateInteractiveCanvasDocument } from "../schema";
import type { InteractiveCanvasDocument } from "../schema";

const GEOMETRY = { x: 0, y: 0, width: 240, height: 120 };

function entity(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "sessions",
    type: "entity",
    text: "harness_sessions",
    geometry: GEOMETRY,
    rows: [
      { id: "r1", name: "id", type: "text", key: "PK" },
      { id: "r2", name: "run_id", type: "text", key: "FK" },
    ],
    ...extra,
  };
}

function board(objects: unknown[], connections: unknown[] = [], extra: Record<string, unknown> = {}): unknown {
  return { schemaVersion: 1, id: "er", mode: "diagram", objects, connections, ...extra };
}

function valid(value: unknown): { document: InteractiveCanvasDocument; warnings: Array<{ path: string; message: string }> } {
  const result = validateInteractiveCanvasDocument(value);
  if (!result.ok) throw new Error(`expected a valid document: ${JSON.stringify(result.issues)}`);
  return { document: result.document, warnings: result.warnings ?? [] };
}

function issuePaths(value: unknown): string[] {
  const result = validateInteractiveCanvasDocument(value);
  return result.ok ? [] : result.issues.map((issue) => issue.path);
}

describe("entity object", () => {
  it("keeps its rows, stereotype, methods, collapsed flag and state-shape link through a JSON round trip", () => {
    const raw = entity({
      stereotype: "table",
      collapsed: true,
      methods: ["close(): void"],
      stateShapeRef: "docs/sessions#shape",
      rows: [
        { id: "r1", name: "id", type: "text", key: "PK" },
        { id: "r2", name: "parent_id", type: "text", key: "PK FK", optional: true },
        { id: "r3", name: "note" },
      ],
    });
    const first = valid(board([raw]));
    expect(first.warnings).toEqual([]);
    const [object] = valid(JSON.parse(JSON.stringify(first.document))).document.objects;
    expect(object).toMatchObject({
      type: "entity",
      text: "harness_sessions",
      stereotype: "table",
      collapsed: true,
      methods: ["close(): void"],
      stateShapeRef: "docs/sessions#shape",
      rows: [
        { id: "r1", name: "id", type: "text", key: "PK" },
        { id: "r2", name: "parent_id", type: "text", key: "PK FK", optional: true },
        { id: "r3", name: "note" },
      ],
    });
  });

  it("gives an entity with no rows an empty row list, and leaves the entity fields off every other type", () => {
    const { document, warnings } = valid(
      board([
        entity({ rows: undefined }),
        { id: "p", type: "process", text: "Plain", geometry: GEOMETRY, rows: [{ id: "x", name: "x" }], collapsed: true },
      ]),
    );
    expect(warnings).toEqual([]);
    expect(document.objects[0]!.rows).toEqual([]);
    expect("rows" in document.objects[1]!).toBe(false);
    expect("collapsed" in document.objects[1]!).toBe(false);
  });

  it.each([
    { name: "rows that are not a list", rows: "id, run_id", path: "$.objects[0].rows" },
    { name: "a row with no id", rows: [{ name: "id" }], path: "$.objects[0].rows[0].id" },
    { name: "two rows with one id", rows: [{ id: "r1", name: "a" }, { id: "r1", name: "b" }], path: "$.objects[0].rows[1].id" },
    { name: "a row with no name", rows: [{ id: "r1" }], path: "$.objects[0].rows[0].name" },
  ])("refuses $name: a wire attaches by row id", ({ rows, path }) => {
    expect(issuePaths(board([entity({ rows })]))).toEqual([path]);
  });

  it.each([
    { name: "an unknown key badge", row: { key: "UK" }, path: "$.objects[0].rows[0].key", kept: { id: "r1", name: "id" } },
    { name: "an optional flag that is not a boolean", row: { optional: "yes" }, path: "$.objects[0].rows[0].optional", kept: { id: "r1", name: "id" } },
    { name: "a type that is not a string", row: { type: 7 }, path: "$.objects[0].rows[0].type", kept: { id: "r1", name: "id" } },
  ])("drops $name with a warning and keeps the row", ({ row, path, kept }) => {
    const { document, warnings } = valid(board([entity({ rows: [{ id: "r1", name: "id", ...row }] })]));
    expect(warnings.map((warning) => warning.path)).toEqual([path]);
    expect(document.objects[0]!.rows).toEqual([kept]);
  });
});

describe("row ends", () => {
  const objects = [entity(), entity({ id: "runs", text: "agent_runs" })];

  it("keeps a row id on each end, with its left or right side", () => {
    const { document, warnings } = valid(
      board(objects, [
        { id: "c", from: { objectId: "runs", rowId: "r2", anchor: "right" }, to: { objectId: "sessions", rowId: "r1" } },
      ]),
    );
    expect(warnings).toEqual([]);
    expect(document.connections[0]!.from).toMatchObject({ objectId: "runs", rowId: "r2", anchor: "right" });
    expect(document.connections[0]!.to).toMatchObject({ objectId: "sessions", rowId: "r1" });
    expect(document.connections[0]!.to.anchor).toBeUndefined();
  });

  it("keeps a row id that names no row: the end falls back to the card edge when it is drawn", () => {
    const { document, warnings } = valid(board(objects, [{ id: "c", from: { objectId: "runs", rowId: "gone" }, to: { objectId: "sessions" } }]));
    expect(warnings).toEqual([]);
    expect(document.connections[0]!.from.rowId).toBe("gone");
  });

  it.each(["top", "bottom", "center"])("drops a %s side on a row end with a warning: a row end leaves left or right", (anchor) => {
    const { document, warnings } = valid(
      board(objects, [{ id: "c", from: { objectId: "runs", rowId: "r2", anchor }, to: { objectId: "sessions" } }]),
    );
    expect(warnings.map((warning) => warning.path)).toEqual(["$.connections[0].from.anchor"]);
    expect(document.connections[0]!.from).toMatchObject({ rowId: "r2" });
    expect(document.connections[0]!.from.anchor).toBeUndefined();
  });

  it("drops a malformed row id with a warning and leaves an end without one unchanged", () => {
    const { document, warnings } = valid(
      board(objects, [{ id: "c", from: { objectId: "runs", rowId: 3 }, to: { objectId: "sessions", anchor: "top" } }]),
    );
    expect(warnings.map((warning) => warning.path)).toEqual(["$.connections[0].from.rowId"]);
    expect("rowId" in document.connections[0]!.from).toBe(false);
    expect("rowId" in document.connections[0]!.to).toBe(false);
    expect(document.connections[0]!.to.anchor).toBe("top");
  });
});

describe("cardinality", () => {
  const objects = [entity(), entity({ id: "runs", text: "agent_runs" })];
  const wire = (extra: Record<string, unknown>) => ({ id: "c", from: { objectId: "runs" }, to: { objectId: "sessions" }, ...extra });

  it.each(CANVAS_CARDINALITIES.map((value) => [value] as const))("keeps %s on either end", (value) => {
    const { document, warnings } = valid(board(objects, [wire({ cardinality: { from: value, to: value } })]));
    expect(warnings).toEqual([]);
    expect(document.connections[0]!.cardinality).toEqual({ from: value, to: value });
  });

  it("drops an unknown value on one end with a warning and keeps the other end", () => {
    const { document, warnings } = valid(board(objects, [wire({ cardinality: { from: "many", to: "1" } })]));
    expect(warnings.map((warning) => warning.path)).toEqual(["$.connections[0].cardinality.from"]);
    expect(document.connections[0]!.cardinality).toEqual({ to: "1" });
  });

  it("drops a cardinality with no valid end, and a connection without one has no cardinality key", () => {
    const dropped = valid(board(objects, [wire({ cardinality: { from: "*", to: 2 } })]));
    expect(dropped.warnings).toHaveLength(2);
    expect("cardinality" in dropped.document.connections[0]!).toBe(false);
    expect(dropped.document.connections[0]!.arrow).toBe("forward");

    const plain = valid(board(objects, [wire({})]));
    expect(plain.warnings).toEqual([]);
    expect("cardinality" in plain.document.connections[0]!).toBe(false);
  });

  it.each([
    { name: "no arrow and a mark", extra: { cardinality: { to: "1" } }, arrow: "none" },
    { name: "an explicit arrow and a mark", extra: { cardinality: { to: "1" }, arrow: "forward" }, arrow: "forward" },
    { name: "no arrow and no mark", extra: {}, arrow: "forward" },
  ])("stores arrow $arrow for a connection with $name", ({ extra, arrow }) => {
    const { document } = valid(board(objects, [wire(extra)]));
    expect(document.connections[0]!.arrow).toBe(arrow);
  });

  it("draws no arrowhead on an in-memory connection that carries a mark and names no arrow", () => {
    expect(connectionArrow({ cardinality: { from: "0..*" } })).toBe("none");
    expect(connectionArrow({ cardinality: { from: "0..*" }, arrow: "both" })).toBe("both");
    expect(connectionArrow({ cardinality: {} })).toBe("forward");
    expect(connectionArrow({})).toBe("forward");
  });
});

describe("board cardinality notation", () => {
  it("draws text ends when the board sets none, with no notation key", () => {
    const { document, warnings } = valid(board([]));
    expect(warnings).toEqual([]);
    expect("cardinalityNotation" in document).toBe(false);
    expect(cardinalityNotationOf(document)).toBe("crows-foot");
  });

  it.each(["text", "crows-foot"] as const)("keeps %s through a JSON round trip", (notation) => {
    const first = valid(board([], [], { cardinalityNotation: notation }));
    expect(first.warnings).toEqual([]);
    const again = valid(JSON.parse(JSON.stringify(first.document)));
    expect(again.document.cardinalityNotation).toBe(notation);
    expect(cardinalityNotationOf(again.document)).toBe(notation);
  });

  it.each(["uml", "crows_foot", 2, null])("drops the unknown value %p with a warning and falls back to text", (notation) => {
    const { document, warnings } = valid(board([], [], { cardinalityNotation: notation }));
    expect(warnings.map((warning) => warning.path)).toEqual(["$.cardinalityNotation"]);
    expect("cardinalityNotation" in document).toBe(false);
    expect(cardinalityNotationOf(document)).toBe("crows-foot");
  });
});
