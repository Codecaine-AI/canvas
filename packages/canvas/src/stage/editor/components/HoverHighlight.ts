/**
 * Screen-space hover outline for connector-mode object targeting.
 */
import type { Html } from "@effect/ui/html";

import { hitBoundsForObject } from "../../../objects/geometry";
import type { InteractiveCanvasDocument } from "../../../state/schema";
import { worldToScreen, type ViewportState } from "../../viewport";
import { stageMarkColors, type CanvasStyle } from "../../../theme/canvas-style";
import { resolveShapeCornerRadius } from "../../../theme/tokens";

const HIGHLIGHT_OUTSET_PX = 3;

export interface HoverHighlightArgs {
  readonly document: InteractiveCanvasDocument;
  readonly viewport: ViewportState;
  readonly objectId: string | null;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

/** The hovered object's outline, or null with no hovered object. */
export const HoverHighlight = <M>(h: Html.H<M>, args: HoverHighlightArgs) => {
  const { document: doc, viewport, objectId, style } = args;
  if (!objectId) return null;
  const object = doc.objects.find((item) => item.id === objectId);
  if (!object) return null;

  const bounds = hitBoundsForObject(object, style);
  const topLeft = worldToScreen(viewport, { x: bounds.x, y: bounds.y });
  const bottomRight = worldToScreen(viewport, {
    x: bounds.x + bounds.width,
    y: bounds.y + bounds.height,
  });

  return h.div
    .attr("data-canvas-hover-highlight", "true")
    .attr("data-canvas-object-id", object.id)
    .style({
      position: "absolute",
      left: `${topLeft.x - HIGHLIGHT_OUTSET_PX}px`,
      top: `${topLeft.y - HIGHLIGHT_OUTSET_PX}px`,
      width: `${bottomRight.x - topLeft.x + HIGHLIGHT_OUTSET_PX * 2}px`,
      height: `${bottomRight.y - topLeft.y + HIGHLIGHT_OUTSET_PX * 2}px`,
      // A stage mark: the board's accent (decision 56), as the selection outline.
      border: `1.5px solid ${stageMarkColors(style).accent}`,
      // Concentric with the shape's (screen-scaled) corner, pushed out by the outset.
      borderRadius: `${resolveShapeCornerRadius(object.style?.shape, style) * viewport.zoom + HIGHLIGHT_OUTSET_PX}px`,
      boxSizing: "border-box",
      opacity: "0.65",
      pointerEvents: "none",
    });
};
