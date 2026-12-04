import { describe, expect, test } from "bun:test";

import { layoutBlock, layoutNumbers } from "../../board/layout-numbers";
import { entityCardBounds } from "../../objects/entity/layout";
import type { InteractiveCanvasObject } from "../../state/schema";
import { box, connect, makeDocument } from "./synthetic";

/** An entity card at (x, y) sized as the writers store it. Rows r1, r2, r3 have their wire ends at y + 54, 82, 110. */
function card(id: string, x: number, y: number): InteractiveCanvasObject {
  const object: InteractiveCanvasObject = {
    id,
    type: "entity",
    text: id,
    parentId: null,
    geometry: { x, y, width: 1, height: 1 },
    rows: [
      { id: "r1", name: "id", type: "text", key: "PK" },
      { id: "r2", name: "run_id", type: "text", key: "FK" },
      { id: "r3", name: "status", type: "text" },
    ],
  };
  return { ...object, geometry: entityCardBounds(object) };
}

describe("layout numbers", () => {
  test("name the crossing pairs, the sections a wire crosses holding neither end, and the longest wires", () => {
    // v is pinned straight down x=180, through the band section between its
    // ends, and crosses h, which runs left → right along y=448.
    const document = makeDocument(
      [
        box("top", 100, 0), box("bottom", 100, 800),
        box("left", -400, 400), box("right", 600, 400),
        box("band", -600, 300, 1400, 300, "section"),
      ],
      [{ ...connect("v", "top", "bottom"), waypoints: [[180, 500]] }, connect("h", "left", "right")],
    );

    const numbers = layoutNumbers(document);

    expect(numbers.crossings).toBe(1);
    expect(numbers.crossingPairs).toBe(1);
    expect(numbers.topCrossingPairs).toEqual([{ a: "v", b: "h", crossings: 1 }]);
    // h's ends sit inside the band's rect but are not its children, so the
    // band holds neither end of either wire.
    expect(numbers.topTraversals.map((entry) => [entry.wire, entry.section])).toEqual([
      ["h", "band"],
      ["v", "band"],
    ]);
    expect(numbers.sectionTraversals).toBe(2);
    expect(numbers.longestWires.map((wire) => wire.wire)).toEqual(["h", "v"]);
    expect(Math.round(numbers.wireLength)).toBe(
      Math.round(numbers.longestWires.reduce((total, wire) => total + wire.length, 0)),
    );

    const block = layoutBlock(numbers);
    expect(block.split("\n")[0]).toMatch(/^LAYOUT · wire length \d+px · 1 crossing \(1 wire pair\) · 0 labels without a clear spot$/);
    expect(block).toContain("crossing pairs: v × h 1");
    expect(block).toContain("through a section holding neither end: h through band");
    expect(block).toContain("longest wires: h ");
  });

  test("a section that holds an end is not a traversal, and wires that only meet at their shared end do not cross", () => {
    const document = makeDocument(
      [
        box("frame", 0, 0, 1200, 600, "section"),
        { ...box("a", 40, 80), parentId: "frame" },
        { ...box("b", 800, 80), parentId: "frame" },
        { ...box("c", 400, 400), parentId: "frame" },
        // dock holds only io's start: io leaves it through its right edge.
        box("dock", 0, 1000, 600, 300, "section"),
        { ...box("in", 40, 1080), parentId: "dock" },
        box("out", 1000, 1080),
      ],
      [connect("ab", "a", "b"), connect("ac", "a", "c"), connect("cb", "c", "b"), connect("io", "in", "out")],
    );

    const numbers = layoutNumbers(document);

    expect(numbers.crossings).toBe(0);
    expect(numbers.topTraversals).toEqual([]);
    expect(layoutBlock(numbers)).not.toContain("crossing pairs:");
  });

  test("two wires from one node that cross away from it count as a crossing", () => {
    // hp leaves hub's right side and drops down x=480 into p's top; hq leaves
    // hub's bottom and runs along y=348 into q's left: they cross at
    // (480, 348), far from hub.
    const document = makeDocument(
      [box("hub", 0, 0), box("p", 400, 400), box("q", 600, 300)],
      [
        { id: "hp", from: { objectId: "hub", anchor: "right" }, to: { objectId: "p", anchor: "top" } },
        { id: "hq", from: { objectId: "hub", anchor: "bottom" }, to: { objectId: "q", anchor: "left" } },
      ],
    );

    const numbers = layoutNumbers(document);

    expect(numbers.crossings).toBe(1);
    expect(numbers.topCrossingPairs).toEqual([{ a: "hp", b: "hq", crossings: 1 }]);
  });

  test("count the label chips that found no clear spot, by wire", () => {
    // a and b sit 64px apart: no spot on e's wire holds its chip clear of both
    // ends. f has room, so its chip is clear.
    const document = makeDocument(
      [box("a", 0, 0), box("b", 224, 0), box("c", 0, 400), box("d", 800, 400)],
      [
        { ...connect("e", "a", "b"), label: "connect()" },
        { ...connect("f", "c", "d"), label: "go" },
      ],
    );
    const numbers = layoutNumbers(document);
    expect(numbers.blockedLabels).toEqual(["e"]);
    const block = layoutBlock(numbers);
    expect(block.split("\n")[0]).toEndWith("· 1 label without a clear spot");
    expect(block).toContain("labels without a clear spot: e");
  });

  test("two wires that share a node and cross inside its 24px margin count apart from crossings", () => {
    // hp drops down x=180, 20px right of hub; hq leaves hub's bottom and runs
    // along y=110, 14px under it. They cross at (180, 110), inside hub's box
    // grown by 24px.
    const document = makeDocument(
      [box("hub", 0, 0), box("p", 100, 200), box("q", 400, 62)],
      [
        {
          id: "hp",
          from: { objectId: "hub", anchor: "right" },
          to: { objectId: "p", anchor: "top" },
          waypoints: [[180, 48]],
        },
        {
          id: "hq",
          from: { objectId: "hub", anchor: "bottom" },
          to: { objectId: "q", anchor: "left" },
          waypoints: [[80, 110]],
        },
      ],
    );

    const numbers = layoutNumbers(document);

    expect(numbers.crossings).toBe(0);
    expect(numbers.crossingsNearSharedNodes).toBe(1);
  });

  test("count bends, the run two wires share from one pin, crowded ends and lanes off the 20px grid", () => {
    // Both wires leave hub's right midpoint (160, 48), run level to x=280 and
    // turn twice: 4 bends, and they share the 120px stub from x=160 to 280.
    // Their hub ends crowd each other. hub's lane y=48 is off the grid for
    // both; p's lane y=440 is on it; q's lane y=-352 is off it.
    const document = makeDocument(
      [box("hub", 0, 0), box("p", 400, 392), box("q", 400, -400)],
      [
        {
          id: "hp",
          from: { objectId: "hub", anchor: "right" },
          to: { objectId: "p", anchor: "left" },
          waypoints: [[280, 48], [280, 440]],
        },
        {
          id: "hq",
          from: { objectId: "hub", anchor: "right" },
          to: { objectId: "q", anchor: "left" },
          waypoints: [[280, 48], [280, -352]],
        },
      ],
    );

    const numbers = layoutNumbers(document);

    expect(numbers.bends).toBe(4);
    expect(numbers.topBendWires).toEqual([{ wire: "hp", bends: 2 }, { wire: "hq", bends: 2 }]);
    expect(numbers.collinearOverlap).toBe(120);
    expect(numbers.topOverlapPairs).toEqual([{ a: "hp", b: "hq", overlap: 120 }]);
    expect(numbers.crowdedEnds).toBe(2);
    expect(numbers.offGridEnds).toBe(3);
    expect(numbers.topOffGridEnds).toEqual([
      { wire: "hp", end: "from", lane: 48 },
      { wire: "hq", end: "from", lane: 48 },
      { wire: "hq", end: "to", lane: -352 },
    ]);
  });

  test("an entity row end is judged by its jog, two wires on one row crowd its end, and a row self-loop counts its bends", () => {
    // ra and rb both leave row r2's right end (160, 82); its y is off the
    // grid by design. ra jogs down x=290 (off the grid), rb up x=280 (on it).
    // The loop from r1 to r3 is a C left of the card: out to x=-40, two bends.
    const runs = card("runs", 0, 0);
    const document = makeDocument(
      [runs, box("a", 400, 200, 160, 80), box("b", 400, -200, 160, 80)],
      [
        { id: "ra", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "a" }, waypoints: [[290, 82], [290, 240]] },
        { id: "rb", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "b" }, waypoints: [[280, 82], [280, -160]] },
        { id: "loop", from: { objectId: "runs", rowId: "r1", anchor: "left" }, to: { objectId: "runs", rowId: "r3", anchor: "left" } },
      ],
    );

    const numbers = layoutNumbers(document);

    expect(numbers.bends).toBe(6);
    expect(numbers.topBendWires.map((entry) => entry.wire)).toEqual(["loop", "ra", "rb"]);
    expect(numbers.collinearOverlap).toBe(120);
    expect(numbers.crowdedEnds).toBe(2);
    expect(numbers.topOffGridEnds).toEqual([{ wire: "ra", end: "from", lane: 290 }]);
    expect(numbers.offGridEnds).toBe(1);
  });
});
