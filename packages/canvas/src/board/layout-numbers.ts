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
import { storedTrunk } from "../connectors/side-pins";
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
const TOP_JOGS = 5;
/** Two runs this close (px) sit on one line; two ends this close sit on one spot. */
const SAME_SPOT = 1;
/** A lane further than this (px) from the agent grid is off it. */
const OFF_GRID_TOLERANCE = 0.5;
/** A segment shorter than this (px) is no segment. */
const EPSILON = 0.01;
/**
 * A segment whose ends differ by at most this (px) across its axis runs
 * level or upright: the router's own tolerance for an orthogonal waypoint.
 */
const AXIS_TOLERANCE = 0.5;
/**
 * A crossing of two wires that share a node counts only outside that node's
 * box grown by this margin: the router's 24px stub, where both wires leave it.
 */
const SHARED_END_MARGIN = 24;
/** A run shorter than this inside a section is a corner clip, not a traversal. */
const TRAVERSAL_MIN_RUN = 1;
/**
 * Every coordinate and length the shape numbers compare to a threshold is
 * rounded to this (px) first, so float noise from the order of the arithmetic
 * (which end a wire is drawn from, which wire comes first) cannot flip a count.
 */
const PRECISION = 1e-6;

function rounded(value: number): number {
  return Math.round(value / PRECISION) * PRECISION;
}

function roundedPoint(point: Point): Point {
  return { x: rounded(point.x), y: rounded(point.y) };
}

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
   * Crossings of two wires that share a node, inside that node's box grown by
   * the 24px shared-end margin: the ones `crossings` skips. Both read crossing
   * points rounded to 1e-6px, so a crossing on the margin's edge falls on the
   * same side whichever wire comes first or which end it is drawn from.
   */
  crossingsNearSharedNodes: number;
  /**
   * Every (wire, section) run of at least 1px through a section holding
   * neither end, counted on run lengths rounded to 1e-6px, so a wire drawn
   * from either end counts the same. `topTraversals` ranks these runs.
   */
  sectionTraversals: number;
  /**
   * Turns over all wires, self-loops included: a corner between two
   * consecutive segments that are longer than 0 and not on one line.
   */
  bends: number;
  /** The wires with the most bends, most first (wires with none left out). */
  topBendWires: { wire: string; bends: number }[];
  /**
   * Px of wire one wire runs on top of another: where a level or upright
   * routed segment of one wire runs within 1px of one of a different wire
   * running the same way, measured point by point along the segments (a
   * segment the router drew a fraction of a px off level drifts across it).
   * Summed over wire pairs, each shared stretch counted once per pair; runs
   * at a shared node (the 24px stubs) count. Two wires of one stored shared
   * trunk (they leave one object, store the same first corner and go to
   * different objects, connectors/side-pins.ts storedTrunk) do not count the
   * trunk, up to that corner: the drawer asked for it. Runs they share past it count.
   */
  collinearOverlap: number;
  /** The pairs that share the most px of run, most first. */
  topOverlapPairs: { a: string; b: string; overlap: number }[];
  /**
   * Wire ends (each wire has two: its first and its last routed point) that
   * sit within 1px of an end of a different wire on the same object. A
   * self-loop's two ends are two ends of one wire, so they never crowd each
   * other, but either can crowd another wire's end. Ends of one stored
   * shared trunk (see collinearOverlap) do not crowd each other.
   */
  crowdedEnds: number;
  /**
   * Pins that two or more wires share: a spot on an object (ends within 1px
   * of each other) where ends of at least 2 different wires sit. Each pin
   * counts once however many ends stack on it; `crowdedEnds` counts the ends.
   */
  crowdedPins: number;
  /**
   * Wire ends whose lane is off the 20px agent grid (more than 0.5px from a
   * multiple). This measures a lane off the grid, not a visible jog: a
   * straight wire between two boxes whose centres sit on the half grid is
   * off it. The lane is the coordinate of the end's first routed segment,
   * at its middle: y when it runs level, x when it runs upright. A row end
   * keeps its row's exact y by design, so its lane is the first routed
   * segment after its first real turn (a 180° reversal is not a turn); a row
   * end with no turn is never off the grid. One line counts once per wire:
   * when both ends read the same level or upright run of the path (a
   * straight wire, or a row-to-row wire's middle lane), it counts once, at
   * the lower of the two ends' off-grid lanes.
   */
  offGridEnds: number;
  /**
   * The first off-grid ends by wire name, a wire's ends lowest lane first:
   * wire, which end, and the lane.
   */
  topOffGridEnds: { wire: string; end: "from" | "to"; lane: number }[];
  /**
   * Visible jogs over all wires: a middle segment shorter than the 20px agent
   * grid, perpendicular to both neighbours, where both neighbours run the
   * same direction, so the wire steps a little sideways and carries on.
   */
  jogs: number;
  /** The wires with the most jogs, most first (wires with none left out). */
  topJogWires: { wire: string; jogs: number }[];
  /**
   * 180° reversals over all wires: a segment that doubles back along the
   * line of the segment before it.
   */
  reversals: number;
}
// Bends, jogs and reversals read a wire's normalized path, which merges each
// near-level (or near-upright) run into one segment. The numbers that measure
// where a wire sits (overlap, crowded ends and pins, off-grid lanes) read its
// real routed segments and points. Every one is symmetric under reversal, and
// each compares coordinates rounded to 1e-6px, so none depends on which end a
// wire is drawn from or which wire comes first.

/** The nodes two wires both end on. */
function sharedEnds(a: InteractiveCanvasConnection, b: InteractiveCanvasConnection): string[] {
  const ends = new Set([a.from.objectId, a.to.objectId]);
  return [...new Set([b.from.objectId, b.to.objectId])].filter((id) => ends.has(id));
}

function insideRect(point: Point, rect: Rect): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

type Heading = "+x" | "-x" | "+y" | "-y";

const OPPOSITE: Record<Heading, Heading> = { "+x": "-x", "-x": "+x", "+y": "-y", "-y": "+y" };

/** One routed segment: its ends and the way it runs (none when diagonal). */
interface Step { from: Point; to: Point; heading: Heading | undefined }

/**
 * One segment of a normalized path. A level or upright segment has a
 * heading and sits on its lane: both ends share the lane coordinate (y when
 * it runs level, x when it runs upright). A diagonal segment has no heading.
 * `parts` are the routed steps it merges, in path order.
 */
interface Segment extends Step { parts: Step[] }

/**
 * A routed wire as bends, jogs and reversals read it. Normalizing it is
 * symmetric under reversal: the wire read from its other end gives the same
 * segments, reversed.
 */
interface NormalPath { segments: Segment[] }

/**
 * The way a → b runs: level when it drifts at most the router's 0.5px
 * orthogonal tolerance across y and runs further along x than across it,
 * upright by the mirror rule, else diagonal (undefined).
 */
function heading(a: Point, b: Point): Heading | undefined {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dy) <= AXIS_TOLERANCE && Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "+x" : "-x";
  if (Math.abs(dx) <= AXIS_TOLERANCE && Math.abs(dy) > Math.abs(dx)) return dy > 0 ? "+y" : "-y";
  return undefined;
}

const alongX = (way: Heading) => way === "+x" || way === "-x";

/** Two diagonal steps that run on one line, the same way. */
function sameLine(a: Step, b: Step): boolean {
  const ux = a.to.x - a.from.x;
  const uy = a.to.y - a.from.y;
  const vx = b.to.x - b.from.x;
  const vy = b.to.y - b.from.y;
  const sine = (ux * vy - uy * vx) / (Math.hypot(ux, uy) * Math.hypot(vx, vy));
  return Math.abs(sine) <= 1e-6 && ux * vx + uy * vy > 0;
}

/** The routed segments of a polyline, zero-length ones dropped. */
function stepsOf(points: readonly Point[]): Step[] {
  const steps: Step[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) >= EPSILON) steps.push({ from: a, to: b, heading: heading(a, b) });
  }
  return steps;
}

/**
 * Normalize a routed polyline: drop zero-length segments, then merge each
 * maximal run of consecutive segments of one heading (or one diagonal line)
 * into one segment. A merged level or upright segment sits on the
 * length-weighted mean of its parts' lanes and spans from the run's start to
 * its end along its axis. Each merge reads only two neighbours and the mean
 * ignores order, so the reversed polyline gives the same segments, reversed.
 */
function normalized(steps: readonly Step[]): NormalPath {
  const runs: Step[][] = [];
  for (const step of steps) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    const joins = last !== undefined && (last.heading === undefined
      ? step.heading === undefined && sameLine(last, step)
      : last.heading === step.heading);
    if (run && joins) run.push(step);
    else runs.push([step]);
  }
  const segments = runs.map((run): Segment => {
    const first = run[0]!;
    const last = run[run.length - 1]!;
    const way = first.heading;
    if (way === undefined) return { from: first.from, to: last.to, heading: undefined, parts: run };
    let weight = 0;
    let sum = 0;
    for (const step of run) {
      const length = Math.hypot(step.to.x - step.from.x, step.to.y - step.from.y);
      weight += length;
      sum += length * (alongX(way) ? step.from.y + step.to.y : step.from.x + step.to.x) / 2;
    }
    const lane = sum / weight;
    return alongX(way)
      ? { from: { x: first.from.x, y: lane }, to: { x: last.to.x, y: lane }, heading: way, parts: run }
      : { from: { x: lane, y: first.from.y }, to: { x: lane, y: last.to.y }, heading: way, parts: run };
  });
  return { segments };
}

/** The path read from its other end. */
function reversedPath(path: NormalPath): NormalPath {
  return {
    segments: path.segments.map((segment) => ({
      from: segment.to,
      to: segment.from,
      heading: segment.heading && OPPOSITE[segment.heading],
      parts: [...segment.parts].reverse(),
    })).reverse(),
  };
}

/** How the path goes on from segment a into segment b: straight on, back on itself, or round a corner. */
function turn(a: Segment, b: Segment): "straight" | "back" | "corner" {
  if (a.heading && b.heading) {
    if (a.heading === b.heading) return "straight";
    return OPPOSITE[a.heading] === b.heading ? "back" : "corner";
  }
  const ux = a.to.x - a.from.x;
  const uy = a.to.y - a.from.y;
  const vx = b.to.x - b.from.x;
  const vy = b.to.y - b.from.y;
  const sine = (ux * vy - uy * vx) / (Math.hypot(ux, uy) * Math.hypot(vx, vy));
  if (Math.abs(sine) > 1e-6) return "corner";
  return ux * vx + uy * vy > 0 ? "straight" : "back";
}

function turnCount(segments: readonly Segment[], kind: "corner" | "back"): number {
  let count = 0;
  for (let i = 1; i < segments.length; i += 1) {
    if (turn(segments[i - 1]!, segments[i]!) === kind) count += 1;
  }
  return count;
}

/**
 * Jogs: a middle segment shorter than the agent grid, perpendicular to both
 * neighbours, where both neighbours head the same way, so the wire steps
 * sideways and carries on. A short segment back along the same line is a
 * reversal, never a jog.
 */
function jogCount(segments: readonly Segment[]): number {
  let count = 0;
  for (let i = 1; i + 1 < segments.length; i += 1) {
    const before = segments[i - 1]!.heading;
    const after = segments[i + 1]!.heading;
    const middle = segments[i]!;
    if (before === undefined || before !== after || middle.heading === undefined) continue;
    if (alongX(middle.heading) === alongX(before)) continue;
    const length = Math.hypot(middle.to.x - middle.from.x, middle.to.y - middle.from.y);
    if (length < AGENT_GRID) count += 1;
  }
  return count;
}

/**
 * A level or upright routed segment: the axis it runs along, its span on
 * that axis, and its cross coordinate at each end of the span (a segment
 * the router drew a fraction of a px off level drifts between the two).
 * The same whichever way the segment is read.
 */
interface Run { along: "x" | "y"; lo: number; hi: number; atLo: number; atHi: number }

function runOf(step: Step): Run | undefined {
  const { from, to, heading: way } = step;
  if (way === undefined) return undefined;
  const [a, b] = (alongX(way) ? from.x <= to.x : from.y <= to.y) ? [from, to] : [to, from];
  return alongX(way)
    ? { along: "x", lo: a.x, hi: b.x, atLo: a.y, atHi: b.y }
    : { along: "y", lo: a.y, hi: b.y, atLo: a.x, atHi: b.x };
}

/** A run's cross coordinate at `t` along its axis. */
function crossAt(run: Run, t: number): number {
  return run.atLo + (run.atHi - run.atLo) * (t - run.lo) / (run.hi - run.lo);
}

/** A stretch two runs share: its span, and the line midway between the two runs over it. */
interface Stretch { along: "x" | "y"; line: number; lo: number; hi: number }

/**
 * The stretch over which runs p and q sit within 1px of each other, point
 * by point, or undefined. Symmetric in p and q: the gap between them is
 * linear along the span both cover, and its size is the same either way.
 */
function stretchOf(p: Run, q: Run): Stretch | undefined {
  if (p.along !== q.along) return undefined;
  const lo = Math.max(p.lo, q.lo);
  const hi = Math.min(p.hi, q.hi);
  if (hi - lo <= EPSILON) return undefined;
  const gapLo = rounded(crossAt(q, lo) - crossAt(p, lo));
  const gapHi = rounded(crossAt(q, hi) - crossAt(p, hi));
  // The share of [lo, hi] where -1 <= gap <= 1, the gap running linearly from gapLo to gapHi.
  let from = 0;
  let to = 1;
  if (gapLo === gapHi) {
    if (Math.abs(gapLo) > SAME_SPOT) return undefined;
  } else {
    const [t1, t2] = [(-SAME_SPOT - gapLo) / (gapHi - gapLo), (SAME_SPOT - gapLo) / (gapHi - gapLo)];
    from = Math.max(0, Math.min(t1, t2));
    to = Math.min(1, Math.max(t1, t2));
  }
  const start = rounded(lo + (hi - lo) * from);
  const end = rounded(lo + (hi - lo) * to);
  if (end - start <= EPSILON) return undefined;
  const middle = (start + end) / 2;
  return { along: p.along, line: rounded((crossAt(p, middle) + crossAt(q, middle)) / 2), lo: start, hi: end };
}

/** Total length of a set of spans, each stretch covered once. */
function unionLength(spans: readonly Stretch[]): number {
  const sorted = [...spans].sort((x, y) => x.lo - y.lo || x.hi - y.hi);
  let total = 0;
  let lo = Number.NaN;
  let hi = Number.NaN;
  for (const span of sorted) {
    if (span.lo <= hi) {
      hi = Math.max(hi, span.hi);
      continue;
    }
    if (hi > lo) total += hi - lo;
    lo = span.lo;
    hi = span.hi;
  }
  if (hi > lo) total += hi - lo;
  return total;
}

/**
 * Px two wires' runs share on one line, each stretch counted once. Symmetric
 * in the two wires: each stretch is symmetric in its two runs, so swapping
 * the wires gives the same stretches and the same total.
 */
function sharedRun(a: readonly Run[], b: readonly Run[]): number {
  const shared: Stretch[] = [];
  for (const p of a) {
    for (const q of b) {
      const stretch = stretchOf(p, q);
      if (stretch) shared.push(stretch);
    }
  }
  // One stretch can show up under several segment pairs (a wire that doubles
  // back on itself, or folds a fraction of a px either side of the other):
  // group the stretches into lines, each line a chain of mid-lines no more
  // than 1px apart, and count the union of each line's spans.
  shared.sort((x, y) => x.along.localeCompare(y.along) || x.line - y.line || x.lo - y.lo || x.hi - y.hi);
  let total = 0;
  let line: Stretch[] = [];
  for (const run of shared) {
    const last = line[line.length - 1];
    if (last && (last.along !== run.along || run.line - last.line > SAME_SPOT)) {
      total += unionLength(line);
      line = [];
    }
    line.push(run);
  }
  return total + unionLength(line);
}

/**
 * The segment that holds the lane of the end the path starts at, by index:
 * the first segment, or for a row end the segment after the first real turn
 * (a reversal is not one). Undefined for a row end with no turn.
 */
function laneSegment(segments: readonly Segment[], rowEnd: boolean): number | undefined {
  if (!rowEnd) return segments.length >= 1 ? 0 : undefined;
  for (let i = 1; i < segments.length; i += 1) {
    if (turn(segments[i - 1]!, segments[i]!) === "corner") return i;
  }
  return undefined;
}

/** The lane of a level or upright routed segment: its cross coordinate at its middle, rounded. */
function laneOf(step: Step): number | undefined {
  if (step.heading === undefined) return undefined;
  return rounded(alongX(step.heading) ? (step.from.y + step.to.y) / 2 : (step.from.x + step.to.x) / 2);
}

function offGrid(lane: number): boolean {
  return rounded(Math.abs(lane - Math.round(lane / AGENT_GRID) * AGENT_GRID)) > OFF_GRID_TOLERANCE;
}

function roundedRect(rect: Rect): Rect {
  return { x: rounded(rect.x), y: rounded(rect.y), width: rounded(rect.width), height: rounded(rect.height) };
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
      // The points and margins are rounded, so a crossing on a margin's edge
      // lands on the same side whichever wire comes first or which end it is
      // drawn from.
      const near = sharedEnds(a.edge, b.edge)
        .map((id) => objectsById.get(id))
        .filter((object) => object !== undefined)
        .map((object) => roundedRect(inflate(rectOf(object), SHARED_END_MARGIN)));
      const points = crossingPoints(a.points, b.points).map(roundedPoint);
      const count = points.filter((point) => !near.some((rect) => insideRect(point, rect))).length;
      crossingsNearSharedNodes += points.length - count;
      if (count === 0) continue;
      crossings += count;
      pairs.push({ a: a.edge.id, b: b.edge.id, crossings: count });
    }
  }

  const traversals: LayoutNumbers["topTraversals"] = [];
  let sectionTraversals = 0;
  for (const section of document.objects.filter((object) => kindOf(object) === "section")) {
    const holds = sectionDescendantIds(document, section.id);
    holds.add(section.id);
    const rect = rectOf(section);
    for (const { edge, points } of routed) {
      if (holds.has(edge.from.objectId) || holds.has(edge.to.objectId)) continue;
      const run = polylineLengthInRect(points, rect);
      if (run >= TRAVERSAL_MIN_RUN) traversals.push({ wire: edge.id, section: section.id, run });
      if (rounded(run) >= TRAVERSAL_MIN_RUN) sectionTraversals += 1;
    }
  }

  const shapes = routed.map(({ edge, points }) => {
    const steps = stepsOf(points);
    const path = normalized(steps);
    return {
      edge,
      path,
      points,
      start: roundedPoint(points[0]!),
      end: roundedPoint(points[points.length - 1]!),
      runs: steps.flatMap((step) => runOf(step) ?? []),
      bends: turnCount(path.segments, "corner"),
      reversals: turnCount(path.segments, "back"),
      jogs: jogCount(path.segments),
    };
  });

  // A shared trunk (connectors/side-pins.ts storedTrunk): wires that leave
  // one object and store the same first corner. The drawer asked for one
  // trunk, so its run is no overlap and its pin is not crowded.
  const trunkOf = (edge: InteractiveCanvasConnection, end: "from" | "to") => {
    const corner = storedTrunk(edge.waypoints, end);
    return corner === undefined ? undefined : `${edge[end].objectId}|${corner}`;
  };
  const trunksOf = (edge: InteractiveCanvasConnection) =>
    (["from", "to"] as const).flatMap((end) => trunkOf(edge, end) ?? []);
  const farOf = (edge: InteractiveCanvasConnection, trunk: string) =>
    trunkOf(edge, "from") === trunk ? edge.to.objectId : edge.from.objectId;
  // Wires of one trunk go to different boxes: two wires on one stored route between the same boxes overlap.
  const sharedTrunk = (a: InteractiveCanvasConnection, b: InteractiveCanvasConnection) =>
    trunksOf(a).find((trunk) => trunksOf(b).includes(trunk) && farOf(a, trunk) !== farOf(b, trunk));
  // A wire's runs past its trunk: from its first stored corner on, at the trunk's end.
  const runsPast = (shape: (typeof shapes)[number], trunk: string): Run[] => {
    const atFrom = trunkOf(shape.edge, "from") === trunk;
    const [x, y] = trunk.slice(trunk.lastIndexOf("|") + 1).split(",").map(Number);
    const near = (point: Point) => Math.abs(point.x - x!) <= SAME_SPOT && Math.abs(point.y - y!) <= SAME_SPOT;
    const last = [...shape.points].reverse().findIndex(near);
    const corner = atFrom ? shape.points.findIndex(near) : last < 0 ? -1 : shape.points.length - 1 - last;
    if (corner < 0) return shape.runs;
    const past = atFrom ? shape.points.slice(corner) : shape.points.slice(0, corner + 1);
    return stepsOf(past).flatMap((step) => runOf(step) ?? []);
  };

  const overlaps: LayoutNumbers["topOverlapPairs"] = [];
  for (let i = 0; i < shapes.length; i += 1) {
    for (let j = i + 1; j < shapes.length; j += 1) {
      const trunk = sharedTrunk(shapes[i]!.edge, shapes[j]!.edge);
      const overlap = trunk === undefined
        ? sharedRun(shapes[i]!.runs, shapes[j]!.runs)
        : sharedRun(runsPast(shapes[i]!, trunk), runsPast(shapes[j]!, trunk));
      if (overlap > EPSILON) overlaps.push({ a: shapes[i]!.edge.id, b: shapes[j]!.edge.id, overlap });
    }
  }

  const ends = shapes.flatMap(({ edge, start, end }) => [
    { wire: edge.id, objectId: edge.from.objectId, point: start, trunk: trunkOf(edge, "from"), far: edge.to.objectId },
    { wire: edge.id, objectId: edge.to.objectId, point: end, trunk: trunkOf(edge, "to"), far: edge.from.objectId },
  ]);
  const sameSpot = (a: Point, b: Point) => rounded(Math.hypot(a.x - b.x, a.y - b.y)) <= SAME_SPOT;
  type End = (typeof ends)[number];
  const crowds = (a: End, b: End) =>
    a.wire !== b.wire && a.objectId === b.objectId && sameSpot(a.point, b.point)
    && (a.trunk === undefined || a.trunk !== b.trunk || a.far === b.far);
  const crowdedEnds = ends.filter((end) => ends.some((other) => crowds(end, other))).length;

  // Pins: the ends on each object, grouped into spots where each end is
  // within 1px of another in the group. A pin is crowded when 2 wires share it.
  let crowdedPins = 0;
  const pinOf = ends.map((_, index) => index);
  const root = (index: number): number => (pinOf[index] === index ? index : (pinOf[index] = root(pinOf[index]!)));
  for (let i = 0; i < ends.length; i += 1) {
    for (let j = i + 1; j < ends.length; j += 1) {
      const a = ends[i]!;
      const b = ends[j]!;
      if (crowds(a, b)) {
        pinOf[root(j)] = root(i);
      }
    }
  }
  const wiresByPin = new Map<number, Set<string>>();
  ends.forEach((end, index) => {
    const pin = root(index);
    wiresByPin.set(pin, (wiresByPin.get(pin) ?? new Set()).add(end.wire));
  });
  for (const wires of wiresByPin.values()) if (wires.size >= 2) crowdedPins += 1;

  const offGridEnds: LayoutNumbers["topOffGridEnds"] = [];
  for (const { edge, path } of shapes) {
    // Segment i of the path is segment (last - i) read from the to end.
    const last = path.segments.length - 1;
    const reads: { end: "from" | "to"; segment: number; lane: number | undefined }[] = [];
    for (const end of ["from", "to"] as const) {
      const endpoint = edge[end];
      const object = objectsById.get(endpoint.objectId);
      const other = objectsById.get(edge[end === "from" ? "to" : "from"].objectId);
      const rowEnd = object !== undefined && other !== undefined
        && rowEndResolution(endpoint, object, other, canvasStyle)?.kind === "row";
      const read = laneSegment((end === "from" ? path : reversedPath(path)).segments, rowEnd);
      if (read === undefined) continue;
      const segment = end === "from" ? read : last - read;
      // The routed step nearest this end in that segment: its first step
      // from the from end, its last from the to end.
      const parts = path.segments[segment]!.parts;
      reads.push({ end, segment, lane: laneOf(end === "from" ? parts[0]! : parts[parts.length - 1]!) });
    }
    const wireEnds = reads
      .filter((read): read is typeof read & { lane: number } => read.lane !== undefined && offGrid(read.lane))
      .map(({ end, lane }) => ({ wire: edge.id, end, lane }))
      // Lowest lane first, not from end first, so the order and the ranked
      // cut do not depend on which end the wire is drawn from.
      .sort((x, y) => x.lane - y.lane);
    // Both ends on one run of the path: one line, counted once.
    const oneLine = reads.length === 2 && reads[0]!.segment === reads[1]!.segment;
    offGridEnds.push(...(oneLine ? wireEnds.slice(0, 1) : wireEnds));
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
    sectionTraversals,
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
    crowdedPins,
    offGridEnds: offGridEnds.length,
    topOffGridEnds: offGridEnds
      .sort((x, y) => x.wire.localeCompare(y.wire) || x.lane - y.lane)
      .slice(0, TOP_OFF_GRID),
    jogs: shapes.reduce((total, shape) => total + shape.jogs, 0),
    topJogWires: shapes
      .filter((shape) => shape.jogs > 0)
      .map((shape) => ({ wire: shape.edge.id, jogs: shape.jogs }))
      .sort((x, y) => y.jogs - x.jogs || x.wire.localeCompare(y.wire))
      .slice(0, TOP_JOGS),
    reversals: shapes.reduce((total, shape) => total + shape.reversals, 0),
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
