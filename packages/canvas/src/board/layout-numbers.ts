/**
 * Layout numbers — what a viewer reads as layout, measured on the renderer's
 * routed wires: total wire length, crossings, wires that run through a
 * section holding neither of their ends, the longest wires, and the label
 * chips that found no clear spot along their wire.
 *
 * These are numbers, not findings: nothing here blocks, and canvas_check
 * prints them under the lints (LAYOUT block) so the drawer sees which wires
 * cost the layout, by id, without a rule nagging every edit.
 */
import type { InteractiveCanvasConnection, InteractiveCanvasDocument } from "../state/schema";
import type { CanvasStyle } from "../theme/canvas-style";
import { AGENT_GRID, sectionDescendantIds } from "../state/geometry";
import { rowEndResolution } from "../connectors/row-endpoints";
import { kindOf } from "./helpers";
import { blockedLabelIds } from "../connectors/label-placement";
import {
  crossingPoints,
  inflate,
  polylineLength,
  polylineLengthInRect,
  rectOf,
  routedPolyline,
  type Point,
  type Rect,
} from "./lints/geometry";

/** How many entries each ranked list keeps. */
const TOP_PAIRS = 5;
const TOP_TRAVERSALS = 5;
const TOP_LONGEST = 3;
const TOP_BENDS = 5;
const TOP_OVERLAPS = 5;
const TOP_OFF_GRID = 5;
/** Two runs this close (px) sit on one line; two ends this close sit on one spot. */
const SAME_SPOT = 1;
/** A lane further than this (px) from the agent grid is off it. */
const OFF_GRID_TOLERANCE = 0.5;
/** A segment shorter than this (px) is no segment; a run this flat is level. */
const EPSILON = 0.01;
/**
 * A crossing of two wires that share a node counts only outside that node's
 * box grown by this margin: the router's 24px stub, where both wires leave it.
 */
const SHARED_END_MARGIN = 24;
/** A run shorter than this inside a section is a corner clip, not a traversal. */
const TRAVERSAL_MIN_RUN = 1;

export interface LayoutNumbers {
  /** Routed length of every wire, summed, in px. */
  wireLength: number;
  /** Points where two wires that share no endpoint cross. */
  crossings: number;
  /** Wire pairs that cross at least once. */
  crossingPairs: number;
  /** The pairs with the most crossings, most first. */
  topCrossingPairs: { a: string; b: string; crossings: number }[];
  /** Wires running through a section that holds neither end, longest run first. */
  topTraversals: { wire: string; section: string; run: number }[];
  /** The longest wires, longest first. */
  longestWires: { wire: string; length: number }[];
  /** Labeled wires whose chip found no clear spot (it still sits on a box, a chip or a wire). */
  blockedLabels: readonly string[];
  /**
   * Crossings that `crossings` skips: two wires that share a node, crossing
   * inside that node's box grown by the 24px shared-end margin.
   */
  crossingsNearSharedNodes: number;
  /** Every (wire, section) run that `topTraversals` ranks, counted. */
  sectionTraversals: number;
  /**
   * Turns over all wires, self-loops included: a corner between two
   * consecutive segments that are longer than 0 and not on one line.
   */
  bends: number;
  /** The wires with the most bends, most first (wires with none left out). */
  topBendWires: { wire: string; bends: number }[];
  /**
   * Px of wire one wire runs on top of another: an axis-aligned segment of
   * one wire within 1px of the same line as a segment of a different wire,
   * over the length both cover. Summed over wire pairs, each shared run
   * counted once per pair; runs at a shared node (the 24px stubs) count.
   */
  collinearOverlap: number;
  /** The pairs that share the most px of run, most first. */
  topOverlapPairs: { a: string; b: string; overlap: number }[];
  /**
   * Wire ends (each wire has two: its first and its last point) that sit
   * within 1px of an end of a different wire on the same object. A
   * self-loop's two ends are two ends of one wire, so they never crowd each
   * other, but either can crowd another wire's end.
   */
  crowdedEnds: number;
  /**
   * Wire ends whose lane is off the 20px agent grid (more than 0.5px from a
   * multiple). The lane is the fixed coordinate of the end's first segment:
   * y when it runs level, x when it runs upright. A row end keeps its row's
   * exact y by design, so its lane is the segment after its first bend (the
   * jog); a row end with no bend is never off the grid.
   */
  offGridEnds: number;
  /** The first off-grid ends in document order: wire, which end, and the lane. */
  topOffGridEnds: { wire: string; end: "from" | "to"; lane: number }[];
}

/** The nodes two wires both end on. */
function sharedEnds(a: InteractiveCanvasConnection, b: InteractiveCanvasConnection): string[] {
  const ends = new Set([a.from.objectId, a.to.objectId]);
  return [...new Set([b.from.objectId, b.to.objectId])].filter((id) => ends.has(id));
}

function insideRect(point: Point, rect: Rect): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

/** The polyline with zero-length segments dropped and straight-through points merged. */
function simplified(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && Math.hypot(point.x - last.x, point.y - last.y) < EPSILON) continue;
    const before = out[out.length - 2];
    if (before && last && turn(before, last, point) === "straight") out.pop();
    out.push(point);
  }
  return out;
}

/** How the path a → b → c goes on at b: straight on, back on itself, or round a corner. */
function turn(a: Point, b: Point, c: Point): "straight" | "back" | "corner" {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  const sine = (ux * vy - uy * vx) / (Math.hypot(ux, uy) * Math.hypot(vx, vy));
  if (Math.abs(sine) > 1e-6) return "corner";
  return ux * vx + uy * vy > 0 ? "straight" : "back";
}

function bendCount(points: readonly Point[]): number {
  let count = 0;
  for (let i = 2; i < points.length; i += 1) {
    if (turn(points[i - 2]!, points[i - 1]!, points[i]!) === "corner") count += 1;
  }
  return count;
}

/** An axis-aligned segment: the axis it runs along, the line it sits on, and its span. */
interface Run { along: "x" | "y"; line: number; lo: number; hi: number }

function runOf(a: Point, b: Point): Run | undefined {
  if (Math.abs(a.y - b.y) <= EPSILON) {
    return { along: "x", line: (a.y + b.y) / 2, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) };
  }
  if (Math.abs(a.x - b.x) <= EPSILON) {
    return { along: "y", line: (a.x + b.x) / 2, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) };
  }
  return undefined;
}

function runsOf(points: readonly Point[]): Run[] {
  const runs: Run[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const run = runOf(points[i - 1]!, points[i]!);
    if (run) runs.push(run);
  }
  return runs;
}

/** Px two wires' runs share on one line, each stretch counted once. */
function sharedRun(a: readonly Run[], b: readonly Run[]): number {
  const shared: Run[] = [];
  for (const p of a) {
    for (const q of b) {
      if (p.along !== q.along || Math.abs(p.line - q.line) > SAME_SPOT) continue;
      const lo = Math.max(p.lo, q.lo);
      const hi = Math.min(p.hi, q.hi);
      if (hi - lo > EPSILON) shared.push({ along: p.along, line: p.line, lo, hi });
    }
  }
  // One stretch can show up under several segment pairs (a wire that doubles
  // back on itself): merge the stretches on one line before summing.
  shared.sort((x, y) => x.along.localeCompare(y.along) || x.line - y.line || x.lo - y.lo);
  let total = 0;
  let open: Run | undefined;
  for (const run of shared) {
    if (open && open.along === run.along && Math.abs(open.line - run.line) <= SAME_SPOT && run.lo <= open.hi) {
      open.hi = Math.max(open.hi, run.hi);
      continue;
    }
    if (open) total += open.hi - open.lo;
    open = { ...run };
  }
  if (open) total += open.hi - open.lo;
  return total;
}

/**
 * The lane of the end at points[0]: the fixed coordinate of its first
 * segment, or of the segment after the first bend for a row end. Undefined
 * when that segment is missing or runs on a slant.
 */
function laneOf(points: readonly Point[], rowEnd: boolean): number | undefined {
  const index = rowEnd ? 1 : 0;
  const a = points[index];
  const b = points[index + 1];
  if (!a || !b) return undefined;
  return runOf(a, b)?.line;
}

function offGrid(lane: number): boolean {
  return Math.abs(lane - Math.round(lane / AGENT_GRID) * AGENT_GRID) > OFF_GRID_TOLERANCE;
}

export function layoutNumbers(document: InteractiveCanvasDocument, canvasStyle?: CanvasStyle): LayoutNumbers {
  const routed: { edge: InteractiveCanvasConnection; points: Point[]; length: number }[] = [];
  for (const edge of document.connections) {
    const points = routedPolyline(edge, document, canvasStyle);
    if (points.length >= 2) routed.push({ edge, points, length: polylineLength(points) });
  }

  const objectsById = new Map(document.objects.map((object) => [object.id, object]));
  let crossings = 0;
  let crossingsNearSharedNodes = 0;
  const pairs: LayoutNumbers["topCrossingPairs"] = [];
  for (let i = 0; i < routed.length; i += 1) {
    for (let j = i + 1; j < routed.length; j += 1) {
      const a = routed[i]!;
      const b = routed[j]!;
      // Two wires on one node may meet where they leave it; that is not a
      // crossing. Anywhere else they cross like any other pair.
      const near = sharedEnds(a.edge, b.edge)
        .map((id) => objectsById.get(id))
        .filter((object) => object !== undefined)
        .map((object) => inflate(rectOf(object), SHARED_END_MARGIN));
      const points = crossingPoints(a.points, b.points);
      const count = points.filter((point) => !near.some((rect) => insideRect(point, rect))).length;
      crossingsNearSharedNodes += points.length - count;
      if (count === 0) continue;
      crossings += count;
      pairs.push({ a: a.edge.id, b: b.edge.id, crossings: count });
    }
  }

  const traversals: LayoutNumbers["topTraversals"] = [];
  for (const section of document.objects.filter((object) => kindOf(object) === "section")) {
    const holds = sectionDescendantIds(document, section.id);
    holds.add(section.id);
    const rect = rectOf(section);
    for (const { edge, points } of routed) {
      if (holds.has(edge.from.objectId) || holds.has(edge.to.objectId)) continue;
      const run = polylineLengthInRect(points, rect);
      if (run >= TRAVERSAL_MIN_RUN) traversals.push({ wire: edge.id, section: section.id, run });
    }
  }

  const shapes = routed.map(({ edge, points }) => {
    const path = simplified(points);
    return { edge, path, runs: runsOf(path), bends: bendCount(path) };
  });

  const overlaps: LayoutNumbers["topOverlapPairs"] = [];
  for (let i = 0; i < shapes.length; i += 1) {
    for (let j = i + 1; j < shapes.length; j += 1) {
      const overlap = sharedRun(shapes[i]!.runs, shapes[j]!.runs);
      if (overlap > EPSILON) overlaps.push({ a: shapes[i]!.edge.id, b: shapes[j]!.edge.id, overlap });
    }
  }

  const ends = routed.flatMap(({ edge, points }) => [
    { wire: edge.id, objectId: edge.from.objectId, point: points[0]! },
    { wire: edge.id, objectId: edge.to.objectId, point: points[points.length - 1]! },
  ]);
  const crowdedEnds = ends.filter((end) => ends.some((other) =>
    other.wire !== end.wire
    && other.objectId === end.objectId
    && Math.hypot(other.point.x - end.point.x, other.point.y - end.point.y) <= SAME_SPOT)).length;

  const offGridEnds: LayoutNumbers["topOffGridEnds"] = [];
  for (const { edge, path } of shapes) {
    for (const end of ["from", "to"] as const) {
      const endpoint = edge[end];
      const object = objectsById.get(endpoint.objectId);
      const other = objectsById.get(edge[end === "from" ? "to" : "from"].objectId);
      const rowEnd = object !== undefined && other !== undefined
        && rowEndResolution(endpoint, object, other, canvasStyle)?.kind === "row";
      const lane = laneOf(end === "from" ? path : [...path].reverse(), rowEnd);
      if (lane !== undefined && offGrid(lane)) offGridEnds.push({ wire: edge.id, end, lane });
    }
  }

  return {
    wireLength: routed.reduce((total, wire) => total + wire.length, 0),
    crossings,
    crossingPairs: pairs.length,
    topCrossingPairs: pairs
      .sort((x, y) => y.crossings - x.crossings || x.a.localeCompare(y.a) || x.b.localeCompare(y.b))
      .slice(0, TOP_PAIRS),
    topTraversals: traversals
      .sort((x, y) => y.run - x.run || x.wire.localeCompare(y.wire))
      .slice(0, TOP_TRAVERSALS),
    longestWires: routed
      .map(({ edge, length }) => ({ wire: edge.id, length }))
      .sort((x, y) => y.length - x.length || x.wire.localeCompare(y.wire))
      .slice(0, TOP_LONGEST),
    blockedLabels: blockedLabelIds(document, canvasStyle),
    crossingsNearSharedNodes,
    sectionTraversals: traversals.length,
    bends: shapes.reduce((total, shape) => total + shape.bends, 0),
    topBendWires: shapes
      .filter((shape) => shape.bends > 0)
      .map((shape) => ({ wire: shape.edge.id, bends: shape.bends }))
      .sort((x, y) => y.bends - x.bends || x.wire.localeCompare(y.wire))
      .slice(0, TOP_BENDS),
    collinearOverlap: overlaps.reduce((total, pair) => total + pair.overlap, 0),
    topOverlapPairs: overlaps
      .sort((x, y) => y.overlap - x.overlap || x.a.localeCompare(y.a) || x.b.localeCompare(y.b))
      .slice(0, TOP_OVERLAPS),
    crowdedEnds,
    offGridEnds: offGridEnds.length,
    topOffGridEnds: offGridEnds.slice(0, TOP_OFF_GRID),
  };
}

/** The LAYOUT block: one header line of totals, then one line per ranked list that has entries. */
export function layoutBlock(numbers: LayoutNumbers): string {
  const px = (value: number) => `${Math.round(value)}px`;
  const lines = [
    `LAYOUT · wire length ${px(numbers.wireLength)} · ${numbers.crossings} crossing${numbers.crossings === 1 ? "" : "s"}`
    + ` (${numbers.crossingPairs} wire pair${numbers.crossingPairs === 1 ? "" : "s"})`
    + ` · ${numbers.blockedLabels.length} label${numbers.blockedLabels.length === 1 ? "" : "s"} without a clear spot`,
  ];
  if (numbers.blockedLabels.length > 0) {
    lines.push(`  labels without a clear spot: ${numbers.blockedLabels.join(" · ")}`);
  }
  if (numbers.topCrossingPairs.length > 0) {
    lines.push(`  crossing pairs: ${numbers.topCrossingPairs.map((pair) => `${pair.a} × ${pair.b} ${pair.crossings}`).join(" · ")}`);
  }
  if (numbers.topTraversals.length > 0) {
    lines.push(`  through a section holding neither end: ${numbers.topTraversals
      .map((entry) => `${entry.wire} through ${entry.section} ${px(entry.run)}`).join(" · ")}`);
  }
  if (numbers.longestWires.length > 0) {
    lines.push(`  longest wires: ${numbers.longestWires.map((wire) => `${wire.wire} ${px(wire.length)}`).join(" · ")}`);
  }
  return lines.join("\n");
}
