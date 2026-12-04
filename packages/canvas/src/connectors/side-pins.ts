/**
 * Side pins: where the wire ends on one side of a box sit, so two wires never
 * share one point and each end sits on the 20px agent grid.
 *
 * A box end with no stored `position` used to sit at its side's middle, so
 * every wire that left a side left from one point, and a side whose middle is
 * off the grid put every wire on an off-grid lane. Here the ends that leave
 * one side of one box share it out (`placeSidePins`):
 *
 * - The pins sit on grid points (multiples of AGENT_GRID), 20px apart. Of
 *   the runs of grid points the side allows, the one that puts each pin
 *   nearest its far end's line (counted up to 30px) wins, then the one nearest the
 *   side's middle, then the one nearer where the wires head. A side too short for its ends
 *   on the grid spreads them evenly over its usable span instead, 8px or more
 *   apart; with less room and no stored line on the side, they keep one
 *   trunk at the middle.
 * - The pins go in the order that keeps the stubs from crossing. Along the
 *   side, a wire heads toward its low end, level, or toward its high end, by
 *   where it heads (its first stored bend, else its far end). Wires that head
 *   low take the low pins, the one that turns nearest the box outermost; level
 *   wires take the middle; wires that head high take the high pins, the one
 *   that turns nearest the box outermost.
 * - A straight wire may slide a pin along the side only away from the other
 *   pins: the lowest pin toward the low end, the highest toward the high end.
 *   A lone end may slide over the whole usable span.
 * - A lone end keeps the side's middle, where the side's anchor dot sits, so
 *   a quick-connect preview and the wire it makes start at the dot.
 * - On a side with more ends, a pin whose far end's line is 10px away or less
 *   moves onto that line, while it stays 8px or more from its neighbours, so
 *   its wire stays straight.
 * - On a side with more ends, an end whose stored bends run along a line on
 *   the side keeps that line, so the stored route keeps its shape; of two such lines closer than 8px,
 *   a saved end position's wins, else the first end's (by key). Ends that
 *   keep one line and store one first corner are one shared trunk (a
 *   drop-and-bus fan): they keep that one pin. The other ends take pins at least 8px
 *   from those lines, and slide no farther along the side.
 *
 * `spareSideSpots` lists, for a wire that detours onto a side it was not
 * placed on, the grid points there clear of the pins already placed, then
 * spots off the grid, as many as it is asked for, so more detours than grid
 * points still differ.
 *
 * The module is pure: the router (./routing.ts) says which side each end
 * leaves and where each side's usable span lies.
 */
import { AGENT_GRID } from "../state/geometry";

/** One side of one box as the pins see it: a line and the part of it a wire end may use. */
export interface SideLine {
  /** The side's x (left or right side) or y (top or bottom side). */
  readonly fixed: number;
  /** The usable span along the side, low to high, with the corners left out. */
  readonly min: number;
  readonly max: number;
  /** The side's middle along it. */
  readonly middle: number;
  /** True for a left or right side: the pins spread along y. */
  readonly alongY: boolean;
  /** +1 when the side faces toward higher x or y (right, bottom), else -1. */
  readonly outward: 1 | -1;
}

/** One wire end leaving a side, and the point it heads for. */
export interface SideEnd {
  readonly key: string;
  readonly heading: { readonly x: number; readonly y: number };
  /**
   * Where the far end sits along the side, for a wire with no stored bends:
   * a pin within 10px of it moves onto it, so the wire stays straight (see
   * the module doc).
   */
  readonly straightTo?: number;
  /**
   * The line the wire's stored bends run along at this end, when it lies on
   * the side: the end keeps it, so the stored route keeps its shape.
   */
  readonly fixedAt?: number;
  /** `fixedAt` is a saved end position, which never moves: it wins over stored bends' lines. */
  readonly saved?: boolean;
  /**
   * The wire's first stored corner from this end (`storedTrunk`). Ends that
   * keep one stored line and store one first corner draw one shared trunk:
   * they keep one pin.
   */
  readonly trunk?: string | undefined;
  /** The box the wire's other end sits on: a trunk's wires go to different boxes. */
  readonly far?: string | undefined;
}

/**
 * The first stored corner of a wire from one end, as a key: wires that leave
 * one box side, store the same first corner and go to different boxes draw
 * one shared trunk (a drop-and-bus fan). Undefined for a wire with no stored bends.
 */
export function storedTrunk(waypoints: ReadonlyArray<readonly [number, number]> | undefined, end: "from" | "to"): string | undefined {
  const corner = end === "from" ? waypoints?.[0] : waypoints?.[waypoints.length - 1];
  return corner ? `${corner[0]},${corner[1]}` : undefined;
}

/** A placed pin: where it sits along the side, and how far a straight wire may slide it toward the low and high ends. */
export interface SidePin {
  readonly at: number;
  readonly low: number;
  readonly high: number;
}

/** A wire heads level when its heading is this close (px) to the side's middle, along the side. */
const LEVEL_BAND_PX = AGENT_GRID / 2;
/** A pin moves onto its far end's line when that line is this close (px): half the grid. */
const STRAIGHT_SNAP_PX = AGENT_GRID / 2;
/** How far (px) a pin's miss of its far end's line counts when the runs of grid points are scored. */
const MISS_CAP_PX = AGENT_GRID * 1.5;
/** Two pins on one side stay this far (px) apart or more. */
const PIN_GAP_PX = 8;
/** A spare spot sits this far (px) or more from every placed pin. */
const SPARE_CLEARANCE_PX = AGENT_GRID / 2;

/** The grid points inside the side's usable span, low to high. */
function gridPoints(line: SideLine): number[] {
  const points: number[] = [];
  for (let at = Math.ceil(line.min / AGENT_GRID) * AGENT_GRID; at <= line.max + 1e-9; at += AGENT_GRID) points.push(at);
  return points;
}

/** The pins for `ends` on `line`, by end key (see the module doc). */
export function placeSidePins(line: SideLine, ends: ReadonlyArray<SideEnd>): Map<string, SidePin> {
  // Ends with stored bends keep their bends' line; the others take pins clear of it.
  // Two stored lines closer than a pin gap: a saved position keeps its line,
  // else the first end (by key).
  // A lone end keeps the side's middle as before: no other pin is in its way.
  const fixed: SideEnd[] = [];
  for (const end of ends.length < 2 ? [] : [...ends].sort((a, b) => Number(b.saved === true) - Number(a.saved === true) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    const at = end.fixedAt;
    if (at === undefined || at < line.min - 1e-9 || at > line.max + 1e-9) continue;
    const near = fixed.filter((other) => Math.abs(other.fixedAt! - at) < PIN_GAP_PX);
    // One shared trunk keeps its one line for all its ends.
    const trunk = end.trunk !== undefined && near.length > 0
      && near.every((other) => other.trunk === end.trunk && other.fixedAt === at && other.far !== end.far);
    if (near.length > 0 && !trunk) continue;
    fixed.push(end);
  }
  const free = ends.filter((end) => !fixed.includes(end));
  const held = [...new Set(fixed.map((end) => end.fixedAt!))];
  const pins = placeFreePins(line, free, held, fixed);
  for (const end of fixed) pins.set(end.key, { at: end.fixedAt!, low: 0, high: 0 });
  return pins;
}

/** The pins for the ends with no stored line, clear of the lines `held` by stored bends (see the module doc). */
function placeFreePins(
  line: SideLine,
  ends: ReadonlyArray<SideEnd>,
  held: ReadonlyArray<number>,
  fixedEnds: ReadonlyArray<SideEnd>,
): Map<string, SidePin> {
  const clearOfHeld = (at: number) => held.every((other) => Math.abs(at - other) >= PIN_GAP_PX);
  const along = (point: { readonly x: number; readonly y: number }) => (line.alongY ? point.y : point.x);
  const across = (point: { readonly x: number; readonly y: number }) => (line.alongY ? point.x : point.y);
  const describe = (end: SideEnd) => {
    const rise = along(end.heading) - line.middle;
    return {
      key: end.key,
      straightTo: end.straightTo,
      fixedAt: end.fixedAt,
      heads: Math.abs(rise) < LEVEL_BAND_PX ? 0 : rise < 0 ? -1 : 1,
      // How far out from the side the wire turns.
      reach: (across(end.heading) - line.fixed) * line.outward,
      rise,
    };
  };
  type Described = ReturnType<typeof describe>;
  const compare = (a: Described, b: Described) =>
    a.heads - b.heads
    // Heading low, the nearest turn goes lowest; heading high, highest.
    || (a.heads === -1 ? a.reach - b.reach : a.heads === 1 ? b.reach - a.reach : a.rise - b.rise)
    || a.rise - b.rise
    || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const ordered = ends.map(describe).sort(compare);
  // A free pin keeps to its side of each stored line, by the same order, so
  // it does not cross the stored wire's stub.
  const stored = fixedEnds.map(describe);
  const inOrder = (spots: ReadonlyArray<number>, from = 0) =>
    spots.every((at, offset) => stored.every((other) =>
      compare(ordered[from + offset]!, other) < 0 ? at < other.fixedAt! : at > other.fixedAt!));

  const count = ordered.length;
  const grid = gridPoints(line).filter(clearOfHeld);
  let spots: number[];
  if (count === 0) return new Map();
  if (count === 1 && clearOfHeld(line.middle) && inOrder([line.middle])) {
    spots = [line.middle];
  } else if (grid.length >= count) {
    // The run of `count` grid points that puts each pin nearest its far
    // end's line, then whose centre sits nearest the middle.
    // A far line more than a grid step and a half away scores the same for
    // every run, so it does not pull the run.
    const miss = (start: number) =>
      ordered.reduce((sum, end, index) =>
        sum + (end.straightTo !== undefined ? Math.min(MISS_CAP_PX, Math.abs(grid[start + index]! - end.straightTo)) : 0), 0);
    const offMiddle = (start: number) => Math.abs((grid[start]! + grid[start + count - 1]!) / 2 - line.middle);
    // A tie goes to the run nearer where the wires head, along the side.
    const meanRise = ordered.reduce((sum, end) => sum + end.rise, 0) / count;
    const offHeading = (start: number) => Math.abs((grid[start]! + grid[start + count - 1]!) / 2 - (line.middle + meanRise));
    // Only runs that keep every pin to its side of each stored line, when any does.
    const keepOrder = Array.from({ length: grid.length - count + 1 }, (_, start) => start)
      .filter((start) => inOrder(grid.slice(start, start + count)));
    let best = keepOrder[0] ?? 0;
    for (let start = 0; start + count <= grid.length; start += 1) {
      if (keepOrder.length > 0 && !keepOrder.includes(start)) continue;
      const missDiff = miss(start) - miss(best);
      const middleDiff = offMiddle(start) - offMiddle(best);
      const better = missDiff < -1e-9
        || (Math.abs(missDiff) <= 1e-9 && middleDiff < -1e-9)
        || (Math.abs(missDiff) <= 1e-9 && Math.abs(middleDiff) <= 1e-9 && offHeading(start) < offHeading(best) - 1e-9);
      if (better) best = start;
    }
    spots = grid.slice(best, best + count);
  } else if (count === 1) {
    // No grid point is free: the clear spot nearest the middle, every 2px along the side.
    let clear: number[] = [];
    for (let at = line.min; at <= line.max + 1e-9; at += 2) if (clearOfHeld(at)) clear.push(at);
    const ordered1 = clear.filter((at) => inOrder([at]));
    if (ordered1.length > 0) clear = ordered1;
    spots = [clear.length > 0
      ? clear.reduce((best, at) => (Math.abs(at - line.middle) < Math.abs(best - line.middle) ? at : best))
      : Math.min(line.max, Math.max(line.min, line.middle))];
  } else {
    // Too few grid points: spread the ends evenly over the spots, every 2px,
    // that keep clear of the stored lines (all of the span when none is held).
    // A side too crowded for an 8px gap from them takes 4px, then 2px.
    const even = Array.from({ length: count }, (_, index) => line.min + ((line.max - line.min) * (index + 1)) / (count + 1));
    let clear: number[] = [];
    for (const gap of [PIN_GAP_PX, PIN_GAP_PX / 2, 2]) {
      clear = [];
      for (let at = line.min; at <= line.max + 1e-9; at += 2) if (held.every((other) => Math.abs(at - other) >= gap)) clear.push(at);
      if (clear.length >= count) break;
    }
    if (held.length === 0) {
      // No room for an 8px gap: the ends keep one trunk at the middle, as
      // before side pins, not a ribbon of wires a few px apart.
      const span = line.max - line.min;
      if ((line.max - line.min) / (count + 1) >= PIN_GAP_PX) spots = even;
      else if (span >= (count - 1) * PIN_GAP_PX) {
        // 8px apart around the middle, kept inside the span.
        const first = Math.min(line.max - (count - 1) * PIN_GAP_PX, Math.max(line.min, line.middle - ((count - 1) * PIN_GAP_PX) / 2));
        spots = even.map((_, index) => first + index * PIN_GAP_PX);
      } else spots = even.map(() => line.middle);
    } else if (clear.length < count) {
      spots = even;
    } else {
      // Each end takes the clear spot nearest its even target that no other
      // end took, 8px or more from the ones taken when the side has room.
      const taken: number[] = [];
      for (const target of even) {
        const unused = clear.filter((at) => !taken.includes(at));
        const roomy = unused.filter((at) => taken.every((other) => Math.abs(at - other) >= PIN_GAP_PX));
        const pool = roomy.length > 0 ? roomy : unused;
        taken.push(pool.reduce((best, at) => (Math.abs(at - target) < Math.abs(best - target) ? at : best)));
      }
      spots = taken.sort((a, b) => a - b);
    }
  }

  // A pin whose far end lines up with it, 10px away or less, moves onto that
  // line, while it stays 8px or more from its neighbours: its wire stays straight.
  if (count > 1 || held.length > 0) {
    ordered.forEach((end, index) => {
      const target = end.straightTo;
      if (target === undefined || Math.abs(target - spots[index]!) > STRAIGHT_SNAP_PX) return;
      if (target < line.min || target > line.max) return;
      const lower = spots[index - 1];
      const upper = spots[index + 1];
      if (lower !== undefined && target - lower < PIN_GAP_PX) return;
      if (upper !== undefined && upper - target < PIN_GAP_PX) return;
      if (!clearOfHeld(target)) return;
      spots[index] = target;
    });
  }

  const pins = new Map<string, SidePin>();
  ordered.forEach((end, index) => {
    const at = spots[index]!;
    pins.set(end.key, {
      at,
      // A pin slides only where no stored line can be in its way.
      low: index === 0 && held.length === 0 ? at - line.min : 0,
      high: index === count - 1 && held.length === 0 ? line.max - at : 0,
    });
  });
  return pins;
}

/**
 * The grid points on `line` clear of every pin in `taken`, nearest the
 * side's middle first, for wire ends that detour onto a side they were not
 * placed on. The router deals them out, so two detours get different spots.
 */
export function spareSideSpots(line: SideLine, taken: ReadonlyArray<number>, count = 0): number[] {
  const byMiddle = (a: number, b: number) => Math.abs(a - line.middle) - Math.abs(b - line.middle) || a - b;
  const spots = gridPoints(line)
    .filter((at) => taken.every((other) => Math.abs(at - other) >= SPARE_CLEARANCE_PX))
    .sort(byMiddle);
  // Past the grid points, spots off the grid: every 10px clear of the pins and
  // the spots so far, then every 5px and so on while fewer than `count`, so
  // `count` detours each get a spot of their own.
  for (let step = SPARE_CLEARANCE_PX; step >= 1; step /= 2) {
    if (step < SPARE_CLEARANCE_PX && spots.length >= count) break;
    const clear = (at: number) => [...taken, ...spots].every((other) => Math.abs(at - other) >= step - 1e-9);
    const more: number[] = [];
    for (let at = line.min; at <= line.max + 1e-9; at += step) if (clear(at)) more.push(at);
    spots.push(...more.sort(byMiddle));
  }
  return spots;
}
