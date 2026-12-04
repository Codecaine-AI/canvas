/**
 * layoutEntityCard (objects/entity/layout.ts): the one layout both renderers
 * and the router read.
 */
import { describe, expect, it } from "bun:test";

import type { CanvasEntityRow } from "../../state/schema";
import { CANVAS_MONO_FONT_STACK } from "../../theme/fonts";
import { measureWidth } from "../../theme/text-measure";
import { entityRowAnchorPoint, entityTypeRuns, layoutEntityCard, type EntityCardContent } from "../entity/layout";

const ROWS: CanvasEntityRow[] = [
  { id: "r1", name: "id", type: "text", key: "PK" },
  { id: "r2", name: "run_id", type: "text", key: "FK" },
  { id: "r3", name: "status", type: '"open" | "done"', optional: true },
];

const sessions: EntityCardContent = { text: "harness_sessions", stereotype: "table", rows: ROWS };

describe("layoutEntityCard · expanded", () => {
  it("stacks the head and one equal-height row a field, top to bottom, across the full card width", () => {
    const layout = layoutEntityCard(sessions);
    const { width, height } = layout.size;

    expect(layout.collapsed).toBe(false);
    expect(layout.pill).toBeNull();
    expect(layout.header).toMatchObject({ x: 0, y: 0, width });
    expect(layout.rows.map((row) => row.id)).toEqual(["r1", "r2", "r3"]);

    const rowHeight = layout.rows[0]!.rect.height;
    let bottom = layout.header!.height;
    for (const row of layout.rows) {
      expect(row.rect).toMatchObject({ x: 0, width, height: rowHeight });
      // Rows follow the head and each other with no overlap.
      expect(row.rect.y).toBeGreaterThanOrEqual(bottom);
      bottom = row.rect.y + row.rect.height;
    }
    expect(layout.rows[1]!.rect.y).toBe(layout.rows[0]!.rect.y + rowHeight);
    expect(bottom).toBeLessThanOrEqual(height);
  });

  it("puts each row's wire ends at the row's vertical center, on the card's left and right edges", () => {
    const layout = layoutEntityCard(sessions);
    for (const row of layout.rows) {
      const centerY = row.rect.y + row.rect.height / 2;
      expect(row.anchorY).toBe(centerY);
      expect(row.left).toEqual({ x: 0, y: centerY });
      expect(row.right).toEqual({ x: layout.size.width, y: centerY });
    }
  });

  it("sizes the card to its widest row: the type column ends inside the card, and a longer type widens it", () => {
    const layout = layoutEntityCard(sessions);
    const font = { family: CANVAS_MONO_FONT_STACK, size: 13, weight: 400 };
    const status = layout.rows[2]!;
    expect(status.type!.x + measureWidth('"open" | "done"', font)).toBeLessThan(layout.size.width);

    const longType = '"queued" | "running" | "blocked" | "cancelled" | "done"';
    const wide = layoutEntityCard({ ...sessions, rows: [...ROWS, { id: "r4", name: "phase", type: longType }] });
    expect(wide.size.width).toBeGreaterThan(layout.size.width);
    expect(wide.rows[3]!.type!.x + measureWidth(longType, font)).toBeLessThan(wide.size.width);
    // One more row is one more row height, and the earlier rows do not move.
    expect(wide.size.height - layout.size.height).toBe(layout.rows[0]!.rect.height);
    expect(wide.rows.slice(0, 3).map((row) => row.anchorY)).toEqual(layout.rows.map((row) => row.anchorY));
  });

  it("starts every name in one column after the key badges, and every type in one column after the names", () => {
    const layout = layoutEntityCard(sessions);
    expect(new Set(layout.rows.map((row) => row.name.x)).size).toBe(1);
    expect(new Set(layout.rows.map((row) => row.type!.x)).size).toBe(1);
    const badge = layout.rows[0]!.badge!;
    expect(badge.text).toBe("PK");
    expect(layout.rows[0]!.name.x).toBeGreaterThan(badge.rect.x + badge.rect.width);
    expect(layout.rows[2]!.badge).toBeNull();
    // The optional mark sits right after its own name, before the type column.
    const status = layout.rows[2]!;
    expect(status.name.optional).toBe(true);
    expect(status.name.optionalX).toBeGreaterThan(status.name.x);
    expect(status.name.optionalX).toBeLessThan(status.type!.x);
  });

  it("adds a methods compartment under the rows only when the entity has methods", () => {
    const plain = layoutEntityCard(sessions);
    expect(plain.methodsRuleY).toBeNull();
    expect(plain.methods).toEqual([]);

    const withMethods = layoutEntityCard({ ...sessions, methods: ["close(): void", "resume(at: number): Session"] });
    const lastRow = withMethods.rows[2]!.rect;
    expect(withMethods.methodsRuleY).toBeGreaterThanOrEqual(lastRow.y + lastRow.height);
    expect(withMethods.methods.map((method) => method.text.text)).toEqual(["close(): void", "resume(at: number): Session"]);
    expect(withMethods.methods[0]!.rect.y).toBeGreaterThan(withMethods.methodsRuleY!);
    expect(withMethods.size.height).toBeGreaterThan(plain.size.height);
  });
});

describe("layoutEntityCard · collapsed", () => {
  it.each([
    { rows: ROWS, label: "{} harness_sessions · 3 cols" },
    { rows: ROWS.slice(0, 1), label: "{} harness_sessions · 1 col" },
    { rows: [], label: "{} harness_sessions · 0 cols" },
  ])("is one pill that reads $label, with no rows to attach to", ({ rows, label }) => {
    const layout = layoutEntityCard({ ...sessions, rows, collapsed: true });
    expect(layout.collapsed).toBe(true);
    expect(layout.header).toBeNull();
    expect(layout.pill).toEqual({ x: 0, y: 0, ...layout.size });
    expect(layout.pillLabel).toBe(label);
    expect(layout.rows).toEqual([]);
    expect(layout.methods).toEqual([]);
  });
});

describe("entityRowAnchorPoint", () => {
  const card = { id: "s", type: "entity" as const, ...sessions, geometry: { x: 400, y: 100, width: 1, height: 1 } };

  it("is the row's wire end in world px, from the card's stored corner", () => {
    const layout = layoutEntityCard(card);
    const row = layout.rows[1]!;
    expect(entityRowAnchorPoint(card, "r2", "left")).toEqual({ x: 400, y: 100 + row.anchorY });
    expect(entityRowAnchorPoint(card, "r2", "right")).toEqual({ x: 400 + layout.size.width, y: 100 + row.anchorY });
  });

  it.each([
    { name: "a collapsed card", object: { ...card, collapsed: true }, rowId: "r2" },
    { name: "a row id the card does not have", object: card, rowId: "gone" },
    { name: "an object that is not an entity", object: { ...card, type: "process" as const }, rowId: "r2" },
  ])("is null for $name", ({ object, rowId }) => {
    expect(entityRowAnchorPoint(object, rowId, "left")).toBeNull();
  });
});

describe("entityTypeRuns", () => {
  it.each([
    { type: "text", runs: [["text", "type"]] },
    { type: '"open" | "done"', runs: [['"open" ', "string"], ["| ", "punctuation"], ['"done"', "string"]] },
    { type: "Array<string>", runs: [["Array", "type"], ["<", "punctuation"], ["string", "type"], [">", "punctuation"]] },
    { type: "  number   |  null ", runs: [["number ", "type"], ["| ", "punctuation"], ["null", "type"]] },
    { type: undefined, runs: [] },
  ])("colors $type by run", ({ type, runs }) => {
    expect(entityTypeRuns(type).map((run) => [run.text, run.kind])).toEqual(runs);
  });
});
