/**
 * Side pins through the router (connectors/routing.ts routeConnection): the
 * wire ends that leave one side of one box share it out on the 20px grid.
 */
import { describe, expect, it } from "bun:test";

import type { InteractiveCanvasConnection, InteractiveCanvasObject } from "../../state/schema";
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
});
