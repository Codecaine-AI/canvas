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
   * Pins that two or more wires share: a spot on an object (ends within 1px
   * of each other) where ends of at least 2 different wires sit. Each pin
   * counts once however many ends stack on it; `crowdedEnds` counts the ends.
   */
  crowdedPins: number;
  /**
   * Wire ends whose lane is off the 20px agent grid (more than 0.5px from a
   * multiple). This measures a lane off the grid, not a visible jog: a
   * straight wire between two boxes whose centres sit on the half grid is
   * off it. The lane is the fixed coordinate of the end's first segment: y
   * when it runs level, x when it runs upright. A row end keeps its row's
   * exact y by design, so its lane is the segment after its first real turn
   * (a 180° reversal is not a turn); a row end with no turn is never off the
   * grid. A segment counts once per wire: when both ends read the same
   * segment (a straight wire, or a row-to-row wire's middle lane), only the
   * from end counts.
   */
  offGridEnds: number;
  /**
   * The first off-grid ends in wire order, a wire's two ends lowest lane
   * first: wire, which end, and the lane.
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
// Every shape number (bends, overlap, crowded ends and pins, off-grid ends,
// jogs and reversals) reads a wire's normalized path, never its raw points:
// the path is symmetric under reversal, so these numbers do not depend on
// which end a wire is drawn from.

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

/**
 * One segment of a normalized path. A level or upright segment has a
 * heading and sits on its lane: both ends share the lane coordinate (y when
 * it runs level, x when it runs upright). A diagonal segment has no heading.
 */
interface Segment { from: Point; to: Point; heading: Heading | undefined }

/**
 * A routed wire as every shape number reads it: its segments, and its two
 * ends. Normalizing it is symmetric under reversal: the wire read from its
 * other end gives the same segments, reversed.
 */
interface NormalPath { segments: Segment[]; start: Point; end: Point }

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
function sameLine(a: Segment, b: Segment): boolean {
  const ux = a.to.x - a.from.x;
  const uy = a.to.y - a.from.y;
  const vx = b.to.x - b.from.x;
  const vy = b.to.y - b.from.y;
  const sine = (ux * vy - uy * vx) / (Math.hypot(ux, uy) * Math.hypot(vx, vy));
  return Math.abs(sine) <= 1e-6 && ux * vx + uy * vy > 0;
}

/**
 * Normalize a routed polyline: drop zero-length segments, then merge each
 * maximal run of consecutive segments of one heading (or one diagonal line)
 * into one segment. A merged level or upright segment sits on the
 * length-weighted mean of its parts' lanes and spans from the run's start to
 * its end along its axis. Each merge reads only two neighbours and the mean
 * ignores order, so the reversed polyline gives the same segments, reversed.
 */
function normalized(points: readonly Point[]): NormalPath {
  const steps: Segment[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) >= EPSILON) steps.push({ from: a, to: b, heading: heading(a, b) });
  }
  const runs: Segment[][] = [];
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
    if (way === undefined) return { from: first.from, to: last.to, heading: undefined };
    let weight = 0;
    let sum = 0;
    for (const step of run) {
      const length = Math.hypot(step.to.x - step.from.x, step.to.y - step.from.y);
      weight += length;
      sum += length * (alongX(way) ? step.from.y + step.to.y : step.from.x + step.to.x) / 2;
    }
    const lane = sum / weight;
    return alongX(way)
      ? { from: { x: first.from.x, y: lane }, to: { x: last.to.x, y: lane }, heading: way }
      : { from: { x: lane, y: first.from.y }, to: { x: lane, y: last.to.y }, heading: way };
  });
  return {
    segments,
    start: segments[0]?.from ?? points[0]!,
    end: segments[segments.length - 1]?.to ?? points[points.length - 1]!,
  };
}

/** The path read from its other end. */
function reversedPath(path: NormalPath): NormalPath {
  return {
    segments: path.segments.map((segment) => ({
      from: segment.to,
      to: segment.from,
      heading: segment.heading && OPPOSITE[segment.heading],
    })).reverse(),
    start: path.end,
    end: path.start,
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

/** An axis-aligned segment: the axis it runs along, the line it sits on, and its span. */
interface Run { along: "x" | "y"; line: number; lo: number; hi: number }

function runOf(segment: Segment): Run | undefined {
  const { from: a, to: b, heading: way } = segment;
  if (way === undefined) return undefined;
  return alongX(way)
    ? { along: "x", line: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) }
    : { along: "y", line: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) };
}

function runsOf(segments: readonly Segment[]): Run[] {
  return segments.flatMap((segment) => runOf(segment) ?? []);
}

/** Total length of a set of spans, each stretch covered once. */
function unionLength(spans: readonly Run[]): number {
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
 * in the two wires: a stretch sits at the mid-line of the two runs that make
 * it, so swapping the wires gives the same stretches and the same total.
 */
function sharedRun(a: readonly Run[], b: readonly Run[]): number {
  const shared: Run[] = [];
  for (const p of a) {
    for (const q of b) {
      if (p.along !== q.along || Math.abs(p.line - q.line) > SAME_SPOT) continue;
      const lo = Math.max(p.lo, q.lo);
      const hi = Math.min(p.hi, q.hi);
      if (hi - lo > EPSILON) shared.push({ along: p.along, line: (p.line + q.line) / 2, lo, hi });
    }
  }
  // One stretch can show up under several segment pairs (a wire that doubles
  // back on itself, or folds a fraction of a px either side of the other):
  // group the stretches into lines, each line a chain of mid-lines no more
  // than 1px apart, and count the union of each line's spans.
  shared.sort((x, y) => x.along.localeCompare(y.along) || x.line - y.line || x.lo - y.lo || x.hi - y.hi);
  let total = 0;
  let line: Run[] = [];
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
    const path = normalized(points);
    return {
      edge,
      path,
      runs: runsOf(path.segments),
      bends: turnCount(path.segments, "corner"),
      reversals: turnCount(path.segments, "back"),
      jogs: jogCount(path.segments),
    };
  });

  const overlaps: LayoutNumbers["topOverlapPairs"] = [];
  for (let i = 0; i < shapes.length; i += 1) {
    for (let j = i + 1; j < shapes.length; j += 1) {
      const overlap = sharedRun(shapes[i]!.runs, shapes[j]!.runs);
      if (overlap > EPSILON) overlaps.push({ a: shapes[i]!.edge.id, b: shapes[j]!.edge.id, overlap });
    }
  }

  const ends = shapes.flatMap(({ edge, path }) => [
    { wire: edge.id, objectId: edge.from.objectId, point: path.start },
    { wire: edge.id, objectId: edge.to.objectId, point: path.end },
  ]);
  const crowdedEnds = ends.filter((end) => ends.some((other) =>
    other.wire !== end.wire
    && other.objectId === end.objectId
    && Math.hypot(other.point.x - end.point.x, other.point.y - end.point.y) <= SAME_SPOT)).length;

  // Pins: the ends on each object, grouped into spots where each end is
  // within 1px of another in the group. A pin is crowded when 2 wires share it.
  let crowdedPins = 0;
  const pinOf = ends.map((_, index) => index);
  const root = (index: number): number => (pinOf[index] === index ? index : (pinOf[index] = root(pinOf[index]!)));
  for (let i = 0; i < ends.length; i += 1) {
    for (let j = i + 1; j < ends.length; j += 1) {
      const a = ends[i]!;
      const b = ends[j]!;
      if (a.objectId === b.objectId && Math.hypot(a.point.x - b.point.x, a.point.y - b.point.y) <= SAME_SPOT) {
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
    let fromSegment: number | undefined;
    const wireEnds: LayoutNumbers["topOffGridEnds"] = [];
    for (const end of ["from", "to"] as const) {
      const endpoint = edge[end];
      const object = objectsById.get(endpoint.objectId);
      const other = objectsById.get(edge[end === "from" ? "to" : "from"].objectId);
      const rowEnd = object !== undefined && other !== undefined
        && rowEndResolution(endpoint, object, other, canvasStyle)?.kind === "row";
      const read = laneSegment((end === "from" ? path : reversedPath(path)).segments, rowEnd);
      if (read === undefined) continue;
      const segment = end === "from" ? read : last - read;
      if (end === "from") fromSegment = segment;
      else if (segment === fromSegment) continue;
      const lane = runOf(path.segments[segment]!)?.line;
      if (lane !== undefined && offGrid(lane)) wireEnds.push({ wire: edge.id, end, lane });
    }
    // Lowest lane first, not from end first, so the order and the ranked
    // cut do not depend on which end the wire is drawn from.
    offGridEnds.push(...wireEnds.sort((x, y) => x.lane - y.lane));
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
    crowdedPins,
    offGridEnds: offGridEnds.length,
    topOffGridEnds: offGridEnds.slice(0, TOP_OFF_GRID),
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
