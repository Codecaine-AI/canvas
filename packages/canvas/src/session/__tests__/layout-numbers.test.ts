import { describe, expect, test } from "bun:test";

import { layoutBlock, layoutNumbers, type LayoutNumbers } from "../../board/layout-numbers";
import { routedPolyline } from "../../board/lints/geometry";
import { entityCardBounds } from "../../objects/entity/layout";
import type { InteractiveCanvasConnection, InteractiveCanvasDocument, InteractiveCanvasObject } from "../../state/schema";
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

/** A wire from hub's right side at y to p's left side at y', through the given waypoints; hub and p are 96px tall. */
function pinned(id: string, fromY: number, toY: number, waypoints: [number, number][]): InteractiveCanvasConnection {
  return {
    id,
    from: { objectId: "hub", anchor: "right", position: [1, fromY / 96] },
    to: { objectId: "p", anchor: "left", position: [0, toY / 96] },
    waypoints,
  };
}

/** Every wire drawn from its other end: ends swapped, waypoints reversed. */
function reversed(document: InteractiveCanvasDocument): InteractiveCanvasDocument {
  return {
    ...document,
    connections: document.connections.map((edge) => ({
      ...edge,
      from: edge.to,
      to: edge.from,
      ...(edge.waypoints ? { waypoints: [...edge.waypoints].reverse() } : {}),
    })),
  };
}

/** The same wires in the opposite order. */
function swapped(document: InteractiveCanvasDocument): InteractiveCanvasDocument {
  return { ...document, connections: [...document.connections].reverse() };
}

/** A pair named by its two wires in name order, whichever came first in the document. */
function namedPair<T extends { a: string; b: string }>(pair: T): T {
  return pair.a <= pair.b ? pair : { ...pair, a: pair.b, b: pair.a };
}

/**
 * The numbers with what depends on how the board lists and draws its wires
 * left out: which end an off-grid lane sits on, the order of a pair's two
 * wires, and the wire order of the off-grid list. Rounded off past float noise.
 */
function drawingFree(numbers: LayoutNumbers): unknown {
  const byName = (x: { a: string; b: string }, y: { a: string; b: string }) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b);
  return JSON.parse(JSON.stringify(
    {
      ...numbers,
      topCrossingPairs: numbers.topCrossingPairs.map(namedPair).sort(byName),
      topOverlapPairs: numbers.topOverlapPairs.map(namedPair).sort(byName),
      topOffGridEnds: numbers.topOffGridEnds
        .map(({ wire, lane }) => ({ wire, lane }))
        .sort((x, y) => x.wire.localeCompare(y.wire) || x.lane - y.lane),
    },
    (_, value) => (typeof value === "number" ? Math.round(value * 1e6) / 1e6 : value),
  ));
}

/** The board as drawn, with every wire drawn from its other end, and both again with the wire order swapped. */
function drawings(document: InteractiveCanvasDocument): InteractiveCanvasDocument[] {
  return [document, reversed(document), swapped(document), swapped(reversed(document))];
}

// The documents the tests below measure. Each is also measured with every
// wire drawn from its other end, which must give the same numbers.
const fixtures = {
  // v is pinned straight down x=180, through the band section between its
  // ends, and crosses h, which runs left → right along y=448.
  crossingThroughBand: makeDocument(
    [
      box("top", 100, 0), box("bottom", 100, 800),
      box("left", -400, 400), box("right", 600, 400),
      box("band", -600, 300, 1400, 300, "section"),
    ],
    [{ ...connect("v", "top", "bottom"), waypoints: [[180, 500]] }, connect("h", "left", "right")],
  ),
  sectionsHoldingEnds: makeDocument(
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
  ),
  // hp leaves hub's right side and drops down x=480 into p's top; hq leaves
  // hub's bottom and runs along y=348 into q's left: they cross at
  // (480, 348), far from hub.
  sharedNodeFarCrossing: makeDocument(
    [box("hub", 0, 0), box("p", 400, 400), box("q", 600, 300)],
    [
      { id: "hp", from: { objectId: "hub", anchor: "right" }, to: { objectId: "p", anchor: "top" } },
      { id: "hq", from: { objectId: "hub", anchor: "bottom" }, to: { objectId: "q", anchor: "left" } },
    ],
  ),
  // a and b sit 64px apart: no spot on e's wire holds its chip clear of both
  // ends. f has room, so its chip is clear.
  blockedLabel: makeDocument(
    [box("a", 0, 0), box("b", 224, 0), box("c", 0, 400), box("d", 800, 400)],
    [
      { ...connect("e", "a", "b"), label: "connect()" },
      { ...connect("f", "c", "d"), label: "go" },
    ],
  ),
  // hp drops down x=180, 20px right of hub; hq leaves hub's bottom and runs
  // along y=110, 14px under it. They cross at (180, 110), inside hub's box
  // grown by 24px.
  sharedNodeNearCrossing: makeDocument(
    [box("hub", 0, 0), box("p", 100, 200), box("q", 400, 62)],
    [
      { id: "hp", from: { objectId: "hub", anchor: "right" }, to: { objectId: "p", anchor: "top" }, waypoints: [[180, 48]] },
      { id: "hq", from: { objectId: "hub", anchor: "bottom" }, to: { objectId: "q", anchor: "left" }, waypoints: [[80, 110]] },
    ],
  ),
  // Both wires leave hub's right midpoint (160, 48), run level (hp to x=280,
  // hq to x=300: two routes, not one stored trunk) and turn twice: 4 bends,
  // and they share the 120px stub from x=160 to 280.
  // Their hub ends crowd each other: each is pinned to the side's middle, so
  // side pins (connectors/side-pins.ts) leave them stacked. hub's lane y=48
  // is off the grid for both; p's lane y=440 is on it; q's lane y=-352 is off it.
  sharedStub: makeDocument(
    [box("hub", 0, 0), box("p", 400, 392), box("q", 400, -400)],
    [
      { id: "hp", from: { objectId: "hub", anchor: "right", position: [1, 0.5] }, to: { objectId: "p", anchor: "left" }, waypoints: [[280, 48], [280, 440]] },
      { id: "hq", from: { objectId: "hub", anchor: "right", position: [1, 0.5] }, to: { objectId: "q", anchor: "left" }, waypoints: [[300, 48], [300, -352]] },
    ],
  ),
  // ra and rb both leave row r2's right side, whose middle (160, 82) is off
  // the grid by design. Each gets its own pin: rb (far end higher) at y=78,
  // ra at y=86, and their stored bends follow. ra turns down x=290 (off the
  // grid), rb up x=280 (on it).
  // The loop from r1 to r3 is a C left of the card: out to x=-40, two bends.
  rowEnds: makeDocument(
    [card("runs", 0, 0), box("a", 400, 200, 160, 80), box("b", 400, -200, 160, 80)],
    [
      { id: "ra", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "a" }, waypoints: [[290, 82], [290, 240]] },
      { id: "rb", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "b" }, waypoints: [[280, 82], [280, -160]] },
      { id: "loop", from: { objectId: "runs", rowId: "r1", anchor: "left" }, to: { objectId: "runs", rowId: "r3", anchor: "left" } },
    ],
  ),
  // s runs level along y=48 from x=160 to 400. f folds either side of it:
  // out along y=47.25 to x=390, back along y=48.75 to x=170. Both folds are
  // within 1px of s, over x=160..390: one 230px stretch for the pair.
  foldAroundWire: makeDocument(
    [box("hub", 0, 0), box("p", 400, 0), box("lo", 0, -0.75), box("q", 0, 300)],
    [
      { id: "s", from: { objectId: "hub", anchor: "right" }, to: { objectId: "p", anchor: "left" } },
      {
        id: "f",
        from: { objectId: "lo", anchor: "right" },
        to: { objectId: "q", anchor: "top" },
        waypoints: [[390, 47.25], [390, 48.75], [170, 48.75], [170, 200], [80, 200]],
      },
    ],
  ),
  // Both wires run (160, 48) → (280, 48.125) → (400, 48.25): each step is
  // within the router's 0.5px orthogonal tolerance, so the route is level.
  nearLevelPair: makeDocument(
    [box("hub", 0, 0), box("p", 400, 0)],
    [pinned("a", 48, 48.25, [[280, 48.125]]), pinned("b", 48, 48.25, [[280, 48.125]])],
  ),
  // Sol's reproduction: both wires drift 0.4px a step over four steps, 1.6px
  // in all, so only the steps, not the whole run, sit within the tolerance.
  // The run's lane is its length-weighted mean, y=49, off the grid.
  driftingNearLevelPair: makeDocument(
    [box("hub", 0, 0), box("p", 400, 0)],
    [
      pinned("a", 48, 49.6, [[200, 48.4], [240, 48.8], [280, 49.2]]),
      pinned("b", 48, 49.6, [[200, 48.4], [240, 48.8], [280, 49.2]]),
    ],
  ),
  // ra's stored bends leave row r2 at (160, 82), run out to x=290, double
  // back to x=220 and turn down x=220 to a's left side at y=240. A row end
  // keeps a level stub with no doubling back, so the router passes over
  // those bends and draws its own route.
  rowEndDoublingBack: makeDocument(
    [card("runs", 0, 0), box("a", 400, 200, 160, 80)],
    [{ id: "ra", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "a", anchor: "left" }, waypoints: [[290, 82], [220, 82], [220, 240]] }],
  ),
  // step: right along y=48, down 12px at x=280, right along y=60: a jog.
  // z: the same shape with a 40px step: no jog. c: right, down 200px, then
  // back left: its middle is long and its ends run opposite ways.
  steps: makeDocument(
    [box("hub", 0, 0), box("p", 400, 12), box("q", 0, 300), box("r", 400, 340), box("s", 0, 600), box("t", 0, 800)],
    [
      { id: "step", from: { objectId: "hub", anchor: "right" }, to: { objectId: "p", anchor: "left" }, waypoints: [[280, 48], [280, 60]] },
      { id: "z", from: { objectId: "q", anchor: "right" }, to: { objectId: "r", anchor: "left" }, waypoints: [[280, 348], [280, 388]] },
      { id: "c", from: { objectId: "s", anchor: "right" }, to: { objectId: "t", anchor: "right" }, waypoints: [[220, 648], [220, 848]] },
    ],
  ),
  // Sol's reproduction: right to x=300, back 10px to x=290, right again to
  // p, all on y=48. The short middle reverses along the line, no sideways step.
  sameLineReversal: makeDocument(
    [box("hub", 0, 0), box("p", 400, 0)],
    [pinned("w", 48, 48, [[300, 48], [290, 48]])],
  ),
  // hp, hq and hr all leave hub's right midpoint (160, 48); sh and th both
  // arrive at its left midpoint (0, 48): 5 crowded ends on 2 pins.
  stackedPins: makeDocument(
    [box("hub", 0, 0), box("p", 400, 300), box("q", 400, -300), box("r", 400, 0), box("s", -400, 0), box("t", -400, 300)],
    [
      // Each hub end is pinned to its side's middle, so side pins (connectors/side-pins.ts) leave them stacked.
      { id: "hp", from: { objectId: "hub", anchor: "right", position: [1, 0.5] }, to: { objectId: "p", anchor: "left" } },
      { id: "hq", from: { objectId: "hub", anchor: "right", position: [1, 0.5] }, to: { objectId: "q", anchor: "left" } },
      { id: "hr", from: { objectId: "hub", anchor: "right", position: [1, 0.5] }, to: { objectId: "r", anchor: "left" } },
      { id: "sh", from: { objectId: "s", anchor: "right" }, to: { objectId: "hub", anchor: "left", position: [0, 0.5] } },
      { id: "th", from: { objectId: "t", anchor: "right" }, to: { objectId: "hub", anchor: "left", position: [0, 0.5] } },
    ],
  ),
  // rr runs row to row and both its ends read its middle lane x=290. st is
  // straight along y=50 (box centres on the half grid): both ends read it.
  laneReadByBothEnds: makeDocument(
    [card("runs", 0, 0), card("jobs", 400, 200), box("s", 0, 500, 160, 100), box("t", 400, 500, 160, 100)],
    [
      { id: "rr", from: { objectId: "runs", rowId: "r2" }, to: { objectId: "jobs", rowId: "r2" }, waypoints: [[290, 82], [290, 282]] },
      { id: "st", from: { objectId: "s", anchor: "right" }, to: { objectId: "t", anchor: "left" } },
    ],
  ),
};

// Sol's reproductions of wires measured off their real geometry, and of
// counts that flip on float noise at a threshold. Their crossings and
// ranked traversals sit on a threshold, so they stay out of the fixtures.
const thresholds = {
  // s runs straight along y=48. w leaves the same pin (160, 48) and climbs
  // 0.5px over each 20px step to x=280, then 0.5px more to x=400. w stays
  // within 1px of s from x=160 to 200: 40px.
  staircaseFromSharedPin: makeDocument(
    [box("hub", 0, 0), box("p", 400, 0)],
    [
      pinned("s", 48, 48, []),
      pinned("w", 48, 51.5, [[180, 48.5], [200, 49], [220, 49.5], [240, 50], [260, 50.5], [280, 51]]),
    ],
  ),
  // w falls 0.5px a 20px step from y=61.5 to 58.5 and climbs back: one
  // near-level run whose mean is y=60, on the grid. Both end steps sit at
  // y=61.25, off it.
  offGridEndsAroundGridLine: makeDocument(
    [box("hub", 0, 0), box("p", 400, 0)],
    [pinned("w", 61.5, 61.5, [
      [180, 61], [200, 60.5], [220, 60], [240, 59.5], [260, 59], [280, 58.5],
      [300, 59], [320, 59.5], [340, 60], [360, 60.5], [380, 61],
    ])],
  ),
  // w runs level along y=60.5, exactly 0.5px off the grid: on it.
  levelHalfPxOffGrid: makeDocument(
    [box("hub", 0, 0), box("p", 400, 0)],
    [pinned("w", 60.5, 60.5, [[160.137, 60.5], [250.223, 60.5]])],
  ),
  // lo leaves hub's bottom at x=93.837 and runs along y=110 into q; up
  // leaves hub's right side and drops down x=184 into p. They cross at
  // (184, 110), on the edge of hub's box grown by 24px.
  crossingOnSharedMargin: makeDocument(
    [box("hub", 0, 0), box("q", 422.523, 62), box("p", 104, 300)],
    [
      { id: "lo", from: { objectId: "hub", anchor: "bottom", position: [93.837 / 160, 1] }, to: { objectId: "q", anchor: "left" }, waypoints: [[93.837, 110]] },
      { id: "up", from: { objectId: "hub", anchor: "right" }, to: { objectId: "p", anchor: "top" }, waypoints: [[184, 48]] },
    ],
  ),
  // w runs level along y=48 to x=400, then up: 1px of it lies on the top
  // edge of the section from (399, 48), which holds neither end.
  oneCornerPxInSection: makeDocument(
    [box("hub", 0, 0), box("q", 800, -100), box("band", 399, 48, 200, 120, "section")],
    [{ id: "w", from: { objectId: "hub", anchor: "right" }, to: { objectId: "q", anchor: "left" }, waypoints: [[400, 48], [400, -52]] }],
  ),
};

describe("layout numbers", () => {
  test("name the crossing pairs, the sections a wire crosses holding neither end, and the longest wires", () => {
    const numbers = layoutNumbers(fixtures.crossingThroughBand);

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
    const numbers = layoutNumbers(fixtures.sectionsHoldingEnds);

    expect(numbers.crossings).toBe(0);
    expect(numbers.topTraversals).toEqual([]);
    expect(layoutBlock(numbers)).not.toContain("crossing pairs:");
  });

  test("two wires from one node that cross away from it count as a crossing", () => {
    const numbers = layoutNumbers(fixtures.sharedNodeFarCrossing);

    expect(numbers.crossings).toBe(1);
    expect(numbers.topCrossingPairs).toEqual([{ a: "hp", b: "hq", crossings: 1 }]);
  });

  test("count the label chips that found no clear spot, by wire", () => {
    const numbers = layoutNumbers(fixtures.blockedLabel);
    expect(numbers.blockedLabels).toEqual(["e"]);
    const block = layoutBlock(numbers);
    expect(block.split("\n")[0]).toEndWith("· 1 label without a clear spot");
    expect(block).toContain("labels without a clear spot: e");
  });

  test("two wires that share a node and cross inside its 24px margin count apart from crossings", () => {
    const numbers = layoutNumbers(fixtures.sharedNodeNearCrossing);

    expect(numbers.crossings).toBe(0);
    expect(numbers.crossingsNearSharedNodes).toBe(1);
  });

  test("count bends, the run two wires share from one pin, crowded ends and lanes off the 20px grid", () => {
    const numbers = layoutNumbers(fixtures.sharedStub);

    expect(numbers.bends).toBe(4);
    expect(numbers.topBendWires).toEqual([{ wire: "hp", bends: 2 }, { wire: "hq", bends: 2 }]);
    expect(numbers.collinearOverlap).toBe(120);
    expect(numbers.topOverlapPairs).toEqual([{ a: "hp", b: "hq", overlap: 120 }]);
    expect(numbers.crowdedEnds).toBe(2);
    expect(numbers.offGridEnds).toBe(3);
    expect(numbers.topOffGridEnds).toEqual([
      { wire: "hp", end: "from", lane: 48 },
      { wire: "hq", end: "to", lane: -352 },
      { wire: "hq", end: "from", lane: 48 },
    ]);
  });

  test("an entity row end is judged by the lane after its turn, two wires on one row share no pin or run, and a row self-loop counts its bends", () => {
    const numbers = layoutNumbers(fixtures.rowEnds);

    expect(numbers.bends).toBe(6);
    expect(numbers.topBendWires.map((entry) => entry.wire)).toEqual(["loop", "ra", "rb"]);
    expect(numbers.collinearOverlap).toBe(0);
    expect(numbers.crowdedEnds).toBe(0);
    expect(numbers.crowdedPins).toBe(0);
    expect(numbers.topOffGridEnds).toEqual([{ wire: "ra", end: "from", lane: 290 }]);
    expect(numbers.offGridEnds).toBe(1);
  });

  test("collinear overlap is the same whichever order the wires come in", () => {
    const document = fixtures.foldAroundWire;
    const swapped = { ...document, connections: [...document.connections].reverse() };

    expect(layoutNumbers(document).collinearOverlap).toBe(230);
    expect(layoutNumbers(swapped).collinearOverlap).toBe(230);
  });

  test.each([
    ["a fraction of a px off level", fixtures.nearLevelPair],
    ["drifting 0.4px a step", fixtures.driftingNearLevelPair],
  ])("two wires on one router-valid route %s share it and sit off the grid, read from either end", (_, document) => {
    for (const drawn of [document, reversed(document)]) {
      const numbers = layoutNumbers(drawn);

      expect(numbers.bends).toBe(0);
      expect(numbers.collinearOverlap).toBe(240);
      expect(numbers.offGridEnds).toBe(2);
    }
  });

  test("stored bends that double back at a row end are not drawn, so the row end shows no reversal", () => {
    const numbers = layoutNumbers(fixtures.rowEndDoublingBack);

    expect(numbers.reversals).toBe(0);
    expect(numbers.offGridEnds).toBe(0);
  });

  test("a jog is a step shorter than the 20px grid between two segments running the same way", () => {
    const numbers = layoutNumbers(fixtures.steps);

    expect(numbers.jogs).toBe(1);
    expect(numbers.topJogWires).toEqual([{ wire: "step", jogs: 1 }]);
  });

  test("a short segment back along the same line is two reversals, not a jog", () => {
    const numbers = layoutNumbers(fixtures.sameLineReversal);

    expect(numbers.jogs).toBe(0);
    expect(numbers.reversals).toBe(2);
  });

  test("wires of one stored shared trunk neither crowd their pin nor count their shared run as overlap", () => {
    const document = makeDocument(
      [box("parent", 300, 100, 160, 80), box("left", 100, 400, 120, 60), box("right", 500, 400, 120, 60)],
      [
        { ...connect("to-left", "parent", "left"), from: { objectId: "parent", anchor: "bottom" }, to: { objectId: "left", anchor: "top" }, waypoints: [[380, 300], [160, 300]] },
        { ...connect("to-right", "parent", "right"), from: { objectId: "parent", anchor: "bottom" }, to: { objectId: "right", anchor: "top" }, waypoints: [[380, 300], [560, 300]] },
      ],
    );
    // Both wires leave one pin and share the drop to the bus.
    expect(document.connections.map((edge) => routedPolyline(edge, document)[0])).toEqual([{ x: 380, y: 180 }, { x: 380, y: 180 }]);
    const numbers = layoutNumbers(document);
    expect([numbers.crowdedEnds, numbers.crowdedPins, numbers.collinearOverlap]).toEqual([0, 0, 0]);
  });

  test("wires of one stored trunk count the runs they share after it branches", () => {
    // Both leave (160, 140) on the trunk to (260, 140), part, then share x=380..520 at y=100.
    const from = { objectId: "hub", anchor: "right" as const, position: [1, 0.5] as [number, number] };
    const document = makeDocument(
      [box("hub", 0, 100, 160, 80), box("a-target", 600, -20, 160, 80), box("b-target", 600, 160, 160, 80)],
      [
        { id: "a", from, to: { objectId: "a-target", anchor: "left", position: [0, 0.5] }, waypoints: [[260, 140], [260, 0], [380, 0], [380, 100], [520, 100], [520, 20]] },
        { id: "b", from, to: { objectId: "b-target", anchor: "left", position: [0, 0.5] }, waypoints: [[260, 140], [260, 260], [400, 260], [400, 100], [520, 100], [520, 200]] },
      ],
    );
    expect(layoutNumbers(document).collinearOverlap).toBe(120);
  });

  test("crowded pins count each shared spot once, however many wire ends stack on it", () => {
    const numbers = layoutNumbers(fixtures.stackedPins);

    expect(numbers.crowdedEnds).toBe(5);
    expect(numbers.crowdedPins).toBe(2);
  });

  test("a lane both ends of one wire read counts as one off-grid end", () => {
    const numbers = layoutNumbers(fixtures.laneReadByBothEnds);

    expect(numbers.topOffGridEnds).toEqual([
      { wire: "rr", end: "from", lane: 290 },
      { wire: "st", end: "from", lane: 550 },
    ]);
    expect(numbers.offGridEnds).toBe(2);
  });

  test("a wire that climbs off a shared pin shares the 40px it stays within 1px of the other wire, and crowds the pin", () => {
    for (const drawn of drawings(thresholds.staircaseFromSharedPin)) {
      const numbers = layoutNumbers(drawn);

      expect(numbers.collinearOverlap).toBe(40);
      expect(numbers.crowdedEnds).toBe(2);
      expect(numbers.crowdedPins).toBe(1);
    }
  });

  test("an end lane is the end's own step, not the mean of a near-level run", () => {
    for (const drawn of drawings(thresholds.offGridEndsAroundGridLine)) {
      const numbers = layoutNumbers(drawn);

      expect(numbers.offGridEnds).toBe(1);
      expect(numbers.topOffGridEnds.map(({ wire, lane }) => ({ wire, lane }))).toEqual([{ wire: "w", lane: 61.25 }]);
    }
  });

  test.each([
    ["a lane exactly 0.5px off the grid is on it", thresholds.levelHalfPxOffGrid, (numbers: LayoutNumbers) => [numbers.offGridEnds], [0]],
    [
      "a crossing on the edge of the 24px shared-node margin is near the node, not a crossing",
      thresholds.crossingOnSharedMargin,
      (numbers: LayoutNumbers) => [numbers.crossings, numbers.crossingsNearSharedNodes],
      [0, 1],
    ],
    ["exactly 1px of wire inside a section is a traversal", thresholds.oneCornerPxInSection, (numbers: LayoutNumbers) => [numbers.sectionTraversals], [1]],
  ])("%s, whichever end and order the wires are drawn in", (_, document, measure, expected) => {
    for (const drawn of drawings(document)) expect(measure(layoutNumbers(drawn))).toEqual(expected);
  });

  test.each(Object.entries(fixtures))("%s gives the same numbers with every wire drawn from its other end, in either wire order", (_, document) => {
    const lines = new Map(document.connections.map((edge) => [edge.id, routedPolyline(edge, document)]));
    const [, back, order, both] = drawings(document);
    for (const [drawn, flipped] of [[back, true], [order, false], [both, true]] as const) {
      // The probe holds only if the router draws each wire on the same points, read one way or the other.
      for (const edge of drawn!.connections) {
        const line = routedPolyline(edge, drawn!);
        expect(flipped ? line.reverse() : line).toEqual(lines.get(edge.id)!);
      }

      expect(drawingFree(layoutNumbers(drawn!))).toEqual(drawingFree(layoutNumbers(document)));
    }
  });
});
