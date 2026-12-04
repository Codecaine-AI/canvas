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
 * share the row, so all stay inside it, and spread over the whole band when a
 * self-loop sits on the row). The pins go in the order that keeps
 * the stubs from crossing. A wire heads up, level or down, by where it heads:
 * its first stored bend off the row, else its far end. Wires that head up
 * take the top pins, the one that turns nearest the card on top; wires that
 * head level take the middle; wires that head down take the bottom pins, the
 * one that turns nearest the card at the bottom. So no stub runs across
 * another wire's turn. A self-loop's ends keep the row's middle
 * (./self-loop.ts plans those), so other ends on that row keep off it.
 * Stored bends follow their end to its pin: the level run of waypoints next
 * to a row end, when it starts inside that row's band, moves to the pin's y,
 * so the wire keeps its corners and still meets its row level, wherever the
 * pin moves. Each end reads the waypoints as stored, so which end a wire is
 * drawn from does not change what moves. A waypoint both ends' runs claim
 * moves only when both pins sit at one y.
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
import { onBackendChange } from "../theme/text-measure";
import { storedTrunk } from "./side-pins";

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
 * Where `connection`'s end on `object` sits on its row: `offset` px from the
 * row's middle (0 when it is the only end on that row and side; see the
 * module doc for the order); how far a straight wire may slide it up or down
 * inside the row band, away from every other pin on that side, never toward
 * one; and the `spare` spots a detour may move it to when its pin's lane is
 * blocked, each clear of every pin on its side, on either side of the row.
 */
interface RowPinPlace {
  readonly offset: number;
  readonly up: number;
  readonly down: number;
  readonly spare: ReadonlyArray<RowSpot>;
}

/** A spot on a row: a side, and px from the row's middle. */
export interface RowSpot {
  readonly side: "left" | "right";
  readonly offset: number;
}

/** The pins of every wire end on one row and side: offset by wire id, and whether a self-loop sits on the row. */
interface SidePins {
  readonly offsets: ReadonlyMap<string, number>;
  readonly loopOnRow: boolean;
}

/** Spare spots sit this far (px) or more from every other pin on their side. */
const SPARE_CLEARANCE_PX = 4;
/** The px between two spare spots tried along a row. */
const SPARE_STEP_PX = 4;
/** The ends of a loop from a row to itself sit about this far (px) either side of the middle (./self-loop.ts). */
const LOOP_END_SPREAD_PX = 6;

/** The pins on one `side` of row `rowId` of `object`, given the document's wires (see the module doc). */
function sidePins(
  object: InteractiveCanvasObject,
  rowId: string,
  rowY: number,
  side: "left" | "right",
  wires: ReadonlyArray<InteractiveCanvasConnection>,
  byId: ReadonlyMap<string, InteractiveCanvasObject>,
  canvasStyle: CanvasStyle,
): SidePins {
  let loopOnRow = false;
  const bounds = connectionBoundsForObject(object, canvasStyle);
  const sideX = side === "left" ? bounds.x : bounds.x + bounds.width;
  const outward = side === "left" ? -1 : 1;
  const halfBand = rowHalfHeight(object, rowId);
  const sharing: { readonly id: string; readonly heads: -1 | 0 | 1; readonly reach: number; readonly rise: number; readonly trunk: string | undefined; readonly far: string }[] = [];
  for (const wire of wires) {
    const key = (["from", "to"] as const).find((candidate) =>
      wire[candidate].objectId === object.id && wire[candidate].rowId === rowId);
    if (key === undefined) continue;
    if (wire.from.objectId === wire.to.objectId) {
      loopOnRow = true;
      continue;
    }
    const farKey = key === "from" ? "to" : "from";
    const far = byId.get(wire[farKey].objectId);
    if (!far) continue;
    const own = rowEndResolution(wire[key], object, far, canvasStyle);
    if (own?.kind !== "row" || own.side !== side) continue;
    const heading = headingPoint(wire, key === "from", rowY, halfBand, farEndPoint(wire[farKey], far, object, canvasStyle));
    const rise = heading.y - rowY;
    sharing.push({
      id: wire.id,
      heads: Math.abs(rise) < halfBand ? 0 : rise < 0 ? -1 : 1,
      // How far out from the card the wire turns.
      reach: (heading.x - sideX) * outward,
      rise,
      trunk: storedTrunk(wire.waypoints, key),
      far: far.id,
    });
  }
  if (sharing.length < 2 && !loopOnRow) {
    return { offsets: new Map(sharing.map((entry) => [entry.id, 0])), loopOnRow };
  }
  sharing.sort((a, b) =>
    a.heads - b.heads
    // Heading up, the nearest turn goes on top; heading down, at the bottom.
    || (a.heads === -1 ? a.reach - b.reach : a.heads === 1 ? b.reach - a.reach : a.rise - b.rise)
    || a.rise - b.rise
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // Wires to different boxes that store one first corner draw one shared trunk: one slot.
  const slotOf = new Map<string, number>();
  const trunkSlots = new Map<string, { slot: number; fars: Set<string> }>();
  let used = 0;
  for (const entry of sharing) {
    const trunk = entry.trunk !== undefined ? trunkSlots.get(entry.trunk) : undefined;
    if (trunk && !trunk.fars.has(entry.far)) {
      trunk.fars.add(entry.far);
      slotOf.set(entry.id, trunk.slot);
      continue;
    }
    if (entry.trunk !== undefined && !trunk) trunkSlots.set(entry.trunk, { slot: used, fars: new Set([entry.far]) });
    slotOf.set(entry.id, used);
    used += 1;
  }
  // A loop keeps the middle slot: lay out an odd number of slots and skip it.
  let slots = used + (loopOnRow ? 1 : 0);
  if (loopOnRow && slots % 2 === 0) slots += 1;
  const band = 2 * rowPinHalf(object, rowId);
  // A loop draws its own two ends near the middle (./self-loop.ts), so with
  // one on the row the other pins spread over the whole band, clear of it.
  const pitch = slots < 2 ? 0 : loopOnRow ? band / (slots - 1) : Math.min(ROW_PIN_PITCH_PX, band / (slots - 1));
  const offsets = Array.from({ length: slots }, (_, slot) => (slot - (slots - 1) / 2) * pitch)
    .filter((offset, slot) => !(loopOnRow && slot === (slots - 1) / 2));
  return { offsets: new Map(sharing.map((entry) => [entry.id, offsets[slotOf.get(entry.id)!] ?? 0])), loopOnRow };
}

/** How far (px) a pin may sit from its row's middle: the row band less its inset. */
function rowPinHalf(object: InteractiveCanvasObject, rowId: string): number {
  return Math.max(0, rowHalfHeight(object, rowId) - ROW_PIN_INSET_PX);
}

/**
 * The spare spots on `side` for one of the `share` ends on one row and side:
 * every 4px across the row
 * band, clear of every pin on `side` (and of a loop's ends), dealt out in
 * turn so that the end with place `turn` among the `share` ends gets every
 * `share`-th spot. No two ends of one row and side get the same spare spot,
 * so two detours never meet on one. Nearest to `from` first.
 */
function spareSpots(
  side: "left" | "right",
  pins: SidePins,
  turn: number,
  share: number,
  from: number,
  half: number,
): RowSpot[] {
  const taken = [...pins.offsets.values()];
  if (pins.loopOnRow) taken.push(-LOOP_END_SPREAD_PX, 0, LOOP_END_SPREAD_PX);
  const steps = Math.floor(half / SPARE_STEP_PX);
  const free: number[] = [];
  for (let step = -steps; step <= steps; step += 1) {
    const offset = step * SPARE_STEP_PX;
    if (taken.every((other) => Math.abs(offset - other) >= SPARE_CLEARANCE_PX)) free.push(offset);
  }
  return free
    .filter((_, index) => index % share === turn)
    .sort((a, b) => Math.abs(a - from) - Math.abs(b - from) || a - b)
    .map((offset) => ({ side, offset }));
}

/**
 * The pins of every row side of one document, built once: keyed by the
 * objects and connections arrays, the style's value and the text-measure
 * backend revision (row heights read measured text).
 */
interface RowPinBoard {
  readonly byId: ReadonlyMap<string, InteractiveCanvasObject>;
  readonly pins: Map<string, SidePins>;
}
const rowPinBoards = new WeakMap<
  ReadonlyArray<InteractiveCanvasObject>,
  WeakMap<ReadonlyArray<InteractiveCanvasConnection>, Map<string, RowPinBoard>>
>();
const rowPinStyleKeys = new WeakMap<CanvasStyle, string>();
let rowPinBackendRevision = 0;
onBackendChange(() => {
  rowPinBackendRevision += 1;
});

function rowPinBoard(context: RowEndContext, canvasStyle: CanvasStyle): RowPinBoard {
  let byConnections = rowPinBoards.get(context.objects);
  if (!byConnections) rowPinBoards.set(context.objects, (byConnections = new WeakMap()));
  let byStyle = byConnections.get(context.connections);
  if (!byStyle) byConnections.set(context.connections, (byStyle = new Map()));
  let styleKey = rowPinStyleKeys.get(canvasStyle);
  if (styleKey === undefined) rowPinStyleKeys.set(canvasStyle, (styleKey = JSON.stringify(canvasStyle)));
  const key = `${rowPinBackendRevision}|${styleKey}`;
  let board = byStyle.get(key);
  if (!board) {
    byStyle.clear();
    byStyle.set(key, (board = { byId: new Map(context.objects.map((candidate) => [candidate.id, candidate])), pins: new Map() }));
  }
  return board;
}

function rowPinOffset(
  connection: InteractiveCanvasConnection,
  object: InteractiveCanvasObject,
  resolution: Extract<RowEndResolution, { kind: "row" }>,
  context: RowEndContext,
  canvasStyle: CanvasStyle,
): RowPinPlace {
  const half = rowPinHalf(object, resolution.rowId);
  if (connection.from.objectId === connection.to.objectId) return { offset: 0, up: 0, down: 0, spare: [] };
  // The document's own wire and box read the document's pins, built once.
  // A copy of a stored wire (a preview, a patched draft) takes its place in a fresh list.
  const board = rowPinBoard(context, canvasStyle);
  const stored = context.connections.includes(connection) && board.byId.get(object.id) === object;
  const wires = stored
    ? context.connections
    : context.connections.map((candidate) => (candidate.id === connection.id ? connection : candidate));
  if (!wires.includes(connection)) (wires as InteractiveCanvasConnection[]).push(connection);
  const pinsOn = (side: "left" | "right"): SidePins => {
    if (!stored) return sidePins(object, resolution.rowId, resolution.y, side, wires, board.byId, canvasStyle);
    const key = `${object.id}|${resolution.rowId}|${side}`;
    let pins = board.pins.get(key);
    if (!pins) board.pins.set(key, (pins = sidePins(object, resolution.rowId, resolution.y, side, wires, board.byId, canvasStyle)));
    return pins;
  };

  const own = pinsOn(resolution.side);
  const offset = own.offsets.get(connection.id) ?? 0;
  // This end's place among the ends on its row and side, top first: it deals the spare spots.
  const order = [...own.offsets].sort(([, a], [, b]) => a - b).map(([id]) => id);
  const share = Math.max(1, order.length);
  const turn = Math.max(0, order.indexOf(connection.id));
  const otherSide = resolution.side === "left" ? "right" : "left";
  const other = pinsOn(otherSide);
  const spare = [
    ...spareSpots(resolution.side, own, turn, share, offset, half),
    ...spareSpots(otherSide, other, turn, share, offset, half),
  ];
  const sorted = [...own.offsets.values()].sort((a, b) => a - b);
  const alone = sorted.length < 2 && !own.loopOnRow;
  // Only the top pin may slide up and the bottom pin down: no pin slides
  // toward another one, or toward the middle a loop keeps.
  const loop = own.loopOnRow;
  return {
    offset,
    up: alone || (offset === sorted[0] && (!loop || offset < 0)) ? offset + half : 0,
    down: alone || (offset === sorted[sorted.length - 1] && (!loop || offset > 0)) ? half - offset : 0,
    spare,
  };
}

/**
 * How far a straight wire may slide each resolved row end off its pin, up and
 * down (px), and where a detour may move it, keyed by the endpoint
 * `withResolvedRowEnds` returned. An end it did not resolve on a row has
 * none: the router keeps it where it is.
 */
const pinPlaces = new WeakMap<CanvasConnectionEndpoint, RowPinRoom>();

/** How a resolved row end may move: `up` and `down` px for a straight wire, and the `spare` points a detour may use. */
export interface RowPinRoom {
  readonly up: number;
  readonly down: number;
  readonly spare: ReadonlyArray<{ readonly side: "left" | "right"; readonly y: number }>;
}

/** How this resolved row end may move (see `pinPlaces`). */
export function rowPinRoom(endpoint: CanvasConnectionEndpoint): RowPinRoom | undefined {
  return pinPlaces.get(endpoint);
}

/** Where a row end's pin sits, and the band of its row (y from the middle up to `halfBand` px either way). */
interface RowPin {
  readonly rowY: number;
  readonly halfBand: number;
  readonly pinY: number;
}

/** Two stored bends this close (px) on y sit on one level run. */
const LEVEL_TOLERANCE_PX = 0.5;

/**
 * The indexes of the level run of `waypoints` next to one end: the bends
 * from that end on that share the first one's y, when that y is inside the
 * end's row band. `atStart` names the end.
 */
function levelRunToPin(waypoints: ReadonlyArray<[number, number]>, atStart: boolean, pin: RowPin): number[] {
  const indexes: number[] = [];
  const first = waypoints[atStart ? 0 : waypoints.length - 1];
  if (!first || Math.abs(first[1] - pin.rowY) >= pin.halfBand) return indexes;
  for (let step = 0; step < waypoints.length; step += 1) {
    const index = atStart ? step : waypoints.length - 1 - step;
    if (Math.abs(waypoints[index]![1] - first[1]) > LEVEL_TOLERANCE_PX) break;
    indexes.push(index);
  }
  return indexes;
}

/**
 * `waypoints` with each end's level run moved to that end's pin (see the
 * module doc). Both runs read the stored waypoints. A bend in both moves
 * only when both pins share one y. The same array when nothing moves.
 */
function waypointsToPins(
  waypoints: Array<[number, number]>,
  fromPin: RowPin | null,
  toPin: RowPin | null,
): Array<[number, number]> {
  const fromRun = fromPin ? levelRunToPin(waypoints, true, fromPin) : [];
  const toRun = toPin ? levelRunToPin(waypoints, false, toPin) : [];
  const targets = new Map<number, number>();
  for (const index of fromRun) if (!toRun.includes(index)) targets.set(index, fromPin!.pinY);
  for (const index of toRun) if (!fromRun.includes(index)) targets.set(index, toPin!.pinY);
  // A run both ends claim is one level wire between the two rows: it moves
  // when both pins sit at one y, and stays where it is when they differ.
  if (fromPin && toPin && fromPin.pinY === toPin.pinY) {
    for (const index of fromRun) if (toRun.includes(index)) targets.set(index, fromPin.pinY);
  }
  let moved = waypoints;
  for (const [index, y] of targets) {
    if (waypoints[index]![1] === y) continue;
    if (moved === waypoints) moved = waypoints.map(([px, py]) => [px, py] as [number, number]);
    moved[index] = [waypoints[index]![0], y];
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
  // With no document to read, the end is taken as the only one on its row.
  const half = rowPinHalf(object, resolution.rowId);
  const place = context
    ? rowPinOffset(connection, object, resolution, context, canvasStyle)
    : { offset: 0, up: half, down: half, spare: [] };
  const y = resolution.y + place.offset;
  const resolved: CanvasConnectionEndpoint = {
    ...endpoint,
    anchor: resolution.side,
    position: [resolution.side === "left" ? 0 : 1, bounds.height > 0 ? (y - bounds.y) / bounds.height : 0.5],
  };
  pinPlaces.set(resolved, {
    up: place.up,
    down: place.down,
    spare: place.spare.map((spot) => ({ side: spot.side, y: resolution.y + spot.offset })),
  });
  return {
    endpoint: resolved,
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
  const waypoints = connection.waypoints ? waypointsToPins(connection.waypoints, from.pin, to.pin) : undefined;
  return {
    ...connection,
    from: from.endpoint,
    to: to.endpoint,
    ...(waypoints !== connection.waypoints ? { waypoints } : {}),
  };
}
