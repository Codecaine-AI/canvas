/**
 * Painted-extent measurement for canvas documents.
 *
 * An object's *painted* picture is larger than its geometry rect: icon
 * captions render below the glyph box, section title chips float at the
 * frame's top-left corner, connections route as elbow polylines that can
 * detour far outside their endpoints' bboxes, and labeled connections carry
 * a label chip at the route's halfway point. Cameras that promise "nothing
 * painted is cut off" must be computed from these extents, not from geometry
 * rects — so this module measures them with the SAME primitives the renderer
 * draws with: the production router (connectors/routing.ts routeConnection),
 * the below-band text slot (objects/text-slots.ts belowExtendedBoundsPx),
 * the section chip geometry (objects/section/title-chip-geometry.ts), and
 * the shared label-chip rect (connectors/label-chip.ts
 * connectionLabelChipRect). Pure, deterministic, Node-safe — no DOM.
 */

import { cardinalityEndBounds, cardinalityEnds } from "../connectors/cardinality";
import { connectionLabelChipRect } from "../connectors/label-chip";
import { routeConnection } from "../connectors/routing";
import { entityCardBounds, isEntity } from "../objects/entity/layout";
import { placedLabelPoint } from "../connectors/label-placement";
import { belowExtendedBoundsPx } from "../objects/text-slots";
import { sectionTitleChipWorldRect } from "../objects/section/title-chip-geometry";
import { titleChipHasContent } from "../objects/section/title-chip-layout";
import { normalizeCanvasStyle, type CanvasStyle } from "../theme/canvas-style";
import {
  cardinalityNotationOf,
  type InteractiveCanvasConnection,
  type InteractiveCanvasDocument,
  type InteractiveCanvasObject,
} from "../state/schema";

/** Axis-aligned world-space rect. Structurally identical to CanvasBounds. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Smallest rect containing both inputs. */
export function unionRects(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** Whether two rects overlap at all (touching edges count). */
export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

/**
 * The world-space painted extent of one object: its geometry rect, plus the
 * below-glyph caption band for below-text types (icon captions — the name
 * — render under the glyph box, unclamped), plus — for a section whose
 * header carries a title or icon — the natural-size
 * (scale 1) title chip. Chip counter-scale at a specific camera zoom is the
 * caller's concern (see render/views.ts): world-space painted bounds are
 * measured at zoom 1. `canvasStyle` (partial bags normalized) sizes the title
 * chip the way the renderer draws it. An entity card's extent is the box its
 * layout gives, the pill when collapsed.
 */
export function objectPaintedBounds(
  object: InteractiveCanvasObject,
  canvasStyle?: Partial<CanvasStyle>,
): Rect {
  // An entity card paints the box its rows give (objects/entity/layout.ts).
  if (isEntity(object)) return entityCardBounds(object);
  // belowExtendedBoundsPx returns the glyph box ∪ caption band (the name
  // lines, sized in the style's name font) in object-local
  // coordinates (glyph box alone for types without a below band, or when
  // the band is empty/hidden).
  const local = belowExtendedBoundsPx(object, normalizeCanvasStyle(canvasStyle));
  let rect: Rect = {
    x: object.geometry.x + local.x,
    y: object.geometry.y + local.y,
    width: local.width,
    height: local.height,
  };
  const style = normalizeCanvasStyle(canvasStyle);
  if (object.type === "section" && titleChipHasContent(object, style)) {
    rect = unionRects(rect, sectionTitleChipWorldRect(object, 1, style));
  }
  return rect;
}

/** Bounding box of a routed polyline's vertices. */
function polylineBounds(points: ReadonlyArray<{ x: number; y: number }>): Rect | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function routedConnectionBounds(
  document: InteractiveCanvasDocument,
  connection: InteractiveCanvasConnection,
  objectsById: ReadonlyMap<string, InteractiveCanvasObject>,
  obstacles: ReadonlyArray<InteractiveCanvasObject>,
  canvasStyle: CanvasStyle,
): Rect | null {
  const fromObject = objectsById.get(connection.from.objectId);
  const toObject = objectsById.get(connection.to.objectId);
  if (!fromObject || !toObject) return null;

  const routed = routeConnection(fromObject, toObject, connection, obstacles, canvasStyle, document.connections);
  const points = routed.points && routed.points.length > 0
    ? routed.points
    : [routed.start, routed.end];
  let rect = polylineBounds(points);
  if (!rect) return null;

  const label = connection.label?.trim() ? connection.label : null;
  // The chip is measured where it is DRAWN — its placed point
  // (connectors/label-placement.ts). A pinned chip that
  // sits off the wire still counts toward the painted extent — at the size
  // the style draws it (connectors/label-chip.ts: a 26px mono chip in the
  // schematic themes, the 30px sans chip in figjam).
  if (label) {
    rect = unionRects(rect, connectionLabelChipRect(label, placedLabelPoint(routed, connection, document, canvasStyle), canvasStyle));
  }
  // The cardinality marks at the ends: a text mark sits beside the wire, and a
  // crow's foot spreads across it.
  for (const end of cardinalityEnds(routed, connection, cardinalityNotationOf(document), canvasStyle)) {
    const marks = cardinalityEndBounds(end);
    if (marks) rect = unionRects(rect, marks);
  }
  return rect;
}

/**
 * The world-space painted extent of one connection: the bounding box of its
 * production-routed polyline (elbow corners, obstacle detours and all) plus
 * its label chip when labeled and its cardinality marks. Routes against the WHOLE document's objects —
 * the same obstacle set the live board routes against — so the measured route
 * is the drawn route. Returns null when either endpoint object is missing.
 * `canvasStyle` (partial bags normalized) sizes the label chip.
 */
export function connectionPaintedBounds(
  document: InteractiveCanvasDocument,
  connection: InteractiveCanvasConnection,
  canvasStyle?: Partial<CanvasStyle>,
): Rect | null {
  const objectsById = new Map(document.objects.map((object) => [object.id, object]));
  return routedConnectionBounds(document, connection, objectsById, document.objects, normalizeCanvasStyle(canvasStyle));
}

/**
 * World-space union of the painted extents of the targeted content —
 * everything when `targetIds` is omitted. Targets select objects by id (and
 * may name connection ids directly); every connection touching a targeted
 * object is measured too, since its painted route belongs to the target's
 * picture even when the far endpoint is not targeted.
 *
 * Falls back to the document's page rect (or the default board size) when
 * nothing is targeted or the document is empty.
 */
export function paintedBounds(
  document: InteractiveCanvasDocument,
  targetIds?: ReadonlySet<string>,
  canvasStyle?: Partial<CanvasStyle>,
): Rect {
  const objectsById = new Map(document.objects.map((object) => [object.id, object]));
  const targetObjects = targetIds
    ? document.objects.filter((object) => targetIds.has(object.id))
    : document.objects;
  const targetObjectIds = new Set(targetObjects.map((object) => object.id));

  let rect: Rect | null = null;
  const add = (candidate: Rect | null) => {
    if (!candidate) return;
    rect = rect ? unionRects(rect, candidate) : candidate;
  };

  for (const object of targetObjects) add(objectPaintedBounds(object, canvasStyle));
  const style = normalizeCanvasStyle(canvasStyle);

  for (const connection of document.connections) {
    const touchesTarget =
      !targetIds ||
      targetIds.has(connection.id) ||
      targetObjectIds.has(connection.from.objectId) ||
      targetObjectIds.has(connection.to.objectId);
    if (!touchesTarget) continue;
    add(routedConnectionBounds(document, connection, objectsById, document.objects, style));
  }

  return (
    rect ?? {
      x: 0,
      y: 0,
      width: document.size?.width ?? 1200,
      height: document.size?.height ?? 720,
    }
  );
}
