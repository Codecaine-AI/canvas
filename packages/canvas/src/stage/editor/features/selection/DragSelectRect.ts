/**
 * Screen-space rectangle for an active drag-select gesture: a stage mark in
 * the board's ink (decision 56), never the app theme's `--primary`.
 */
import type { Html } from "@effect/ui/html";

import type { CanvasBounds } from "../../../../state/geometry";
import { stageMarkColors, type CanvasStyle } from "../../../../theme/canvas-style";
import { worldToScreen, type ViewportState } from "../../../viewport";

export interface DragSelectRectArgs {
  readonly viewport: ViewportState;
  readonly bounds: CanvasBounds;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

export const DragSelectRect = <M>(h: Html.H<M>, args: DragSelectRectArgs) => {
  const { viewport, bounds } = args;
  const { ink } = stageMarkColors(args.style);
  const topLeft = worldToScreen(viewport, { x: bounds.x, y: bounds.y });
  const bottomRight = worldToScreen(viewport, {
    x: bounds.x + bounds.width,
    y: bounds.y + bounds.height,
  });
  return h.div.attr("data-canvas-drag-select", "true").style({
    position: "absolute",
    left: `${topLeft.x}px`,
    top: `${topLeft.y}px`,
    width: `${bottomRight.x - topLeft.x}px`,
    height: `${bottomRight.y - topLeft.y}px`,
    border: `1px solid ${ink}`,
    background: `color-mix(in oklab, ${ink} 12%, transparent)`,
    pointerEvents: "none",
  });
};
