/**
 * Connector-tool hover target: which object shows its anchor dots while the
 * connector tool is armed and no gesture runs. Pure: the editor's `update`
 * keeps the hovered id in its Model and calls these on stage pointer moves.
 */
import { hitTestObjects } from "../../../interaction/hit-testing";
import { hitBoundsForObject } from "../../../objects/geometry";
import { sectionTitleChipWorldRect } from "../../../objects/section/title-chip-geometry";
import {
  ANCHOR_DOT_OFFSET_PX,
  HIT_TARGET_PX,
} from "../../../connectors/AnchorDots";
import type { CanvasTool } from "../../../state/actions";
import type { CanvasBounds, CanvasPoint } from "../../../state/geometry";
import type {
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
} from "../../../state/schema";
import type { CanvasStyle } from "../../../theme/canvas-style";

const SECTION_OUTLINE_HIT_SCREEN_PX = 10;
const HOVER_HALO_SCREEN_PX = ANCHOR_DOT_OFFSET_PX + HIT_TARGET_PX / 2 + 2;

type ResolveHoverTargetArgs = {
  document: InteractiveCanvasDocument;
  worldPoint: CanvasPoint;
  zoom?: number;
  /** Workspace canvas style (where section title chips sit). Default style when omitted. */
  canvasStyle?: CanvasStyle;
  previousHoveredObjectId?: string | null;
};

function safeZoom(zoom: number | undefined): number {
  return zoom && zoom > 0 ? zoom : 1;
}

function boundsContainPoint(bounds: CanvasBounds, point: CanvasPoint): boolean {
  return (
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height
  );
}

function sectionOutlineContainsPoint(
  section: InteractiveCanvasObject,
  point: CanvasPoint,
  zoom: number,
  canvasStyle: CanvasStyle | undefined,
): boolean {
  if (boundsContainPoint(sectionTitleChipWorldRect(section, zoom, canvasStyle), point)) return true;

  const bounds = hitBoundsForObject(section, canvasStyle);
  if (!boundsContainPoint(bounds, point)) return false;

  const tolerance = SECTION_OUTLINE_HIT_SCREEN_PX / zoom;
  const distanceToOutline = Math.min(
    point.x - bounds.x,
    bounds.x + bounds.width - point.x,
    point.y - bounds.y,
    bounds.y + bounds.height - point.y,
  );
  return distanceToOutline <= tolerance;
}

function hoverHitObject(
  document: InteractiveCanvasDocument,
  worldPoint: CanvasPoint,
  zoom: number,
  canvasStyle: CanvasStyle | undefined,
): InteractiveCanvasObject | null {
  const hit = hitTestObjects(document, worldPoint, { zoom, canvasStyle });
  if (!hit) return null;
  if (hit.type !== "section") return hit;
  return sectionOutlineContainsPoint(hit, worldPoint, zoom, canvasStyle) ? hit : null;
}

function expandedHitBoundsContainPoint(
  object: InteractiveCanvasObject,
  point: CanvasPoint,
  zoom: number,
  canvasStyle: CanvasStyle | undefined,
): boolean {
  const halo = HOVER_HALO_SCREEN_PX / zoom;
  const bounds = hitBoundsForObject(object, canvasStyle);
  return (
    point.x >= bounds.x - halo &&
    point.x <= bounds.x + bounds.width + halo &&
    point.y >= bounds.y - halo &&
    point.y <= bounds.y + bounds.height + halo
  );
}

export function resolveHoverTarget({
  document,
  worldPoint,
  zoom: rawZoom,
  canvasStyle,
  previousHoveredObjectId = null,
}: ResolveHoverTargetArgs): string | null {
  const zoom = safeZoom(rawZoom);
  const freshHit = hoverHitObject(document, worldPoint, zoom, canvasStyle);
  if (freshHit) return freshHit.id;

  if (!previousHoveredObjectId) return null;
  const previous = document.objects.find((object) => object.id === previousHoveredObjectId);
  if (!previous) return null;
  return expandedHitBoundsContainPoint(previous, worldPoint, zoom, canvasStyle)
    ? previous.id
    : null;
}

/**
 * The hovered object after a stage pointer move at `worldPoint`: null unless
 * the connector tool is armed, else the object under the pointer, with the
 * previous target kept while the pointer stays inside its anchor-dot halo.
 */
export function hoverTargetAfterMove(args: {
  document: InteractiveCanvasDocument;
  tool: CanvasTool;
  worldPoint: CanvasPoint;
  zoom: number;
  canvasStyle?: CanvasStyle;
  previousHoveredObjectId: string | null;
}): string | null {
  if (args.tool !== "connector") return null;
  return resolveHoverTarget(args);
}

/**
 * The hovered object after the tool or the document changed without a
 * pointer move: cleared when the connector tool is no longer armed, or when
 * the hovered object left the document.
 */
export function reconcileHoverTarget(
  hoveredObjectId: string | null,
  tool: CanvasTool,
  document: InteractiveCanvasDocument,
): string | null {
  if (hoveredObjectId === null) return null;
  if (tool !== "connector") return null;
  return document.objects.some((object) => object.id === hoveredObjectId) ? hoveredObjectId : null;
}
