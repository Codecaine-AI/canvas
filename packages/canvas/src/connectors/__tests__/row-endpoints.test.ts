/**
 * Row ends through the router (connectors/routing.ts routeConnection): a
 * wire end with a `rowId` meets its row on an expanded entity card, and the
 * card edge otherwise.
 */
import { describe, expect, it } from "bun:test";

import { entityCardBounds, layoutEntityCard } from "../../objects/entity/layout";
import type { InteractiveCanvasConnection, InteractiveCanvasObject } from "../../state/schema";
import { rowEndResolution } from "../row-endpoints";
import { routeConnection } from "../routing";

function card(id: string, x: number, y: number, extra: Partial<InteractiveCanvasObject> = {}): InteractiveCanvasObject {
  const object: InteractiveCanvasObject = {
    id,
    type: "entity",
    text: id,
    geometry: { x, y, width: 1, height: 1 },
    rows: [
      { id: "r1", name: "id", type: "text", key: "PK" },
      { id: "r2", name: "run_id", type: "text", key: "FK" },
      { id: "r3", name: "status", type: "text" },
    ],
    ...extra,
  };
  // The stored box is the size the layout gives, as the writers keep it.
  return { ...object, geometry: entityCardBounds(object) };
}

function rowY(object: InteractiveCanvasObject, rowId: string): number {
  return object.geometry.y + layoutEntityCard(object).rows.find((row) => row.id === rowId)!.anchorY;
}

const runs = card("runs", 0, 0);
const sessions = card("sessions", 600, 40);

function route(connection: Omit<InteractiveCanvasConnection, "id">, from = runs, to = sessions) {
  return routeConnection(from, to, { id: "c", ...connection }, [from, to]);
}

describe("row ends · expanded card", () => {
  it("starts and ends on the facing ends of the two rows", () => {
    const routed = route({ from: { objectId: "runs", rowId: "r2" }, to: { objectId: "sessions", rowId: "r1" } });
    expect(routed.start).toEqual({ x: runs.geometry.x + runs.geometry.width, y: rowY(runs, "r2") });
    expect(routed.end).toEqual({ x: sessions.geometry.x, y: rowY(sessions, "r1") });
    expect(routed.startAnchor).toBe("right");
    expect(routed.endAnchor).toBe("left");
  });

  it("attaches each row at its own y: two wires of one card do not share an end", () => {
    const far = card("far", 600, 400);
    const first = route({ from: { objectId: "runs", rowId: "r1" }, to: { objectId: "far" } }, runs, far);
    const third = route({ from: { objectId: "runs", rowId: "r3" }, to: { objectId: "far" } }, runs, far);
    expect(first.start.y).toBe(rowY(runs, "r1"));
    expect(third.start.y).toBe(rowY(runs, "r3"));
    expect(third.start.y).toBeGreaterThan(first.start.y);
  });

  it("draws a level wire to an end a few px off its row, and the end stays inside the row", () => {
    // A plain box whose side midpoint is 6px under row r1's wire end.
    const y = rowY(runs, "r1") + 6;
    const box: InteractiveCanvasObject = { id: "box", type: "process", text: "box", geometry: { x: 600, y: y - 40, width: 160, height: 80 } };
    const routed = route({ from: { objectId: "runs", rowId: "r1" }, to: { objectId: "box" } }, runs, box);
    expect(routed.points).toHaveLength(2);
    expect(routed.start.y).toBe(routed.end.y);
    const row = layoutEntityCard(runs).rows[0]!.rect;
    expect(routed.start.y).toBeGreaterThan(runs.geometry.y + row.y);
    expect(routed.start.y).toBeLessThan(runs.geometry.y + row.y + row.height);
  });

  it("keeps a detour on the row's own y up to its first bend, though that y is off the boxes' lanes", () => {
    // A wall between the card and the target blocks the plain elbow. Row r2's
    // y (82) clears the wall's top (120), so the wire runs on it to the gap
    // past the wall and turns down once, not up to a lane over the wall.
    const target: InteractiveCanvasObject = { id: "target", type: "process", text: "target", geometry: { x: 800, y: 300, width: 160, height: 80 } };
    const wall: InteractiveCanvasObject = { id: "wall", type: "process", text: "wall", geometry: { x: 600, y: 120, width: 160, height: 400 } };
    const connection: InteractiveCanvasConnection = { id: "c", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "target", anchor: "left" } };
    const routed = routeConnection(runs, target, connection, [runs, target, wall], undefined, [connection]);
    expect(routed.points!.map(({ x, y }) => [x, y])).toEqual([[160, 82], [780, 82], [780, 340], [800, 340]]);
  });

  it("honors an explicit side that faces away from the other card", () => {
    const routed = route({ from: { objectId: "runs", rowId: "r2", anchor: "left" }, to: { objectId: "sessions", rowId: "r1", anchor: "left" } });
    expect(routed.start).toEqual({ x: runs.geometry.x, y: rowY(runs, "r2") });
    expect(routed.end).toEqual({ x: sessions.geometry.x, y: rowY(sessions, "r1") });
    expect(routed.startAnchor).toBe("left");
    expect(routed.endAnchor).toBe("left");
  });

  it("routes a wire between two left row ends around the cards, never under one", () => {
    // The target sits up and to the left of the source, and both ends leave
    // left: the plain elbow turns at the midpoint between them, under the target.
    const target = card("target", 80, 80);
    const source = card("source", 520, 360);
    const routed = route(
      { from: { objectId: "source", rowId: "r2", anchor: "left" }, to: { objectId: "target", rowId: "r1", anchor: "left" } },
      source,
      target,
    );
    expect(routed.end).toEqual({ x: target.geometry.x, y: rowY(target, "r1") });
    const points = routed.points ?? [];
    for (const object of [source, target]) {
      const { x, y, width, height } = object.geometry;
      for (let index = 1; index < points.length; index += 1) {
        const a = points[index - 1]!;
        const b = points[index]!;
        // An orthogonal run crosses the card when it spans the card's inside on both axes.
        const crosses =
          Math.max(a.x, b.x) > x && Math.min(a.x, b.x) < x + width && Math.max(a.y, b.y) > y && Math.min(a.y, b.y) < y + height;
        expect(crosses, `run ${index} of ${JSON.stringify(points)} crosses ${object.id}`).toBe(false);
      }
    }
  });
});

describe("row ends · card-edge fallback", () => {
  const plainRoute = (from: InteractiveCanvasObject, to: InteractiveCanvasObject) =>
    routeConnection(from, to, { id: "c", from: { objectId: from.id }, to: { objectId: to.id } }, [from, to]);

  it.each([
    { name: "a collapsed card", from: card("runs", 0, 0, { collapsed: true }), rowId: "r2", reason: "collapsed" },
    { name: "a row id the card does not have", from: runs, rowId: "gone", reason: "missing-row" },
    {
      name: "an object that is not an entity",
      from: { id: "runs", type: "process", text: "runs", geometry: { x: 0, y: 0, width: 200, height: 100 } } satisfies InteractiveCanvasObject,
      rowId: "r2",
      reason: "not-an-entity",
    },
  ])("routes a row end on $name like a plain end of that object", ({ from, rowId, reason }) => {
    const endpoint = { objectId: "runs", rowId };
    expect(rowEndResolution(endpoint, from, sessions)).toEqual({ kind: "card-edge", reason });
    const routed = routeConnection(from, sessions, { id: "c", from: endpoint, to: { objectId: "sessions" } }, [from, sessions]);
    const plain = plainRoute(from, sessions);
    expect(routed.points).toEqual(plain.points!);
    expect(routed.start).toEqual(plain.start);
  });

  it("meets the collapsed pill's edge, not the edge of the expanded card", () => {
    const collapsed = card("runs", 0, 0, { collapsed: true });
    const routed = routeConnection(collapsed, sessions, { id: "c", from: { objectId: "runs", rowId: "r3", anchor: "right" }, to: { objectId: "sessions" } }, [collapsed, sessions]);
    const pill = layoutEntityCard(collapsed).size;
    expect(routed.start).toEqual({ x: pill.width, y: pill.height / 2 });
    expect(routed.start.y).toBeLessThan(rowY(runs, "r1"));
  });
});

describe("row ends · one row, many wires", () => {
  // Three boxes right of runs: high, level with it, and low. Row r2's wire
  // end is (runs right edge, 82); its row band runs 68..96.
  const high = { id: "high", type: "process", text: "high", geometry: { x: 600, y: -300, width: 160, height: 80 } } satisfies InteractiveCanvasObject;
  const level = { id: "level", type: "process", text: "level", geometry: { x: 600, y: 42, width: 160, height: 80 } } satisfies InteractiveCanvasObject;
  const low = { id: "low", type: "process", text: "low", geometry: { x: 600, y: 400, width: 160, height: 80 } } satisfies InteractiveCanvasObject;
  const objects = [runs, high, level, low];

  function startYs(connections: InteractiveCanvasConnection[]): Record<string, number> {
    const byId = new Map(objects.map((object) => [object.id, object]));
    return Object.fromEntries(connections.map((connection) => [
      connection.id,
      routeConnection(byId.get(connection.from.objectId)!, byId.get(connection.to.objectId)!, connection, objects, undefined, connections).start.y,
    ]));
  }

  it("gives each wire on one row and side its own pin, 8px apart, the highest far end on top", () => {
    const connections: InteractiveCanvasConnection[] = [
      { id: "to-low", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "low" } },
      { id: "to-high", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "high" } },
      { id: "to-level", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "level" } },
    ];
    expect(rowY(runs, "r2")).toBe(82);
    expect(startYs(connections)).toEqual({ "to-high": 74, "to-level": 82, "to-low": 90 });
  });

  it("puts the wire that turns down nearer the card on the lower pin, so two wires that both head down do not cross", () => {
    // Both go to low. near turns down at x=440, far at x=500: far's level
    // run to the card passes x=440, so it must sit above near's turn.
    const connections: InteractiveCanvasConnection[] = [
      { id: "a-near", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "low" }, waypoints: [[440, 82], [440, 440]] },
      { id: "b-far", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "low" }, waypoints: [[500, 82], [500, 440]] },
    ];
    expect(startYs(connections)).toEqual({ "a-near": 86, "b-far": 78 });
  });

  it("keeps the row's middle for a self-loop on that row, and the other wire takes a pin beside it", () => {
    const connections: InteractiveCanvasConnection[] = [
      { id: "loop", from: { objectId: "runs", rowId: "r2", anchor: "right" }, to: { objectId: "runs", rowId: "r3", anchor: "right" } },
      { id: "to-low", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "low" } },
    ];
    const loopStart = routeConnection(runs, runs, connections[0]!, objects, undefined, connections).start;
    expect(loopStart.y).toBe(82);
    expect(startYs(connections.slice(1).concat(connections[0]!))["to-low"]).toBe(74);
  });

  it("moves stored bends drawn on the row's middle to the wire's pin, so the wire keeps its corners", () => {
    const connections: InteractiveCanvasConnection[] = [
      { id: "to-high", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "high" }, waypoints: [[400, 82], [400, -260]] },
      { id: "to-low", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "low" }, waypoints: [[420, 82], [420, 440]] },
    ];
    const routed = routeConnection(runs, high, connections[0]!, objects, undefined, connections);
    expect(routed.start.y).toBe(78);
    expect(routed.points!.map(({ x, y }) => [x, y])).toContainEqual([400, 78]);
    expect(routed.points!.map(({ x, y }) => [x, y])).toContainEqual([400, -260]);
  });
});
