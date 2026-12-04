/**
 * Side pins through the router (connectors/routing.ts routeConnection): the
 * wire ends that leave one side of one box share it out on the 20px grid.
 */
import { describe, expect, it } from "bun:test";
import { useHarfBuzz } from "@codecaine-ai/text-measure/headless";

import { crossingPoints } from "../../board/lints/geometry";
import type { InteractiveCanvasConnection, InteractiveCanvasObject } from "../../state/schema";
import { setBackend } from "../../../../text-measure/src/backend";
import { tableBackend } from "../../../../text-measure/src/table-backend";
import { routeConnection } from "../routing";

function box(id: string, x: number, y: number, width = 160, height = 100): InteractiveCanvasObject {
  return { id, type: "rectangle", text: id, parentId: null, geometry: { x, y, width, height } };
}

function routeAll(objects: InteractiveCanvasObject[], connections: InteractiveCanvasConnection[]) {
  const byId = new Map(objects.map((object) => [object.id, object]));
  return Object.fromEntries(connections.map((connection) => [
    connection.id,
    routeConnection(byId.get(connection.from.objectId)!, byId.get(connection.to.objectId)!, connection, objects, undefined, connections),
  ]));
}

describe("side pins", () => {
  // hub's right side runs y=100..200, its middle y=150 is off the grid.
  const hub = box("hub", 0, 100);
  const up = box("up", 400, -200);
  const level = box("level", 400, 100);
  const down = box("down", 400, 400);

  it("gives each wire leaving one side its own grid point, highest heading on top, and keeps the level wire straight", () => {
    const connections: InteractiveCanvasConnection[] = [
      { id: "to-down", from: { objectId: "hub", anchor: "right" }, to: { objectId: "down", anchor: "left" } },
      { id: "to-up", from: { objectId: "hub", anchor: "right" }, to: { objectId: "up", anchor: "left" } },
      { id: "to-level", from: { objectId: "hub", anchor: "right" }, to: { objectId: "level", anchor: "left" } },
    ];
    const routed = routeAll([hub, up, level, down], connections);

    // The grid run 120, 140, 160 sits nearest the middle. level's left middle
    // is y=150, so its pin moves from 140 onto that line and its wire stays straight.
    expect(routed["to-up"]!.start).toEqual({ x: 160, y: 120 });
    expect(routed["to-level"]!.points!.map(({ x, y }) => [x, y])).toEqual([[160, 150], [400, 150]]);
    expect(routed["to-down"]!.start).toEqual({ x: 160, y: 160 });
  });

  it("spreads the wires leaving an icon's side along its glyph tile, not its caption band", () => {
    // The icon's right anchor sits on its glyph tile at x=88, y=160. The tile
    // is too short for 3 grid points, so the pins spread evenly along it.
    const icon: InteractiveCanvasObject = { id: "icon", type: "icon", text: "Hub", icon: "server", parentId: null, geometry: { x: 0, y: 100, width: 120, height: 120 } };
    const connections: InteractiveCanvasConnection[] = ["up", "level", "down"].map((target) => ({
      id: `to-${target}`,
      from: { objectId: "icon", anchor: "right" },
      to: { objectId: target, anchor: "left" },
    }));
    const routed = routeAll([icon, up, level, down], connections);
    expect(["to-up", "to-level", "to-down"].map((id) => routed[id]!.start)).toEqual([
      { x: 88, y: 151 },
      { x: 88, y: 160 },
      { x: 88, y: 169 },
    ]);
  });

  it("orders the pins by where each wire turns, so a wire to a far box's top and one to a far box's left do not cross", () => {
    // near-top turns down at near's top (x=480); far-left turns halfway to far (x=360).
    const near = box("near", 400, 300);
    const far = box("far", 560, 480);
    const connections: InteractiveCanvasConnection[] = [
      { id: "near-top", from: { objectId: "hub", anchor: "right" }, to: { objectId: "near", anchor: "top" } },
      { id: "far-left", from: { objectId: "hub", anchor: "right" }, to: { objectId: "far", anchor: "left" } },
    ];
    const routed = routeAll([hub, near, far], connections);
    expect(crossingPoints(routed["near-top"]!.points!, routed["far-left"]!.points!)).toEqual([]);
  });

  it("keeps two wires whose stored bends start on one line on their own pins, each with its stored corners, without crossing", () => {
    // Both stored routes leave hub's right side along y=150. One keeps that
    // line; the other's bends move onto a pin of its own.
    const upper = box("upper", 500, -100);
    const lower = box("lower", 500, 400);
    const connections: InteractiveCanvasConnection[] = [
      { id: "up", from: { objectId: "hub", anchor: "right" }, to: { objectId: "upper", anchor: "left" }, waypoints: [[260, 150], [260, -50]] },
      { id: "down", from: { objectId: "hub", anchor: "right" }, to: { objectId: "lower", anchor: "left" }, waypoints: [[340, 150], [340, 450]] },
    ];
    const routed = routeAll([hub, upper, lower], connections);
    const up = routed.up!.points!;
    const down = routed.down!.points!;
    expect(up[0]!.y).not.toBe(down[0]!.y);
    expect([up.map(({ x }) => x), down.map(({ x }) => x)]).toEqual([[160, 260, 260, 500], [160, 340, 340, 500]]);
    expect([up[1]!.y, down[1]!.y]).toEqual([up[0]!.y, down[0]!.y]);
    expect(crossingPoints(up, down)).toEqual([]);
  });

  it("keeps the free ends off a stored line when the side has too few grid points for them", () => {
    // hub's right side (y=100..180) holds a-stored's line at y=140, leaving
    // two grid points for three free ends: they spread over the clear spots.
    const shortHub = box("hub", 0, 100, 160, 80);
    const objects = [shortHub, box("stored-target", 500, -300), box("b", 500, -100), box("c", 500, 250), box("d", 500, 410)];
    const connections: InteractiveCanvasConnection[] = [
      { id: "a-stored", from: { objectId: "hub", anchor: "right" }, to: { objectId: "stored-target", anchor: "left" }, waypoints: [[260, 140], [260, -250]] },
      ...["b", "c", "d"].map((target) => ({ id: `${target}-free`, from: { objectId: "hub", anchor: "right" as const }, to: { objectId: target, anchor: "left" as const } })),
    ];
    const starts = Object.values(routeAll(objects, connections)).map((routed) => routed.start.y).sort((a, b) => a - b);
    for (let index = 1; index < starts.length; index += 1) expect(starts[index]! - starts[index - 1]!).toBeGreaterThanOrEqual(8);
  });

  it("gives two free ends two different spots when stored lines leave only a few clear ones", () => {
    // A 60px-tall side holds stored lines at y=110, 124 and 140.
    const shortHub = box("hub", 0, 100, 160, 60);
    const held = [110, 124, 140];
    const targets = Array.from({ length: 5 }, (_, index) => box(`target-${index}`, 500, -460 + index * 160));
    const connections: InteractiveCanvasConnection[] = targets.map((target, index) => ({
      id: index < held.length ? `held-${index}` : `free-${index - held.length}`,
      from: { objectId: "hub", anchor: "right" },
      to: { objectId: target.id, anchor: "left" },
      ...(index < held.length ? { waypoints: [[245 + index * 40, held[index]!], [245 + index * 40, target.geometry.y + 50]] as Array<[number, number]> } : {}),
    }));
    const routed = routeAll([shortHub, ...targets], connections);
    const starts = Object.values(routed).map((route) => route.start.y);
    expect(new Set(starts).size).toBe(starts.length);
  });

  it("keeps a free wire on its side of a stored line, so a free wire turning down does not cross a stored one turning up", () => {
    // stored keeps its line y=160 and turns up at x=300; free heads down to lower.
    const upper = box("upper", 500, -300);
    const lower = box("lower", 500, 400);
    const connections: InteractiveCanvasConnection[] = [
      { id: "stored", from: { objectId: "hub", anchor: "right" }, to: { objectId: "upper", anchor: "left" }, waypoints: [[300, 160], [300, -250]] },
      { id: "free", from: { objectId: "hub", anchor: "right" }, to: { objectId: "lower", anchor: "left" } },
    ];
    const routed = routeAll([hub, upper, lower], connections);
    expect(routed.stored!.start.y).toBe(160);
    expect(crossingPoints(routed.stored!.points!, routed.free!.points!)).toEqual([]);
  });

  it("sends two wires a wall turns onto one other side to two different spots there", () => {
    const near = box("near", 540, 190);
    const far = box("far", 700, 410);
    const wall = box("wall", 165, -120, 210, 325);
    const connections: InteractiveCanvasConnection[] = [
      { id: "near-left", from: { objectId: "hub", anchor: "right" }, to: { objectId: "near", anchor: "left" } },
      { id: "far-left", from: { objectId: "hub", anchor: "right" }, to: { objectId: "far", anchor: "left" } },
    ];
    const routed = routeAll([hub, near, far, wall], connections);
    expect(routed["near-left"]!.start).not.toEqual(routed["far-left"]!.start);
  });

  it("places an icon's pins again when the measuring backend switches, as a fresh view of the board does", async () => {
    // The caption's measured height sets where the icon's bottom pins sit.
    const icon: InteractiveCanvasObject = {
      id: "icon", type: "icon", icon: "server", text: "A caption long enough to wrap into some lines.", parentId: null,
      geometry: { x: 0, y: 100, width: 120, height: 120 },
    };
    const objects = [icon, box("first", -400, 420), box("second", 420, 420)];
    const connections: InteractiveCanvasConnection[] = ["first", "second"].map((id) => ({
      id, from: { objectId: "icon", anchor: "bottom" }, to: { objectId: id, anchor: "top" },
    }));
    routeAll(objects, connections);
    try {
      // A backend that measures every run twice as wide wraps the caption onto more lines.
      setBackend({ ...tableBackend, measureRun: (...args: Parameters<typeof tableBackend.measureRun>) => 2 * tableBackend.measureRun(...args) });
      expect(routeAll(objects, connections)).toEqual(routeAll([...objects], [...connections]));
    } finally {
      await useHarfBuzz();
    }
  });

  it("keeps a lone end at its side's middle, where the side's anchor dot sits", () => {
    const connection: InteractiveCanvasConnection = { id: "only", from: { objectId: "hub", anchor: "right" }, to: { objectId: "down", anchor: "left" } };
    expect(routeAll([hub, down], [connection]).only!.start).toEqual({ x: 160, y: 150 });
  });

  it("puts the wire that turns down nearer the box on the lower pin, so two wires heading down do not cross", () => {
    // Both head down. near's elbow turns nearer the box than far's, so far's
    // level run passes near's turn and must sit above near's pin.
    const near = box("near", 600, 300);
    const far = box("far", 800, 500);
    const connections: InteractiveCanvasConnection[] = [
      { id: "a-near", from: { objectId: "hub", anchor: "right" }, to: { objectId: "near", anchor: "left" } },
      { id: "b-far", from: { objectId: "hub", anchor: "right" }, to: { objectId: "far", anchor: "left" } },
    ];
    const routed = routeAll([hub, near, far], connections);
    const nearTurn = routed["a-near"]!.points![2]!.x;
    expect(routed["b-far"]!.start.y).toBeLessThan(routed["a-near"]!.start.y);
    expect(routed["b-far"]!.points![2]!.x).toBeGreaterThan(nearTurn);
  });

  it("gives three free ends their own spots on a short side whose stored lines leave no 8px gaps", () => {
    // A 60px-tall side holds stored lines at y=116, 130 and 144.
    const shortHub = box("hub", 0, 100, 160, 60);
    const held = [116, 130, 144];
    const targets = Array.from({ length: 6 }, (_, index) => box(`target-${index}`, 500, -460 + index * 160));
    const connections: InteractiveCanvasConnection[] = targets.map((target, index) => ({
      id: `wire-${index}`,
      from: { objectId: "hub", anchor: "right" },
      to: { objectId: target.id, anchor: "left" },
      ...(index < held.length ? { waypoints: [[245 + index * 35, held[index]!], [245 + index * 35, target.geometry.y + 50]] as Array<[number, number]> } : {}),
    }));
    const starts = Object.values(routeAll([shortHub, ...targets], connections)).map((route) => route.start.y);
    expect(new Set(starts).size).toBe(starts.length);
  });

  it("sends three wires that walls turn onto a narrow box's bottom to three spots, off the grid when it has only two points", () => {
    // The bottom of a 60px-wide box has grid points x=20 and x=40 only.
    const narrow = box("hub", 0, 100, 60, 80);
    const walls = [box("wall", 65, -150, 40, 331), box("top", -100, 55, 160, 40), box("left", -45, 100, 40, 82)];
    const targets = Array.from({ length: 3 }, (_, index) => box(`target-${index}`, 450, 230 + 135 * index));
    const connections: InteractiveCanvasConnection[] = targets.map((target, index) => ({
      id: `wire-${index}`, from: { objectId: "hub" }, to: { objectId: target.id },
    }));
    const starts = Object.values(routeAll([narrow, ...walls, ...targets], connections)).map((route) => `${route.start.x},${route.start.y}`);
    expect(new Set(starts).size).toBe(3);
  });

  it("keeps the free ends off the spot a saved position holds on the same side", () => {
    // hub's right side runs y=100..180; the saved position holds y=120, a grid point.
    const targets = [box("upper", 520, -100, 160, 80), box("lower", 520, 300, 160, 80), box("far", 680, 500, 160, 80)];
    const connections: InteractiveCanvasConnection[] = [
      { id: "to-upper", from: { objectId: "hub", anchor: "right" }, to: { objectId: "upper", anchor: "left" } },
      { id: "to-lower", from: { objectId: "hub", anchor: "right" }, to: { objectId: "lower", anchor: "left" } },
      { id: "saved", from: { objectId: "hub", anchor: "right", position: [1, 0.25] }, to: { objectId: "far", anchor: "left" } },
    ];
    const routed = routeAll([box("hub", 0, 100, 160, 80), ...targets], connections);
    expect(routed.saved!.start).toEqual({ x: 160, y: 120 });
    const starts = Object.values(routed).map((route) => route.start.y);
    expect(new Set(starts).size).toBe(3);
  });

  it("deals two wires that walls turn onto a narrow box's bottom two spots, though other wires sit between them in the board", () => {
    const narrow = box("hub", 0, 100, 60, 80);
    const walls = [box("right-wall", 65, -150, 40, 331), box("left-wall", -45, 100, 40, 82)];
    const targets = [box("target-0", 450, 230), box("target-1", 450, 365)];
    const tops = [-200, -45, 65, 220].map((x, index) => box(`top-${index}`, x, -280 - 100 * index, 40, 50));
    const detour = (index: number): InteractiveCanvasConnection => ({ id: `wire-${index}`, from: { objectId: "hub" }, to: { objectId: `target-${index}` } });
    const connections: InteractiveCanvasConnection[] = [
      detour(0),
      ...tops.map((top, index): InteractiveCanvasConnection => ({ id: `top-wire-${index}`, from: { objectId: "hub", anchor: "top" }, to: { objectId: top.id, anchor: "bottom" } })),
      detour(1),
    ];
    const routed = routeAll([narrow, ...walls, ...targets, ...tops], connections);
    expect(routed["wire-0"]!.start).not.toEqual(routed["wire-1"]!.start);
  });

  it("keeps a saved position's spot when another wire's stored bends start on the same line", () => {
    const connections: InteractiveCanvasConnection[] = [
      { id: "a-stored", from: { objectId: "hub", anchor: "right" }, to: { objectId: "upper", anchor: "left" }, waypoints: [[280, 140], [280, -60]] },
      { id: "b-saved", from: { objectId: "hub", anchor: "right", position: [1, 0.5] }, to: { objectId: "lower", anchor: "left" } },
    ];
    const routed = routeAll([box("hub", 0, 100, 160, 80), box("upper", 520, -100, 160, 80), box("lower", 520, 300, 160, 80)], connections);
    expect(routed["b-saved"]!.start).toEqual({ x: 160, y: 140 });
    expect(routed["a-stored"]!.start).not.toEqual(routed["b-saved"]!.start);
  });

  it("keeps one pin for wires whose stored bends share their first corner: a drop-and-bus trunk", () => {
    // parent's bottom side has room for 3 grid pins; all 3 wires drop to the bus at y=300.
    const parent = box("parent", 300, 100, 160, 80);
    const children = [100, 300, 500].map((x, index) => box(`child-${index}`, x, 400, 120, 60));
    const connections: InteractiveCanvasConnection[] = children.map((child, index) => ({
      id: `drop-${index}`,
      from: { objectId: "parent", anchor: "bottom" },
      to: { objectId: child.id, anchor: "top" },
      waypoints: [[380, 300], [child.geometry.x + 60, 300]],
    }));
    const routed = routeAll([parent, ...children], connections);
    expect(new Set(Object.values(routed).map((route) => `${route.start.x},${route.start.y}`))).toEqual(new Set(["380,180"]));
  });

  it("keeps one trunk at an icon side's middle when its glyph tile has no room for 8px gaps between its wires", () => {
    const icon: InteractiveCanvasObject = { id: "icon", type: "icon", text: "Hub", icon: "server", parentId: null, geometry: { x: 0, y: 100, width: 120, height: 120 } };
    const targets = Array.from({ length: 6 }, (_, index) => box(`target-${index}`, -500 + index * 220, 500));
    const connections: InteractiveCanvasConnection[] = targets.map((target) => ({
      id: `to-${target.id}`, from: { objectId: "icon", anchor: "bottom" }, to: { objectId: target.id, anchor: "top" },
    }));
    const starts = Object.values(routeAll([icon, ...targets], connections)).map((route) => `${route.start.x},${route.start.y}`);
    expect(new Set(starts).size).toBe(1);
  });

  it("deals spare spots to the ends on the sides next to a detour's side before the far side's", () => {
    // Walls turn two right-side wires onto a 30px-wide hub's bottom; eight wires sit on its top.
    const narrow = box("hub", 0, 100, 30, 80);
    const walls = [box("right-wall", 35, -150, 40, 331), box("left-wall", -45, 100, 40, 82)];
    const targets = [box("detour-0", 450, 230), box("detour-1", 450, 365)];
    const tops = Array.from({ length: 8 }, (_, index) => box(`top-${index}`, -1000 + 280 * index, -580));
    const detour = (index: number): InteractiveCanvasConnection => ({ id: `detour-${index}`, from: { objectId: "hub" }, to: { objectId: `detour-${index}` } });
    const connections: InteractiveCanvasConnection[] = [
      detour(0),
      ...tops.map((top): InteractiveCanvasConnection => ({ id: top.id, from: { objectId: "hub", anchor: "top" }, to: { objectId: top.id, anchor: "bottom" } })),
      detour(1),
    ];
    const routed = routeAll([narrow, ...walls, ...targets, ...tops], connections);
    expect(routed["detour-0"]!.start).not.toEqual(routed["detour-1"]!.start);
  });

  it("spreads five wires 8px apart on a side with 40px of room, not one trunk", () => {
    const targets = Array.from({ length: 5 }, (_, index) => box(`target-${index}`, -500 + index * 220, 500));
    const connections: InteractiveCanvasConnection[] = targets.map((target) => ({
      id: target.id, from: { objectId: "hub", anchor: "bottom" }, to: { objectId: target.id, anchor: "top" },
    }));
    const starts = Object.values(routeAll([box("hub", 0, 100, 60, 80), ...targets], connections)).map((route) => route.start.x).sort((a, b) => a - b);
    expect(starts.slice(1).map((x, index) => x - starts[index]!)).toEqual([8, 8, 8, 8]);
  });
});
