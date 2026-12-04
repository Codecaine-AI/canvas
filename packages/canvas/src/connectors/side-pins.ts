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
 *   nearest its far end's line (counted up to 20px) wins, then the one nearest the
 *   side's middle, then the one nearer where the wires head. A side too short for its ends
 *   on the grid spreads them evenly over its usable span instead.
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
 *
 * `spareSideSpot` gives a wire that detours onto a side it was not placed on
 * a grid point there clear of the pins already placed.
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
  const along = (point: { readonly x: number; readonly y: number }) => (line.alongY ? point.y : point.x);
  const across = (point: { readonly x: number; readonly y: number }) => (line.alongY ? point.x : point.y);
  const ordered = ends
    .map((end) => {
      const rise = along(end.heading) - line.middle;
      return {
        key: end.key,
        straightTo: end.straightTo,
        heads: Math.abs(rise) < LEVEL_BAND_PX ? 0 : rise < 0 ? -1 : 1,
        // How far out from the side the wire turns.
        reach: (across(end.heading) - line.fixed) * line.outward,
        rise,
      };
    })
    .sort((a, b) =>
      a.heads - b.heads
      // Heading low, the nearest turn goes lowest; heading high, highest.
      || (a.heads === -1 ? a.reach - b.reach : a.heads === 1 ? b.reach - a.reach : a.rise - b.rise)
      || a.rise - b.rise
      || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const count = ordered.length;
  const grid = gridPoints(line);
  let spots: number[];
  if (count === 0) return new Map();
  if (count === 1) {
    spots = [line.middle];
  } else if (grid.length >= count) {
    // The run of `count` grid points that puts each pin nearest its far
    // end's line, then whose centre sits nearest the middle.
    // A far line more than a grid step away scores the same for every run,
    // so it does not pull the run.
    const miss = (start: number) =>
      ordered.reduce((sum, end, index) =>
        sum + (end.straightTo !== undefined ? Math.min(AGENT_GRID, Math.abs(grid[start + index]! - end.straightTo)) : 0), 0);
    const offMiddle = (start: number) => Math.abs((grid[start]! + grid[start + count - 1]!) / 2 - line.middle);
    // A tie goes to the run nearer where the wires head, along the side.
    const meanRise = ordered.reduce((sum, end) => sum + end.rise, 0) / count;
    const offHeading = (start: number) => Math.abs((grid[start]! + grid[start + count - 1]!) / 2 - (line.middle + meanRise));
    let best = 0;
    for (let start = 1; start + count <= grid.length; start += 1) {
      const missDiff = miss(start) - miss(best);
      const middleDiff = offMiddle(start) - offMiddle(best);
      const better = missDiff < -1e-9
        || (Math.abs(missDiff) <= 1e-9 && middleDiff < -1e-9)
        || (Math.abs(missDiff) <= 1e-9 && Math.abs(middleDiff) <= 1e-9 && offHeading(start) < offHeading(best) - 1e-9);
      if (better) best = start;
    }
    spots = grid.slice(best, best + count);
  } else if (count === 1) {
    spots = [Math.min(line.max, Math.max(line.min, line.middle))];
  } else {
    spots = Array.from({ length: count }, (_, index) => line.min + ((line.max - line.min) * (index + 1)) / (count + 1));
  }

  // A pin whose far end lines up with it, 10px away or less, moves onto that
  // line, while it stays 8px or more from its neighbours: its wire stays straight.
  if (count > 1) {
    ordered.forEach((end, index) => {
      const target = end.straightTo;
      if (target === undefined || Math.abs(target - spots[index]!) > STRAIGHT_SNAP_PX) return;
      if (target < line.min || target > line.max) return;
      const lower = spots[index - 1];
      const upper = spots[index + 1];
      if (lower !== undefined && target - lower < PIN_GAP_PX) return;
      if (upper !== undefined && upper - target < PIN_GAP_PX) return;
      spots[index] = target;
    });
  }

  const pins = new Map<string, SidePin>();
  ordered.forEach((end, index) => {
    const at = spots[index]!;
    pins.set(end.key, {
      at,
      low: index === 0 ? at - line.min : 0,
      high: index === count - 1 ? line.max - at : 0,
    });
  });
  return pins;
}

/**
 * A grid point on `line` clear of every pin in `taken`, nearest to `toward`,
 * for a wire end that detours onto a side it was not placed on. Null when
 * the side has no such point.
 */
export function spareSideSpot(line: SideLine, taken: ReadonlyArray<number>, toward: number): number | null {
  const free = gridPoints(line).filter((at) => taken.every((other) => Math.abs(at - other) >= SPARE_CLEARANCE_PX));
  if (free.length === 0) return null;
  return free.reduce((best, at) => (Math.abs(at - toward) < Math.abs(best - toward) ? at : best));
}
