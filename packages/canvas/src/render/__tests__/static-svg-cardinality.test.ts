/**
 * Cardinality marks in the static renderer (render/static-svg.ts over
 * connectors/cardinality.ts): text ends and crow's-foot marks, picked by the
 * board's `cardinalityNotation`.
 */
import { describe, expect, it } from "bun:test";

import type {
  CanvasCardinality,
  CanvasCardinalityNotation,
  InteractiveCanvasConnection,
  InteractiveCanvasDocument,
} from "../../state/schema";
import { paintedBounds } from "../painted-bounds";
import { renderDocumentToSvg } from "../static-svg";

/** Two boxes on one level: the wire leaves `a`'s right side at x=160 and enters `b`'s left side at x=400, on y=40. */
function board(
  connection: Partial<InteractiveCanvasConnection>,
  notation?: CanvasCardinalityNotation,
): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "cardinality",
    mode: "diagram",
    ...(notation ? { cardinalityNotation: notation } : {}),
    objects: [
      { id: "a", type: "process", text: "a", geometry: { x: 0, y: 0, width: 160, height: 80 } },
      { id: "b", type: "process", text: "b", geometry: { x: 400, y: 0, width: 160, height: 80 } },
    ],
    connections: [{ id: "c", from: { objectId: "a" }, to: { objectId: "b" }, ...connection }],
  };
}

function svgOf(document: InteractiveCanvasDocument): Document {
  return new DOMParser().parseFromString(renderDocumentToSvg(document).svg, "image/svg+xml");
}

function endGroup(svg: Document, end: "from" | "to"): Element | null {
  return svg.querySelector(`[data-canvas-cardinality="${end}"]`);
}

const num = (element: Element, name: string) => Number(element.getAttribute(name));

describe("static SVG · text cardinality ends", () => {
  it("writes each end's value beside the wire, clear of its box, in text notation", () => {
    const svg = svgOf(board({ cardinality: { from: "0..*", to: "1" } }, "text"));
    const from = endGroup(svg, "from")!;
    const to = endGroup(svg, "to")!;
    expect(from.getAttribute("data-cardinality-notation")).toBe("text");
    expect(from.querySelectorAll("line, circle")).toHaveLength(0);

    const fromText = from.querySelector("text")!;
    const toText = to.querySelector("text")!;
    expect(fromText.textContent).toBe("0..*");
    expect(toText.textContent).toBe("1");
    // Each value sits in the gap between the boxes, on its own end's half, over the wire (y=40).
    expect(num(fromText, "x")).toBeGreaterThan(160);
    expect(num(fromText, "x")).toBeLessThan(280);
    expect(num(toText, "x")).toBeGreaterThan(280);
    expect(num(toText, "x")).toBeLessThan(400);
    expect(num(fromText, "y")).toBeLessThan(40);
    expect(num(toText, "y")).toBeLessThan(40);
  });

  it.each(["1", "0..1", "0..*", "1..*"] as const)("writes %s as text", (value) => {
    const svg = svgOf(board({ cardinality: { to: value } }, "text"));
    expect(endGroup(svg, "to")!.querySelector("text")!.textContent).toBe(value);
    expect(endGroup(svg, "from")).toBeNull();
  });

  it("puts the value to the side of an upright wire", () => {
    const document = board({ cardinality: { from: "1" } }, "text");
    document.objects[1]!.geometry = { x: 0, y: 300, width: 160, height: 80 };
    const text = endGroup(svgOf(document), "from")!.querySelector("text")!;
    // The wire runs down x=80 from the bottom of `a` (y=80).
    expect(num(text, "x")).toBeGreaterThan(80);
    expect(num(text, "y")).toBeGreaterThan(80);
  });
});

describe("static SVG · crow's-foot cardinality marks", () => {
  it("defaults to crows-foot when the board sets no cardinalityNotation", () => {
    const svg = svgOf(board({ cardinality: { from: "0..*", to: "1" } }));
    expect(endGroup(svg, "from")!.getAttribute("data-cardinality-notation")).toBe("crows-foot");
    expect(endGroup(svg, "to")!.getAttribute("data-cardinality-notation")).toBe("crows-foot");
  });
  // The mark of each value, card side first: bars and prongs are lines, a ring is a circle.
  // Every mark also has the stem that bridges the end gap to the box.
  it.each([
    { value: "1", name: "two bars", bars: 2, prongs: 0, rings: 0 },
    { value: "0..1", name: "a ring and a bar", bars: 1, prongs: 0, rings: 1 },
    { value: "0..*", name: "a ring and a crow's foot", bars: 0, prongs: 2, rings: 1 },
    { value: "1..*", name: "a bar and a crow's foot", bars: 1, prongs: 2, rings: 0 },
  ] satisfies Array<{ value: CanvasCardinality; name: string; bars: number; prongs: number; rings: number }>)(
    "draws $value as $name",
    ({ value, bars, prongs, rings }) => {
      const svg = svgOf(board({ cardinality: { to: value } }, "crows-foot"));
      const group = endGroup(svg, "to")!;
      expect(group.getAttribute("data-cardinality-notation")).toBe("crows-foot");
      expect(group.querySelector("text")).toBeNull();
      expect(group.querySelectorAll("circle")).toHaveLength(rings);

      const lines = [...group.querySelectorAll("line")];
      // On this level wire into b's left edge (x=400, y=40): a bar is upright, the stem is level, a prong slants.
      const upright = lines.filter((line) => num(line, "x1") === num(line, "x2"));
      const level = lines.filter((line) => num(line, "y1") === num(line, "y2"));
      const slanted = lines.filter((line) => !upright.includes(line) && !level.includes(line));
      expect(upright).toHaveLength(bars);
      expect(level).toHaveLength(1);
      expect(slanted).toHaveLength(prongs);

      // The stem meets the box edge, and so does each prong of a foot, spread to both sides of the wire.
      expect(Math.max(num(level[0]!, "x1"), num(level[0]!, "x2"))).toBe(400);
      expect(slanted.map((line) => Math.max(num(line, "x1"), num(line, "x2")))).toEqual(prongs === 0 ? [] : [400, 400]);
      const landings = slanted.map((line) => (num(line, "x1") === 400 ? num(line, "y1") : num(line, "y2"))).sort((a, b) => a - b);
      if (prongs > 0) {
        expect(landings[0]).toBeLessThan(40);
        expect(landings[1]).toBeGreaterThan(40);
      }
      // Every part of the mark stays in the gap, on its own end's half.
      for (const line of lines) expect(Math.min(num(line, "x1"), num(line, "x2"))).toBeGreaterThan(280);
      for (const ring of group.querySelectorAll("circle")) {
        expect(num(ring, "cx") - num(ring, "r")).toBeGreaterThan(280);
        expect(num(ring, "cy")).toBe(40);
      }
    },
  );

  it("mirrors the mark at the start end, against the first box's edge", () => {
    const group = endGroup(svgOf(board({ cardinality: { from: "0..*" } }, "crows-foot")), "from")!;
    const lines = [...group.querySelectorAll("line")];
    const reach = lines.map((line) => Math.min(num(line, "x1"), num(line, "x2")));
    expect(Math.min(...reach)).toBe(160);
    for (const line of lines) expect(Math.max(num(line, "x1"), num(line, "x2"))).toBeLessThan(280);
  });
});

describe("static SVG · cardinality and arrowheads", () => {
  // The arrowhead is the renderer's one <polygon> on this board.
  const arrowheads = (document: InteractiveCanvasDocument) => svgOf(document).querySelectorAll("polygon").length;

  it("draws no mark and the forward arrowhead on a connection without cardinality", () => {
    const document = board({});
    expect(svgOf(document).querySelector("[data-canvas-cardinality]")).toBeNull();
    expect(arrowheads(document)).toBe(1);
  });

  it("draws no arrowhead on a connection with a mark, unless it names an arrow", () => {
    expect(arrowheads(board({ cardinality: { from: "1", to: "0..*" } }, "crows-foot"))).toBe(0);
    expect(arrowheads(board({ cardinality: { from: "1", to: "0..*" }, arrow: "forward" }, "crows-foot"))).toBe(1);
  });
});

describe("painted bounds · cardinality marks", () => {
  it("grows past the wire for a mark that paints outside it", () => {
    const upright = (connection: Partial<InteractiveCanvasConnection>) => {
      const document = board(connection, "crows-foot");
      // Stack the boxes, so the wire runs down the boxes' shared center line.
      document.objects[1]!.geometry = { x: 0, y: 300, width: 160, height: 80 };
      return paintedBounds(document, new Set(["c"]));
    };
    const bare = upright({});
    const marked = upright({ cardinality: { from: "0..*", to: "1" } });
    // The wire alone is a line with no width; a foot and two bars spread across it.
    expect(bare.width).toBe(0);
    expect(marked.width).toBeGreaterThan(0);
    expect(marked.x).toBeLessThan(80);
    expect(marked.x + marked.width).toBeGreaterThan(80);
  });
});
