import type { Html } from "@effect/ui/html";

import type { SnapGuide } from "./snapping";
import { worldToScreen, type ViewportState } from "../../../viewport";

export interface SnapGuideLineArgs {
  readonly viewport: ViewportState;
  readonly guide: SnapGuide;
}

/**
 * Screen-space 1px alignment guide line, projected from a world-space
 * SnapGuide (position + perpendicular span). Drawn in the untransformed
 * overlay slot so the line stays crisp at any zoom level.
 */
export const SnapGuideLine = <M>(h: Html.H<M>, { viewport, guide }: SnapGuideLineArgs) => {
  if (guide.axis === "x") {
    const top = worldToScreen(viewport, { x: guide.position, y: guide.span.start });
    const bottom = worldToScreen(viewport, { x: guide.position, y: guide.span.end });
    return h.div.attr("data-canvas-snap-guide", "x").style({
      position: "absolute",
      left: `${top.x}px`,
      top: `${Math.min(top.y, bottom.y)}px`,
      width: "1px",
      height: `${Math.abs(bottom.y - top.y)}px`,
      background: "var(--interactive-canvas-guide)",
      pointerEvents: "none",
    });
  }
  const left = worldToScreen(viewport, { x: guide.span.start, y: guide.position });
  const right = worldToScreen(viewport, { x: guide.span.end, y: guide.position });
  return h.div.attr("data-canvas-snap-guide", "y").style({
    position: "absolute",
    left: `${Math.min(left.x, right.x)}px`,
    top: `${left.y}px`,
    width: `${Math.abs(right.x - left.x)}px`,
    height: "1px",
    background: "var(--interactive-canvas-guide)",
    pointerEvents: "none",
  });
};
