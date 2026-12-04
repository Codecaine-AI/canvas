/**
 * Row ends: a wire end attached to one row of an entity card
 * (`CanvasConnectionEndpoint.rowId`).
 *
 * The router knows sides and pins, not rows. So before a connection is
 * routed, each row end is turned into what the router already draws: a side
 * (`anchor`: the left or right end of the row) and a pin (`position`: the
 * row's wire y on that side, from layoutEntityCard). The resolved end keeps
 * its `rowId`, which tells the router the end is on a row; resolving it again
 * gives the same end.
 *
 * Two or more wire ends on one row and side do not share a pin. Given the
 * document's objects and connections (`RowEndContext`), each end on that row
 * and side gets its own pin inside the row band, 8px apart (closer when many
 * share the row, so all stay inside it). The pins go in the order of the way
 * each wire heads, the one that heads highest on top, so the stubs do not
 * cross: the angle from the row end to the wire's first stored bend off the
 * row, else to its far end. A self-loop's ends keep the row's middle
 * (./self-loop.ts plans those), so other ends on that row keep off it.
 * Stored bends follow their end to its pin: the run of waypoints next to a
 * row end that sit inside that row's band moves to the pin's y, so the wire
 * keeps its corners and still meets its row level, wherever the pin moves.
 *
 * An end with nothing to attach to falls back to the card edge: the object is
 * not an entity, the card is collapsed (the pill has no rows), or no row has
 * that id. The end then routes like a plain end of that object, with no
 * `rowId`. It keeps an explicit left or right side, and the router picks when
 * there is none.
 */
import { connectionBoundsForObject } from "../objects/geometry";
import { isEntity, layoutEntityCard } from "../objects/entity/layout";
import type {
  CanvasConnectionEndpoint,
  InteractiveCanvasConnection,
  InteractiveCanvasObject,
} from "../state/schema";
import { DEFAULT_CANVAS_STYLE, type CanvasStyle } from "../theme/canvas-style";

/** The px between two pins on one row and side, at most. */
const ROW_PIN_PITCH_PX = 8;
/** How far (px) a pin keeps from the top and bottom of its row. */
const ROW_PIN_INSET_PX = 4;

/** The document a row end routes in: what spreads the ends that share its row and side. */
export interface RowEndContext {
  readonly objects: ReadonlyArray<InteractiveCanvasObject>;
  readonly connections: ReadonlyArray<InteractiveCanvasConnection>;
}

/** How a row end resolved: on its row, or back on the card edge and why. */
export type RowEndResolution =
  | { readonly kind: "row"; readonly rowId: string; readonly side: "left" | "right"; readonly y: number }
  | { readonly kind: "card-edge"; readonly reason: "not-an-entity" | "collapsed" | "missing-row" };

/**
 * The side of `object` a row end leaves from when its endpoint names none:
 * the side that faces the other end's center. Level centers leave right.
 */
function facingSide(
  object: InteractiveCanvasObject,
  other: InteractiveCanvasObject,
  canvasStyle: CanvasStyle,
): "left" | "right" {
  const own = connectionBoundsForObject(object, canvasStyle);
  const their = connectionBoundsForObject(other, canvasStyle);
  return their.x + their.width / 2 >= own.x + own.width / 2 ? "right" : "left";
}

/**
 * Where a row end of `object` attaches: its row's wire end on a side, or the
 * card edge. `other` is the object at the connection's other end, which picks
 * the side when the endpoint names none. Null when the endpoint has no `rowId`.
 */
export function rowEndResolution(
  endpoint: CanvasConnectionEndpoint,
  object: InteractiveCanvasObject,
  other: InteractiveCanvasObject,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
): RowEndResolution | null {
  if (endpoint.rowId === undefined) return null;
  if (!isEntity(object)) return { kind: "card-edge", reason: "not-an-entity" };
  if (object.collapsed) return { kind: "card-edge", reason: "collapsed" };
  const row = layoutEntityCard(object).rows.find((candidate) => candidate.id === endpoint.rowId);
  if (!row) return { kind: "card-edge", reason: "missing-row" };
  const side =
    endpoint.anchor === "left" || endpoint.anchor === "right"
      ? endpoint.anchor
      : facingSide(object, other, canvasStyle);
  return { kind: "row", rowId: row.id, side, y: object.geometry.y + row.anchorY };
}

/** Half the height of row `rowId` of entity card `object` (0 when it has no such row). */
function rowHalfHeight(object: InteractiveCanvasObject, rowId: string): number {
  const row = layoutEntityCard(object).rows.find((candidate) => candidate.id === rowId);
  return (row?.rect.height ?? 0) / 2;
}

/** Where a wire's far end sits before any spreading: its row's middle at the card's centre x, else its object's centre. */
function farEndPoint(
  endpoint: CanvasConnectionEndpoint,
  object: InteractiveCanvasObject,
  other: InteractiveCanvasObject,
  canvasStyle: CanvasStyle,
): { readonly x: number; readonly y: number } {
  const bounds = connectionBoundsForObject(object, canvasStyle);
  const resolution = rowEndResolution(endpoint, object, other, canvasStyle);
  return { x: bounds.x + bounds.width / 2, y: resolution?.kind === "row" ? resolution.y : bounds.y + bounds.height / 2 };
}

/**
 * Where a wire heads from its row end: its first stored bend off the row's
 * band, counted from that end, else its far end.
 */
function headingPoint(
  wire: InteractiveCanvasConnection,
  atStart: boolean,
  rowY: number,
  halfBand: number,
  far: { readonly x: number; readonly y: number },
): { readonly x: number; readonly y: number } {
  const waypoints = wire.waypoints ?? [];
  for (let step = 0; step < waypoints.length; step += 1) {
    const [x, y] = waypoints[atStart ? step : waypoints.length - 1 - step]!;
    if (Math.abs(y - rowY) >= halfBand) return { x, y };
  }
  return far;
}

/**
 * The px `connection`'s end on `object` sits from its row's middle: 0 when it is the
 * only end on that row and side. See the module doc for the order.
 */
function rowPinOffset(
  connection: InteractiveCanvasConnection,
  object: InteractiveCanvasObject,
  resolution: Extract<RowEndResolution, { kind: "row" }>,
  context: RowEndContext,
  canvasStyle: CanvasStyle,
): number {
  const byId = new Map(context.objects.map((candidate) => [candidate.id, candidate]));
  // A copy of a stored wire (a preview, a patched draft) takes its place.
  const wires = context.connections.map((candidate) => (candidate.id === connection.id ? connection : candidate));
  if (!wires.includes(connection)) wires.push(connection);

  let loopOnRow = false;
  const bounds = connectionBoundsForObject(object, canvasStyle);
  const sideX = resolution.side === "left" ? bounds.x : bounds.x + bounds.width;
  const outward = resolution.side === "left" ? -1 : 1;
  const halfBand = rowHalfHeight(object, resolution.rowId);
  const sharing: { readonly id: string; readonly angle: number }[] = [];
  for (const wire of wires) {
    const key = (["from", "to"] as const).find((candidate) =>
      wire[candidate].objectId === object.id && wire[candidate].rowId === resolution.rowId);
    if (key === undefined) continue;
    if (wire.from.objectId === wire.to.objectId) {
      loopOnRow = true;
      continue;
    }
    const farKey = key === "from" ? "to" : "from";
    const far = byId.get(wire[farKey].objectId);
    if (!far) continue;
    const own = rowEndResolution(wire[key], object, far, canvasStyle);
    if (own?.kind !== "row" || own.side !== resolution.side) continue;
    const heading = headingPoint(wire, key === "from", resolution.y, halfBand, farEndPoint(wire[farKey], far, object, canvasStyle));
    // Up is the most negative angle, out along the row is 0, down the most positive.
    sharing.push({ id: wire.id, angle: Math.atan2(heading.y - resolution.y, (heading.x - sideX) * outward) });
  }
  const self = connection.from.objectId === connection.to.objectId;
  if (self || (sharing.length < 2 && !loopOnRow)) return 0;

  sharing.sort((a, b) => a.angle - b.angle || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const index = sharing.findIndex((entry) => entry.id === connection.id);
  if (index < 0) return 0;

  // A loop keeps the middle slot: lay out an odd number of slots and skip it.
  let slots = sharing.length + (loopOnRow ? 1 : 0);
  if (loopOnRow && slots % 2 === 0) slots += 1;
  const band = Math.max(0, 2 * rowHalfHeight(object, resolution.rowId) - 2 * ROW_PIN_INSET_PX);
  const pitch = slots > 1 ? Math.min(ROW_PIN_PITCH_PX, band / (slots - 1)) : 0;
  const offsets = Array.from({ length: slots }, (_, slot) => (slot - (slots - 1) / 2) * pitch)
    .filter((offset, slot) => !(loopOnRow && slot === (slots - 1) / 2));
  return offsets[index] ?? 0;
}

/** Where a row end's pin sits, and the band of its row (y from the middle up to `halfBand` px either way). */
interface RowPin {
  readonly rowY: number;
  readonly halfBand: number;
  readonly pinY: number;
}

/**
 * `waypoints` with the run next to one end that sits inside its row's band
 * moved to that end's pin. `atStart` names the end. Unchanged (the same
 * array) when no waypoint moves.
 */
function waypointsToPin(
  waypoints: Array<[number, number]>,
  atStart: boolean,
  pin: RowPin,
): Array<[number, number]> {
  let moved = waypoints;
  for (let step = 0; step < waypoints.length; step += 1) {
    const index = atStart ? step : waypoints.length - 1 - step;
    const [x, y] = waypoints[index]!;
    if (Math.abs(y - pin.rowY) >= pin.halfBand) break;
    if (y === pin.pinY) continue;
    if (moved === waypoints) moved = waypoints.map(([px, py]) => [px, py] as [number, number]);
    moved[index] = [x, pin.pinY];
  }
  return moved;
}

/** One end with its row turned into a side and a pin (null for an end on no row), or left on the card edge. */
function resolvedEnd(
  connection: InteractiveCanvasConnection,
  end: "from" | "to",
  object: InteractiveCanvasObject,
  other: InteractiveCanvasObject,
  canvasStyle: CanvasStyle,
  context: RowEndContext | undefined,
): { readonly endpoint: CanvasConnectionEndpoint; readonly pin: RowPin | null } {
  const endpoint = connection[end];
  const resolution = rowEndResolution(endpoint, object, other, canvasStyle);
  if (resolution === null) return { endpoint, pin: null };
  if (resolution.kind === "card-edge") {
    const { rowId: _rowId, ...plain } = endpoint;
    return { endpoint: plain, pin: null };
  }
  const bounds = connectionBoundsForObject(object, canvasStyle);
  const y = resolution.y + (context ? rowPinOffset(connection, object, resolution, context, canvasStyle) : 0);
  return {
    endpoint: {
      ...endpoint,
      anchor: resolution.side,
      position: [resolution.side === "left" ? 0 : 1, bounds.height > 0 ? (y - bounds.y) / bounds.height : 0.5],
    },
    pin: { rowY: resolution.y, halfBand: rowHalfHeight(object, resolution.rowId), pinY: y },
  };
}

/**
 * `connection` as the router draws it: each row end a side and a pin on its
 * row, or a plain end on the card edge (see the module doc). A connection
 * with no row end is returned as it is. With `context`, ends that share a
 * row and side get their own pins; without it each sits at the row's middle.
 */
export function withResolvedRowEnds(
  connection: InteractiveCanvasConnection,
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
  context?: RowEndContext,
): InteractiveCanvasConnection {
  if (connection.from.rowId === undefined && connection.to.rowId === undefined) return connection;
  const from = resolvedEnd(connection, "from", fromObject, toObject, canvasStyle, context);
  const to = resolvedEnd(connection, "to", toObject, fromObject, canvasStyle, context);
  let waypoints = connection.waypoints;
  if (waypoints && from.pin) waypoints = waypointsToPin(waypoints, true, from.pin);
  if (waypoints && to.pin) waypoints = waypointsToPin(waypoints, false, to.pin);
  return {
    ...connection,
    from: from.endpoint,
    to: to.endpoint,
    ...(waypoints !== connection.waypoints ? { waypoints } : {}),
  };
}
