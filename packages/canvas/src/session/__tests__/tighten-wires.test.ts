/**
 * tighten_wires: boxes slide toward what they are wired to, and nothing
 * else about the board changes — section membership, sizes, the wires.
 */
import { describe, expect, test } from "bun:test";

import { routedPolyline } from "../../board/lints/geometry";
import { rowEndResolution } from "../../connectors/row-endpoints";
import { entityCardBounds } from "../../objects/entity/layout";
import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../../state/schema";
import { makeTestSession, runOp } from "./helpers";
import { box, connect, makeDocument } from "./synthetic";

function objectOf(document: InteractiveCanvasDocument, id: string) {
  return document.objects.find((object) => object.id === id)!;
}

/** A frame holding a chain whose last node was dropped far from the node that feeds it. */
function strayBoard(): InteractiveCanvasDocument {
  return makeDocument(
    [
      { ...box("page", 0, 0, 2000, 1400, "section"), text: "Page" },
      { ...box("frame", 40, 80, 1800, 1200, "section"), text: "Frame", parentId: "page" },
      { ...box("a", 120, 200, 280, 100), parentId: "frame" },
      { ...box("b", 120, 400, 280, 100), parentId: "frame" },
      { ...box("c", 1400, 1000, 280, 100), parentId: "frame" },
    ],
    [connect("a-b", "a", "b"), connect("b-c", "b", "c")],
  );
}

/** An entity card on the page, sized as the writers store it, with an id row and two key rows. */
function card(id: string, x: number, y: number): InteractiveCanvasObject {
  const object: InteractiveCanvasObject = {
    id,
    type: "entity",
    text: id,
    parentId: "page",
    geometry: { x, y, width: 1, height: 1 },
    rows: [
      { id: "r1", name: "id", type: "text", key: "PK" },
      { id: "r2", name: "b_id", type: "text", key: "FK" },
      { id: "r3", name: "c_id", type: "text", key: "FK" },
    ],
  };
  return { ...object, geometry: { ...entityCardBounds(object), x, y } };
}

/** The side every row end attaches on, by `wire:end`. */
function rowSides(document: InteractiveCanvasDocument): Record<string, string> {
  const sides: Record<string, string> = {};
  for (const edge of document.connections) {
    for (const [end, other] of [["from", "to"], ["to", "from"]] as const) {
      const resolution = rowEndResolution(edge[end], objectOf(document, edge[end].objectId), objectOf(document, edge[other].objectId));
      if (resolution?.kind === "row") sides[`${edge.id}:${end}`] = resolution.side;
    }
  }
  return sides;
}

/** The side of its card each row end is drawn on, read from the routed wire, by `wire:end`. */
function drawnRowSides(document: InteractiveCanvasDocument): Record<string, string> {
  const sides: Record<string, string> = {};
  for (const edge of document.connections) {
    const points = routedPolyline(edge, document);
    for (const end of ["from", "to"] as const) {
      if (edge[end].rowId === undefined) continue;
      const { x, width } = objectOf(document, edge[end].objectId).geometry;
      const point = end === "from" ? points[0]! : points[points.length - 1]!;
      sides[`${edge.id}:${end}`] = point.x < x + width / 2 ? "left" : "right";
    }
  }
  return sides;
}

describe("arrange · tighten_wires", () => {
  test("never moves a card so a row end drawn round the card's left side ends up on its right", () => {
    // Boxes just right of runs and above and below it block the right side,
    // so both row wires leave from the left and loop round to the targets on
    // the right. The targets stay right of runs whatever moves, so the side
    // each end faces never changes; only the drawn side can.
    const page = { ...box("page", 0, 0, 2400, 1000, "section"), text: "Page" };
    const inPage = (object: InteractiveCanvasObject) => ({ ...object, parentId: "page" });
    const document = makeDocument(
      [
        page,
        card("runs", 100, 200),
        inPage(box("down", 1200, 600, 160, 80)),
        inPage(box("up", 1200, 120, 160, 80)),
        inPage(box("wall-a", 268, 200, 40, 80)),
        inPage(box("wall-b", 268, 284, 40, 80)),
        inPage(box("cap-top", 90, 152, 180, 40)),
        inPage(box("cap-bottom", 90, 336, 180, 40)),
      ],
      [
        { id: "to-down", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "down" } },
        { id: "to-up", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "up" } },
      ],
    );
    expect(drawnRowSides(document)).toEqual({ "to-down:from": "left", "to-up:from": "left" });
    const session = makeTestSession(document, ["page"]);

    runOp(session, "tighten_wires", {});

    expect(drawnRowSides(session.draft)).toEqual({ "to-down:from": "left", "to-up:from": "left" });
  });

  test("never moves an entity card so a row end turns to the card's other side", () => {
    // runs is wired by rows to b and to c, both on its right. The shortest
    // wires put runs between b and c, which would turn its b wire to its left.
    const document = makeDocument(
      [{ ...box("page", 0, 0, 2400, 1000, "section"), text: "Page" }, card("runs", 100, 300), card("b", 700, 300), card("c", 1700, 300)],
      [
        { id: "to-b", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "b", rowId: "r1" } },
        { id: "to-c", from: { objectId: "runs", rowId: "r3" }, to: { objectId: "c", rowId: "r1" } },
      ],
    );
    const session = makeTestSession(document, ["page"]);

    const result = runOp(session, "tighten_wires", {});

    expect(result.text).toStartWith("APPLIED");
    expect(rowSides(session.draft)).toEqual({ "to-b:from": "right", "to-b:to": "left", "to-c:from": "right", "to-c:to": "left" });
  });

  test("pulls a stray node toward the node that feeds it and reports the saving", () => {
    const session = makeTestSession(strayBoard(), ["page"]);
    const before = objectOf(session.draft, "c").geometry;

    const result = runOp(session, "tighten_wires", {});

    expect(result.isError).toBeUndefined();
    expect(result.text).toMatch(/APPLIED · tighten_wires · \d+ box(es)? moved · wire \d+px → \d+px \(−\d+%\)/);
    const after = objectOf(session.draft, "c").geometry;
    // Closer to b on both axes, still the same box.
    expect(Math.abs(after.x - 120) + Math.abs(after.y - 400)).toBeLessThan(Math.abs(before.x - 120) + Math.abs(before.y - 400));
    expect(after.width).toBe(280);
    expect(after.height).toBe(100);
    // On the grid, inside its frame, still a child of it.
    expect(after.x % 20).toBe(0);
    expect(after.y % 20).toBe(0);
    expect(objectOf(session.draft, "c").parentId).toBe("frame");
    // The wires are untouched as wires.
    expect(session.draft.connections).toEqual(strayBoard().connections);
  });

  test("a board whose wires are already short is a no-op", () => {
    const document = makeDocument(
      [
        { ...box("page", 0, 0, 1200, 800, "section"), text: "Page" },
        { ...box("a", 100, 100, 280, 100), parentId: "page" },
        { ...box("b", 100, 300, 280, 100), parentId: "page" },
      ],
      [connect("a-b", "a", "b")],
    );
    const session = makeTestSession(document, ["page"]);

    const result = runOp(session, "tighten_wires", {});

    expect(result.text).toContain("NO-OP · tighten_wires");
    expect(session.draft).toEqual(document);
  });

  test("a box never lands on a sibling or outside its frame", () => {
    const document = makeDocument(
      [
        { ...box("page", 0, 0, 2000, 1400, "section"), text: "Page" },
        { ...box("frame", 40, 80, 800, 600, "section"), text: "Frame", parentId: "page" },
        { ...box("a", 120, 200, 280, 100), parentId: "frame" },
        { ...box("wall", 120, 400, 280, 100), parentId: "frame" },
        { ...box("c", 500, 560, 280, 100), parentId: "frame" },
      ],
      [connect("a-c", "a", "c")],
    );
    const session = makeTestSession(document, ["page"]);

    runOp(session, "tighten_wires", {});

    const c = objectOf(session.draft, "c").geometry;
    const wall = objectOf(session.draft, "wall").geometry;
    const frame = objectOf(session.draft, "frame").geometry;
    const apart = c.x + c.width + 16 <= wall.x || wall.x + wall.width + 16 <= c.x
      || c.y + c.height + 16 <= wall.y || wall.y + wall.height + 16 <= c.y;
    expect(apart).toBe(true);
    expect(c.x).toBeGreaterThanOrEqual(frame.x + 40);
    expect(c.y).toBeGreaterThanOrEqual(frame.y + 80);
    expect(c.x + c.width).toBeLessThanOrEqual(frame.x + frame.width - 40);
    expect(c.y + c.height).toBeLessThanOrEqual(frame.y + frame.height - 40);
  });

  test("refuses a board with no wires", () => {
    const session = makeTestSession(makeDocument([box("alpha", 0, 0, 160, 100)]), ["alpha"]);

    const result = runOp(session, "tighten_wires", {});

    expect(result.isError).toBe(true);
    expect(result.text).toContain("no wires to tighten");
  });
});
