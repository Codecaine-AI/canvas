/**
 * Self-loops through the router (connectors/routing.ts routeSelfLoop over
 * connectors/self-loop.ts): a state loop on one face of its box, a row loop
 * between two rows of one entity card, several loops on one object, and the
 * label chip each loop gets (connectors/label-placement.ts).
 */
import { describe, expect, it } from "bun:test";

import { entityCardBounds, layoutEntityCard } from "../../objects/entity/layout";
import type {
  InteractiveCanvasConnection,
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
} from "../../state/schema";
import { connectionLabelChipRect } from "../label-chip";
import { blockedLabelIds, placeConnectionLabels } from "../label-placement";
import { CONNECTOR_END_GAP_PX, routeConnection, routeSelfLoop, type RoutedConnection } from "../routing";
import { SELF_LOOP } from "../self-loop";

type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };

/** A 160×80 state box. Its top edge is y, its center x is x + 80. */
function state(id: string, x: number, y: number, extra: Partial<InteractiveCanvasObject> = {}): InteractiveCanvasObject {
  return { id, type: "process", text: id, geometry: { x, y, width: 160, height: 80 }, ...extra };
}

function card(id: string, x: number, y: number, extra: Partial<InteractiveCanvasObject> = {}): InteractiveCanvasObject {
  const object: InteractiveCanvasObject = {
    id,
    type: "entity",
    text: id,
    geometry: { x, y, width: 1, height: 1 },
    rows: [
      { id: "r1", name: "id", type: "text", key: "PK" },
      { id: "r2", name: "parent_id", type: "text", key: "FK" },
      { id: "r3", name: "root_id", type: "text", key: "FK" },
      { id: "r4", name: "status", type: "text" },
    ],
    ...extra,
  };
  // The stored box is the size the layout gives, as the writers keep it.
  return { ...object, geometry: entityCardBounds(object) };
}

function rowY(object: InteractiveCanvasObject, rowId: string): number {
  return object.geometry.y + layoutEntityCard(object).rows.find((row) => row.id === rowId)!.anchorY;
}

function loop(id: string, objectId: string, extra: Partial<InteractiveCanvasConnection> = {}): InteractiveCanvasConnection {
  return { id, from: { objectId }, to: { objectId }, ...extra };
}

function board(objects: InteractiveCanvasObject[], connections: InteractiveCanvasConnection[]): InteractiveCanvasDocument {
  return { schemaVersion: 1, id: "self-loops", mode: "diagram", objects, connections };
}

/** Every connection of `document`, routed as the renderers route it. */
function routesOf(document: InteractiveCanvasDocument): Map<string, RoutedConnection> {
  const byId = new Map(document.objects.map((object) => [object.id, object]));
  return new Map(
    document.connections.map((connection) => [
      connection.id,
      routeConnection(
        byId.get(connection.from.objectId)!,
        byId.get(connection.to.objectId)!,
        connection,
        document.objects,
        undefined,
        document.connections,
      ),
    ]),
  );
}

function segmentsOf(routed: RoutedConnection): Array<[Point, Point]> {
  const points = routed.points!;
  return points.slice(1).map((point, index) => [points[index]!, point]);
}

/** How long two axis-aligned segments run on top of each other. */
function sharedRun([a, b]: [Point, Point], [c, d]: [Point, Point]): number {
  const overlap = (a0: number, a1: number, b0: number, b1: number) =>
    Math.min(Math.max(a0, a1), Math.max(b0, b1)) - Math.max(Math.min(a0, a1), Math.min(b0, b1));
  if (a.y === b.y && c.y === d.y && a.y === c.y) return Math.max(0, overlap(a.x, b.x, c.x, d.x));
  if (a.x === b.x && c.x === d.x && a.x === c.x) return Math.max(0, overlap(a.y, b.y, c.y, d.y));
  return 0;
}

/** Whether a horizontal and a vertical segment cross or touch. */
function crosses([a, b]: [Point, Point], [c, d]: [Point, Point]): boolean {
  const horizontal = a.y === b.y ? [a, b] : c.y === d.y ? [c, d] : null;
  const vertical = a.x === b.x ? [a, b] : c.x === d.x ? [c, d] : null;
  if (!horizontal || !vertical || horizontal === vertical) return false;
  const [h0, h1] = horizontal as [Point, Point];
  const [v0, v1] = vertical as [Point, Point];
  return (
    v0.x >= Math.min(h0.x, h1.x) && v0.x <= Math.max(h0.x, h1.x) &&
    h0.y >= Math.min(v0.y, v1.y) && h0.y <= Math.max(v0.y, v1.y)
  );
}

/** The total run every pair of routes shares, and how many times they cross. */
function overlapsOf(routes: readonly RoutedConnection[]): { shared: number; crossings: number } {
  let shared = 0;
  let crossings = 0;
  for (let i = 0; i < routes.length; i += 1) {
    for (let j = i + 1; j < routes.length; j += 1) {
      for (const first of segmentsOf(routes[i]!)) {
        for (const second of segmentsOf(routes[j]!)) {
          shared += sharedRun(first, second);
          if (crosses(first, second)) crossings += 1;
        }
      }
    }
  }
  return { shared, crossings };
}

function intersects(a: Rect, b: Rect): boolean {
  return (
    Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0 &&
    Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0
  );
}

function isInside(point: Point, rect: Rect): boolean {
  return point.x > rect.x && point.x < rect.x + rect.width && point.y > rect.y && point.y < rect.y + rect.height;
}

/** The chip each labeled connection draws, by connection id. */
function chipsOf(document: InteractiveCanvasDocument): Map<string, Rect> {
  const placed = placeConnectionLabels(document);
  return new Map(
    document.connections
      .filter((connection) => connection.label)
      .map((connection) => [connection.id, connectionLabelChipRect(connection.label!, placed.get(connection.id)!)]),
  );
}

describe("state self-loop", () => {
  const box = state("idle", 200, 200);
  const retry = loop("retry", "idle");

  it("draws a U on the top face: both ends on the top edge, the outer run above the box", () => {
    const routed = routeSelfLoop(box, retry, [box], undefined, [retry]);
    expect(routed.points).toEqual([
      { x: 280 - SELF_LOOP.halfSpanPx, y: 200 },
      { x: 280 - SELF_LOOP.halfSpanPx, y: 200 - SELF_LOOP.depthPx },
      { x: 280 + SELF_LOOP.halfSpanPx, y: 200 - SELF_LOOP.depthPx },
      { x: 280 + SELF_LOOP.halfSpanPx, y: 200 },
    ]);
    expect(routed.start).toEqual(routed.points![0]!);
    expect(routed.end).toEqual(routed.points![3]!);
    expect(routed.startAnchor).toBe("top");
    expect(routed.endAnchor).toBe("top");
    // The chip's preferred point is the middle of the outer run.
    expect(routed.labelPoint).toEqual({ x: 280, y: 200 - SELF_LOOP.depthPx });
    // No corner of the loop is inside the box.
    expect(routed.points!.some((point) => isInside(point, box.geometry))).toBe(false);
  });

  it("is what routeConnection draws when both ends are on one object", () => {
    expect(routeConnection(box, box, retry, [box], undefined, [retry])).toEqual(
      routeSelfLoop(box, retry, [box], undefined, [retry]),
    );
    // A caller that passes no connections still gets the one loop's route.
    expect(routeConnection(box, box, retry, [box])).toEqual(routeSelfLoop(box, retry, [box], undefined, [retry]));
  });

  it("stops the drawn path the end gap short of the box at both ends, so an arrowhead is clear of it", () => {
    const { path } = routeSelfLoop(box, retry, [box], undefined, [retry]);
    const gapY = 200 - CONNECTOR_END_GAP_PX;
    expect(path.startsWith(`M ${280 - SELF_LOOP.halfSpanPx} ${gapY} `)).toBe(true);
    expect(path.endsWith(` L ${280 + SELF_LOOP.halfSpanPx} ${gapY}`)).toBe(true);
    // The two corners are rounded.
    expect(path.match(/Q/g)).toHaveLength(2);
  });

  it("takes a free face: a wire on the top face sends the loop to the bottom", () => {
    const above = state("above", 200, 0);
    const up: InteractiveCanvasConnection = { id: "up", from: { objectId: "idle" }, to: { objectId: "above" } };
    const routed = routeSelfLoop(box, retry, [box, above], undefined, [up, retry]);
    expect(routed.startAnchor).toBe("bottom");
    expect(routed.points![1]!.y).toBe(280 + SELF_LOOP.depthPx);
  });

  it("takes a free face: with a wire on top and a box under it, the loop goes to the right", () => {
    const above = state("above", 200, 0);
    const under = state("under", 200, 300);
    const up: InteractiveCanvasConnection = { id: "up", from: { objectId: "idle" }, to: { objectId: "above" } };
    const routed = routeSelfLoop(box, retry, [box, above, under], undefined, [up, retry]);
    expect(routed.startAnchor).toBe("right");
    expect(routed.points!.every((point) => point.x >= 360)).toBe(true);
  });

  it("sits on the face an end names", () => {
    const steered = loop("retry", "idle", { from: { objectId: "idle", anchor: "left" } });
    const routed = routeSelfLoop(box, steered, [box], undefined, [steered]);
    expect(routed.startAnchor).toBe("left");
    expect(routed.start.x).toBe(200);
    expect(routed.end.x).toBe(200);
    expect(routed.points![1]!.x).toBe(200 - SELF_LOOP.depthPx);
  });

  it("lands the legs on a diamond's outline, not on its bounding box", () => {
    const diamond = state("check", 200, 200, { style: { shape: "diamond" } });
    const routed = routeSelfLoop(diamond, loop("again", "check"), [diamond]);
    // 24px off the top corner, the 160×80 diamond's edge is 12px under the box top.
    expect(routed.start).toEqual({ x: 256, y: 212 });
    expect(routed.end).toEqual({ x: 304, y: 212 });
    // The outer run keeps its depth from the box top.
    expect(routed.points![1]!.y).toBe(200 - SELF_LOOP.depthPx);
  });

  it("reads no stored bends and no end pins: the router owns the loop", () => {
    const stored = loop("retry", "idle", {
      waypoints: [[500, 500], [600, 500]],
      to: { objectId: "idle", position: [0.9, 0.9] },
    });
    expect(routeSelfLoop(box, stored, [box]).points).toEqual(routeSelfLoop(box, retry, [box]).points);
  });
});

describe("entity row self-loop", () => {
  const runs = card("runs", 200, 200);
  const right = runs.geometry.x + runs.geometry.width;
  const parent = loop("parent", "runs", { from: { objectId: "runs", rowId: "r2" }, to: { objectId: "runs", rowId: "r1" } });

  it("leaves one row and enters another on the card's right side", () => {
    const routed = routeConnection(runs, runs, parent, [runs], undefined, [parent]);
    expect(routed.points).toEqual([
      { x: right, y: rowY(runs, "r2") },
      { x: right + SELF_LOOP.depthPx, y: rowY(runs, "r2") },
      { x: right + SELF_LOOP.depthPx, y: rowY(runs, "r1") },
      { x: right, y: rowY(runs, "r1") },
    ]);
    expect(routed.startAnchor).toBe("right");
    expect(routed.endAnchor).toBe("right");
    expect(routed.labelPoint).toEqual({ x: right + SELF_LOOP.depthPx, y: (rowY(runs, "r1") + rowY(runs, "r2")) / 2 });
  });

  it("moves to the left edge when an end names the left side", () => {
    const steered = { ...parent, to: { objectId: "runs", rowId: "r1", anchor: "left" as const } };
    const routed = routeSelfLoop(runs, steered, [runs]);
    expect(routed.startAnchor).toBe("left");
    expect(routed.start).toEqual({ x: 200, y: rowY(runs, "r2") });
    expect(routed.end).toEqual({ x: 200, y: rowY(runs, "r1") });
    expect(routed.points![1]!.x).toBe(200 - SELF_LOOP.depthPx);
  });

  it("takes the left side when a box sits against the right side", () => {
    const beside = state("beside", right + 16, 200);
    const routed = routeSelfLoop(runs, parent, [runs, beside], undefined, [parent]);
    expect(routed.startAnchor).toBe("left");
  });

  it("splits the two ends of a loop that leaves and enters one row", () => {
    const same = loop("same", "runs", { from: { objectId: "runs", rowId: "r2" }, to: { objectId: "runs", rowId: "r2" } });
    const routed = routeSelfLoop(runs, same, [runs]);
    expect(routed.start.y).toBe(rowY(runs, "r2") - SELF_LOOP.sameRowSplitPx);
    expect(routed.end.y).toBe(rowY(runs, "r2") + SELF_LOOP.sameRowSplitPx);
  });

  it("meets the card's head with an end that names no row", () => {
    const toCard = loop("owner", "runs", { from: { objectId: "runs", rowId: "r3" }, to: { objectId: "runs" } });
    const routed = routeSelfLoop(runs, toCard, [runs]);
    const header = layoutEntityCard(runs).header!;
    expect(routed.start).toEqual({ x: right, y: rowY(runs, "r3") });
    expect(routed.end).toEqual({ x: right, y: runs.geometry.y + header.y + header.height / 2 });
  });

  it("falls back to a face loop on a collapsed card, which has no rows", () => {
    const pill = card("runs", 200, 200, { collapsed: true });
    const routed = routeSelfLoop(pill, parent, [pill]);
    expect(routed.startAnchor).toBe("top");
    expect(routed.start.y).toBe(pill.geometry.y);
    expect(routed.end.y).toBe(pill.geometry.y);
  });
});

describe("several self-loops on one object", () => {
  const box = state("idle", 200, 200);

  it("gives three loops of a state three faces, and no two loops share a run or cross", () => {
    const loops = [loop("a", "idle"), loop("b", "idle"), loop("c", "idle")];
    const routes = routesOf(board([box], loops));
    expect([...routes.values()].map((routed) => routed.startAnchor)).toEqual(["top", "bottom", "right"]);
    expect(overlapsOf([...routes.values()])).toEqual({ shared: 0, crossings: 0 });
  });

  it("nests loops that share one face: each later loop is deeper and wider, and none share a run or cross", () => {
    const onTop = (id: string) => loop(id, "idle", { from: { objectId: "idle", anchor: "top" } });
    const routes = [...routesOf(board([box], [onTop("a"), onTop("b"), onTop("c")])).values()];
    expect(routes.map((routed) => routed.startAnchor)).toEqual(["top", "top", "top"]);
    const depths = routes.map((routed) => 200 - routed.points![1]!.y);
    const halves = routes.map((routed) => (routed.end.x - routed.start.x) / 2);
    expect(depths).toEqual([
      SELF_LOOP.depthPx,
      SELF_LOOP.depthPx + SELF_LOOP.laneGapPx,
      SELF_LOOP.depthPx + SELF_LOOP.laneGapPx * 2,
    ]);
    expect(halves).toEqual([
      SELF_LOOP.halfSpanPx,
      SELF_LOOP.halfSpanPx + SELF_LOOP.laneGapPx,
      SELF_LOOP.halfSpanPx + SELF_LOOP.laneGapPx * 2,
    ]);
    expect(overlapsOf(routes)).toEqual({ shared: 0, crossings: 0 });
  });

  it("shares no run among six loops: the fifth and sixth nest outside the first two", () => {
    const loops = ["a", "b", "c", "d", "e", "f"].map((id) => loop(id, "idle"));
    const routes = [...routesOf(board([box], loops)).values()];
    expect(routes.map((routed) => routed.startAnchor)).toEqual(["top", "bottom", "right", "left", "top", "bottom"]);
    expect(overlapsOf(routes)).toEqual({ shared: 0, crossings: 0 });
  });

  it("plans the same loops whichever one is routed, and on every run", () => {
    const loops = [loop("a", "idle"), loop("b", "idle"), loop("c", "idle")];
    const document = board([box], loops);
    const first = routesOf(document);
    const again = routesOf(document);
    expect([...again]).toEqual([...first]);
    // Routed alone, last to first, each loop still gets its own place.
    for (const connection of [...loops].reverse()) {
      expect(routeSelfLoop(box, connection, document.objects, undefined, document.connections)).toEqual(
        first.get(connection.id)!,
      );
    }
  });

  it("keeps an earlier loop where it is when a later loop is added", () => {
    const one = routesOf(board([box], [loop("a", "idle")]));
    const two = routesOf(board([box], [loop("a", "idle"), loop("b", "idle")]));
    expect(two.get("a")).toEqual(one.get("a")!);
  });

  it("gives two row loops of one card the two sides of the card, with no shared run and no crossing", () => {
    const runs = card("runs", 200, 200);
    const long = loop("long", "runs", { from: { objectId: "runs", rowId: "r4" }, to: { objectId: "runs", rowId: "r1" } });
    const short = loop("short", "runs", { from: { objectId: "runs", rowId: "r3" }, to: { objectId: "runs", rowId: "r2" } });
    const routes = routesOf(board([runs], [long, short]));
    expect([routes.get("short")!.startAnchor, routes.get("long")!.startAnchor].sort()).toEqual(["left", "right"]);
    expect(overlapsOf([...routes.values()])).toEqual({ shared: 0, crossings: 0 });
  });

  it("keeps a row loop's outer run off the grid lane when a box sits in the space it would grow into", () => {
    // The card's right side is x=164: the loop's run sits 40px out at x=204; the grid lane x=220 is inside nearby.
    const runs = card("runs", 4, 0);
    const right = runs.geometry.x + runs.geometry.width;
    const nearby: InteractiveCanvasObject = { id: "nearby", type: "rectangle", text: "", geometry: { x: right + 46, y: rowY(runs, "r1") - 20, width: 100, height: 80 } };
    const routes = routesOf(board([runs, nearby], [
      loop("row-loop", "runs", { from: { objectId: "runs", rowId: "r1", anchor: "right" }, to: { objectId: "runs", rowId: "r2", anchor: "right" } }),
    ]));
    const outer = routes.get("row-loop")!.points![1]!.x;
    expect(outer).toBeLessThan(nearby.geometry.x);
  });

  it("keeps a row loop on its grid lane when a box sits inside the loop, clear of its lines", () => {
    // The card's right side is x=184. The plain depth puts the outer run at
    // x=224, through the small box (x=215..230); the grid lane x=240 clears it.
    const runs = card("runs", 4, 0);
    const right = runs.geometry.x + runs.geometry.width;
    const inside: InteractiveCanvasObject = { id: "inside", type: "rectangle", text: "", geometry: { x: right + 31, y: rowY(runs, "r1") + 4, width: 15, height: 12 } };
    const routes = routesOf(board([runs, inside], [
      loop("row-loop", "runs", { from: { objectId: "runs", rowId: "r1", anchor: "right" }, to: { objectId: "runs", rowId: "r2", anchor: "right" } }),
    ]));
    expect(routes.get("row-loop")!.points![1]!.x).toBe(240);
  });

  it("puts each outer run of a row loop that wraps from the left side to the right on its own grid lane", () => {
    const runs = card("runs", 4, 0);
    const routes = routesOf(board([runs], [
      loop("wrap", "runs", { from: { objectId: "runs", rowId: "r1", anchor: "left" }, to: { objectId: "runs", rowId: "r2", anchor: "right" } }),
    ]));
    const points = routes.get("wrap")!.points!;
    expect([points[1]!.x % 20, points[4]!.x % 20].map(Math.abs)).toEqual([0, 0]);
  });

  it("nests two row loops that name one side, the shorter row span inside, each outer run on a grid lane, with no shared run and no crossing", () => {
    const runs = card("runs", 200, 200);
    const right = runs.geometry.x + runs.geometry.width;
    const onRight = (id: string, from: string, to: string) =>
      loop(id, "runs", { from: { objectId: "runs", rowId: from, anchor: "right" }, to: { objectId: "runs", rowId: to, anchor: "right" } });
    // The long loop comes first in the document; it still sits outside.
    const routes = routesOf(board([runs], [onRight("long", "r4", "r1"), onRight("short", "r3", "r2")]));
    expect(routes.get("short")!.points![1]!.x).toBe(right + SELF_LOOP.depthPx);
    // One lane gap out from the short loop is x=432, off the grid: the long loop's run moves out to x=440.
    expect(right + SELF_LOOP.depthPx + SELF_LOOP.laneGapPx).toBe(432);
    expect(routes.get("long")!.points![1]!.x).toBe(440);
    expect(overlapsOf([...routes.values()])).toEqual({ shared: 0, crossings: 0 });
  });

  it("puts two row loops that end on one row on the two sides of the card, so their ends share no run", () => {
    const runs = card("runs", 200, 200);
    const parent = loop("parent", "runs", { from: { objectId: "runs", rowId: "r2" }, to: { objectId: "runs", rowId: "r1" } });
    const root = loop("root", "runs", { from: { objectId: "runs", rowId: "r3" }, to: { objectId: "runs", rowId: "r1" } });
    const routes = routesOf(board([runs], [parent, root]));
    expect(routes.get("parent")!.startAnchor).toBe("right");
    expect(routes.get("root")!.startAnchor).toBe("left");
    expect(overlapsOf([...routes.values()])).toEqual({ shared: 0, crossings: 0 });
  });

  it("offsets two row loops pinned to the same side that share a target row so their approach segments do not overlap", () => {
    const runs = card("runs", 200, 200);
    const parent = loop("parent", "runs", {
      from: { objectId: "runs", rowId: "r2", anchor: "left" },
      to: { objectId: "runs", rowId: "r1", anchor: "left" },
    });
    const root = loop("root", "runs", {
      from: { objectId: "runs", rowId: "r3", anchor: "left" },
      to: { objectId: "runs", rowId: "r1", anchor: "left" },
    });
    const routes = routesOf(board([runs], [parent, root]));
    expect(routes.get("parent")!.end.y).not.toBe(routes.get("root")!.end.y);
    expect(overlapsOf([...routes.values()])).toEqual({ shared: 0, crossings: 0 });
  });

  it("honors explicit opposite horizontal anchors (left -> right) on a row self-loop", () => {
    const runs = card("runs", 200, 200);
    const cross = loop("cross", "runs", {
      from: { objectId: "runs", rowId: "r2", anchor: "left" },
      to: { objectId: "runs", rowId: "r1", anchor: "right" },
    });
    const routed = routesOf(board([runs], [cross])).get("cross")!;
    expect(routed.startAnchor).toBe("left");
    expect(routed.endAnchor).toBe("right");
    expect(routed.start.x).toBe(200);
    expect(routed.end.x).toBeGreaterThan(200);
  });

  it("keeps two same-side FK loops non-crossing when the shared PK row sits between them", () => {
    const runs = card("runs", 200, 200);
    const upper = loop("upper", "runs", {
      from: { objectId: "runs", rowId: "r1", anchor: "left" },
      to: { objectId: "runs", rowId: "r2", anchor: "left" },
    });
    const lower = loop("lower", "runs", {
      from: { objectId: "runs", rowId: "r3", anchor: "left" },
      to: { objectId: "runs", rowId: "r2", anchor: "left" },
    });
    const routes = routesOf(board([runs], [upper, lower]));
    expect(routes.get("upper")!.end.y).not.toBe(routes.get("lower")!.end.y);
    expect(overlapsOf([...routes.values()])).toEqual({ shared: 0, crossings: 0 });
  });

  it("wraps an opposite-anchor row loop around the bottom when an upper-left obstacle blocks the top corridor", () => {
    const runs = card("runs", 200, 200);
    // Sits above the upper-left corner of `runs`, completely outside the centered top footprint.
    const blocker = state("blocker", 80, 120);
    const cross = loop("cross", "runs", {
      from: { objectId: "runs", rowId: "r2", anchor: "right" },
      to: { objectId: "runs", rowId: "r1", anchor: "left" },
    });
    const routed = routesOf(board([runs, blocker], [cross])).get("cross")!;
    expect(routed.startAnchor).toBe("right");
    expect(routed.endAnchor).toBe("left");
    // Top wrap would have y < 200; bottom wrap passes below the card (y > 200 + height).
    expect(routed.labelPoint.y).toBeGreaterThan(200);
  });
});

describe("self-loop labels", () => {
  const box = state("idle", 200, 200);

  it("places a state loop's chip on the middle of the outer run, clear of the loop's own box", () => {
    const document = board([box], [loop("retry", "idle", { label: "retry" })]);
    const routed = routesOf(document).get("retry")!;
    const chip = chipsOf(document).get("retry")!;
    expect(placeConnectionLabels(document).get("retry")).toEqual(routed.labelPoint);
    expect(intersects(chip, box.geometry)).toBe(false);
    // Room under the chip for the end gap and the arrowhead.
    expect(chip.y + chip.height).toBeLessThanOrEqual(200 - SELF_LOOP.labelClearPx);
    expect(blockedLabelIds(document)).toEqual([]);
  });

  it("widens the loop for a long label, so the chip fits between the two legs", () => {
    const document = board([box], [loop("beat", "idle", { label: "heartbeat ok" })]);
    const routed = routesOf(document).get("beat")!;
    const chip = chipsOf(document).get("beat")!;
    expect(chip.width).toBeGreaterThan(SELF_LOOP.halfSpanPx * 2);
    expect(chip.x).toBeGreaterThanOrEqual(routed.start.x + SELF_LOOP.labelPadPx);
    expect(chip.x + chip.width).toBeLessThanOrEqual(routed.end.x - SELF_LOOP.labelPadPx);
    expect(blockedLabelIds(document)).toEqual([]);
  });

  it("deepens a loop on a side face, so the chip sits beside the box and not on it", () => {
    const document = board(
      [box],
      [loop("retry", "idle", { label: "retry", from: { objectId: "idle", anchor: "right" } })],
    );
    const chip = chipsOf(document).get("retry")!;
    expect(chip.x).toBeGreaterThanOrEqual(360 + SELF_LOOP.labelClearPx);
    expect(intersects(chip, box.geometry)).toBe(false);
    expect(blockedLabelIds(document)).toEqual([]);
  });

  it("keeps the chips of two loops on one state off the box and off each other", () => {
    const document = board([box], [loop("retry", "idle", { label: "retry" }), loop("beat", "idle", { label: "heartbeat" })]);
    const chips = chipsOf(document);
    expect(intersects(chips.get("retry")!, chips.get("beat")!)).toBe(false);
    for (const chip of chips.values()) expect(intersects(chip, box.geometry)).toBe(false);
    expect(blockedLabelIds(document)).toEqual([]);
  });

  it("keeps the chips of two loops nested on one face off each other and off both loops' legs", () => {
    const onTop = (id: string, label: string) => loop(id, "idle", { label, from: { objectId: "idle", anchor: "top" } });
    const document = board([box], [onTop("retry", "retry"), onTop("beat", "beat")]);
    const chips = chipsOf(document);
    expect(intersects(chips.get("retry")!, chips.get("beat")!)).toBe(false);
    expect(blockedLabelIds(document)).toEqual([]);
  });

  it("places a row loop's chip beside the card, clear of it", () => {
    const runs = card("runs", 200, 200);
    const document = board(
      [runs],
      [loop("parent", "runs", { label: "parent", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "runs", rowId: "r1" } })],
    );
    const chip = chipsOf(document).get("parent")!;
    // Room beside the card for the cardinality marks at the two row ends.
    expect(chip.x).toBeGreaterThanOrEqual(runs.geometry.x + runs.geometry.width + SELF_LOOP.labelClearPx);
    expect(intersects(chip, runs.geometry)).toBe(false);
    expect(blockedLabelIds(document)).toEqual([]);
  });

  it("counts the loop's own box as an obstacle: a pin on the box edge moves to a clear spot on the loop", () => {
    // `along: 0` is the loop's start, on the box's top edge: the chip would cover the box.
    const document = board([box], [loop("retry", "idle", { label: "retry", labelPosition: { along: 0 } })]);
    const routed = routesOf(document).get("retry")!;
    const pinned = connectionLabelChipRect("retry", routed.start);
    expect(intersects(pinned, box.geometry)).toBe(true);
    expect(intersects(chipsOf(document).get("retry")!, box.geometry)).toBe(false);
    expect(blockedLabelIds(document)).toEqual([]);
  });
});

describe("boards with no self-loop", () => {
  const runs = card("runs", 0, 400);
  const sessions = card("sessions", 600, 440);
  const boxes = [state("a", 0, 0), state("b", 400, 0), state("c", 400, 240), state("wall", 200, 100)];
  const wires: InteractiveCanvasConnection[] = [
    { id: "ab", from: { objectId: "a" }, to: { objectId: "b" }, label: "starts" },
    { id: "ac", from: { objectId: "a" }, to: { objectId: "c" }, label: "fails" },
    { id: "cb", from: { objectId: "c", anchor: "top" }, to: { objectId: "b", anchor: "bottom" } },
    {
      id: "ba",
      from: { objectId: "b", anchor: "top" },
      to: { objectId: "a", anchor: "top" },
      label: "retries",
      waypoints: [[480, -64], [80, -64]],
    },
  ];

  /**
   * What commit 07430b26, the last one before self-loops, drew for `boxes`
   * and `wires` (a level wire, a detour around `wall`, a steered wire and a
   * wire on stored bends, with each chip's placed center), but for side pins
   * (./side-pins.ts): ab and ac share a's right side, so ac leaves 20px under
   * ab, which keeps its straight line.
   */
  const BEFORE = {
    routes: {
      ab: { path: "M 170 40 L 390 40", points: [{ x: 160, y: 40 }, { x: 400, y: 40 }] },
      ac: {
        path: "M 170 60 L 372 60 Q 380 60 380 68 L 380 275 Q 380 280 385 280 L 390 280",
        points: [{ x: 160, y: 60 }, { x: 380, y: 60 }, { x: 380, y: 280 }, { x: 400, y: 280 }],
      },
      cb: { path: "M 480 230 L 480 90", points: [{ x: 480, y: 240 }, { x: 480, y: 80 }] },
      ba: {
        path: "M 480 -10 L 480 -56 Q 480 -64 472 -64 L 88 -64 Q 80 -64 80 -56 L 80 -10",
        points: [{ x: 480, y: 0 }, { x: 480, y: -64 }, { x: 80, y: -64 }, { x: 80, y: 0 }],
      },
    },
    // ac no longer runs under ab's chip, so the chip takes ab's middle and is no longer blocked.
    placed: { ab: { x: 280, y: 40 }, ac: { x: 380, y: 204 }, ba: { x: 280, y: -64 } },
    blocked: [] as string[],
  };

  it("draws every wire and places every chip as the last commit before self-loops did, side pins aside, to the pixel", () => {
    const document = board(boxes, wires);
    const routes = Object.fromEntries(
      [...routesOf(document)].map(([id, routed]) => [id, { path: routed.path, points: routed.points }]),
    );
    expect(routes).toEqual(BEFORE.routes);
    expect(Object.fromEntries(placeConnectionLabels(document))).toEqual(BEFORE.placed);
    expect(blockedLabelIds(document)).toEqual(BEFORE.blocked);
  });

  const objects = [...boxes, runs, sessions];
  const connections: InteractiveCanvasConnection[] = [
    ...wires,
    { id: "fk", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "sessions", rowId: "r1" }, label: "session" },
  ];
  const byId = new Map(objects.map((object) => [object.id, object]));

  it("routes every wire whose sides no other wire shares the same with and without the document's connections", () => {
    // ab and ac share a's right side, so only the document's connections give them their side pins.
    for (const connection of connections.filter((wire) => wire.id !== "ab" && wire.id !== "ac")) {
      const from = byId.get(connection.from.objectId)!;
      const to = byId.get(connection.to.objectId)!;
      expect(routeConnection(from, to, connection, objects, undefined, connections)).toEqual(
        routeConnection(from, to, connection, objects),
      );
    }
  });

  it("moves no other wire and no other chip when a self-loop is added to the board", () => {
    const document = board(objects, connections);
    const withLoop = board(objects, [...connections, loop("retry", "c", { label: "retry" })]);
    const before = routesOf(document);
    const after = routesOf(withLoop);
    for (const connection of connections) expect(after.get(connection.id)).toEqual(before.get(connection.id)!);
    const placedBefore = placeConnectionLabels(document);
    const placedAfter = placeConnectionLabels(withLoop);
    for (const connection of connections) expect(placedAfter.get(connection.id)).toEqual(placedBefore.get(connection.id));
    expect(blockedLabelIds(withLoop)).toEqual(blockedLabelIds(document));
  });
});
