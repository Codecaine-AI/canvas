/**
 * Row ends through the router (connectors/routing.ts routeConnection): a
 * wire end with a `rowId` meets its row on an expanded entity card, and the
 * card edge otherwise.
 */
import { describe, expect, it } from "bun:test";

import { entityCardBounds, layoutEntityCard } from "../../objects/entity/layout";
import type { InteractiveCanvasConnection, InteractiveCanvasObject } from "../../state/schema";
import { rowEndResolution } from "../row-endpoints";
import { routeConnection, routeThroughBoxIds } from "../routing";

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

  it("draws a level wire between two rows a few px apart, each end the only one on its row", () => {
    // sessions' r2 middle is 4px under runs' r2 middle (82 and 86). Each end may
    // slide inside its row, so the wire runs straight at the middle y.
    const lower = card("lower", 600, 4);
    const routed = route({ from: { objectId: "runs", rowId: "r2" }, to: { objectId: "lower", rowId: "r2" } }, runs, lower);
    expect(routed.points!.map(({ x, y }) => [x, y])).toEqual([[160, 84], [600, 84]]);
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

  it("puts the wire that turns down nearer the card on the lower pin, though the other turns down more steeply", () => {
    // near turns down at x=300 to y=160, far at x=500 to y=500. far's level
    // run to its turn passes x=300, so it must sit above near's turn.
    const nearBox: InteractiveCanvasObject = { id: "near-box", type: "process", text: "near", geometry: { x: 600, y: 120, width: 160, height: 80 } };
    const farBox: InteractiveCanvasObject = { id: "far-box", type: "process", text: "far", geometry: { x: 800, y: 460, width: 160, height: 80 } };
    const connections: InteractiveCanvasConnection[] = [
      { id: "a-near", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "near-box", anchor: "left" }, waypoints: [[300, 82], [300, 160]] },
      { id: "b-far", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "far-box", anchor: "left" }, waypoints: [[500, 82], [500, 500]] },
    ];
    const all = [runs, nearBox, farBox];
    const starts = connections.map((connection) =>
      routeConnection(runs, all.find((object) => object.id === connection.to.objectId)!, connection, all, undefined, connections).start.y);
    expect(starts).toEqual([86, 78]);
  });

  it("keeps the row's middle for a self-loop on that row, and the other wire takes a pin beside it", () => {
    const connections: InteractiveCanvasConnection[] = [
      { id: "loop", from: { objectId: "runs", rowId: "r2", anchor: "right" }, to: { objectId: "runs", rowId: "r3", anchor: "right" } },
      { id: "to-low", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "low" } },
    ];
    const loopStart = routeConnection(runs, runs, connections[0]!, objects, undefined, connections).start;
    expect(loopStart.y).toBe(82);
    expect(startYs(connections.slice(1).concat(connections[0]!))["to-low"]).toBe(72);
  });

  it("keeps a straight wire off the pins of a loop from the row to itself", () => {
    // The loop's two ends sit 6px either side of the row's middle (76, 88).
    // The flat wire's box would let a straight wire slide onto y=76.
    const flatBox: InteractiveCanvasObject = { id: "flat-box", type: "process", text: "flat", geometry: { x: 600, y: 38, width: 160, height: 80 } };
    const loop: InteractiveCanvasConnection = { id: "loop", from: { objectId: "runs", rowId: "r2", anchor: "right" }, to: { objectId: "runs", rowId: "r2", anchor: "right" } };
    const flat: InteractiveCanvasConnection = { id: "flat", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "flat-box", anchor: "left" } };
    const all = [runs, flatBox];
    const loopRoute = routeConnection(runs, runs, loop, all, undefined, [loop, flat]);
    const flatRoute = routeConnection(runs, flatBox, flat, all, undefined, [loop, flat]);
    expect([loopRoute.start.y, loopRoute.end.y]).toEqual([76, 88]);
    expect(flatRoute.points!.map(({ x, y }) => [x, y])).toEqual([[160, 72], [600, 72]]);
  });

  it("moves a row end to a free spot in its row when a box in front of the card blocks its lane", () => {
    // A small box right in front of r2's lower pin (y=86) blocks it. The
    // wire may move to a spot its row leaves free, on either end of the row.
    const target: InteractiveCanvasObject = { id: "target", type: "process", text: "target", geometry: { x: 600, y: 300, width: 160, height: 80 } };
    const high: InteractiveCanvasObject = { id: "high", type: "process", text: "high", geometry: { x: 600, y: -240, width: 160, height: 80 } };
    const block: InteractiveCanvasObject = { id: "block", type: "process", text: "block", geometry: { x: 168, y: 84, width: 40, height: 80 } };
    const connections: InteractiveCanvasConnection[] = [
      { id: "down", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "target", anchor: "left" } },
      { id: "up", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "high", anchor: "left" } },
    ];
    const all = [runs, target, high, block];
    const down = routeConnection(runs, target, connections[0]!, all, undefined, connections);
    const up = routeConnection(runs, high, connections[1]!, all, undefined, connections);
    // Inside the row band (68..96), off the other wire's pin, and through no box.
    expect(down.start.y).toBeGreaterThan(68);
    expect(down.start.y).toBeLessThan(96);
    expect(Math.abs(down.start.y - up.start.y)).toBeGreaterThanOrEqual(4);
    expect(routeThroughBoxIds(runs, target, connections[0]!, all, undefined, connections)).toEqual([]);
  });

  it("keeps every stored bend of a row-to-row wire whichever end it is drawn from", () => {
    const other = card("other", 720, 18);
    const wire: InteractiveCanvasConnection = {
      id: "w",
      from: { objectId: "runs", rowId: "r2" },
      to: { objectId: "other", rowId: "r2" },
      waypoints: [[300, 82], [300, 92], [500, 92], [500, 100]],
    };
    const reversedWire: InteractiveCanvasConnection = { ...wire, from: wire.to, to: wire.from, waypoints: [...wire.waypoints!].reverse() };
    const forward = routeConnection(runs, other, wire, [runs, other], undefined, [wire]).points!.map(({ x, y }) => [x, y]);
    const backward = routeConnection(other, runs, reversedWire, [runs, other], undefined, [reversedWire]).points!.map(({ x, y }) => [x, y]);
    expect(forward).toEqual([[160, 82], [300, 82], [300, 92], [500, 92], [500, 100], [720, 100]]);
    expect(backward).toEqual([...forward].reverse());
  });

  it("takes no pin a wire already holds on the row's other end when a detour leaves from there", () => {
    // A wall in front of r2's right end blocks it. "left" already leaves r2's
    // left end at y=82, so the detour must leave from another spot.
    const right: InteractiveCanvasObject = { id: "right", type: "process", text: "right", geometry: { x: 600, y: 300, width: 160, height: 80 } };
    const left: InteractiveCanvasObject = { id: "left", type: "process", text: "left", geometry: { x: -600, y: 42, width: 160, height: 80 } };
    const wall: InteractiveCanvasObject = { id: "wall", type: "process", text: "wall", geometry: { x: 168, y: 80, width: 40, height: 88 } };
    const connections: InteractiveCanvasConnection[] = [
      { id: "escape", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "right", anchor: "left" } },
      { id: "left", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "left", anchor: "right" } },
    ];
    const all = [runs, right, left, wall];
    const escape = routeConnection(runs, right, connections[0]!, all, undefined, connections).start;
    const held = routeConnection(runs, left, connections[1]!, all, undefined, connections).start;
    expect(held).toEqual({ x: 0, y: 82 });
    expect(escape.x === held.x && Math.abs(escape.y - held.y) < 4).toBe(false);
  });

  it("leaves from a free spot in its row, not through a box, when both ends of its row are blocked at its pin", () => {
    const right: InteractiveCanvasObject = { id: "right", type: "process", text: "right", geometry: { x: 600, y: 300, width: 160, height: 80 } };
    const narrowRight: InteractiveCanvasObject = { id: "narrow-right", type: "process", text: "nr", geometry: { x: 168, y: 78, width: 40, height: 8 } };
    const narrowLeft: InteractiveCanvasObject = { id: "narrow-left", type: "process", text: "nl", geometry: { x: -48, y: 78, width: 40, height: 8 } };
    const connection: InteractiveCanvasConnection = { id: "escape", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "right", anchor: "left" } };
    const all = [runs, right, narrowRight, narrowLeft];
    const routed = routeConnection(runs, right, connection, all, undefined, [connection]);
    expect(routeThroughBoxIds(runs, right, connection, all, undefined, [connection])).toEqual([]);
    expect(routed.start.y).toBeGreaterThan(68);
    expect(routed.start.y).toBeLessThan(96);
  });

  it("leaves and meets each row end level, out from its card, when the two cards touch corner to corner", () => {
    // upper's left edge is lower's right edge (x=160), so a plain elbow's
    // stubs double back and collapse into one upright run along both edges.
    const lower = card("lower", 0, 400);
    const upper = card("upper", 160, 0);
    const connection: InteractiveCanvasConnection = { id: "c", from: { objectId: "lower", rowId: "r2" }, to: { objectId: "upper", rowId: "r1" } };
    const points = routeConnection(lower, upper, connection, [lower, upper], undefined, [connection]).points!;
    const [first, second] = [points[0]!, points[1]!];
    const [last, beforeLast] = [points[points.length - 1]!, points[points.length - 2]!];
    expect(second.y).toBe(first.y);
    expect(second.x).toBeGreaterThan(first.x);
    expect(beforeLast.y).toBe(last.y);
    expect(beforeLast.x).toBeLessThan(last.x);
  });

  it("moves a stored level run both row ends claim to their pin when both pins share one y", () => {
    // Each row has one more wire, heading up, so both of the joint's pins
    // sit 4px under the middle (86). Its stored run lies on both card edges at 82.
    const otherRow = card("other-row", 800, 0);
    const up: InteractiveCanvasObject = { id: "up", type: "process", text: "up", geometry: { x: 500, y: -440, width: 160, height: 80 } };
    const up2: InteractiveCanvasObject = { id: "up2", type: "process", text: "up2", geometry: { x: 500, y: -540, width: 160, height: 80 } };
    const joint: InteractiveCanvasConnection = {
      id: "joint",
      from: { objectId: "runs", rowId: "r2" },
      to: { objectId: "other-row", rowId: "r2", anchor: "left" },
      waypoints: [[160, 82], [800, 82]],
    };
    const connections: InteractiveCanvasConnection[] = [
      joint,
      { id: "left-up", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "up", anchor: "left" } },
      { id: "right-up", from: { objectId: "other-row", rowId: "r2" }, to: { objectId: "up2", anchor: "right" } },
    ];
    const all = [runs, otherRow, up, up2];
    const points = routeConnection(runs, otherRow, joint, all, undefined, connections).points!.map(({ x, y }) => [x, y]);
    expect(points).toEqual([[160, 86], [800, 86]]);
  });

  it("keeps each row end's level stub when a stored run both ends share cannot meet both pins", () => {
    // other's row sits 4px lower, so the joint's pins are 86 and 90: no one
    // level run meets both. The router passes over the stored run.
    const other = card("other", 800, 4);
    const up: InteractiveCanvasObject = { id: "up", type: "process", text: "up", geometry: { x: 500, y: -440, width: 160, height: 80 } };
    const up2: InteractiveCanvasObject = { id: "up2", type: "process", text: "up2", geometry: { x: 500, y: -560, width: 160, height: 80 } };
    const joint: InteractiveCanvasConnection = {
      id: "joint",
      from: { objectId: "runs", rowId: "r2" },
      to: { objectId: "other", rowId: "r2", anchor: "left" },
      waypoints: [[160, 82], [800, 82]],
    };
    const connections: InteractiveCanvasConnection[] = [
      joint,
      { id: "left-up", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "up", anchor: "left" } },
      { id: "right-up", from: { objectId: "other", rowId: "r2" }, to: { objectId: "up2", anchor: "right" } },
    ];
    const all = [runs, other, up, up2];
    const points = routeConnection(runs, other, joint, all, undefined, connections).points!;
    const last = points.length - 1;
    expect(points[1]!.y).toBe(points[0]!.y);
    expect(points[1]!.x).toBeGreaterThan(points[0]!.x);
    expect(points[last - 1]!.y).toBe(points[last]!.y);
    expect(points[last - 1]!.x).toBeLessThan(points[last]!.x);
  });

  it("sends two wires a wall turns back to two different spare spots", () => {
    // A wall 8px right of the card blocks both r2 pins; both wires leave from the row's left end.
    const near: InteractiveCanvasObject = { id: "near", type: "process", text: "near", geometry: { x: 600, y: 260, width: 160, height: 80 } };
    const far: InteractiveCanvasObject = { id: "far", type: "process", text: "far", geometry: { x: 840, y: 260, width: 160, height: 80 } };
    const wall: InteractiveCanvasObject = { id: "wall", type: "process", text: "wall", geometry: { x: 168, y: 42, width: 40, height: 80 } };
    const connections: InteractiveCanvasConnection[] = [
      { id: "near", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "near", anchor: "left" } },
      { id: "far", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "far", anchor: "left" } },
    ];
    const all = [runs, near, far, wall];
    const [a, b] = connections.map((connection) =>
      routeConnection(runs, all.find((object) => object.id === connection.to.objectId)!, connection, all, undefined, connections).start);
    expect(a!.x === b!.x && a!.y === b!.y).toBe(false);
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

describe("row ends · grid lanes", () => {
  // The upright run after a row end's level stub: the lane the board's grid check reads.
  const lanesOf = (points: readonly { x: number; y: number }[]) =>
    points.slice(1).flatMap((point, index) => (point.x === points[index]!.x && point.y !== points[index]!.y ? [point.x] : []));

  it("turns a row-to-row wire onto a grid lane, not the off-grid halfway line", () => {
    // Halfway between the stubs is x=290, off the grid: the lane rounds to x=300.
    const from = card("from", 0, 0);
    const to = card("to", 420, 200);
    const routed = route({ from: { objectId: "from", rowId: "r2", anchor: "right" }, to: { objectId: "to", rowId: "r1", anchor: "left" } }, from, to);
    expect(lanesOf(routed.points!)).toEqual([300]);
  });

  it("runs a wire between two rows that leave by the same side on a grid lane out past both stubs", () => {
    const upper = card("upper", 4, 0);
    const lower = card("lower", 0, 300);
    const routed = route({ from: { objectId: "upper", rowId: "r2", anchor: "left" }, to: { objectId: "lower", rowId: "r1", anchor: "left" } }, upper, lower);
    const [lane] = lanesOf(routed.points!);
    expect(Math.abs(lane! % 20)).toBe(0);
    expect(lane!).toBeLessThan(Math.min(routed.points![1]!.x, routed.points!.at(-2)!.x) + 1);
  });

  it("turns two close facing row ends onto a grid lane between the cards, shortening a stub", () => {
    // The cards' sides are 60px apart, so the 24px stubs leave x=184..196 and no grid lane between them.
    const from = card("from", 0, 0);
    const to = card("to", from.geometry.x + from.geometry.width + 60, 200);
    const routed = route({ from: { objectId: "from", rowId: "r2", anchor: "right" }, to: { objectId: "to", rowId: "r1", anchor: "left" } }, from, to);
    const [lane] = lanesOf(routed.points!);
    expect(Math.abs(lane! % 20)).toBe(0);
  });

  it("keeps the wires of one stored trunk on one row pin", () => {
    const target = (id: string, y: number) => card(id, 600, y);
    const [upper, lower] = [target("upper", -200), target("lower", 300)];
    const connections: InteractiveCanvasConnection[] = [upper, lower].map((other) => ({
      id: `to-${other.id}`,
      from: { objectId: "runs", rowId: "r2", anchor: "right" },
      to: { objectId: other.id, rowId: "r1", anchor: "left" },
      waypoints: [[300, rowY(runs, "r2")], [300, rowY(other, "r1")]],
    }));
    const objects = [runs, upper, lower];
    const starts = connections.map((connection) =>
      routeConnection(runs, objects.find((object) => object.id === connection.to.objectId)!, connection, objects, undefined, connections).start);
    expect(starts[0]).toEqual(starts[1]);
  });

  it("takes the other grid lane between two close facing row ends when a box blocks one", () => {
    const from = card("from", 0, 0);
    const to = card("to", from.geometry.x + from.geometry.width + 60, 200);
    const connection: InteractiveCanvasConnection = { id: "c", from: { objectId: "from", rowId: "r2", anchor: "right" }, to: { objectId: "to", rowId: "r1", anchor: "left" } };
    // The grid lanes between the cards are x=180 and x=200; a wall blocks one at a time.
    const laneBeside = (x: number) => {
      const wall: InteractiveCanvasObject = { id: "wall", type: "rectangle", text: "", geometry: { x, y: 100, width: 16, height: 80 } };
      return lanesOf(routeConnection(from, to, connection, [from, to, wall], undefined, [connection]).points!);
    };
    expect([laneBeside(172), laneBeside(192)]).toEqual([[200], [180]]);
  });
});
