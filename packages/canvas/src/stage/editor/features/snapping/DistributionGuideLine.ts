import type { Html } from "@effect/ui/html";

import { DISTRIBUTION_TICK_BAR, type DistributionGuideSegment } from "./snapping";
import { worldToScreen, type ViewportState } from "../../../viewport";
import { stageMarkColors, type CanvasStyle } from "../../../../theme/canvas-style";

export interface DistributionGuideLineArgs {
  readonly viewport: ViewportState;
  readonly segment: DistributionGuideSegment;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

/**
 * Equal-spacing ("distribution") guide segment from the ported AFFiNE
 * snap-overlay algorithm (W3b): a pink line (the board's design-system
 * color.pink.solid, stageMarkColors; decision 56) spanning one equalized gap,
 * with short perpendicular tick bars at both ends (upstream's end-tick style,
 * DISTRIBUTION_TICK_BAR view px). Segments arrive in world space on
 * InteractionOverlay.distributionGuides; drawn here as one small SVG per
 * segment so they pan/zoom with the stage.
 */
export const DistributionGuideLine = <M>(h: Html.H<M>, args: DistributionGuideLineArgs) => {
  const { viewport, segment } = args;
  const { distribution } = stageMarkColors(args.style);
  const a = worldToScreen(viewport, { x: segment.x1, y: segment.y1 });
  const b = worldToScreen(viewport, { x: segment.x2, y: segment.y2 });
  const horizontal = Math.abs(a.y - b.y) <= Math.abs(a.x - b.x);
  const half = DISTRIBUTION_TICK_BAR / 2;
  const tickA = horizontal
    ? `M ${a.x} ${a.y - half} L ${a.x} ${a.y + half}`
    : `M ${a.x - half} ${a.y} L ${a.x + half} ${a.y}`;
  const tickB = horizontal
    ? `M ${b.x} ${b.y - half} L ${b.x} ${b.y + half}`
    : `M ${b.x - half} ${b.y} L ${b.x + half} ${b.y}`;
  return h.svg
    .attr("data-canvas-distribution-guide", "")
    .attr("aria-hidden", "true")
    .style({ position: "absolute", left: "0", top: "0", overflow: "visible", pointerEvents: "none" })
    .children(
      h.path
        .attr("d", `M ${a.x} ${a.y} L ${b.x} ${b.y} ${tickA} ${tickB}`)
        .attr("fill", "none")
        .attr("stroke", distribution)
        .attr("stroke-width", "2"),
    );
};
