import type { Html } from "@effect/ui/html";

import type { CanvasBounds } from "../../../../state/geometry";
import { worldToScreen, type ViewportState } from "../../../viewport";
import { stageMarkColors, type CanvasStyle } from "../../../../theme/canvas-style";

export interface PlacePreviewArgs {
  readonly viewport: ViewportState;
  readonly bounds: CanvasBounds;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

/** Ghost preview outline for an in-progress armed-tool placement (4.2.2): a stage mark in the board's ink (decision 56). */
export const PlacePreview = <M>(h: Html.H<M>, args: PlacePreviewArgs) => {
  const { viewport, bounds, style } = args;
  const { ink } = stageMarkColors(style);
  const topLeft = worldToScreen(viewport, { x: bounds.x, y: bounds.y });
  const bottomRight = worldToScreen(viewport, {
    x: bounds.x + bounds.width,
    y: bounds.y + bounds.height,
  });
  return h.div.attr("data-canvas-place-preview", "true").style({
    position: "absolute",
    left: `${topLeft.x}px`,
    top: `${topLeft.y}px`,
    width: `${bottomRight.x - topLeft.x}px`,
    height: `${bottomRight.y - topLeft.y}px`,
    border: `1.5px dashed ${ink}`,
    // The placed shape's corner radius, at screen scale.
    borderRadius: `${style.shapeCornerRadiusPx * viewport.zoom}px`,
    background: `color-mix(in oklab, ${ink} 8%, transparent)`,
    pointerEvents: "none",
  });
};
