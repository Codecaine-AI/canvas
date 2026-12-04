/**
 * The entity and self-loop lints: dangling-row (error), entity-row-budget,
 * self-loop-clearance and cardinality-end (warnings). Each rule fires on the
 * board it names and stays silent on a clean one.
 */
import { describe, expect, test } from "bun:test";

import { entityCardBounds } from "../../../objects/entity/layout";
import type {
  CanvasDiagramFamily, InteractiveCanvasConnection, InteractiveCanvasDocument, InteractiveCanvasObject,
} from "../../../state/schema";

import { FINISHING_RULES } from "..";
import { runDiagnostics } from "../run";

function card(id: string, x: number, y: number, rowCount = 3, extra: Partial<InteractiveCanvasObject> = {}): InteractiveCanvasObject {
  const object: InteractiveCanvasObject = {
    id,
    type: "entity",
    text: id,
    parentId: null,
    geometry: { x, y, width: 1, height: 1 },
    rows: Array.from({ length: rowCount }, (_, index) => ({ id: `r${index + 1}`, name: `field_${index + 1}`, type: "text" })),
    ...extra,
  };
  // The stored box is the size the layout gives, as the writers keep it.
  return { ...object, geometry: entityCardBounds(object) };
}

function state(id: string, x: number, y: number, width = 160, height = 80): InteractiveCanvasObject {
  return { id, type: "process", text: id, parentId: null, geometry: { x, y, width, height } };
}

function wire(id: string, from: string, to: string, extra: Partial<InteractiveCanvasConnection> = {}): InteractiveCanvasConnection {
  return { id, from: { objectId: from }, to: { objectId: to }, ...extra };
}

function board(
  objects: InteractiveCanvasObject[],
  connections: InteractiveCanvasConnection[] = [],
  family?: CanvasDiagramFamily,
): InteractiveCanvasDocument {
  return { schemaVersion: 1, id: "lints", mode: "diagram", objects, connections, ...(family ? { family } : {}) };
}

function findings(document: InteractiveCanvasDocument, rule: string) {
  return runDiagnostics(document, FINISHING_RULES).filter((finding) => finding.rule === rule);
}

describe("dangling-row", () => {
  const order = card("order", 0, 0);
  const user = card("user", 400, 0);

  test("a row end that names a row the card does not have is one error", () => {
    const document = board([order, user], [
      wire("places", "user", "order", { from: { objectId: "user", rowId: "r1" }, to: { objectId: "order", rowId: "gone" } }),
    ]);
    const hits = findings(document, "dangling-row");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ severity: "error", at: ["places", "order"] });
    expect(hits[0]!.message).toBe("wire places to end names row gone: entity order has no row gone");
    expect(hits[0]!.suggestion).toContain("change_connection places");
  });

  test("a row end on an object that is no entity card is one error", () => {
    const document = board([order, state("api", 400, 0)], [
      wire("calls", "api", "order", { from: { objectId: "api", rowId: "r1" }, to: { objectId: "order", rowId: "r1" } }),
    ]);
    const hits = findings(document, "dangling-row");
    expect(hits.map((hit) => hit.message)).toEqual(["wire calls from end names row r1: api is not an entity card, so it has no row r1"]);
  });

  test("row ends on rows the cards have, on an open or a collapsed card, are clean", () => {
    const document = board([order, card("user", 400, 0, 3, { collapsed: true })], [
      wire("places", "user", "order", { from: { objectId: "user", rowId: "r1" }, to: { objectId: "order", rowId: "r2" } }),
    ]);
    expect(findings(document, "dangling-row")).toEqual([]);
  });
});

describe("entity-row-budget", () => {
  test("an expanded card with 9 rows warns once, and family-limit adds no second finding on a data-model board", () => {
    const document = board([card("order", 0, 0, 9)], [], "data-model");
    const hits = findings(document, "entity-row-budget");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ severity: "warning", at: ["order"] });
    expect(hits[0]!.message).toBe("entity order shows 9 rows, over the budget of 8");
    expect(hits[0]!.suggestion).toContain("edit_rows");
    expect(findings(document, "family-limit")).toEqual([]);
  });

  test("the cap holds on a board with no family too", () => {
    expect(findings(board([card("order", 0, 0, 9)]), "entity-row-budget")).toHaveLength(1);
  });

  test("a card at the budget, or a collapsed card over it, is clean", () => {
    const document = board([card("order", 0, 0, 8), card("audit", 400, 0, 12, { collapsed: true })], [], "data-model");
    expect(findings(document, "entity-row-budget")).toEqual([]);
  });
});

describe("self-loop-clearance", () => {
  const LONG = "retry with exponential backoff and jitter";

  test("two loops on neighboring states whose labels meet warn once for the pair", () => {
    const document = board([state("a", 0, 200), state("b", 180, 200)], [
      wire("a-retry", "a", "a", { label: LONG }),
      wire("b-retry", "b", "b", { label: LONG }),
    ]);
    const hits = findings(document, "self-loop-clearance");
    const pair = hits.filter((hit) => hit.at.includes("a-retry") && hit.at.includes("b-retry"));
    expect(pair).toHaveLength(1);
    expect(pair[0]!.severity).toBe("warning");
    expect(pair[0]!.message).toStartWith("self-loops a-retry and b-retry");
  });

  test("a loop label that sits on a neighboring box warns and names the box", () => {
    const document = board([state("a", 0, 200), state("near", 175, 120, 80, 70)], [
      wire("a-retry", "a", "a", { label: LONG }),
    ]);
    const hits = findings(document, "self-loop-clearance");
    expect(hits.some((hit) => hit.at.includes("a-retry") && hit.at.includes("near"))).toBe(true);
    expect(hits.every((hit) => hit.severity === "warning")).toBe(true);
  });

  test("loops with room around them are clean", () => {
    const document = board([state("a", 0, 200), state("b", 800, 200)], [
      wire("a-retry", "a", "a", { label: "retry" }),
      wire("b-retry", "b", "b", { label: "retry" }),
      wire("a-tick", "a", "a"),
      wire("ab", "a", "b", { label: "next" }),
    ]);
    expect(findings(document, "self-loop-clearance")).toEqual([]);
  });
});

describe("cardinality-end", () => {
  test("a cardinality mark on a wire with no entity end warns", () => {
    const document = board([state("a", 0, 0), state("b", 400, 0)], [
      wire("ab", "a", "b", { cardinality: { from: "1", to: "0..*" } }),
    ]);
    const hits = findings(document, "cardinality-end");
    expect(hits.map((hit) => hit.message)).toEqual(["wire ab (a→b) has a cardinality mark but no entity end"]);
    expect(hits[0]!.severity).toBe("warning");
  });

  test("a data-model relation between two entity cards with no mark at either end warns", () => {
    const document = board([card("user", 0, 0), card("order", 400, 0)], [wire("places", "user", "order")], "data-model");
    const hits = findings(document, "cardinality-end");
    expect(hits.map((hit) => hit.message)).toEqual(["relation places (user→order) has no cardinality at either end"]);
    expect(hits[0]!.suggestion).toContain("style_edge places");
  });

  test("a label chip on a cardinality mark warns, in text and in crow's-foot notation", () => {
    for (const cardinalityNotation of ["text", "crows-foot"] as const) {
      const document = {
        ...board([card("user", 0, 0), card("order", 0, 0)], [
          wire("places", "user", "order", { cardinality: { from: "1", to: "0..*" }, label: "places many orders over time" }),
        ]),
        cardinalityNotation,
      };
      // The second card sits just right of the first: the wire is short, and its chip covers the ends.
      const user = document.objects[0]!;
      document.objects[1] = { ...document.objects[1]!, geometry: { ...document.objects[1]!.geometry, x: user.geometry.x + user.geometry.width + 60 } };
      const hits = findings(document, "cardinality-end");
      expect(hits.length, cardinalityNotation).toBeGreaterThan(0);
      expect(hits.every((hit) => hit.message.includes("sits under the label of places")), cardinalityNotation).toBe(true);
    }
  });

  test("a marked relation between entity cards with its label clear is clean, and so is an unmarked wire off a data-model board", () => {
    const marked = board([card("user", 0, 0), card("order", 600, 0)], [
      wire("places", "user", "order", { cardinality: { from: "1", to: "0..*" }, label: "places" }),
    ], "data-model");
    expect(findings(marked, "cardinality-end")).toEqual([]);
    const plain = board([card("user", 0, 0), card("order", 600, 0)], [wire("places", "user", "order")]);
    expect(findings(plain, "cardinality-end")).toEqual([]);
  });
});
