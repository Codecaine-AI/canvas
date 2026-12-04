/**
 * Self-loops: a wire whose two ends are on one object. A state machine draws
 * one for a state that stays in place, and a data model draws one for a
 * recursive key (`parent_id -> id` on one entity card).
 *
 * The A* router joins two boxes and cannot draw one, so `routeSelfLoop`
 * (./routing.ts) draws each from this module's plan:
 * - a face loop leaves one face of the box and comes back to the same face,
 *   a U whose outer run is parallel to the face;
 * - a row loop leaves one row of an entity card and enters another row on
 *   the same side, a C whose outer run is parallel to that side.
 *
 * Every self-loop of one object is planned together, so two loops share no
 * run. Face loops are planned in document order, then row loops from the
 * shortest row span to the longest, so a loop between near rows sits inside
 * one between far rows. Each loop takes the cheapest face it may sit on: a
 * free face first, then a face that already holds a loop (the new loop nests
 * outside the earlier one, deeper and wider), then a face where its legs
 * would straddle another wire's end, and last a face another box blocks. A row loop also keeps off a side where
 * an earlier loop uses one of its rows, while the other side is as cheap. A
 * loop is sized for its own label chip: the chip fits on the outer run, clear
 * of the box and of the arrowhead or cardinality mark at each end.
 *
 * Pure and Node-safe: no routing import, no DOM.
 */
import { AGENT_GRID, type CanvasBounds, type CanvasPoint } from "../state/geometry";
import type { Anchor, InteractiveCanvasConnection } from "../state/schema/connections";

/** Loop metrics, in world px. */
export const SELF_LOOP = {
  /**
   * How far the first loop's outer run sits from its face: the end gap, an
   * arrowhead, and a straight run before the corner.
   */
  depthPx: 40,
  /** Half the distance between the two legs of the first face loop. */
  halfSpanPx: 24,
  /** The air between two loops nested on one face. */
  laneGapPx: 12,
  /** The air a label chip keeps from its loop's legs. */
  labelPadPx: 8,
  /**
   * The room a label chip leaves between itself and the box: the end gap and
   * the arrowhead or cardinality mark at each end of the loop.
   */
  labelClearPx: 32,
  /** How close a leg may come to a corner of its face. */
  faceInsetPx: 8,
  /** Half the distance between the ends of a loop that leaves and enters one row. */
  sameRowSplitPx: 6,
} as const;

/** The faces a loop tries when its ends name none, most wanted first. */
export const SELF_LOOP_FACES: readonly Anchor[] = ["top", "bottom", "right", "left"];

/** The sides a row loop tries when its ends name none, most wanted first. */
export const SELF_LOOP_ROW_SIDES: readonly Anchor[] = ["right", "left"];

/** Whether both ends of `connection` are on one object. */
export function isSelfLoop(connection: Pick<InteractiveCanvasConnection, "from" | "to">): boolean {
  return connection.from.objectId === connection.to.objectId;
}

/** One self-loop to plan. */
export interface SelfLoopRequest {
  readonly id: string;
  /** The faces the loop may sit on, most wanted first. A row loop names only "left" and "right". */
  readonly faces: readonly Anchor[];
  /** A row loop's two ends, as world y on the card's side. Null for a face loop. */
  readonly rows: { readonly fromY: number; readonly toY: number } | null;
  /** The label chip's size, or null when the loop has no label. */
  readonly chip: { readonly width: number; readonly height: number } | null;
}

/** What else is on one face of the object. */
export interface SelfLoopFace {
  /** Another box, or the object's own caption, is where a loop would sit. */
  readonly blocked: boolean;
  /**
   * Where other wires leave or enter this face, along it: world x on the top
   * and bottom faces, world y on the left and right. A loop whose legs would
   * straddle one of them finds the face busy.
   */
  readonly wireEnds: readonly number[];
  /** The other boxes near the object: a row loop moves out to a grid lane only through clear space. */
  readonly boxes?: readonly CanvasBounds[];
}

/** Where one loop sits. */
export interface SelfLoopPlacement {
  readonly face: Anchor;
  /** How far the outer run sits from the face. */
  readonly depth: number;
  /** Half the distance between the legs of a face loop. 0 for a row loop. */
  readonly half: number;
  /** Vertical offset applied to a row loop's start/end stub when sharing a row with an earlier loop on this face. */
  readonly fromRowOffset?: number;
  readonly toRowOffset?: number;
}

/** The outermost loop a face holds so far. */
interface Lane {
  count: number;
  /** How far the loops and their chips reach from the face. */
  extent: number;
  /** Half the leg distance of the outermost face loop. */
  half: number;
  /** The row ends the loops on this side attach to, paired with their loop's other end y. */
  rowEnds: Array<{ y: number; otherY: number }>;
}

const BUSY_COST = 2;
/** A side where an earlier loop attaches to one of this loop's rows: their stubs would share a run. */
const SHARED_ROW_COST = 1.5;
const BLOCKED_COST = 8;
/** A face too short for one more nested loop: its legs would share the earlier loop's. */
const CROWDED_COST = 32;

function isHorizontalFace(face: Anchor): boolean {
  return face === "top" || face === "bottom";
}

function sharedRowOffset(y: number, otherY: number, usedEnds: readonly { y: number; otherY: number }[]): number {
  const matches = usedEnds.filter((used) => Math.abs(used.y - y) < 1);
  if (matches.length === 0) return 0;
  // Compare which side of `y` our span lies on vs earlier loops sharing `y`:
  // - If an earlier loop came from the opposite side of `y`, stay on our own side (`toward`) so we never cross its bar.
  // - Otherwise (nested on the same side), step outward (`away`) so the outer loop wraps cleanly around the inner loop.
  const myDir = otherY < y ? -1 : otherY > y ? 1 : 0;
  const hasOpposite = myDir !== 0 && matches.some((m) => (m.otherY < y ? -1 : m.otherY > y ? 1 : 0) === -myDir);
  if (hasOpposite) {
    const sameSideHits = matches.filter((m) => (m.otherY < y ? -1 : m.otherY > y ? 1 : 0) === myDir).length;
    return myDir * (sameSideHits + 1) * SELF_LOOP.sameRowSplitPx;
  }
  const outward = myDir !== 0 ? -myDir : matches.length % 2 === 1 ? 1 : -1;
  return outward * matches.length * SELF_LOOP.sameRowSplitPx;
}

function placementOn(
  face: Anchor,
  request: SelfLoopRequest,
  bounds: CanvasBounds,
  lane: Lane,
  boxes?: readonly CanvasBounds[],
): { placement: SelfLoopPlacement; extent: number; crowded: boolean; span: readonly [number, number] } {
  const horizontal = isHorizontalFace(face);
  const chip = request.chip;
  // The chip's half size across the outer run, and along it.
  const across = chip ? (horizontal ? chip.height : chip.width) / 2 : 0;
  const along = chip ? (horizontal ? chip.width : chip.height) / 2 + SELF_LOOP.labelPadPx : 0;
  const clearance = lane.count > 0 ? SELF_LOOP.laneGapPx : chip ? SELF_LOOP.labelClearPx : 0;
  let depth = Math.max(SELF_LOOP.depthPx, lane.extent + clearance + across);
  if (request.rows) {
    // A row loop's outer run sits on a grid lane: its depth grows to the next
    // grid line out from the card's side, unless the loop's lines would then
    // run through a box they miss at the plain depth.
    const edge = face === "right" ? bounds.x + bounds.width : bounds.x;
    const lanePosition = face === "right"
      ? Math.ceil((edge + depth) / AGENT_GRID) * AGENT_GRID
      : Math.floor((edge - depth) / AGENT_GRID) * AGENT_GRID;
    const plain = face === "right" ? edge + depth : edge - depth;
    const ys = [request.rows.fromY, request.rows.toY];
    if (!rowLoopHits(boxes ?? [], edge, lanePosition, ys) || rowLoopHits(boxes ?? [], edge, plain, ys)) {
      depth = Math.abs(lanePosition - edge);
    }
    const fromRowOffset = sharedRowOffset(request.rows.fromY, request.rows.toY, lane.rowEnds);
    const toRowOffset = sharedRowOffset(request.rows.toY, request.rows.fromY, lane.rowEnds);
    const span = [Math.min(request.rows.fromY, request.rows.toY), Math.max(request.rows.fromY, request.rows.toY)] as const;
    return {
      placement: { face, depth, half: 0, fromRowOffset, toRowOffset },
      extent: depth + across,
      crowded: false,
      span,
    };
  }
  const faceLength = horizontal ? bounds.width : bounds.height;
  const longest = Math.max(faceLength / 2 - SELF_LOOP.faceInsetPx, Math.min(faceLength / 2, SELF_LOOP.faceInsetPx));
  const outside = lane.count > 0 ? lane.half + SELF_LOOP.laneGapPx : 0;
  const half = Math.min(Math.max(SELF_LOOP.halfSpanPx, along, outside), longest);
  const middle = horizontal ? bounds.x + bounds.width / 2 : bounds.y + bounds.height / 2;
  return {
    placement: { face, depth, half },
    extent: depth + across,
    crowded: half < outside,
    span: [middle - half, middle + half],
  };
}

/** How close (px) a row loop's lines may pass a box. */
const ROW_LOOP_BOX_CLEARANCE_PX = 2;

/**
 * Whether a row loop whose legs leave `edge` at the row y's `ys` and whose
 * outer run sits at x=`lane` runs through one of `boxes`.
 */
export function rowLoopHits(boxes: readonly CanvasBounds[], edge: number, lane: number, ys: readonly number[]): boolean {
  const [left, right] = [Math.min(edge, lane), Math.max(edge, lane)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const near = (box: CanvasBounds, x0: number, x1: number, y0: number, y1: number) =>
    box.x - ROW_LOOP_BOX_CLEARANCE_PX < x1 && box.x + box.width + ROW_LOOP_BOX_CLEARANCE_PX > x0
    && box.y - ROW_LOOP_BOX_CLEARANCE_PX < y1 && box.y + box.height + ROW_LOOP_BOX_CLEARANCE_PX > y0;
  return boxes.some((box) =>
    ys.some((y) => near(box, left, right, y, y)) || near(box, lane, lane, top, bottom));
}

/** How far apart a row loop's two ends are. -1 for a face loop, so face loops plan first. */
function rowSpan(request: SelfLoopRequest): number {
  return request.rows ? Math.abs(request.rows.fromY - request.rows.toY) : -1;
}

/**
 * Where each of one object's self-loops sits, by connection id. `requests`
 * are in document order. An earlier face loop keeps its place when a later
 * loop is added. Row loops nest by row span, the shortest innermost.
 */
export function planSelfLoops(
  bounds: CanvasBounds,
  requests: readonly SelfLoopRequest[],
  faces: Readonly<Record<Anchor, SelfLoopFace>>,
): ReadonlyMap<string, SelfLoopPlacement> {
  const lane = (): Lane => ({ count: 0, extent: 0, half: 0, rowEnds: [] });
  const lanes: Record<Anchor, Lane> = { top: lane(), right: lane(), bottom: lane(), left: lane() };
  const placements = new Map<string, SelfLoopPlacement>();
  // A stable sort: loops of one span keep document order.
  const ordered = [...requests].sort((a, b) => rowSpan(a) - rowSpan(b));
  for (const request of ordered) {
    const rowEnds = request.rows
      ? [
          { y: request.rows.fromY, otherY: request.rows.toY },
          { y: request.rows.toY, otherY: request.rows.fromY },
        ]
      : [];
    let best: { placement: SelfLoopPlacement; extent: number; cost: number } | null = null;
    for (const face of request.faces.length > 0 ? request.faces : SELF_LOOP_FACES) {
      const candidate = placementOn(face, request, bounds, lanes[face], faces[face].boxes);
      const sharesRow = rowEnds.some(({ y }) => lanes[face].rowEnds.some((used) => Math.abs(used.y - y) < 1));
      // Another wire's end between the loop's legs: the loop would run across that wire.
      const [low, high] = candidate.span;
      const busy = faces[face].wireEnds.some(
        (end) => end >= low - SELF_LOOP.laneGapPx && end <= high + SELF_LOOP.laneGapPx,
      );
      const cost =
        lanes[face].count +
        (sharesRow ? SHARED_ROW_COST : 0) +
        (busy ? BUSY_COST : 0) +
        (faces[face].blocked ? BLOCKED_COST : 0) +
        (candidate.crowded ? CROWDED_COST : 0);
      // A tie keeps the more wanted face.
      if (!best || cost < best.cost) best = { placement: candidate.placement, extent: candidate.extent, cost };
    }
    if (!best) continue;
    const taken = lanes[best.placement.face];
    taken.count += 1;
    taken.extent = Math.max(taken.extent, best.extent);
    taken.half = Math.max(taken.half, best.placement.half);
    taken.rowEnds.push(...rowEnds);
    placements.set(request.id, best.placement);
  }
  return placements;
}

/**
 * The space the first loop on `face` needs: what `SelfLoopFace.blocked` is
 * judged on.
 */
export function selfLoopFootprint(bounds: CanvasBounds, face: Anchor): CanvasBounds {
  const depth = SELF_LOOP.depthPx + SELF_LOOP.laneGapPx;
  const half = SELF_LOOP.halfSpanPx + SELF_LOOP.laneGapPx;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  if (face === "top") return { x: cx - half, y: bounds.y - depth, width: half * 2, height: depth };
  if (face === "bottom") return { x: cx - half, y: bounds.y + bounds.height, width: half * 2, height: depth };
  if (face === "right") return { x: bounds.x + bounds.width, y: cy - half, width: depth, height: half * 2 };
  return { x: bounds.x - depth, y: cy - half, width: depth, height: half * 2 };
}

/**
 * The loop's four corners, start to end: out from the face, along the outer
 * run, and back. A face loop runs clockwise around the box. The first and
 * last points are on the bounds' edge; `routeSelfLoop` lands them on the
 * object's outline.
 */
export function selfLoopPoints(
  bounds: CanvasBounds,
  request: SelfLoopRequest,
  placement: SelfLoopPlacement,
): [CanvasPoint, CanvasPoint, CanvasPoint, CanvasPoint] {
  const { face, depth, half } = placement;
  const left = bounds.x;
  const right = bounds.x + bounds.width;
  const top = bounds.y;
  const bottom = bounds.y + bounds.height;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;

  if (request.rows && !isHorizontalFace(face)) {
    let fromY = request.rows.fromY + (placement.fromRowOffset ?? 0);
    let toY = request.rows.toY + (placement.toRowOffset ?? 0);
    if (Math.abs(fromY - toY) < SELF_LOOP.sameRowSplitPx * 2) {
      // One row to itself: the ends split around the row's wire y.
      const middle = (fromY + toY) / 2;
      fromY = middle - SELF_LOOP.sameRowSplitPx;
      toY = middle + SELF_LOOP.sameRowSplitPx;
    }
    const edge = face === "right" ? right : left;
    const out = face === "right" ? right + depth : left - depth;
    return [{ x: edge, y: fromY }, { x: out, y: fromY }, { x: out, y: toY }, { x: edge, y: toY }];
  }
  if (face === "top") {
    return [{ x: cx - half, y: top }, { x: cx - half, y: top - depth }, { x: cx + half, y: top - depth }, { x: cx + half, y: top }];
  }
  if (face === "bottom") {
    return [{ x: cx + half, y: bottom }, { x: cx + half, y: bottom + depth }, { x: cx - half, y: bottom + depth }, { x: cx - half, y: bottom }];
  }
  if (face === "right") {
    return [{ x: right, y: cy - half }, { x: right + depth, y: cy - half }, { x: right + depth, y: cy + half }, { x: right, y: cy + half }];
  }
  return [{ x: left, y: cy + half }, { x: left - depth, y: cy + half }, { x: left - depth, y: cy - half }, { x: left, y: cy - half }];
}
