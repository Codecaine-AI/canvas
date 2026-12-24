"use client";

/**
 * Connector routing helpers build orthogonal SVG paths, endpoint gaps, labels,
 * and anchor picks for canvas connections.
 */
import { invariant } from "../lib/invariant";
import { AGENT_GRID, centerOf, type CanvasBounds, type CanvasPoint } from "../state/geometry";
import type { InteractiveCanvasConnection, InteractiveCanvasObject } from "../state/schema";
import type { Anchor } from "../state/schema/connections";
import {
  captionBandBounds,
  connectionBoundsForObject,
  getConnectionAnchors,
  hasExternalBelowBand,
  hitBoundsForObject,
  outlinePolygon,
} from "../objects/geometry";
import { iconGlyphBoxPx } from "../objects/text-slots";
import { isEntity, layoutEntityCard } from "../objects/entity/layout";
import { connectionLabelChipMetrics } from "./label-chip";
import { PathGenerator, PathfindingError, type OrthogonalObstacle } from "./pathfinding/path-generator";
import { rowEndResolution, rowPinRoom, withResolvedRowEnds, type RowEndContext, type RowPinRoom } from "./row-endpoints";
import { placeSidePins, spareSideSpots, storedTrunk, type SideEnd, type SideLine, type SidePin } from "./side-pins";
import { onBackendChange } from "../theme/text-measure";

/** The document a row end spreads in, when the caller passed its connections (./row-endpoints.ts). */
function rowEndContext(
  obstacles: ReadonlyArray<InteractiveCanvasObject> | undefined,
  connections: ReadonlyArray<InteractiveCanvasConnection> | undefined,
): RowEndContext | undefined {
  return obstacles && connections ? { objects: obstacles, connections } : undefined;
}
import {
  SELF_LOOP,
  SELF_LOOP_FACES,
  rowLoopHits,
  SELF_LOOP_ROW_SIDES,
  planSelfLoops,
  selfLoopFootprint,
  selfLoopPoints,
  type SelfLoopFace,
  type SelfLoopRequest,
} from "./self-loop";
import { DEFAULT_CANVAS_STYLE, type CanvasStyle } from "../theme/canvas-style";
// Connector routing figures (moved from theme/tokens.ts in the theme
// dispersal — this router is their consumer; the routing tests import them
// from here). Logical px.

/**
 * DEFAULT elbow corner radius, logical px, on the stroke CENTERLINE (the
 * correct figure for our stroked-centerline path construction). The live
 * value is `CanvasStyle.connectorCornerRadiusPx`, passed as the trailing
 * `canvasStyle` argument of routeConnection / routeConnectionToPoint /
 * connectorPathFromPoints. Short segments clamp it smaller —
 * `roundedPolylinePath` clamps to half the shorter adjacent segment length —
 * so it is a ceiling, not a fixed radius.
 */
export const CONNECTOR_ELBOW_CORNER_RADIUS_PX = DEFAULT_CANVAS_STYLE.connectorCornerRadiusPx;

/**
 * Endpoint gap: connectors stop short of the target border rather than
 * touching it flush. A single figure is used for both plain and arrowhead
 * ends — splitting the two is left to a later wave if the difference reads
 * as necessary.
 */
export const CONNECTOR_END_GAP_PX = 10;

const MIN_STUB = 24;
/**
 * Endpoints never touch the target border (theme/tokens.ts,
 * CONNECTOR_END_GAP_PX — 10px, between the measured 8px plain-end and 12px
 * arrowhead-tip gaps). Applied only to the *rendered* path's first/last
 * points — `RoutedConnection.start`/`.end` stay the true anchor points so
 * existing anchor-based consumers (endpoint-drag handles, label placement,
 * explicit-anchor assertions) are unaffected; the path is pulled back along
 * its own tangent at each end so it still visually aims at the anchor.
 */
const END_GAP = CONNECTOR_END_GAP_PX;
const AUTO_ROUTE_ALIGNMENT_TOLERANCE_PX = 8;
const STRAIGHT_EDGE_MARGIN_PX = CONNECTOR_END_GAP_PX;
const ROUTE_EPSILON = 0.01;
/**
 * Shortest back-tracking run (board units) an elbow route keeps. A route that
 * doubles back on itself by less than this reads as a kink, not a turn, so
 * collapseShortReversingRuns removes it. It is a floor under the theme's bend
 * radius — not tied to it — so a tight radius (schematic's 8, or 0) still
 * collapses the ~1-15px reversals a drag preview or a close pair of objects
 * makes when the 24px stubs overshoot. Only exact reversals collapse;
 * doglegs (perpendicular jogs) never do.
 */
const MIN_REVERSAL_RUN_PX = 16;
const WAYPOINT_ORTHOGONAL_EPSILON_PX = 0.5;

export type { Anchor } from "../state/schema/connections";

export type RoutedConnection = {
  path: string;
  start: CanvasPoint;
  end: CanvasPoint;
  labelPoint: CanvasPoint;
  startAnchor: Anchor;
  endAnchor: Anchor;
  /**
   * The route's world-space polyline vertices, start -> end. Interior entries
   * (all but first/last) are the elbow corners — used by CanvasStage's
   * bend-affordance stubs (W3b, render-only).
   */
  points?: CanvasPoint[];
};

export function connectorPathFromPoints(
  points: ReadonlyArray<CanvasPoint>,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
): string {
  return roundedPolylinePath(
    dedupeConsecutivePoints(points.map((point) => ({ ...point }))),
    canvasStyle.connectorCornerRadiusPx,
  );
}

/**
 * Re-renders a route's drawn path with a non-default bend radius. Only the
 * SVG path depends on the radius — the polyline, anchors and label point
 * (everything hit-testing and bend editing read) do not.
 */
function withCornerRadius(routed: RoutedConnection, cornerRadiusPx: number): RoutedConnection {
  if (cornerRadiusPx === CONNECTOR_ELBOW_CORNER_RADIUS_PX || !routed.points) return routed;
  return { ...routed, path: roundedPolylinePath(routed.points, cornerRadiusPx) };
}

/** Picks facing side anchors from relative object centers and overlapping spans. */
export function autoPickAnchors(
  fromBounds: CanvasBounds,
  toBounds: CanvasBounds,
): { startAnchor: Anchor; endAnchor: Anchor } {
  const fromCenter = centerOf(fromBounds);
  const toCenter = centerOf(toBounds);
  const dx = toCenter.x - fromCenter.x;
  const dy = toCenter.y - fromCenter.y;
  const verticalOverlap = rangesOverlap(
    fromBounds.y,
    fromBounds.y + fromBounds.height,
    toBounds.y,
    toBounds.y + toBounds.height,
    AUTO_ROUTE_ALIGNMENT_TOLERANCE_PX,
  );
  const horizontalOverlap = rangesOverlap(
    fromBounds.x,
    fromBounds.x + fromBounds.width,
    toBounds.x,
    toBounds.x + toBounds.width,
    AUTO_ROUTE_ALIGNMENT_TOLERANCE_PX,
  );

  if (verticalOverlap && Math.abs(dx) > ROUTE_EPSILON) {
    return dx >= 0
      ? { startAnchor: "right", endAnchor: "left" }
      : { startAnchor: "left", endAnchor: "right" };
  }

  if (horizontalOverlap && Math.abs(dy) > ROUTE_EPSILON) {
    return dy >= 0
      ? { startAnchor: "bottom", endAnchor: "top" }
      : { startAnchor: "top", endAnchor: "bottom" };
  }

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { startAnchor: "right", endAnchor: "left" }
      : { startAnchor: "left", endAnchor: "right" };
  }

  return dy >= 0
    ? { startAnchor: "bottom", endAnchor: "top" }
    : { startAnchor: "top", endAnchor: "bottom" };
}

function rangesOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number,
  tolerance: number,
): boolean {
  return startA <= endB + tolerance && startB <= endA + tolerance;
}

/**
 * Routes a connection between two object border midpoints.
 *
 * `obstacles` is optional: pass the current document's objects (typically all
 * of them — the two endpoints and their section ancestors are excluded
 * automatically) so routes detour around unrelated shapes when a simple
 * facing route would cross one. Omitting it keeps the pre-existing 3-arg
 * behavior without sibling detours.
 *
 * `connections` is the document's connections. Only a self-loop (both ends on
 * one object) reads it: `routeSelfLoop` plans every loop of that object
 * together, and keeps a loop off a face other wires use.
 */
export function routeConnection(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  connection: InteractiveCanvasConnection,
  obstacles?: ReadonlyArray<InteractiveCanvasObject>,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
  connections?: ReadonlyArray<InteractiveCanvasConnection>,
): RoutedConnection {
  if (fromObject.id === toObject.id) return routeSelfLoop(fromObject, connection, obstacles, canvasStyle, connections);
  return withCornerRadius(
    // A row end routes as a side and a pin on its row (./row-endpoints.ts).
    routeConnectionPolyline(
      fromObject,
      toObject,
      withResolvedRowEnds(connection, fromObject, toObject, canvasStyle, rowEndContext(obstacles, connections)),
      obstacles,
      canvasStyle,
      sidePinBoardFor(obstacles, connections, canvasStyle),
    ),
    canvasStyle.connectorCornerRadiusPx,
  );
}

/**
 * Routes a self-loop: a connection whose two ends are on `object`
 * (./self-loop.ts). A plain loop is a U on one face of the box. A loop
 * between two rows of an entity card is a C on one side of the card, and an
 * end with no row of its own meets the card's head on that side.
 *
 * `connections` is the document's connections: every self-loop of `object`
 * in it is planned together, in document order, so the loops never share a
 * run, and a loop keeps off a face where its legs would straddle another
 * wire's end.
 * `obstacles` is the document's objects: a face another box sits against is
 * taken only when no other is left. An end's explicit side picks the face.
 * A self-loop has no stored bends: `waypoints` and `position` are not read.
 */
export function routeSelfLoop(
  object: InteractiveCanvasObject,
  connection: InteractiveCanvasConnection,
  obstacles: ReadonlyArray<InteractiveCanvasObject> = [],
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
  connections: ReadonlyArray<InteractiveCanvasConnection> = [],
): RoutedConnection {
  const bounds = connectionBoundsForObject(object, canvasStyle);
  // The object's loops in document order. A copy of a stored loop (a preview,
  // a patched draft) takes that loop's place; a new one goes last.
  const loops = connections
    .filter((candidate) => candidate.from.objectId === object.id && candidate.to.objectId === object.id)
    .map((candidate) => (candidate.id === connection.id ? connection : candidate));
  if (!loops.includes(connection)) loops.push(connection);
  const faceInfo = selfLoopFaces(object, bounds, obstacles, connections, canvasStyle);
  const requests = loops.map((loop) => selfLoopRequest(object, loop, canvasStyle));
  const placements = planSelfLoops(bounds, requests, faceInfo);
  const request = requests[loops.indexOf(connection)]!;
  const placement = placements.get(connection.id);
  invariant(placement !== undefined, "routing: routeSelfLoop planned no placement");

  const fromExplicit = explicitAnchor(connection.from.anchor);
  const toExplicit = explicitAnchor(connection.to.anchor);
  if (
    request.rows &&
    ((fromExplicit === "left" && toExplicit === "right") ||
      (fromExplicit === "right" && toExplicit === "left"))
  ) {
    const left = bounds.x;
    const right = bounds.x + bounds.width;
    const top = bounds.y;
    const bottom = bounds.y + bounds.height;
    const depth = placement.depth;
    const fromEdge = fromExplicit === "right" ? right : left;
    const toEdge = toExplicit === "right" ? right : left;
    // Each side's outer run moves out to its own grid lane, when no box sits
    // in the space it grows into.
    // Each side's lines (the row leg and the upright run to the wrap) are
    // checked like a row loop's (./self-loop.ts rowLoopHits).
    const outOn = (side: "left" | "right") => {
      const raw = side === "right" ? right + depth : left - depth;
      const lane = side === "right" ? Math.ceil(raw / AGENT_GRID) * AGENT_GRID : Math.floor(raw / AGENT_GRID) * AGENT_GRID;
      const edge = side === "right" ? right : left;
      const rowY = side === fromExplicit ? request.rows!.fromY : request.rows!.toY;
      const ys = [rowY, top - depth, bottom + depth];
      const boxes = faceInfo[side].boxes ?? [];
      const hits = (x: number) => rowLoopHits(boxes, edge, x, [rowY]) || rowLoopHits(boxes, x, x, ys);
      return !hits(lane) || hits(raw) ? lane : raw;
    };
    const fromOut = outOn(fromExplicit);
    const toOut = outOn(toExplicit);
    const pad = SELF_LOOP.laneGapPx;
    const topCorridor: CanvasBounds = {
      x: left - depth - pad,
      y: top - depth - pad,
      width: bounds.width + (depth + pad) * 2,
      height: depth + pad,
    };
    const bottomCorridor: CanvasBounds = {
      x: left - depth - pad,
      y: bottom,
      width: bounds.width + (depth + pad) * 2,
      height: depth + pad,
    };
    const hitsCorridor = (corridor: CanvasBounds) =>
      obstacles.some((other) => {
        if (other.id === object.id || other.type === "section") return false;
        const b = connectionBoundsForObject(other, canvasStyle);
        return (
          b.x < corridor.x + corridor.width &&
          b.x + b.width > corridor.x &&
          b.y < corridor.y + corridor.height &&
          b.y + b.height > corridor.y
        );
      });
    const topBlocked = faceInfo.top.blocked || hitsCorridor(topCorridor);
    const bottomBlocked = faceInfo.bottom.blocked || hitsCorridor(bottomCorridor);
    const wrapY = topBlocked && !bottomBlocked ? bottom + depth : top - depth;
    const crossPoints: CanvasPoint[] = [
      { x: fromEdge, y: request.rows.fromY },
      { x: fromOut, y: request.rows.fromY },
      { x: fromOut, y: wrapY },
      { x: toOut, y: wrapY },
      { x: toOut, y: request.rows.toY },
      { x: toEdge, y: request.rows.toY },
    ];
    return {
      path: roundedPolylinePath(crossPoints, canvasStyle.connectorCornerRadiusPx),
      start: crossPoints[0]!,
      end: crossPoints[crossPoints.length - 1]!,
      labelPoint: { x: (fromOut + toOut) / 2, y: wrapY },
      startAnchor: fromExplicit,
      endAnchor: toExplicit,
      points: crossPoints,
    };
  }

  const points: CanvasPoint[] = selfLoopPoints(bounds, request, placement);
  if (!request.rows) {
    // A face loop's legs meet the shape's outline, not its bounding box.
    const polygon = outlinePolygon(object, canvasStyle);
    points[0] = landOnOutline(points[0]!, placement.face, bounds, polygon);
    points[3] = landOnOutline(points[3]!, placement.face, bounds, polygon);
  }
  const outerStart = points[1]!;
  const outerEnd = points[2]!;
  return {
    path: roundedPolylinePath(points, canvasStyle.connectorCornerRadiusPx),
    start: points[0]!,
    end: points[3]!,
    // The middle of the outer run: the farthest the chip gets from the box.
    labelPoint: { x: (outerStart.x + outerEnd.x) / 2, y: (outerStart.y + outerEnd.y) / 2 },
    startAnchor: placement.face,
    endAnchor: placement.face,
    points,
  };
}

/** What `routeSelfLoop` plans for one loop of `object`: its faces, its row ends and its chip. */
function selfLoopRequest(
  object: InteractiveCanvasObject,
  loop: InteractiveCanvasConnection,
  canvasStyle: CanvasStyle,
): SelfLoopRequest {
  const label = loop.label?.trim() ? loop.label : null;
  const metrics = label ? connectionLabelChipMetrics(label, canvasStyle) : null;
  const chip = metrics ? { width: metrics.width, height: metrics.height } : null;
  const steered = explicitAnchor(loop.from.anchor) ?? explicitAnchor(loop.to.anchor);
  const fromRow = rowEndResolution(loop.from, object, object, canvasStyle);
  const toRow = rowEndResolution(loop.to, object, object, canvasStyle);
  const fromY = fromRow?.kind === "row" ? fromRow.y : null;
  const toY = toRow?.kind === "row" ? toRow.y : null;
  if (fromY === null && toY === null) {
    return { id: loop.id, chip, faces: steered ? [steered] : SELF_LOOP_FACES, rows: null };
  }
  // An end with no row of its own meets the card's head.
  const header = layoutEntityCard(object).header;
  const headY = object.geometry.y + (header ? header.y + header.height / 2 : 0);
  return {
    id: loop.id,
    chip,
    faces: steered === "left" || steered === "right" ? [steered] : SELF_LOOP_ROW_SIDES,
    rows: { fromY: fromY ?? headY, toY: toY ?? headY },
  };
}

/** What else is on each face of `object`: a box where a loop would sit, and where other wires end. */
function selfLoopFaces(
  object: InteractiveCanvasObject,
  bounds: CanvasBounds,
  obstacles: ReadonlyArray<InteractiveCanvasObject>,
  connections: ReadonlyArray<InteractiveCanvasConnection>,
  canvasStyle: CanvasStyle,
): Record<Anchor, SelfLoopFace> {
  const center = centerOf(bounds);
  // Other boxes, and the caption an icon paints wider than its glyph column.
  // A section is a frame a loop may sit in.
  const boxes = routingObstacleBounds(object, object, center, center, obstacles, canvasStyle)
    .filter((box) => !box.section)
    .map((box) => box.bounds);
  const caption = captionBandBounds(object, canvasStyle);
  if (caption) boxes.push(caption);

  const byId = new Map(obstacles.map((candidate) => [candidate.id, candidate]));
  const wireEnds: Record<Anchor, number[]> = { top: [], right: [], bottom: [], left: [] };
  for (const other of connections) {
    const atStart = other.from.objectId === object.id;
    const atEnd = other.to.objectId === object.id;
    // Not on this object, or one of its own loops.
    if (atStart === atEnd) continue;
    const fromObject = atStart ? object : byId.get(other.from.objectId);
    const toObject = atEnd ? object : byId.get(other.to.objectId);
    if (!fromObject || !toObject) continue;
    const ends = routeEnds(
      fromObject,
      toObject,
      withResolvedRowEnds(other, fromObject, toObject, canvasStyle, { objects: obstacles, connections }),
      canvasStyle,
      sidePinBoardFor(obstacles, connections, canvasStyle),
    );
    const face = atStart ? ends.startAnchor : ends.endAnchor;
    const point = atStart ? ends.start : ends.end;
    wireEnds[face].push(face === "top" || face === "bottom" ? point.x : point.y);
  }

  const faceOf = (face: Anchor): SelfLoopFace => {
    const footprint = selfLoopFootprint(bounds, face);
    return {
      blocked: boxes.some(
        (box) =>
          Math.min(footprint.x + footprint.width, box.x + box.width) - Math.max(footprint.x, box.x) > ROUTE_EPSILON &&
          Math.min(footprint.y + footprint.height, box.y + box.height) - Math.max(footprint.y, box.y) > ROUTE_EPSILON,
      ),
      wireEnds: wireEnds[face],
      boxes,
    };
  };
  return { top: faceOf("top"), right: faceOf("right"), bottom: faceOf("bottom"), left: faceOf("left") };
}

/**
 * Where a leg that leaves `face` at `point` (on the bounds' edge) meets the
 * shape's outline: the first crossing going straight in, no deeper than the
 * shape's middle. A rect's outline is its bounds, so its point stays.
 */
function landOnOutline(
  point: CanvasPoint,
  face: Anchor,
  bounds: CanvasBounds,
  polygon: ReadonlyArray<CanvasPoint>,
): CanvasPoint {
  const outward = normalFor(face);
  const vertical = face === "top" || face === "bottom";
  const reach = (vertical ? bounds.height : bounds.width) / 2;
  let nearest = Infinity;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index]!;
    const b = polygon[(index + 1) % polygon.length]!;
    // The leg is axis-aligned: `fixed` is the axis it stays on, `free` the one it travels.
    const [aFixed, aFree, bFixed, bFree, fixed, free] = vertical
      ? [a.x, a.y, b.x, b.y, point.x, point.y]
      : [a.y, a.x, b.y, b.x, point.y, point.x];
    if (Math.abs(bFixed - aFixed) <= ROUTE_EPSILON) continue;
    const t = (fixed - aFixed) / (bFixed - aFixed);
    if (t < 0 || t > 1) continue;
    // How far in the crossing is, against the face's outward normal.
    const travelled = (aFree + t * (bFree - aFree) - free) * -(vertical ? outward.y : outward.x);
    if (travelled >= -ROUTE_EPSILON && travelled <= reach && travelled < nearest) nearest = Math.max(0, travelled);
  }
  if (!Number.isFinite(nearest)) return point;
  return { x: point.x - outward.x * nearest, y: point.y - outward.y * nearest };
}

/** Where `connection` leaves and enters before any detour: its sides (explicit, else picked) and points. */
function routeEnds(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  connection: InteractiveCanvasConnection,
  canvasStyle: CanvasStyle,
  board?: SidePinBoard,
): { startAnchor: Anchor; endAnchor: Anchor; start: CanvasPoint; end: CanvasPoint } {
  const fromBounds = connectionBoundsForObject(fromObject, canvasStyle);
  const toBounds = connectionBoundsForObject(toObject, canvasStyle);
  const pickedAnchors = autoPickAnchors(fromBounds, toBounds);
  const startAnchor = explicitAnchor(connection.from.anchor) ?? pickedAnchors.startAnchor;
  const endAnchor = explicitAnchor(connection.to.anchor) ?? pickedAnchors.endAnchor;
  // An end with no pin of its own takes its side pin (./side-pins.ts), else the side's anchor.
  const start =
    pointForObjectPosition(fromObject, connection.from.position, startAnchor, canvasStyle) ??
    board?.pin(fromObject, startAnchor, connection.id, "from")?.point ??
    pointForObjectAnchor(fromObject, startAnchor, canvasStyle);
  const end =
    pointForObjectPosition(toObject, connection.to.position, endAnchor, canvasStyle) ??
    board?.pin(toObject, endAnchor, connection.id, "to")?.point ??
    pointForObjectAnchor(toObject, endAnchor, canvasStyle);
  return { startAnchor, endAnchor, start, end };
}

function routeConnectionPolyline(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  connection: InteractiveCanvasConnection,
  obstacles: ReadonlyArray<InteractiveCanvasObject> | undefined,
  canvasStyle: CanvasStyle,
  board?: SidePinBoard,
): RoutedConnection {
  const { startAnchor, endAnchor, start, end } = routeEnds(fromObject, toObject, connection, canvasStyle, board);

  const withSelves = routeKeepOut(fromObject, toObject, start, end, obstacles ?? [], canvasStyle, board);
  // A row end (./row-endpoints.ts) sits on one side of its card by rule, and
  // two cards in a column often wire from the same side. The plain elbow for
  // that runs under the card, so a route with a row end keeps out of its
  // ends' own boxes from the first tier on.
  const pinned = withSidePinRoom(rowPinned(connection), board, connection, fromObject, toObject, startAnchor, endAnchor);
  const hasRowEnd = pinned.start?.row === true || pinned.end?.row === true;
  const keepOut = hasRowEnd ? withSelves : { ...withSelves, selves: [] };
  const boxesOnly = withoutSections(keepOut);
  const detourKeepOut = withoutSections(withSelves);

  // Stored bends are drawn only while they stay clear of boxes and the ends'
  // own captions: a move that puts one under them hands the edge back to the
  // router. Crossing an unrelated section's frame is allowed, as on stage.
  const storedWaypoints = validWaypoints(connection.waypoints);
  if (storedWaypoints) {
    // A box end that shares its side keeps its own side pin: its stored
    // bends' run next to it moves onto the pin, and the end does not slide
    // to meet them, which could land it on another wire's pin.
    const { waypoints, startShared, endShared } = bendsOntoSidePins(storedWaypoints, fromObject, toObject, connection, startAnchor, endAnchor, board);
    const waypointRoute = routeWaypoints(start, end, waypoints, startAnchor, endAnchor, {
      fromObject,
      toObject,
      canSlideStart: !connection.from.position && !startShared,
      canSlideEnd: !connection.to.position && !endShared,
      canvasStyle,
    }, (route) => clearOfAll(route, boxesOnly, pinned));
    if (waypointRoute) return waypointRoute;
  }

  const straight = routeStraightIfAligned(
    fromObject,
    toObject,
    start,
    end,
    startAnchor,
    endAnchor,
    canvasStyle,
    pinned,
  );
  // A row end's elbow turns on a grid lane, so the lane after its row stub is on the grid.
  const elbow = routeElbow(start, end, startAnchor, endAnchor, canvasStyle.connectorCornerRadiusPx, hasRowEnd);
  // A row end's elbow whose nearest grid lane is blocked tries the next one.
  const nextElbow = hasRowEnd ? routeElbow(start, end, startAnchor, endAnchor, canvasStyle.connectorCornerRadiusPx, true, 1) : null;
  const tried: Array<RoutedConnection | null> = [straight, elbow];

  // Unrelated sections are kept out first, so a wire goes around a group it
  // does not belong to.
  if (straight && clearOfAll(straight, keepOut, pinned)) return straight;
  if (clearOfAll(elbow, keepOut, pinned)) return elbow;
  if (nextElbow && clearOfAll(nextElbow, keepOut, pinned)) return nextElbow;
  const aStar = (level: KeepOut) =>
    exitsClear(start, startAnchor, end, endAnchor, level)
      ? routeOrthogonalAStar(fromObject, toObject, start, end, startAnchor, endAnchor, aStarObstacles(level), canvasStyle, pinned)
      : null;
  const strict = aStar(keepOut);
  if (strict && clearOfAll(strict, keepOut, pinned)) return strict;
  tried.push(strict);
  // When sections wall the route in, only boxes count.
  if (straight && clearOfAll(straight, detourKeepOut, pinned)) return straight;
  if (clearOfAll(elbow, detourKeepOut, pinned)) return elbow;
  if (nextElbow && clearOfAll(nextElbow, detourKeepOut, pinned)) return nextElbow;

  // The facing sides are walled in. Cheapest first: an elbow from the other
  // sides an unpinned end may leave from; then A* with only boxes (a failed
  // A* search is the costly step); then A* from those other sides; then the
  // same from any side, explicit anchors and pins included; and only then the
  // least-bad route.
  const otherSides = detourPairs(fromObject, toObject, connection, startAnchor, endAnchor, false, canvasStyle, board);
  const otherElbow = clearElbow(otherSides, detourKeepOut, pinned);
  if (otherElbow) return otherElbow;
  if (boxesOnly.boxes.length < keepOut.boxes.length) {
    const relaxed = aStar(boxesOnly);
    if (relaxed && clearOfAll(relaxed, boxesOnly, pinned)) return relaxed;
    tried.push(relaxed);
  }
  const detour =
    searchDetour(fromObject, toObject, otherSides, detourKeepOut, canvasStyle, pinned) ??
    (hasSteeredEnd(connection)
      ? clearDetour(fromObject, toObject, detourPairs(fromObject, toObject, connection, startAnchor, endAnchor, true, canvasStyle, board), detourKeepOut, canvasStyle, pinned)
      : null);
  return detour ?? leastBlocked(tried, boxesOnly);
}

/**
 * A rect a route keeps out of, with the id of the object that paints it. A
 * caption also carries its `wings`: the band less the glyph column.
 */
type KeepOutRect = { id: string; bounds: CanvasBounds; section?: boolean; wings?: CanvasBounds[] };

/**
 * What a route keeps out of. `boxes`: every other node's footprint
 * (routingObstacleBounds). `captions`: each endpoint's own caption band —
 * connection bounds keep only the glyph column and other-node avoidance
 * exempts the endpoints, so nothing else keeps a wire off the name painted
 * under its own icon. `selves`: each endpoint's own connection bounds, which
 * a detour from a side the router picked must not double back through (an
 * end pinned inside its own body has none: every route leaves through it).
 * Only the tiers past the strict search judge them: there a route can come
 * from a side the router picked, while a strict-tier route keeps the route
 * its explicit side asked for.
 */
type KeepOut = { boxes: KeepOutRect[]; captions: KeepOutRect[]; selves: KeepOutRect[]; cornerRadiusPx: number };

/** What a route runs through: a box (an endpoint's own body included), or an endpoint's own caption. */
export type RouteBlocker = { objectId: string; kind: "box" | "caption" };

/** A route may touch an own caption band's edge; any longer run is through its text. */
const CAPTION_CLEAR_PX = 0.5;

function routeKeepOut(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  start: CanvasPoint,
  end: CanvasPoint,
  obstacles: ReadonlyArray<InteractiveCanvasObject>,
  canvasStyle: CanvasStyle,
  board?: SidePinBoard,
): KeepOut {
  const captions: KeepOutRect[] = [];
  for (const object of fromObject.id === toObject.id ? [fromObject] : [fromObject, toObject]) {
    const bounds = captionBandBounds(object, canvasStyle);
    if (bounds) captions.push({ id: object.id, bounds, wings: captionWings(bounds, connectionBoundsForObject(object, canvasStyle)) });
  }
  return {
    boxes: routingObstacleBounds(fromObject, toObject, start, end, obstacles, canvasStyle, board),
    captions,
    selves: [
      { object: fromObject, point: start },
      { object: toObject, point: end },
    ]
      .map(({ object, point }) => ({ id: object.id, bounds: connectionBoundsForObject(object, canvasStyle), point }))
      .filter(({ bounds, point }) => !boundsStrictlyContain(bounds, point))
      .map(({ id, bounds }) => ({ id, bounds })),
    cornerRadiusPx: canvasStyle.connectorCornerRadiusPx,
  };
}

/** The parts of a caption band left and right of the glyph column. */
function captionWings(band: CanvasBounds, column: CanvasBounds): CanvasBounds[] {
  const wings: CanvasBounds[] = [];
  const left = column.x - band.x;
  const right = band.x + band.width - (column.x + column.width);
  if (left > ROUTE_EPSILON) wings.push({ x: band.x, y: band.y, width: left, height: band.height });
  if (right > ROUTE_EPSILON) wings.push({ x: column.x + column.width, y: band.y, width: right, height: band.height });
  return wings;
}

/** The same keep-out set without unrelated sections: only boxes and own captions. */
function withoutSections(keepOut: KeepOut): KeepOut {
  return { ...keepOut, boxes: keepOut.boxes.filter((box) => !box.section) };
}

/** Whether `route` is orthogonal and runs through nothing in `keepOut`. */
/**
 * Whether `route` is clear of `keepOut` and keeps each row end's stub: a
 * route leaves and meets a row end level, out from the card, and its next
 * run turns off that line rather than doubling back along it, so the wire
 * keeps its row's y up to its first bend (./row-endpoints.ts).
 */
function clearOfAll(route: RoutedConnection, keepOut: KeepOut, pinned: RowPinned): boolean {
  return isClear(route, keepOut) && keepsRowStubs(route, pinned);
}

function keepsRowStubs(route: RoutedConnection, pinned: RowPinned): boolean {
  const points = route.points ?? [];
  if (points.length < 2) return !pinned.start?.row && !pinned.end?.row;
  const holds = (end: CanvasPoint, next: CanvasPoint, after: CanvasPoint | undefined, side: Anchor) => {
    const out = side === "left" ? -1 : side === "right" ? 1 : 0;
    if (out === 0 || Math.abs(next.y - end.y) > ROUTE_EPSILON || (next.x - end.x) * out <= ROUTE_EPSILON) return false;
    return !after || Math.abs(after.y - next.y) > ROUTE_EPSILON || (after.x - next.x) * out >= -ROUTE_EPSILON;
  };
  const last = points.length - 1;
  return (!pinned.start?.row || holds(points[0]!, points[1]!, points[2], route.startAnchor))
    && (!pinned.end?.row || holds(points[last]!, points[last - 1]!, points[last - 2], route.endAnchor));
}

function isClear(route: RoutedConnection, keepOut: KeepOut): boolean {
  const points = route.points ?? [];
  if (!isOrthogonalPolyline(points, WAYPOINT_ORTHOGONAL_EPSILON_PX)) return false;
  // The tests of routeBlockers, up to the first blocker.
  if (keepOut.captions.some((caption) => polylineLengthInBounds(points, caption.bounds) > CAPTION_CLEAR_PX)) return false;
  const drawn = drawnPolyline(points, keepOut.cornerRadiusPx);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const { x, y } of drawn) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const crosses = ({ bounds }: KeepOutRect) =>
    !(bounds.x > maxX + 1 || bounds.x + bounds.width < minX - 1 || bounds.y > maxY + 1 || bounds.y + bounds.height < minY - 1) &&
    polylineCrossesObstacles(drawn, [bounds]);
  return !keepOut.boxes.some(crosses) && !keepOut.selves.some(crosses);
}

function routeBlockers(points: ReadonlyArray<CanvasPoint>, keepOut: KeepOut): RouteBlocker[] {
  const blockers: RouteBlocker[] = [];
  // Boxes are judged on the path as drawn: a rounded corner cuts inside its
  // turn, so a route hugging a box's two sides would bend into it.
  const drawn = drawnPolyline(points, keepOut.cornerRadiusPx);
  for (const box of [...keepOut.boxes, ...keepOut.selves]) {
    if (polylineCrossesObstacles(drawn, [box.bounds])) blockers.push({ objectId: box.id, kind: "box" });
  }
  for (const caption of keepOut.captions) {
    if (polylineLengthInBounds(points, caption.bounds) > CAPTION_CLEAR_PX) {
      blockers.push({ objectId: caption.id, kind: "caption" });
    }
  }
  return blockers;
}

/**
 * The A* obstacle set: the other boxes, and each own caption band's wings —
 * the parts wider than the glyph column. The column itself is inside the
 * endpoint's connection bounds, which A* already keeps out of, and its bottom
 * edge holds the bottom anchor, which an obstacle there would wall in.
 */
function aStarObstacles(keepOut: KeepOut): CanvasBounds[] {
  return [...keepOut.boxes.map((box) => box.bounds), ...keepOut.captions.flatMap((caption) => caption.wings ?? [])];
}

/**
 * Room an end needs straight out from its anchor before a box: the end gap.
 * A box closer than that walls the side in, so no A* search starts there.
 */
const EXIT_CLEARANCE_PX = END_GAP;

/**
 * Whether both ends can leave their sides: nothing in `keepOut.boxes` within
 * EXIT_CLEARANCE_PX straight out of each anchor. It is the cheap check run
 * before every A* search, because a search from a walled-in side fails, and
 * a failed search costs the most.
 */
function exitsClear(start: CanvasPoint, startSide: Anchor, end: CanvasPoint, endSide: Anchor, keepOut: KeepOut): boolean {
  const exitClear = (point: CanvasPoint, side: Anchor) => {
    const tip = addScaled(point, normalFor(side), EXIT_CLEARANCE_PX);
    return !keepOut.boxes.some((box) => segmentCrossesInterior(point, tip, box.bounds));
  };
  return exitClear(start, startSide) && exitClear(end, endSide);
}

/** Whether an end has an explicit side or a pin the any-side detour may override. */
function hasSteeredEnd(connection: InteractiveCanvasConnection): boolean {
  return (
    explicitAnchor(connection.from.anchor) !== null ||
    explicitAnchor(connection.to.anchor) !== null ||
    connection.from.position !== undefined ||
    connection.to.position !== undefined
  );
}

type DetourPair = {
  fromSide: Anchor;
  toSide: Anchor;
  start: CanvasPoint;
  end: CanvasPoint;
  elbow: RoutedConnection;
  length: number;
};

/**
 * The side pairs a detour may try, shortest elbow first: the other sides an
 * unpinned end may leave from (an explicit anchor keeps its side and a pin its
 * point), or with `anySide` every pair, anchors and pins included.
 */
/**
 * `waypoints` with the run next to one end that sits on one line along that
 * end's side (the end's stub ran along it) moved onto the side pin `pin`,
 * when the run's first bend lies within the side's usable span. `alongY`
 * says the side runs along y (a left or right side).
 */
/**
 * `waypoints` with the runs next to each box end that shares its side moved
 * onto that end's side pin, and which ends share their side.
 */
function bendsOntoSidePins(
  waypoints: CanvasPoint[],
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  connection: InteractiveCanvasConnection,
  startAnchor: Anchor,
  endAnchor: Anchor,
  board: SidePinBoard | undefined,
): { waypoints: CanvasPoint[]; startShared: boolean; endShared: boolean } {
  const startPin = connection.from.position ? null : board?.pin(fromObject, startAnchor, connection.id, "from") ?? null;
  const endPin = connection.to.position ? null : board?.pin(toObject, endAnchor, connection.id, "to") ?? null;
  const shared = (pin: SidePinAt | null): pin is SidePinAt => pin !== null && !(pin.low > 0 && pin.high > 0);
  let moved = waypoints;
  if (shared(startPin)) moved = waypointsOntoSidePin(moved, true, startPin, isHorizontalAnchor(startAnchor));
  if (shared(endPin)) moved = waypointsOntoSidePin(moved, false, endPin, isHorizontalAnchor(endAnchor));
  return { waypoints: moved, startShared: shared(startPin), endShared: shared(endPin) };
}

/**
 * The stored bends of `connection` as the router draws them: a row end's
 * runs on its row pin (./row-endpoints.ts) and a shared box side's runs on
 * the end's side pin (./side-pins.ts). Empty when it stores none.
 */
export function drawnStoredBends(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  connection: InteractiveCanvasConnection,
  obstacles: ReadonlyArray<InteractiveCanvasObject>,
  canvasStyle: CanvasStyle,
  connections: ReadonlyArray<InteractiveCanvasConnection>,
): CanvasPoint[] {
  const resolved = withResolvedRowEnds(connection, fromObject, toObject, canvasStyle, rowEndContext(obstacles, connections));
  const stored = validWaypoints(resolved.waypoints);
  if (!stored || fromObject.id === toObject.id) return [];
  const board = sidePinBoardFor(obstacles, connections, canvasStyle);
  const { startAnchor, endAnchor } = routeEnds(fromObject, toObject, resolved, canvasStyle, board);
  return bendsOntoSidePins(stored, fromObject, toObject, resolved, startAnchor, endAnchor, board).waypoints;
}

function waypointsOntoSidePin(
  waypoints: CanvasPoint[],
  atStart: boolean,
  pin: SidePinAt,
  alongY: boolean,
): CanvasPoint[] {
  const along = (point: CanvasPoint) => (alongY ? point.y : point.x);
  const first = waypoints[atStart ? 0 : waypoints.length - 1];
  if (!first) return waypoints;
  const line = along(first);
  if (line < pin.span[0] - ROUTE_EPSILON || line > pin.span[1] + ROUTE_EPSILON) return waypoints;
  const target = along(pin.point);
  const moved = waypoints.map((point) => ({ ...point }));
  for (let step = 0; step < moved.length; step += 1) {
    const point = moved[atStart ? step : moved.length - 1 - step]!;
    if (Math.abs(along(point) - line) > WAYPOINT_ORTHOGONAL_EPSILON_PX) break;
    if (alongY) point.y = target;
    else point.x = target;
  }
  return moved;
}

/**
 * The row ends of a resolved connection (./row-endpoints.ts): null for an end
 * on no row, else how far a straight wire may slide it off its pin and the
 * spare spots a detour may move it to.
 */
interface RowPinned {
  readonly start: EndRoom | null;
  readonly end: EndRoom | null;
}

/**
 * How an end may move off its pin: a row end's room (./row-endpoints.ts,
 * `row` true), or a box end's side-pin slide (./side-pins.ts, no spare spots).
 */
type EndRoom = RowPinRoom & { readonly row: boolean; readonly lanes?: boolean };

const NO_ROW_ENDS: RowPinned = { start: null, end: null };
const NO_ROOM: RowPinRoom = { up: 0, down: 0, spare: [] };

function rowPinned(connection: InteractiveCanvasConnection): RowPinned {
  const room = (endpoint: InteractiveCanvasConnection["from"]): EndRoom | null =>
    endpoint.rowId === undefined ? null : { ...(rowPinRoom(endpoint) ?? NO_ROOM), row: true };
  return { start: room(connection.from), end: room(connection.to) };
}

/** `rows` with each plain end that has a side pin given that pin's slide, for a straight wire. */
function withSidePinRoom(
  rows: RowPinned,
  board: SidePinBoard | undefined,
  connection: InteractiveCanvasConnection,
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  startAnchor: Anchor,
  endAnchor: Anchor,
): RowPinned {
  const slide = (endpoint: InteractiveCanvasConnection["from"], object: InteractiveCanvasObject, side: Anchor, end: "from" | "to"): EndRoom | null => {
    if (!board || endpoint.position) return null;
    const pin = board.pin(object, side, connection.id, end);
    // A lone end keeps its side's middle, whose lane A* already has. Only a
    // pin that moved off the middle needs its own lane offered to A*.
    return pin ? { up: pin.low, down: pin.high, spare: [], row: false, lanes: !(pin.low > 0 && pin.high > 0) } : null;
  };
  return {
    start: rows.start ?? slide(connection.from, fromObject, startAnchor, "from"),
    end: rows.end ?? slide(connection.to, toObject, endAnchor, "to"),
  };
}

/**
 * The side pins of one document (./side-pins.ts): where each wire end with
 * no pin of its own sits on the side it leaves. `pin` answers for any side
 * a route tries: the end's own pin on the side it was placed on, else a
 * spare spot there clear of the pins placed on that side.
 */
interface SidePinBoard {
  /** `hitBoundsForObject` of one of the document's objects, measured once. Read only. */
  footprint(object: InteractiveCanvasObject): CanvasBounds;
  pin(object: InteractiveCanvasObject, side: Anchor, wireId: string, end: "from" | "to"): SidePinAt | null;
}

/** A side pin for one wire end: its point, how far a straight wire may slide it toward the side's low and high ends, and the side's usable span. */
interface SidePinAt {
  readonly point: CanvasPoint;
  readonly low: number;
  readonly high: number;
  readonly span: readonly [number, number];
}

/**
 * The side pins of the document whose objects and connections these are,
 * built once per document and style: every routed wire of one render reads
 * the same board. Undefined without the document's connections.
 */
function sidePinBoardFor(
  objects: ReadonlyArray<InteractiveCanvasObject> | undefined,
  connections: ReadonlyArray<InteractiveCanvasConnection> | undefined,
  canvasStyle: CanvasStyle,
): SidePinBoard | undefined {
  if (!objects || !connections) return undefined;
  let byObjects = sidePinBoards.get(connections);
  if (!byObjects) sidePinBoards.set(connections, (byObjects = new WeakMap()));
  let byStyle = byObjects.get(objects);
  if (!byStyle) byObjects.set(objects, (byStyle = new Map()));
  // Styles are often freshly normalized copies, so a style is keyed by value.
  // Icon captions (whose glyph and caption set icon pins) change size when the
  // measuring backend switches, so each switch builds the pins again.
  const key = `${sidePinBackendRevision}|${sidePinStyleKey(canvasStyle)}`;
  let board = byStyle.get(key);
  if (!board) byStyle.set(key, (board = buildSidePinBoard(objects, connections, canvasStyle)));
  return board;
}

const sidePinBoards = new WeakMap<
  ReadonlyArray<InteractiveCanvasConnection>,
  WeakMap<ReadonlyArray<InteractiveCanvasObject>, Map<string, SidePinBoard>>
>();
const sidePinStyleKeys = new WeakMap<CanvasStyle, string>();
function sidePinStyleKey(style: CanvasStyle): string {
  let key = sidePinStyleKeys.get(style);
  if (key === undefined) sidePinStyleKeys.set(style, (key = JSON.stringify(style)));
  return key;
}
let sidePinBackendRevision = 0;
onBackendChange(() => {
  sidePinBackendRevision += 1;
});

/**
 * One side of a box as the side pins see it, or null when its ends keep the
 * side's anchor: an entity card (its sides hold row pins), a shape with no
 * flat edge on that side, or an anchor off the side's middle (an icon's
 * glyph side).
 */
function sideLine(object: InteractiveCanvasObject, side: Anchor, canvasStyle: CanvasStyle): SideLine | null {
  if (isEntity(object)) return null;
  if (hasExternalBelowBand(object, canvasStyle)) return iconSideLine(object, side, canvasStyle);
  const bounds = connectionBoundsForObject(object, canvasStyle);
  const middle = pointForAnchor(bounds, side);
  const anchor = pointForObjectAnchor(object, side, canvasStyle);
  if (Math.abs(anchor.x - middle.x) > ROUTE_EPSILON || Math.abs(anchor.y - middle.y) > ROUTE_EPSILON) return null;
  const span = edgeSlideSpan(object, side, canvasStyle);
  if (!span) return null;
  const alongY = isHorizontalAnchor(side);
  return {
    fixed: span.fixed,
    min: span.min,
    max: span.max,
    middle: alongY ? middle.y : middle.x,
    alongY,
    outward: side === "right" || side === "bottom" ? 1 : -1,
  };
}

/**
 * Where the `end` of `connection` on `object` sits before side pins: a row
 * end at its row's middle (./row-endpoints.ts), else its own pin, else its
 * side's anchor. `other` is the object at the wire's other end.
 */
function farEndPoint(
  connection: InteractiveCanvasConnection,
  end: "from" | "to",
  object: InteractiveCanvasObject,
  other: InteractiveCanvasObject,
  side: Anchor,
  canvasStyle: CanvasStyle,
): CanvasPoint | null {
  const endpoint = connection[end];
  const row = rowEndResolution(endpoint, object, other, canvasStyle);
  if (row?.kind === "row") {
    const bounds = connectionBoundsForObject(object, canvasStyle);
    return { x: row.side === "left" ? bounds.x : bounds.x + bounds.width, y: row.y };
  }
  return pointForObjectPosition(object, endpoint.position, side, canvasStyle) ?? pointForObjectAnchor(object, side, canvasStyle);
}

/**
 * One side of an icon with a caption band (objects/geometry.ts
 * getConnectionAnchors): its left, right and top anchors sit on the glyph
 * tile, so pins spread along the tile's edge. Its bottom anchor sits under
 * the caption, so pins spread along the caption band's bottom.
 */
function iconSideLine(object: InteractiveCanvasObject, side: Anchor, canvasStyle: CanvasStyle): SideLine | null {
  const local = iconGlyphBoxPx(object, canvasStyle);
  const glyph = { x: object.geometry.x + local.x, y: object.geometry.y + local.y, width: local.width, height: local.height };
  const bounds = connectionBoundsForObject(object, canvasStyle);
  const anchor = pointForObjectAnchor(object, side, canvasStyle);
  const alongY = isHorizontalAnchor(side);
  const [low, high] = alongY
    ? [glyph.y, glyph.y + glyph.height]
    : side === "top" ? [glyph.x, glyph.x + glyph.width] : [bounds.x, bounds.x + bounds.width];
  const margin = Math.min(STRAIGHT_EDGE_MARGIN_PX, (high - low) / 2);
  if (high - low <= ROUTE_EPSILON) return null;
  return {
    fixed: alongY ? anchor.x : anchor.y,
    min: low + margin,
    max: high - margin,
    middle: alongY ? anchor.y : anchor.x,
    alongY,
    outward: side === "right" || side === "bottom" ? 1 : -1,
  };
}

function buildSidePinBoard(
  objects: ReadonlyArray<InteractiveCanvasObject>,
  connections: ReadonlyArray<InteractiveCanvasConnection>,
  canvasStyle: CanvasStyle,
): SidePinBoard {
  const byId = new Map(objects.map((object) => [object.id, object]));
  const lines = new Map<string, SideLine | null>();
  const lineFor = (object: InteractiveCanvasObject, side: Anchor) => {
    const key = `${object.id}|${side}`;
    if (!lines.has(key)) lines.set(key, sideLine(object, side, canvasStyle));
    return lines.get(key)!;
  };
  // Each box's bounds and anchors are read once for the whole board.
  const boundsCache = new Map<string, CanvasBounds>();
  const boundsOf = (object: InteractiveCanvasObject) => {
    let bounds = boundsCache.get(object.id);
    if (!bounds) boundsCache.set(object.id, (bounds = connectionBoundsForObject(object, canvasStyle)));
    return bounds;
  };
  const anchorCache = new Map<string, CanvasPoint>();
  const anchorOf = (object: InteractiveCanvasObject, side: Anchor) => {
    const key = `${object.id}|${side}`;
    let point = anchorCache.get(key);
    if (!point) anchorCache.set(key, (point = pointForObjectAnchor(object, side, canvasStyle)));
    return point;
  };
  const groups = new Map<string, SideEnd[]>();
  for (const connection of connections) {
    if (connection.from.objectId === connection.to.objectId) continue;
    const fromObject = byId.get(connection.from.objectId);
    const toObject = byId.get(connection.to.objectId);
    if (!fromObject || !toObject) continue;
    const picked = autoPickAnchors(boundsOf(fromObject), boundsOf(toObject));
    for (const end of ["from", "to"] as const) {
      const endpoint = connection[end];
      if (endpoint.rowId !== undefined) continue;
      const [object, other] = end === "from" ? [fromObject, toObject] : [toObject, fromObject];
      const side = explicitAnchor(endpoint.anchor) ?? (end === "from" ? picked.startAnchor : picked.endAnchor);
      const ownLine = lineFor(object, side);
      if (!ownLine) continue;
      if (endpoint.position) {
        // A stored pin position holds its spot: the side's other ends keep clear of it.
        const at = pointForObjectPosition(object, endpoint.position, side, canvasStyle);
        if (at) {
          const key = `${object.id}|${side}`;
          const group = groups.get(key) ?? [];
          group.push({ key: `${connection.id}:${end}`, heading: at, fixedAt: ownLine.alongY ? at.y : at.x, saved: true });
          groups.set(key, group);
        }
        continue;
      }
      const waypoints = connection.waypoints ?? [];
      const alongY = isHorizontalAnchor(side);
      // The first stored bend off the stub's line: where the wire turns away.
      const fromEnd = end === "from" ? waypoints : [...waypoints].reverse();
      const stubLine = fromEnd[0] ? (alongY ? fromEnd[0][1] : fromEnd[0][0]) : 0;
      const bend = fromEnd.find(([x, y]) => Math.abs((alongY ? y : x) - stubLine) > WAYPOINT_ORTHOGONAL_EPSILON_PX) ?? fromEnd[0];
      // Where the far end sits before side pins.
      const farSide = explicitAnchor(connection[end === "from" ? "to" : "from"].anchor) ?? (end === "from" ? picked.endAnchor : picked.startAnchor);
      const farEnd = connection[end === "from" ? "to" : "from"];
      const farPoint = farEnd.rowId === undefined && !farEnd.position
        ? anchorOf(other, farSide)
        : farEndPoint(connection, end === "from" ? "to" : "from", other, object, farSide, canvasStyle) ?? centerOf(boundsOf(other));
      const far = waypoints.length > 0 ? null : farPoint;
      // Where the wire turns off this side's line: its nearest stored bend;
      // else, toward a far side that faces this one, about halfway (the
      // elbow's middle run); else at the far end, where it turns onto the far side.
      const facing = isHorizontalAnchor(farSide) === alongY && farSide !== side;
      const ownFixed = lineFor(object, side)!.fixed;
      const heading = bend
        ? { x: bend[0], y: bend[1] }
        : facing
          ? (alongY ? { x: (ownFixed + farPoint.x) / 2, y: farPoint.y } : { x: farPoint.x, y: (ownFixed + farPoint.y) / 2 })
          : farPoint;
      const key = `${object.id}|${side}`;
      const group = groups.get(key) ?? [];
      group.push({
        key: `${connection.id}:${end}`,
        heading,
        ...(far ? { straightTo: alongY ? far.y : far.x } : {}),
        ...(fromEnd[0] ? { fixedAt: stubLine, trunk: storedTrunk(waypoints, end), far: other.id } : {}),
      });
      groups.set(key, group);
    }
  }
  // Each object's wire ends in a fixed order, so wires that detour onto one
  // side are dealt different spare spots.
  const endsOf = new Map<string, string[]>();
  for (const connection of connections) {
    for (const end of ["from", "to"] as const) {
      const list = endsOf.get(connection[end].objectId) ?? [];
      list.push(`${connection.id}:${end}`);
      endsOf.set(connection[end].objectId, list);
    }
  }
  const placed = new Map<string, Map<string, SidePin>>();
  const pinsOn = (key: string, line: SideLine) => {
    if (!placed.has(key)) placed.set(key, placeSidePins(line, groups.get(key) ?? []));
    return placed.get(key)!;
  };
  const pointOn = (line: SideLine, at: number): CanvasPoint => (line.alongY ? { x: line.fixed, y: at } : { x: at, y: line.fixed });
  const footprints = new Map<InteractiveCanvasObject, CanvasBounds>();
  return {
    footprint(object) {
      let bounds = footprints.get(object);
      if (!bounds) footprints.set(object, (bounds = hitBoundsForObject(object, canvasStyle)));
      return bounds;
    },
    pin(object, side, wireId, end) {
      const line = lineFor(object, side);
      if (!line) return null;
      const span = [line.min, line.max] as const;
      const pins = pinsOn(`${object.id}|${side}`, line);
      const own = pins.get(`${wireId}:${end}`);
      if (own) return { point: pointOn(line, own.at), low: own.low, high: own.high, span };
      // The ends that could detour here: the object's ends not pinned on this
      // side, those on the two sides next to it first (a detour turns a
      // corner, it seldom goes round to the far side).
      const opposite: Record<Anchor, Anchor> = { top: "bottom", bottom: "top", left: "right", right: "left" };
      const sideOf = (key: string) => (["top", "right", "bottom", "left"] as const)
        .find((other) => groups.get(`${object.id}|${other}`)?.some((entry) => entry.key === key));
      const unpinned = (endsOf.get(object.id) ?? []).filter((key) => !pins.has(key));
      const others = [
        ...unpinned.filter((key) => sideOf(key) !== opposite[side]),
        ...unpinned.filter((key) => sideOf(key) === opposite[side]),
      ];
      const rank = others.indexOf(`${wireId}:${end}`);
      if (pins.size === 0 && rank < 0) {
        // A wire the document does not hold yet (a drag preview): a lone end.
        const lone = placeSidePins(line, [{ key: "lone", heading: pointOn(line, line.middle) }]).get("lone")!;
        return { point: pointOn(line, lone.at), low: lone.low, high: lone.high, span };
      }
      // A wire that detours onto this side: a spare spot, dealt by its place among the object's ends.
      const spares = spareSideSpots(line, [...pins.values()].map((pin) => pin.at), others.length);
      if (spares.length === 0) return null;
      return { point: pointOn(line, spares[Math.max(0, rank) % spares.length]!), low: 0, high: 0, span };
    },
  };
}


function detourPairs(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  connection: InteractiveCanvasConnection,
  startAnchor: Anchor,
  endAnchor: Anchor,
  anySide: boolean,
  canvasStyle: CanvasStyle,
  board?: SidePinBoard,
): DetourPair[] {
  const pinned = rowPinned(connection);
  const sidePin = (object: InteractiveCanvasObject, end: "from" | "to") => (side: Anchor) =>
    board?.pin(object, side, connection.id, end)?.point ?? null;
  const starts = detourEnds(fromObject, connection.from, startAnchor, pinned.start, anySide, canvasStyle, sidePin(fromObject, "from"));
  const ends = detourEnds(toObject, connection.to, endAnchor, pinned.end, anySide, canvasStyle, sidePin(toObject, "to"));
  const pairs: DetourPair[] = [];
  for (const from of starts) {
    for (const to of ends) {
      if (!anySide && from.side === startAnchor && to.side === endAnchor) continue;
      const elbow = routeElbow(from.point, to.point, from.side, to.side, canvasStyle.connectorCornerRadiusPx);
      pairs.push({ fromSide: from.side, toSide: to.side, start: from.point, end: to.point, elbow, length: polylineLength(elbow.points ?? []) });
    }
  }
  return pairs.sort((a, b) => a.length - b.length);
}

/**
 * Where one end of a detour may attach. A plain end: its own side when it
 * is steered and the search is not any-side, else every side, at its pin
 * or the side's middle (an any-side search drops the pin). A row end keeps
 * its pin on its side; an any-side search adds only the spare spots the
 * row's pins leave free (./row-endpoints.ts), so a detour never takes
 * another wire's pin or leaves the row.
 */
function detourEnds(
  object: InteractiveCanvasObject,
  endpoint: InteractiveCanvasConnection["from"],
  anchor: Anchor,
  room: EndRoom | null,
  anySide: boolean,
  canvasStyle: CanvasStyle,
  sidePin: (side: Anchor) => CanvasPoint | null = () => null,
): Array<{ readonly side: Anchor; readonly point: CanvasPoint }> {
  if (room?.row) {
    const bounds = connectionBoundsForObject(object, canvasStyle);
    const sideX = (side: Anchor) => (side === "left" ? bounds.x : bounds.x + bounds.width);
    const pin = pointForObjectPosition(object, endpoint.position, anchor, canvasStyle) ?? pointForObjectAnchor(object, anchor, canvasStyle);
    return [
      { side: anchor, point: pin },
      ...(anySide ? room.spare.map((spot) => ({ side: spot.side as Anchor, point: { x: sideX(spot.side), y: spot.y } })) : []),
    ];
  }
  const sides: Anchor[] = !anySide && explicitAnchor(endpoint.anchor) ? [anchor] : ["top", "right", "bottom", "left"];
  const position = anySide ? undefined : endpoint.position;
  return sides.map((side) => ({
    side,
    point: pointForObjectPosition(object, position, side, canvasStyle) ?? sidePin(side) ?? pointForObjectAnchor(object, side, canvasStyle),
  }));
}

/**
 * The first clear A* route over `pairs`, shortest elbow first, or null. Every
 * pair whose exits are clear gets a search: the one open pair can be the
 * longest, and a crossing route is drawn only when none is clear.
 */
function searchDetour(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  pairs: ReadonlyArray<DetourPair>,
  keepOut: KeepOut,
  canvasStyle: CanvasStyle,
  pinned: RowPinned,
): RoutedConnection | null {
  for (const pair of pairs) {
    if (!exitsClear(pair.start, pair.fromSide, pair.end, pair.toSide, keepOut)) continue;
    const route = routeOrthogonalAStar(
      fromObject, toObject, pair.start, pair.end, pair.fromSide, pair.toSide, aStarObstacles(keepOut), canvasStyle, pinned,
    );
    if (route && clearOfAll(route, keepOut, pinned)) return route;
  }
  return null;
}

/**
 * The shortest clear elbow among `pairs` that leaves and enters along its own
 * sides: two stubs that meet head on collapse into one run along the boxes'
 * edges, which leaves a side sideways.
 */
function clearElbow(pairs: ReadonlyArray<DetourPair>, keepOut: KeepOut, pinned: RowPinned = NO_ROW_ENDS): RoutedConnection | null {
  const pair = pairs.find(
    (candidate) => leavesAlongSides(candidate.elbow, candidate.fromSide, candidate.toSide) && clearOfAll(candidate.elbow, keepOut, pinned),
  );
  return pair ? pair.elbow : null;
}

function leavesAlongSides(route: RoutedConnection, fromSide: Anchor, toSide: Anchor): boolean {
  const points = route.points ?? [];
  if (points.length < 2) return false;
  const along = (from: CanvasPoint, to: CanvasPoint, side: Anchor) => {
    const normal = normalFor(side);
    return (to.x - from.x) * normal.x + (to.y - from.y) * normal.y > ROUTE_EPSILON;
  };
  return along(points[0]!, points[1]!, fromSide) && along(points[points.length - 1]!, points[points.length - 2]!, toSide);
}

/** The shortest clear elbow among `pairs`, else the first clear A* route. */
function clearDetour(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  pairs: ReadonlyArray<DetourPair>,
  keepOut: KeepOut,
  canvasStyle: CanvasStyle,
  pinned: RowPinned,
): RoutedConnection | null {
  return clearElbow(pairs, keepOut, pinned) ?? searchDetour(fromObject, toObject, pairs, keepOut, canvasStyle, pinned);
}

/** The last resort: the route through the fewest boxes, then the fewest own captions. */
function leastBlocked(
  routes: ReadonlyArray<RoutedConnection | null>,
  keepOut: KeepOut,
): RoutedConnection {
  let best: { route: RoutedConnection; boxes: number; captions: number } | null = null;
  for (const route of routes) {
    if (!route) continue;
    const blockers = routeBlockers(route.points ?? [], keepOut);
    const boxes = blockers.filter((blocker) => blocker.kind === "box").length;
    const captions = blockers.length - boxes;
    if (!best || boxes < best.boxes || (boxes === best.boxes && captions < best.captions)) {
      best = { route, boxes, captions };
    }
  }
  return best!.route;
}

/**
 * The boxes other than its ends that `connection`'s drawn route runs through,
 * judged as the router judges every route it tries (routeBlockers on the
 * drawn path, unrelated sections left out). Empty unless no clear route
 * exists and the router fell back to the least-blocked one.
 */
export function routeThroughBoxIds(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  storedConnection: InteractiveCanvasConnection,
  obstacles: ReadonlyArray<InteractiveCanvasObject>,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
  connections?: ReadonlyArray<InteractiveCanvasConnection>,
): string[] {
  if (fromObject.id === toObject.id) {
    // A self-loop is judged on the loop routeSelfLoop draws: the other boxes it runs through.
    const loop = routeSelfLoop(fromObject, storedConnection, obstacles, canvasStyle, connections);
    const others = { ...withoutSections(routeKeepOut(fromObject, toObject, loop.start, loop.end, obstacles, canvasStyle)), selves: [] };
    return routeBlockers(loop.points ?? [], others).filter((blocker) => blocker.kind === "box").map((blocker) => blocker.objectId);
  }
  const connection = withResolvedRowEnds(storedConnection, fromObject, toObject, canvasStyle, rowEndContext(obstacles, connections));
  const board = sidePinBoardFor(obstacles, connections, canvasStyle);
  const { start, end } = routeEnds(fromObject, toObject, connection, canvasStyle, board);
  const keepOut = { ...withoutSections(routeKeepOut(fromObject, toObject, start, end, obstacles, canvasStyle)), selves: [] };
  const route = routeConnectionPolyline(fromObject, toObject, connection, obstacles, canvasStyle, board);
  return routeBlockers(route.points ?? [], keepOut).filter((blocker) => blocker.kind === "box").map((blocker) => blocker.objectId);
}

/**
 * What the router would refuse to draw through for `connection` routed along
 * `waypoints`: the boxes and own captions the waypoint route crosses, or
 * `null` when no orthogonal route joins the corners to the ends. `route`
 * asks this in its points mode, so its refusal can name the box.
 */
export function waypointRouteBlockers(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  storedConnection: InteractiveCanvasConnection,
  waypoints: ReadonlyArray<[number, number]>,
  obstacles: ReadonlyArray<InteractiveCanvasObject>,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
  connections?: ReadonlyArray<InteractiveCanvasConnection>,
): RouteBlocker[] | null {
  // The proposed corners resolve as the drawn wire would: row pins for the
  // wire with these corners, and its stored bends moved to them.
  const proposed = { ...storedConnection, waypoints: waypoints.map(([x, y]) => [x, y] as [number, number]) };
  const connection = withResolvedRowEnds(proposed, fromObject, toObject, canvasStyle, rowEndContext(obstacles, connections));
  const { startAnchor, endAnchor, start, end } = routeEnds(fromObject, toObject, connection, canvasStyle, sidePinBoardFor(obstacles, connections, canvasStyle));
  const keepOut = { ...withoutSections(routeKeepOut(fromObject, toObject, start, end, obstacles, canvasStyle)), selves: [] };
  let fewest: RouteBlocker[] | null = null;
  routeWaypoints(start, end, (connection.waypoints ?? []).map(([x, y]) => ({ x, y })), startAnchor, endAnchor, {
    fromObject,
    toObject,
    canSlideStart: !connection.from.position,
    canSlideEnd: !connection.to.position,
    canvasStyle,
  }, (route) => {
    const blockers = routeBlockers(route.points ?? [], keepOut);
    if (!fewest || blockers.length < fewest.length) fewest = blockers;
    return blockers.length === 0;
  });
  return fewest;
}

/**
 * Cheap live-preview route from a fixed object side to a free world point.
 *
 * This intentionally avoids the A* obstacle pass so connector-create pointer
 * frames stay light, but it reuses the same rounded/end-gap path construction
 * as real connectors.
 */
export function routeConnectionToPoint(
  fromObject: InteractiveCanvasObject,
  fromAnchor: Anchor,
  point: CanvasPoint,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
): RoutedConnection {
  const start = pointForObjectAnchor(fromObject, fromAnchor, canvasStyle);
  const endAnchor = freePointEndAnchor(start, point);
  const cornerRadiusPx = canvasStyle.connectorCornerRadiusPx;

  if (isStraightFromAnchorToPoint(start, point, fromAnchor)) {
    return routedConnectionFromPoints([start, point], start, point, fromAnchor, endAnchor);
  }

  return withCornerRadius(
    routeFreePointElbow(start, point, fromAnchor, endAnchor, cornerRadiusPx),
    cornerRadiusPx,
  );
}

/** Returns the relative-position anchor point for `bounds`, or null when `position` is absent. */
function pointForPosition(bounds: CanvasBounds, position?: [number, number]): CanvasPoint | null {
  if (!position) return null;
  const [rx, ry] = position;
  return { x: bounds.x + rx * bounds.width, y: bounds.y + ry * bounds.height };
}

/**
 * The world point of an end pinned at `position`. A pin in the rows of an
 * icon's own caption would start the wire in its text, because the band is
 * wider than the glyph column the pin is relative to: a pin on the column's
 * side that leaves sideways moves up onto the glyph's side, a pin on the
 * band's bottom edge stays, and any other pin inside the band moves down to
 * that edge, where the bottom anchor sits.
 */
function pointForObjectPosition(
  object: InteractiveCanvasObject,
  position: [number, number] | undefined,
  anchor: Anchor,
  canvasStyle: CanvasStyle,
): CanvasPoint | null {
  const bounds = connectionBoundsForObject(object, canvasStyle);
  const point = pointForPosition(bounds, position);
  const band = point && captionBandBounds(object, canvasStyle);
  if (!point || !band || point.y <= band.y + ROUTE_EPSILON) return point;
  const onSide =
    Math.abs(point.x - bounds.x) <= ROUTE_EPSILON ||
    Math.abs(point.x - (bounds.x + bounds.width)) <= ROUTE_EPSILON;
  if (onSide && isHorizontalAnchor(anchor)) {
    const glyphHeight = band.y - bounds.y;
    return { x: point.x, y: band.y - Math.min(STRAIGHT_EDGE_MARGIN_PX, glyphHeight / 2) };
  }
  return boundsStrictlyContain(band, point) ? { x: point.x, y: band.y + band.height } : point;
}

/** Validates a connection's `waypoints` are a usable (2+) polyline; returns null otherwise. */
function validWaypoints(
  waypoints: InteractiveCanvasConnection["waypoints"],
): CanvasPoint[] | null {
  if (!waypoints || waypoints.length < 1) return null;
  return waypoints.map(([x, y]) => ({ x, y }));
}

/** Builds a RoutedConnection from an explicit start -> waypoints -> end polyline. */
function routeWaypoints(
  start: CanvasPoint,
  end: CanvasPoint,
  waypoints: CanvasPoint[],
  startAnchor: Anchor,
  endAnchor: Anchor,
  endpointContext?: WaypointEndpointContext,
  accept: (route: RoutedConnection) => boolean = () => true,
): RoutedConnection | null {
  for (const endpoints of waypointEndpointCandidates(
    start,
    end,
    waypoints,
    startAnchor,
    endAnchor,
    endpointContext,
  )) {
    const points = dedupeConsecutivePoints([endpoints.start, ...waypoints, endpoints.end]);
    if (!isOrthogonalPolyline(points, WAYPOINT_ORTHOGONAL_EPSILON_PX)) continue;
    const route = routedConnectionFromPoints(points, endpoints.start, endpoints.end, startAnchor, endAnchor);
    if (accept(route)) return route;
  }
  return null;
}

type WaypointEndpointContext = {
  fromObject: InteractiveCanvasObject;
  toObject: InteractiveCanvasObject;
  canSlideStart: boolean;
  canSlideEnd: boolean;
  canvasStyle: CanvasStyle;
};

function waypointEndpointCandidates(
  start: CanvasPoint,
  end: CanvasPoint,
  waypoints: CanvasPoint[],
  startAnchor: Anchor,
  endAnchor: Anchor,
  endpointContext?: WaypointEndpointContext,
): Array<{ start: CanvasPoint; end: CanvasPoint }> {
  const candidates: Array<{ start: CanvasPoint; end: CanvasPoint }> = [];
  const addCandidate = (candidateStart: CanvasPoint, candidateEnd: CanvasPoint) => {
    if (
      candidates.some(
        (candidate) =>
          pointsAlmostEqual(candidate.start, candidateStart, ROUTE_EPSILON) &&
          pointsAlmostEqual(candidate.end, candidateEnd, ROUTE_EPSILON),
      )
    ) {
      return;
    }
    candidates.push({ start: candidateStart, end: candidateEnd });
  };

  if (endpointContext?.canSlideStart && endpointContext.canSlideEnd) {
    const straightEndpoints = exactStraightAnchoredPoints(
      endpointContext.fromObject,
      endpointContext.toObject,
      start,
      end,
      startAnchor,
      endAnchor,
      AUTO_ROUTE_ALIGNMENT_TOLERANCE_PX,
      endpointContext.canvasStyle,
    );
    if (straightEndpoints) addCandidate(straightEndpoints[0], straightEndpoints[1]);
  }

  addCandidate(start, end);

  if (endpointContext) {
    const firstWaypoint = waypoints[0];
    const lastWaypoint = waypoints[waypoints.length - 1];
    addCandidate(
      endpointContext.canSlideStart && firstWaypoint
        ? reconcileWaypointEndpoint(start, firstWaypoint, endpointContext.fromObject, startAnchor, endpointContext.canvasStyle)
        : start,
      endpointContext.canSlideEnd && lastWaypoint
        ? reconcileWaypointEndpoint(end, lastWaypoint, endpointContext.toObject, endAnchor, endpointContext.canvasStyle)
        : end,
    );
  }

  return candidates;
}

function reconcileWaypointEndpoint(
  endpoint: CanvasPoint,
  adjacent: CanvasPoint,
  object: InteractiveCanvasObject,
  anchor: Anchor,
  canvasStyle: CanvasStyle,
): CanvasPoint {
  if (isOrthogonalSegment(endpoint, adjacent, WAYPOINT_ORTHOGONAL_EPSILON_PX)) {
    return endpoint;
  }

  const span = edgeSlideSpan(object, anchor, canvasStyle);
  if (!span) return endpoint;
  const candidate = isHorizontalAnchor(anchor)
    ? { x: span.fixed, y: adjacent.y }
    : { x: adjacent.x, y: span.fixed };
  const slideCoordinate = isHorizontalAnchor(anchor) ? candidate.y : candidate.x;
  if (
    slideCoordinate < span.min - WAYPOINT_ORTHOGONAL_EPSILON_PX ||
    slideCoordinate > span.max + WAYPOINT_ORTHOGONAL_EPSILON_PX
  ) {
    return endpoint;
  }
  return candidate;
}

function isOrthogonalPolyline(points: ReadonlyArray<CanvasPoint>, epsilon: number): boolean {
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!;
    const current = points[index]!;
    if (!isOrthogonalSegment(previous, current, epsilon)) return false;
  }
  return true;
}

function isOrthogonalSegment(start: CanvasPoint, end: CanvasPoint, epsilon: number): boolean {
  const dx = Math.abs(end.x - start.x);
  const dy = Math.abs(end.y - start.y);
  return dx <= epsilon || dy <= epsilon;
}

/**
 * Attempts an obstacle-avoiding orthogonal route via the vendored BlockSuite
 * A* path generator (D33 thread B). The caller passes already-filtered extra
 * obstacle bounds; the endpoint bounds are still supplied separately so the
 * generated route does not cut through either owner shape.
 * Returns null (letting the caller fall back to the simple elbow route) when
 * the generator can't produce a usable multi-point path.
 */
function routeOrthogonalAStar(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  start: CanvasPoint,
  end: CanvasPoint,
  startAnchor: Anchor,
  endAnchor: Anchor,
  extraObstacleBounds: ReadonlyArray<CanvasBounds>,
  canvasStyle: CanvasStyle,
  pinned: RowPinned = NO_ROW_ENDS,
): RoutedConnection | null {
  const extraObstacles = extraObstacleBounds.map(toObstacle);

  let waypoints: Array<[number, number]>;
  try {
    const generator = new PathGenerator();
    const generated = generator.tryGenerateOrthogonalConnectorPath(
      {
        startBound: toObstacle(connectionBoundsForObject(fromObject, canvasStyle)),
        endBound: toObstacle(connectionBoundsForObject(toObject, canvasStyle)),
        startPoint: [start.x, start.y],
        endPoint: [end.x, end.y],
        obstacles: extraObstacles,
        endLanes: pinned.start?.row === true || pinned.end?.row === true || pinned.start?.lanes === true || pinned.end?.lanes === true,
      },
      normalForVec(startAnchor),
      normalForVec(endAnchor),
    );
    if (generated instanceof PathfindingError) return null;
    waypoints = generated;
  } catch {
    return null;
  }

  if (waypoints.length < 2) return null;

  const points = dedupeConsecutivePoints(waypoints.map(([x, y]) => ({ x, y })));
  if (points.length < 2) return null;
  const straightPoints = isNearStraightPolyline(points, AUTO_ROUTE_ALIGNMENT_TOLERANCE_PX)
    ? exactStraightAnchoredPoints(
        fromObject,
        toObject,
        start,
        end,
        startAnchor,
        endAnchor,
        AUTO_ROUTE_ALIGNMENT_TOLERANCE_PX,
        canvasStyle,
        pinned,
      )
    : null;
  const routedPoints = straightPoints ?? points;
  const routedStart = routedPoints[0]!;
  const routedEnd = routedPoints[routedPoints.length - 1]!;

  return routedConnectionFromPoints(routedPoints, routedStart, routedEnd, startAnchor, endAnchor);
}

/**
 * What a route must keep out of: every node but the two endpoints and their
 * ancestor sections, each as its hit footprint (hitBoundsForObject: the box,
 * the glyph and the whole caption band, band width included), so a wire never
 * runs through another node's caption. The endpoints keep their connection
 * bounds (the A* start and end bounds), so anchors do not move. A node whose
 * footprint holds an endpoint is skipped: the route could not leave it.
 */
function routingObstacleBounds(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  start: CanvasPoint,
  end: CanvasPoint,
  obstacles: ReadonlyArray<InteractiveCanvasObject>,
  canvasStyle: CanvasStyle,
  board?: SidePinBoard,
): KeepOutRect[] {
  const excludedIds = new Set<string>([fromObject.id, toObject.id]);
  collectAncestorIds(fromObject.id, excludedIds, obstacles);
  collectAncestorIds(toObject.id, excludedIds, obstacles);

  return obstacles
    .filter((object) => !excludedIds.has(object.id))
    .map((object) => ({
      id: object.id,
      bounds: board ? board.footprint(object) : hitBoundsForObject(object, canvasStyle),
      section: object.type === "section",
    }))
    .filter(({ bounds }) => !boundsStrictlyContain(bounds, start) && !boundsStrictlyContain(bounds, end));
}

function routeStraightIfAligned(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  start: CanvasPoint,
  end: CanvasPoint,
  startAnchor: Anchor,
  endAnchor: Anchor,
  canvasStyle: CanvasStyle,
  pinned: RowPinned,
): RoutedConnection | null {
  const points = exactStraightAnchoredPoints(
    fromObject,
    toObject,
    start,
    end,
    startAnchor,
    endAnchor,
    AUTO_ROUTE_ALIGNMENT_TOLERANCE_PX,
    canvasStyle,
    pinned,
  );
  if (!points) return null;
  return routedConnectionFromPoints(points, points[0], points[1], startAnchor, endAnchor);
}

function exactStraightAnchoredPoints(
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  start: CanvasPoint,
  end: CanvasPoint,
  startAnchor: Anchor,
  endAnchor: Anchor,
  tolerance: number,
  canvasStyle: CanvasStyle,
  pinned: RowPinned = NO_ROW_ENDS,
): [CanvasPoint, CanvasPoint] | null {
  const axis = straightRouteAxis(start, end, tolerance);
  if (!axis || !anchorsFaceAlongAxis(start, end, startAnchor, endAnchor, axis)) return null;

  // A row end keeps near its pin: it slides only as far as its row lets it
  // (./row-endpoints.ts), never onto another wire's pin.
  const startSpan = pinnedSpan(edgeSlideSpan(fromObject, startAnchor, canvasStyle), pinned.start, start, startAnchor);
  const endSpan = pinnedSpan(edgeSlideSpan(toObject, endAnchor, canvasStyle), pinned.end, end, endAnchor);
  if (!startSpan || !endSpan) return null;

  const overlapMin = Math.max(startSpan.min, endSpan.min);
  const overlapMax = Math.min(startSpan.max, endSpan.max);
  if (overlapMin > overlapMax + ROUTE_EPSILON) return null;

  if (axis === "horizontal") {
    const averageY = (start.y + end.y) / 2;
    const y = clamp(averageY, overlapMin, overlapMax);
    return [
      { x: startSpan.fixed, y },
      { x: endSpan.fixed, y },
    ];
  }

  const averageX = (start.x + end.x) / 2;
  const x = clamp(averageX, overlapMin, overlapMax);
  return [
    { x, y: startSpan.fixed },
    { x, y: endSpan.fixed },
  ];
}

/** `span` narrowed to how far a row end may slide off its pin `point`; as it is for an end on no row. */
function pinnedSpan(
  span: EdgeSlideSpan | null,
  slide: { readonly up: number; readonly down: number } | null,
  point: CanvasPoint,
  anchor: Anchor,
): EdgeSlideSpan | null {
  if (!span || !slide) return span;
  const at = isHorizontalAnchor(anchor) ? point.y : point.x;
  const min = Math.max(span.min, at - slide.up);
  const max = Math.min(span.max, at + slide.down);
  return min > max ? { ...span, min: at, max: at } : { ...span, min, max };
}

type EdgeSlideSpan = {
  fixed: number;
  min: number;
  max: number;
};

function edgeSlideSpan(
  object: InteractiveCanvasObject,
  anchor: Anchor,
  canvasStyle: CanvasStyle,
): EdgeSlideSpan | null {
  const bounds = connectionBoundsForObject(object, canvasStyle);
  const polygon = outlinePolygon(object, canvasStyle);
  const fixed = edgeFixedCoordinate(bounds, anchor);
  const slideCoordinate = isHorizontalAnchor(anchor) ? "y" : "x";
  let min = Infinity;
  let max = -Infinity;

  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index]!;
    const b = polygon[(index + 1) % polygon.length]!;
    if (!segmentLiesOnAnchorEdge(a, b, anchor, fixed)) continue;

    const aSlide = a[slideCoordinate];
    const bSlide = b[slideCoordinate];
    min = Math.min(min, aSlide, bSlide);
    max = Math.max(max, aSlide, bSlide);
  }

  if (!Number.isFinite(min) || !Number.isFinite(max) || max - min <= ROUTE_EPSILON) {
    return null;
  }

  const margin = Math.min(STRAIGHT_EDGE_MARGIN_PX, (max - min) / 2);
  return {
    fixed,
    min: min + margin,
    max: max - margin,
  };
}

function edgeFixedCoordinate(bounds: CanvasBounds, anchor: Anchor): number {
  if (anchor === "left") return bounds.x;
  if (anchor === "right") return bounds.x + bounds.width;
  if (anchor === "top") return bounds.y;
  return bounds.y + bounds.height;
}

function segmentLiesOnAnchorEdge(
  a: CanvasPoint,
  b: CanvasPoint,
  anchor: Anchor,
  fixed: number,
): boolean {
  if (isHorizontalAnchor(anchor)) {
    return (
      Math.abs(a.x - fixed) <= ROUTE_EPSILON &&
      Math.abs(b.x - fixed) <= ROUTE_EPSILON &&
      Math.abs(a.y - b.y) > ROUTE_EPSILON
    );
  }
  return (
    Math.abs(a.y - fixed) <= ROUTE_EPSILON &&
    Math.abs(b.y - fixed) <= ROUTE_EPSILON &&
    Math.abs(a.x - b.x) > ROUTE_EPSILON
  );
}

function straightRouteAxis(
  start: CanvasPoint,
  end: CanvasPoint,
  tolerance: number,
): "horizontal" | "vertical" | null {
  const dx = Math.abs(end.x - start.x);
  const dy = Math.abs(end.y - start.y);
  if (dy <= tolerance && dx > ROUTE_EPSILON) return "horizontal";
  if (dx <= tolerance && dy > ROUTE_EPSILON) return "vertical";
  return null;
}

function anchorsFaceAlongAxis(
  start: CanvasPoint,
  end: CanvasPoint,
  startAnchor: Anchor,
  endAnchor: Anchor,
  axis: "horizontal" | "vertical",
): boolean {
  if (axis === "horizontal") {
    return end.x >= start.x
      ? startAnchor === "right" && endAnchor === "left"
      : startAnchor === "left" && endAnchor === "right";
  }
  return end.y >= start.y
    ? startAnchor === "bottom" && endAnchor === "top"
    : startAnchor === "top" && endAnchor === "bottom";
}

function pointAt(points: ReadonlyArray<CanvasPoint>, index: number): CanvasPoint {
  const point = points[index];
  invariant(point !== undefined, "routing: point index out of range");
  return point;
}

function isNearStraightPolyline(points: ReadonlyArray<CanvasPoint>, tolerance: number): boolean {
  if (points.length <= 2) return true;
  const start = pointAt(points, 0);
  const end = pointAt(points, points.length - 1);
  return points.slice(1, -1).every((point) => distanceToSegment(point, start, end) <= tolerance);
}

function polylineCrossesObstacles(
  points: ReadonlyArray<CanvasPoint>,
  obstacleBounds: ReadonlyArray<CanvasBounds>,
): boolean {
  if (points.length < 2 || obstacleBounds.length === 0) return false;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (start === undefined || end === undefined) continue;
    for (const bounds of obstacleBounds) {
      if (segmentCrossesInterior(start, end, bounds)) return true;
    }
  }
  return false;
}

/** Total length of `points` inside the closed `bounds` (edge runs count). */
function polylineLengthInBounds(points: ReadonlyArray<CanvasPoint>, bounds: CanvasBounds): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    // Routes are orthogonal: clip each run to the rect on its own axis.
    const overlapX = Math.min(Math.max(a.x, b.x), bounds.x + bounds.width) - Math.max(Math.min(a.x, b.x), bounds.x);
    const overlapY = Math.min(Math.max(a.y, b.y), bounds.y + bounds.height) - Math.max(Math.min(a.y, b.y), bounds.y);
    if (overlapX < 0 || overlapY < 0) continue;
    total += Math.abs(a.y - b.y) <= ROUTE_EPSILON ? overlapX : Math.abs(a.x - b.x) <= ROUTE_EPSILON ? overlapY : Math.hypot(overlapX, overlapY);
  }
  return total;
}

function polylineLength(points: ReadonlyArray<CanvasPoint>): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) total += distance(points[index - 1]!, points[index]!);
  return total;
}

function segmentCrossesInterior(
  start: CanvasPoint,
  end: CanvasPoint,
  bounds: CanvasBounds,
  epsilon = 0.5,
): boolean {
  const left = bounds.x + epsilon;
  const right = bounds.x + bounds.width - epsilon;
  const top = bounds.y + epsilon;
  const bottom = bounds.y + bounds.height - epsilon;
  if (left >= right || top >= bottom) return false;

  const dx = end.x - start.x;
  const dy = end.y - start.y;
  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) <= ROUTE_EPSILON) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  return (
    clip(-dx, start.x - left) &&
    clip(dx, right - start.x) &&
    clip(-dy, start.y - top) &&
    clip(dy, bottom - start.y) &&
    t1 > ROUTE_EPSILON &&
    t0 < 1 - ROUTE_EPSILON
  );
}

function routedConnectionFromPoints(
  points: CanvasPoint[],
  start: CanvasPoint,
  end: CanvasPoint,
  startAnchor: Anchor,
  endAnchor: Anchor,
): RoutedConnection {
  return {
    path: roundedPolylinePath(points),
    start,
    end,
    labelPoint: polylineHalfwayPoint(points),
    startAnchor,
    endAnchor,
    points,
  };
}

function toObstacle(bounds: CanvasBounds): OrthogonalObstacle {
  return { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height };
}

/** Whether `point` lies strictly inside `bounds` (border contact does not count). */
function boundsStrictlyContain(bounds: CanvasBounds, point: CanvasPoint): boolean {
  return (
    point.x > bounds.x &&
    point.x < bounds.x + bounds.width &&
    point.y > bounds.y &&
    point.y < bounds.y + bounds.height
  );
}

/** Walks `objects`' parent chain from `objectId` upward, adding each ancestor id to `into`. */
function collectAncestorIds(
  objectId: string,
  into: Set<string>,
  objects: ReadonlyArray<InteractiveCanvasObject>,
): void {
  // The last object with an id wins.
  const parentOf = (id: string): string | null => {
    for (let index = objects.length - 1; index >= 0; index -= 1) {
      if (objects[index]!.id === id) return objects[index]!.parentId ?? null;
    }
    return null;
  };
  let current = parentOf(objectId);
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    into.add(current);
    current = parentOf(current);
  }
}

function normalForVec(anchor: Anchor): [number, number] {
  const normal = normalFor(anchor);
  return [normal.x, normal.y];
}

function explicitAnchor(anchor: InteractiveCanvasConnection["from"]["anchor"]): Anchor | null {
  if (anchor === "top" || anchor === "right" || anchor === "bottom" || anchor === "left") {
    return anchor;
  }
  return null;
}

export function pointForAnchor(bounds: CanvasBounds, anchor: Anchor): CanvasPoint {
  if (anchor === "top") return { x: bounds.x + bounds.width / 2, y: bounds.y };
  if (anchor === "right") return { x: bounds.x + bounds.width, y: bounds.y + bounds.height / 2 };
  if (anchor === "bottom") return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height };
  return { x: bounds.x, y: bounds.y + bounds.height / 2 };
}

/** World point of `object`'s `anchor` port; `canvasStyle` sizes below-band captions (default style when omitted). */
export function pointForObjectAnchor(
  object: InteractiveCanvasObject,
  anchor: Anchor,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
): CanvasPoint {
  const anchors = getConnectionAnchors(object, canvasStyle);
  const fallback = () => pointForAnchor(connectionBoundsForObject(object, canvasStyle), anchor);
  if (anchor === "top") return anchors[0]?.point ?? fallback();
  if (anchor === "bottom") return anchors[1]?.point ?? fallback();
  if (anchor === "left") return anchors[2]?.point ?? fallback();
  return anchors[3]?.point ?? fallback();
}

/** The four side-anchor points for a bounds, in a stable ["top","right","bottom","left"] order. */
export function anchorPoints(bounds: CanvasBounds): Record<Anchor, CanvasPoint> {
  return {
    top: pointForAnchor(bounds, "top"),
    right: pointForAnchor(bounds, "right"),
    bottom: pointForAnchor(bounds, "bottom"),
    left: pointForAnchor(bounds, "left"),
  };
}

/** Picks the side anchor of `bounds` whose border midpoint is closest to `point`. */
export function nearestAnchor(bounds: CanvasBounds, point: CanvasPoint): Anchor {
  const points = anchorPoints(bounds);
  let closest: Anchor = "top";
  let closestDistance = Infinity;
  for (const anchor of ["top", "right", "bottom", "left"] as Anchor[]) {
    const candidate = points[anchor];
    const d = Math.hypot(candidate.x - point.x, candidate.y - point.y);
    if (d < closestDistance) {
      closestDistance = d;
      closest = anchor;
    }
  }
  return closest;
}

/** `object`'s port anchor nearest `point`; `canvasStyle` sizes below-band captions (default style when omitted). */
export function nearestObjectAnchor(
  object: InteractiveCanvasObject,
  point: CanvasPoint,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
): Anchor {
  const anchors = getConnectionAnchors(object, canvasStyle);
  const entries: Array<[Anchor, CanvasPoint | undefined]> = [
    ["top", anchors[0]?.point],
    ["bottom", anchors[1]?.point],
    ["left", anchors[2]?.point],
    ["right", anchors[3]?.point],
  ];
  let closest: Anchor = "top";
  let closestDistance = Infinity;
  for (const [anchor, candidate] of entries) {
    if (!candidate) continue;
    const d = Math.hypot(candidate.x - point.x, candidate.y - point.y);
    if (d < closestDistance) {
      closestDistance = d;
      closest = anchor;
    }
  }
  return closest;
}

function normalFor(anchor: Anchor): CanvasPoint {
  if (anchor === "top") return { x: 0, y: -1 };
  if (anchor === "right") return { x: 1, y: 0 };
  if (anchor === "bottom") return { x: 0, y: 1 };
  return { x: -1, y: 0 };
}

function addScaled(point: CanvasPoint, normal: CanvasPoint, distance: number): CanvasPoint {
  return { x: point.x + normal.x * distance, y: point.y + normal.y * distance };
}

function routeElbow(
  start: CanvasPoint,
  end: CanvasPoint,
  startAnchor: Anchor,
  endAnchor: Anchor,
  cornerRadiusPx: number,
  gridMiddle = false,
  laneRank = 0,
): RoutedConnection {
  const stubStart = addScaled(start, normalFor(startAnchor), MIN_STUB);
  const stubEnd = addScaled(end, normalFor(endAnchor), MIN_STUB);
  const corners = elbowCorners(stubStart, stubEnd, startAnchor, endAnchor, gridMiddle, [start, end], laneRank);
  // A grid lane inside a stub (close boxes) shortens that stub to the lane.
  const along = (anchor: Anchor, point: CanvasPoint) => (isHorizontalAnchor(anchor) ? point.x : point.y);
  const inside = (anchor: Anchor, from: CanvasPoint, stub: CanvasPoint, corner: CanvasPoint | undefined) =>
    corner !== undefined && gridMiddle
      && (along(anchor, corner) - along(anchor, from)) * (along(anchor, stub) - along(anchor, corner)) > 0;
  const startStub = inside(startAnchor, start, stubStart, corners[0]) ? [] : [stubStart];
  const endStub = inside(endAnchor, end, stubEnd, corners[corners.length - 1]) ? [] : [stubEnd];
  // Close objects (and the quick-connect ghost under a create drag) put the
  // two 24px stubs past each other, so the elbow doubles back a few px.
  const points = collapseShortReversingRuns(
    dedupeConsecutivePoints([start, ...startStub, ...corners, ...endStub, end]),
    cornerRadiusPx,
    true,
  );

  return routedConnectionFromPoints(points, start, end, startAnchor, endAnchor);
}

function routeFreePointElbow(
  start: CanvasPoint,
  end: CanvasPoint,
  startAnchor: Anchor,
  endAnchor: Anchor,
  cornerRadiusPx: number,
): RoutedConnection {
  const stubStart = addScaled(start, normalFor(startAnchor), MIN_STUB);
  const stubEnd = addScaled(end, normalFor(endAnchor), MIN_STUB);
  const corners = elbowCorners(stubStart, stubEnd, startAnchor, endAnchor);
  const points = collapseShortReversingRuns(
    dedupeConsecutivePoints([start, stubStart, ...corners, stubEnd, end]),
    cornerRadiusPx,
  );

  return routedConnectionFromPoints(points, start, end, startAnchor, endAnchor);
}

/**
 * Drops the vertex of every exact reversal (a run that doubles straight back)
 * whose shorter side is under max(bend radius, MIN_REVERSAL_RUN_PX).
 * `keepEndDirections` refuses a collapse that would flip the first or last
 * segment — i.e. leave or enter an anchored object through its own body.
 */
function collapseShortReversingRuns(
  points: CanvasPoint[],
  cornerRadiusPx: number,
  keepEndDirections = false,
): CanvasPoint[] {
  const collapseBelowPx = Math.max(cornerRadiusPx, MIN_REVERSAL_RUN_PX);
  const result = [...points];
  let index = 1;
  while (index < result.length - 1) {
    const previous = result[index - 1]!;
    const current = result[index]!;
    const next = result[index + 1]!;
    const incoming = { x: current.x - previous.x, y: current.y - previous.y };
    const outgoing = { x: next.x - current.x, y: next.y - current.y };
    const cross = incoming.x * outgoing.y - incoming.y * outgoing.x;
    const dot = incoming.x * outgoing.x + incoming.y * outgoing.y;

    if (Math.abs(cross) > ROUTE_EPSILON || dot >= -ROUTE_EPSILON) {
      index += 1;
      continue;
    }

    const incomingLength = Math.hypot(incoming.x, incoming.y);
    const outgoingLength = Math.hypot(outgoing.x, outgoing.y);
    const segmentCount = result.length - 1;
    const effectiveIncomingLength =
      index - 1 === 0 ? Math.max(0, incomingLength - END_GAP) : incomingLength;
    const effectiveOutgoingLength =
      index === segmentCount - 1 ? Math.max(0, outgoingLength - END_GAP) : outgoingLength;

    const flipsStart = index === 1 && outgoingLength > incomingLength + ROUTE_EPSILON;
    const flipsEnd = index === segmentCount - 1 && incomingLength > outgoingLength + ROUTE_EPSILON;
    if (
      Math.min(effectiveIncomingLength, effectiveOutgoingLength) >
        collapseBelowPx + ROUTE_EPSILON ||
      (keepEndDirections && (flipsStart || flipsEnd))
    ) {
      index += 1;
      continue;
    }

    result.splice(index, 1);
    const deduped = dedupeConsecutivePoints(result);
    result.length = 0;
    result.push(...deduped);
    index = Math.max(1, index - 1);
  }
  return result;
}

function freePointEndAnchor(start: CanvasPoint, end: CanvasPoint): Anchor {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "left" : "right";
  return dy >= 0 ? "top" : "bottom";
}

function isStraightFromAnchorToPoint(
  start: CanvasPoint,
  end: CanvasPoint,
  startAnchor: Anchor,
): boolean {
  if (isHorizontalAnchor(startAnchor)) {
    if (Math.abs(start.y - end.y) > ROUTE_EPSILON) return false;
    return end.x >= start.x ? startAnchor === "right" : startAnchor === "left";
  }

  if (Math.abs(start.x - end.x) > ROUTE_EPSILON) return false;
  return end.y >= start.y ? startAnchor === "bottom" : startAnchor === "top";
}

/** The shortest stub (px) a grid-lane elbow leaves at a close box's side. */
const SHORT_STUB_PX = 8;

function elbowCorners(
  stubStart: CanvasPoint,
  stubEnd: CanvasPoint,
  startAnchor: Anchor,
  endAnchor: Anchor,
  gridMiddle = false,
  ends?: readonly [CanvasPoint, CanvasPoint],
  laneRank = 0,
): CanvasPoint[] {
  const startHorizontal = isHorizontalAnchor(startAnchor);
  const endHorizontal = isHorizontalAnchor(endAnchor);
  // The middle lane between two stubs: halfway, or with `gridMiddle` the grid
  // lane nearest halfway that lies between them, when one does. Else, for
  // close boxes, the grid lane nearest halfway that keeps a short stub
  // (PIN_GAP_PX) at both ends; the caller shortens the stubs to it.
  // `laneRank` 1 takes the next grid lane, for when the nearest is blocked.
  const middle = (a: number, b: number, a0?: number, b0?: number) => {
    const half = (a + b) / 2;
    if (!gridMiddle) return half;
    const [low, high] = a0 === undefined || b0 === undefined
      ? [Math.min(a, b), Math.max(a, b)]
      : [Math.min(a0, b0) + SHORT_STUB_PX, Math.max(a0, b0) - SHORT_STUB_PX];
    const between = (lane: number) => lane >= Math.min(a, b) && lane <= Math.max(a, b);
    const lanes: number[] = [];
    for (let lane = Math.ceil(low / AGENT_GRID) * AGENT_GRID; lane <= high; lane += AGENT_GRID) lanes.push(lane);
    // Lanes between the stubs first, then those that shorten a stub; nearest halfway first.
    lanes.sort((p, q) => Number(between(q)) - Number(between(p)) || Math.abs(p - half) - Math.abs(q - half) || q - p);
    return lanes[laneRank] ?? lanes[0] ?? half;
  };

  if (startHorizontal && endHorizontal) {
    if (stubStart.y === stubEnd.y) return [];
    // Both ends leave the same way (a C round both cards): with `gridMiddle`
    // the outer run moves out to the next grid lane past both stubs.
    if (gridMiddle && startAnchor === endAnchor) {
      const lane = startAnchor === "left"
        ? Math.floor(Math.min(stubStart.x, stubEnd.x) / AGENT_GRID) * AGENT_GRID
        : Math.ceil(Math.max(stubStart.x, stubEnd.x) / AGENT_GRID) * AGENT_GRID;
      return [{ x: lane, y: stubStart.y }, { x: lane, y: stubEnd.y }];
    }
    const midX = middle(stubStart.x, stubEnd.x, ends?.[0].x, ends?.[1].x);
    return [
      { x: midX, y: stubStart.y },
      { x: midX, y: stubEnd.y },
    ];
  }

  if (!startHorizontal && !endHorizontal) {
    if (stubStart.x === stubEnd.x) return [];
    const midY = middle(stubStart.y, stubEnd.y, ends?.[0].y, ends?.[1].y);
    return [
      { x: stubStart.x, y: midY },
      { x: stubEnd.x, y: midY },
    ];
  }

  return startHorizontal
    ? [{ x: stubEnd.x, y: stubStart.y }]
    : [{ x: stubStart.x, y: stubEnd.y }];
}

function isHorizontalAnchor(anchor: Anchor): boolean {
  return anchor === "left" || anchor === "right";
}

/**
 * Builds the rendered SVG path from a polyline, rounding interior corners and
 * pulling the first/last points back by END_GAP along their own segment's
 * tangent — FigJam connectors never touch the target border (theme/tokens.ts
 * CONNECTOR_END_GAP_PX). The pullback only affects the drawn path: the caller
 * still receives the true anchor points in `RoutedConnection.start`/`.end`,
 * so the connector still visually aims directly at the anchor, it just stops
 * short of it.
 */
function roundedPolylinePath(
  points: CanvasPoint[],
  cornerRadiusPx: number = CONNECTOR_ELBOW_CORNER_RADIUS_PX,
): string {
  if (points.length < 2) {
    const point = points[0] ?? { x: 0, y: 0 };
    return `M ${point.x} ${point.y}`;
  }

  const renderPoints = withEndGap(points);
  const firstPoint = pointAt(renderPoints, 0);

  let path = `M ${firstPoint.x} ${firstPoint.y}`;
  for (let index = 1; index < renderPoints.length - 1; index += 1) {
    const previous = pointAt(renderPoints, index - 1);
    const corner = pointAt(renderPoints, index);
    const next = pointAt(renderPoints, index + 1);
    const radius = Math.min(cornerRadiusPx, distance(previous, corner) / 2, distance(corner, next) / 2);

    if (radius <= 0) {
      path += ` L ${corner.x} ${corner.y}`;
      continue;
    }

    const enterPoint = pointToward(corner, previous, radius);
    const exitPoint = pointToward(corner, next, radius);
    path += ` L ${enterPoint.x} ${enterPoint.y} Q ${corner.x} ${corner.y} ${exitPoint.x} ${exitPoint.y}`;
  }

  const end = pointAt(renderPoints, renderPoints.length - 1);
  return `${path} L ${end.x} ${end.y}`;
}

/**
 * Returns a copy of `points` with the first and last points pulled back by
 * END_GAP toward their neighbor (i.e. shortened along the path's own
 * tangent). Falls back to the original point when the adjacent segment is
 * degenerate (zero length) or shorter than the gap itself (keeps at least a
 * hairline-visible stub rather than collapsing/inverting the segment).
 */
/** Steps each rounded corner is sampled at when a route is judged as drawn. */
const CORNER_SAMPLES = 8;

/**
 * The polyline roundedPolylinePath paints for `points`: the end gaps, and
 * each corner's quadratic arc sampled into short chords. A chord lies on the
 * inside of its arc, so a box the arc reaches is crossed by a chord too.
 */
function drawnPolyline(points: ReadonlyArray<CanvasPoint>, cornerRadiusPx: number): CanvasPoint[] {
  if (points.length < 3 || cornerRadiusPx <= 0) return [...points];
  const render = withEndGap([...points]);
  const drawn: CanvasPoint[] = [render[0]!];
  for (let index = 1; index < render.length - 1; index += 1) {
    const previous = render[index - 1]!;
    const corner = render[index]!;
    const next = render[index + 1]!;
    const radius = Math.min(cornerRadiusPx, distance(previous, corner) / 2, distance(corner, next) / 2);
    if (radius <= 0) {
      drawn.push(corner);
      continue;
    }
    const enter = pointToward(corner, previous, radius);
    const exit = pointToward(corner, next, radius);
    for (let step = 0; step <= CORNER_SAMPLES; step += 1) {
      const t = step / CORNER_SAMPLES;
      const a = (1 - t) * (1 - t);
      const b = 2 * t * (1 - t);
      const c = t * t;
      drawn.push({ x: a * enter.x + b * corner.x + c * exit.x, y: a * enter.y + b * corner.y + c * exit.y });
    }
  }
  drawn.push(render[render.length - 1]!);
  return drawn;
}

function withEndGap(points: CanvasPoint[]): CanvasPoint[] {
  if (points.length < 2) return points;
  const result = [...points];
  const first = pointAt(result, 0);
  const afterFirst = pointAt(result, 1);
  const last = pointAt(result, result.length - 1);
  const beforeLast = pointAt(result, result.length - 2);

  const startSegmentLength = distance(first, afterFirst);
  const endSegmentLength = distance(beforeLast, last);
  const startGap = Math.min(END_GAP, startSegmentLength / 2);
  const endGap = Math.min(END_GAP, endSegmentLength / 2);

  result[0] = pointToward(first, afterFirst, startGap);
  result[result.length - 1] = pointToward(last, beforeLast, endGap);
  return result;
}

function pointToward(from: CanvasPoint, to: CanvasPoint, length: number): CanvasPoint {
  const segmentLength = distance(from, to);
  if (segmentLength === 0) return from;
  const scale = length / segmentLength;
  return {
    x: from.x + (to.x - from.x) * scale,
    y: from.y + (to.y - from.y) * scale,
  };
}

/**
 * The EFFECTIVE label-chip center for a connection — the single reader every
 * chip consumer goes through (stage SVG chip, HTML overlay chip, static-SVG
 * export, the inline label editor's anchor, painted bounds, and label
 * placement), so the drawn chip and every judgement about it can never
 * disagree.
 *
 * Without `connection.labelPosition` this is exactly `routed.labelPoint`,
 * the route's arc-length midpoint — the pre-S1.1 behavior, unchanged.
 *
 * With a pin, the routed polyline is walked to arc-length fraction `along`
 * and the point is pushed `offset` px perpendicular to the LOCAL segment
 * direction there. Positive offset is LEFT of travel (from → to): in this
 * y-down world the unit normal is `(dy, -dx)`, so on a left-to-right run a
 * positive offset lifts the chip upward.
 *
 * Degenerate routes (a single point, or every segment zero-length) have no
 * direction to offset along, so they fall back to `routed.labelPoint`. A
 * defensive clamp keeps `along` in range for callers that skipped the
 * validator (drafts, tests).
 */
export function labelPointFor(
  routed: RoutedConnection,
  connection: Pick<InteractiveCanvasConnection, "labelPosition"> | undefined,
): CanvasPoint {
  const pin = connection?.labelPosition;
  if (!pin || !Number.isFinite(pin.along)) return routed.labelPoint;

  const points = routed.points ?? [routed.start, routed.end];
  const segments: Array<{ start: CanvasPoint; end: CanvasPoint; length: number }> = [];
  let totalLength = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index]!;
    const end = points[index + 1]!;
    const length = distance(start, end);
    if (length === 0) continue;
    totalLength += length;
    segments.push({ start, end, length });
  }
  if (segments.length === 0) return routed.labelPoint;

  const along = clamp(pin.along, 0, 1);
  const targetLength = totalLength * along;
  let traveled = 0;
  let hit = segments[segments.length - 1]!;
  let distanceIntoSegment = hit.length;
  for (const segment of segments) {
    if (traveled + segment.length >= targetLength) {
      hit = segment;
      distanceIntoSegment = targetLength - traveled;
      break;
    }
    traveled += segment.length;
  }

  const base = pointToward(hit.start, hit.end, distanceIntoSegment);
  const offset = pin.offset;
  if (offset === undefined || !Number.isFinite(offset) || offset === 0) return base;

  // Left-hand normal of the local travel direction, y-down: (dy, -dx).
  const dx = (hit.end.x - hit.start.x) / hit.length;
  const dy = (hit.end.y - hit.start.y) / hit.length;
  return { x: base.x + dy * offset, y: base.y - dx * offset };
}

function polylineHalfwayPoint(points: CanvasPoint[]): CanvasPoint {
  const segments = [];
  let totalLength = 0;

  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    if (start === undefined || end === undefined) continue;
    const length = distance(start, end);
    if (length === 0) continue;
    totalLength += length;
    segments.push({ start, end, length });
  }

  if (segments.length === 0) return points[0] ?? { x: 0, y: 0 };

  const halfwayLength = totalLength / 2;
  let traveled = 0;
  for (const segment of segments) {
    if (traveled + segment.length >= halfwayLength) {
      const distanceIntoSegment = halfwayLength - traveled;
      return pointToward(segment.start, segment.end, distanceIntoSegment);
    }
    traveled += segment.length;
  }

  const finalSegment = segments[segments.length - 1];
  invariant(finalSegment !== undefined, "routing: polylineHalfwayPoint has no segments");
  return finalSegment.end;
}

function dedupeConsecutivePoints(points: CanvasPoint[]): CanvasPoint[] {
  return points.filter((point, index) => {
    const previous = points[index - 1];
    return !previous || previous.x !== point.x || previous.y !== point.y;
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function distanceToSegment(point: CanvasPoint, start: CanvasPoint, end: CanvasPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= ROUTE_EPSILON) return distance(point, start);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return distance(point, {
    x: start.x + t * dx,
    y: start.y + t * dy,
  });
}

function distance(a: CanvasPoint, b: CanvasPoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function pointsAlmostEqual(a: CanvasPoint, b: CanvasPoint, epsilon: number): boolean {
  return Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon;
}
