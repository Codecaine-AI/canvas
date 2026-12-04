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

/** One end with its row turned into a side and a pin, or left on the card edge. */
function resolvedEnd(
  endpoint: CanvasConnectionEndpoint,
  object: InteractiveCanvasObject,
  other: InteractiveCanvasObject,
  canvasStyle: CanvasStyle,
): CanvasConnectionEndpoint {
  const resolution = rowEndResolution(endpoint, object, other, canvasStyle);
  if (resolution === null) return endpoint;
  if (resolution.kind === "card-edge") {
    const { rowId: _rowId, ...plain } = endpoint;
    return plain;
  }
  const bounds = connectionBoundsForObject(object, canvasStyle);
  return {
    ...endpoint,
    anchor: resolution.side,
    position: [resolution.side === "left" ? 0 : 1, bounds.height > 0 ? (resolution.y - bounds.y) / bounds.height : 0.5],
  };
}

/**
 * `connection` as the router draws it: each row end a side and a pin on its
 * row, or a plain end on the card edge (see the module doc). A connection
 * with no row end is returned as it is.
 */
export function withResolvedRowEnds(
  connection: InteractiveCanvasConnection,
  fromObject: InteractiveCanvasObject,
  toObject: InteractiveCanvasObject,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
): InteractiveCanvasConnection {
  if (connection.from.rowId === undefined && connection.to.rowId === undefined) return connection;
  return {
    ...connection,
    from: resolvedEnd(connection.from, fromObject, toObject, canvasStyle),
    to: resolvedEnd(connection.to, toObject, fromObject, canvasStyle),
  };
}
