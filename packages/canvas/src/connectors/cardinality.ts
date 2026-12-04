/**
 * Cardinality marks: how many records of an end take part in a relation,
 * drawn at that end of the wire.
 *
 * A connection carries one value an end (`cardinality.from` / `.to`: `1`,
 * `0..1`, `0..*`, `1..*`), and the board picks one notation for all of them
 * (`cardinalityNotation`, state/schema/document.ts):
 * - "text" writes the value beside the wire, near the end;
 * - "crows-foot" draws the ER marks on the wire: two bars (`1`), a ring and a
 *   bar (`0..1`), a ring and a crow's foot (`0..*`), a bar and a crow's foot
 *   (`1..*`). The symbol next to the card is the most an end takes; the one
 *   past it is the least.
 *
 * This module turns a routed connection into the marks of each end, as plain
 * SVG primitives in world px. The stage (./Connector.ts) and the static
 * renderer (render/static-svg.ts) both write `cardinalityMarkElement` of each
 * one, so the two draw the same marks.
 *
 * A wire's drawn path stops CONNECTOR_END_GAP_PX short of the card
 * (./routing.ts). A crow's-foot mark bridges that gap: its stem runs from the
 * card edge to the path's end, and a foot's prongs land on the edge.
 *
 * Pure and Node-safe.
 */
import type { CanvasPoint } from "../state/geometry";
import type { CanvasCardinality, CanvasCardinalityNotation, InteractiveCanvasConnection } from "../state/schema";
import { DEFAULT_CANVAS_STYLE, type CanvasStyle } from "../theme/canvas-style";
import { CANVAS_MONO_FONT_STACK_SVG } from "../theme/fonts";
import { measureWidth } from "../theme/text-measure";
import { connectionLabelFontSpec } from "./label-chip";
import { CONNECTOR_END_GAP_PX, type RoutedConnection } from "./routing";

/** Mark metrics, in world px. Distances run along the wire from the card edge. */
export const CARDINALITY_MARK = {
  /** Half the length of a bar across the wire. */
  barHalfPx: 6,
  /** Where the bar next to the card crosses the wire. */
  innerBarPx: 7,
  /** Where the second bar of `1` crosses the wire. */
  outerBarPx: 12,
  /** Where a crow's foot's prongs leave the wire. */
  footApexPx: 12,
  /** How far each outer prong lands from the wire, on the card edge. */
  footSpreadPx: 7,
  /** Where the bar past a crow's foot crosses the wire (`1..*`). */
  barPastFootPx: 16,
  ringRadiusPx: 4,
  /**
   * The ring's center past a bar (`0..1`) and past a crow's foot (`0..*`).
   * Every mark ends within 20px of the card edge: the shortest end run the
   * router draws.
   */
  ringPastBarPx: 14,
  ringPastFootPx: 16,
  /** A text mark: its gap from the card edge, and from the wire. */
  textEdgeGapPx: 6,
  textWireGapPx: 5,
} as const;

/** One SVG primitive of a mark, in world px. */
export type CardinalityMark =
  | { readonly kind: "line"; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }
  | { readonly kind: "circle"; readonly cx: number; readonly cy: number; readonly r: number }
  | {
      readonly kind: "text";
      readonly x: number;
      /** The y of the text's vertical center. */
      readonly y: number;
      readonly anchor: "start" | "middle";
      readonly text: string;
      /** The text's painted width in its font. */
      readonly widthPx: number;
      readonly fontSizePx: number;
      readonly fontWeight: number;
      readonly mono: boolean;
    };

/** The marks of one end of a connection. */
export interface CardinalityEnd {
  readonly end: "from" | "to";
  readonly value: CanvasCardinality;
  readonly notation: CanvasCardinalityNotation;
  readonly marks: readonly CardinalityMark[];
}

/** The colors a mark paints in: the wire's stroke, the text color, and the board behind a ring. */
export interface CardinalityPaint {
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly text: string;
  readonly background: string;
}

/**
 * The crow's-foot symbols of each value, card side first: `many` is the foot,
 * `one` a bar and `zero` a ring.
 */
const CROWS_FOOT: Record<CanvasCardinality, { readonly inner: "one" | "many"; readonly outer: "one" | "zero" }> = {
  "1": { inner: "one", outer: "one" },
  "0..1": { inner: "one", outer: "zero" },
  "0..*": { inner: "many", outer: "zero" },
  "1..*": { inner: "many", outer: "one" },
};

function crowsFootMarks(edge: CanvasPoint, along: CanvasPoint, across: CanvasPoint, value: CanvasCardinality, stemPx: number): CardinalityMark[] {
  const m = CARDINALITY_MARK;
  const at = (distance: number, offset = 0): CanvasPoint => ({
    x: edge.x + along.x * distance + across.x * offset,
    y: edge.y + along.y * distance + across.y * offset,
  });
  const line = (a: CanvasPoint, b: CanvasPoint): CardinalityMark => ({ kind: "line", x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  const bar = (distance: number) => line(at(distance, -m.barHalfPx), at(distance, m.barHalfPx));
  const ring = (distance: number): CardinalityMark => ({ kind: "circle", cx: at(distance).x, cy: at(distance).y, r: m.ringRadiusPx });
  const { inner, outer } = CROWS_FOOT[value];
  // The stem bridges the end gap: from the card edge to where the path stops.
  const marks: CardinalityMark[] = [line(at(0), at(stemPx))];
  if (inner === "many") {
    marks.push(line(at(m.footApexPx), at(0, -m.footSpreadPx)), line(at(m.footApexPx), at(0, m.footSpreadPx)));
    marks.push(outer === "one" ? bar(m.barPastFootPx) : ring(m.ringPastFootPx));
  } else {
    marks.push(bar(m.innerBarPx));
    marks.push(outer === "one" ? bar(m.outerBarPx) : ring(m.ringPastBarPx));
  }
  return marks;
}

/**
 * The text mark of an end: the value beside the wire, clear of the card edge.
 * On a level wire it sits over the wire; on an upright one, to its right.
 */
function textMark(edge: CanvasPoint, along: CanvasPoint, value: CanvasCardinality, canvasStyle: CanvasStyle): CardinalityMark {
  const m = CARDINALITY_MARK;
  const font = connectionLabelFontSpec(canvasStyle);
  const width = measureWidth(value, font);
  const base = {
    kind: "text",
    text: value,
    widthPx: width,
    fontSizePx: font.size,
    fontWeight: font.weight ?? 400,
    mono: canvasStyle.connectorLabelFont === "mono",
  } as const;
  if (Math.abs(along.x) >= Math.abs(along.y)) {
    return {
      ...base,
      anchor: "middle",
      x: edge.x + Math.sign(along.x) * (m.textEdgeGapPx + width / 2),
      y: edge.y - (m.textWireGapPx + font.size / 2),
    };
  }
  return {
    ...base,
    anchor: "start",
    x: edge.x + m.textWireGapPx,
    y: edge.y + Math.sign(along.y) * (m.textEdgeGapPx + font.size / 2),
  };
}

/**
 * The cardinality marks of `connection`'s ends along its `routed` path, in
 * `notation`. An end with no value, or a route with no direction at that end,
 * has no marks.
 */
export function cardinalityEnds(
  routed: RoutedConnection,
  connection: Pick<InteractiveCanvasConnection, "cardinality">,
  notation: CanvasCardinalityNotation,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
): CardinalityEnd[] {
  const points = routed.points ?? [];
  if (!connection.cardinality || points.length < 2) return [];
  const ends: CardinalityEnd[] = [];
  for (const end of ["from", "to"] as const) {
    const value = connection.cardinality[end];
    if (value === undefined) continue;
    const edge = end === "from" ? points[0]! : points[points.length - 1]!;
    const neighbor = end === "from" ? points[1]! : points[points.length - 2]!;
    const length = Math.hypot(neighbor.x - edge.x, neighbor.y - edge.y);
    if (length === 0) continue;
    // `along` points away from the card, down the wire; `across` is its normal.
    const along = { x: (neighbor.x - edge.x) / length, y: (neighbor.y - edge.y) / length };
    const across = { x: -along.y, y: along.x };
    ends.push({
      end,
      value,
      notation,
      marks:
        notation === "crows-foot"
          ? crowsFootMarks(edge, along, across, value, Math.min(CONNECTOR_END_GAP_PX, length / 2))
          : [textMark(edge, along, value, canvasStyle)],
    });
  }
  return ends;
}

/**
 * The world box the marks of one end paint in, strokes left out (they add
 * half the wire's width), or null when the end has no mark. Cameras that
 * promise nothing painted is cut off add it (render/painted-bounds.ts).
 */
export function cardinalityEndBounds(end: CardinalityEnd): { x: number; y: number; width: number; height: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const mark of end.marks) {
    if (mark.kind === "line") {
      add(mark.x1, mark.y1);
      add(mark.x2, mark.y2);
    } else if (mark.kind === "circle") {
      add(mark.cx - mark.r, mark.cy - mark.r);
      add(mark.cx + mark.r, mark.cy + mark.r);
    } else {
      const left = mark.anchor === "middle" ? mark.x - mark.widthPx / 2 : mark.x;
      add(left, mark.y - mark.fontSizePx / 2);
      add(left + mark.widthPx, mark.y + mark.fontSizePx / 2);
    }
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}

/** A mark number as both renderers write it: two decimals, no trailing zeros, no "-0". */
function markNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded === 0 ? 0 : rounded);
}

/**
 * The SVG element name and attributes of one mark under `paint`: the one
 * mapping the stage and the static renderer both write. A text mark's content
 * is its `text`. A ring is filled with the board color, so the wire under it
 * does not show through.
 */
export function cardinalityMarkElement(
  mark: CardinalityMark,
  paint: CardinalityPaint,
): { readonly name: "line" | "circle" | "text"; readonly attributes: ReadonlyArray<readonly [name: string, value: string]> } {
  const n = markNumber;
  if (mark.kind === "line") {
    return {
      name: "line",
      attributes: [
        ["x1", n(mark.x1)],
        ["y1", n(mark.y1)],
        ["x2", n(mark.x2)],
        ["y2", n(mark.y2)],
        ["stroke", paint.stroke],
        ["stroke-width", n(paint.strokeWidth)],
        ["stroke-linecap", "round"],
      ],
    };
  }
  if (mark.kind === "circle") {
    return {
      name: "circle",
      attributes: [
        ["cx", n(mark.cx)],
        ["cy", n(mark.cy)],
        ["r", n(mark.r)],
        ["fill", paint.background],
        ["stroke", paint.stroke],
        ["stroke-width", n(paint.strokeWidth)],
      ],
    };
  }
  return {
    name: "text",
    attributes: [
      ["x", n(mark.x)],
      ["y", n(mark.y)],
      ["fill", paint.text],
      ["font-size", n(mark.fontSizePx)],
      ["font-weight", n(mark.fontWeight)],
      ["text-anchor", mark.anchor],
      ["dominant-baseline", "central"],
      ...(mark.mono ? ([["font-family", CANVAS_MONO_FONT_STACK_SVG]] as const) : []),
    ],
  };
}
