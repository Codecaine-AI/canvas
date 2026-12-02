import type { CanvasPoint } from "../../../state/geometry";
import { OCTAGON_OUTLINE, octagonPoints } from "../../geometry";
import { SILHOUETTE_LAYER_STYLE, shapeObjectDef } from "../base";
import type { ShapeDef } from "../shape-def";
import { resolveTrueOutlineStrokeWidth } from "../../../theme/tokens";

function pointsAttribute(points: CanvasPoint[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

/**
 * Octagon (Basic) — a single SVG polygon tracing the true 8-point outline
 * (flat-top orientation, connection-cascade.ts octagonPoints) so an explicit
 * stroke/fill traces the actual silhouette, not the bounding box.
 */
const octagonShapeDef: ShapeDef = {
  type: "octagon",
  shape: "octagon",
  buttonBorder: "suppressed",
  outline: OCTAGON_OUTLINE,
  silhouette: {
    className: "interactive-canvas-object-octagon",
    silhouette: (h, { object, colors, strokeWidth, canvasStyle }) => {
      const points = pointsAttribute(
        octagonPoints({ x: 0, y: 0, width: object.geometry.width, height: object.geometry.height }),
      );
      return h.svg
          .attr("aria-hidden", "true")
          .class("interactive-canvas-true-outline-silhouette")
          .attr("data-canvas-shape-silhouette", "octagon")
          .attr("viewBox", `0 0 ${object.geometry.width} ${object.geometry.height}`)
          .attr("preserveAspectRatio", "none")
          .style(SILHOUETTE_LAYER_STYLE)
          .children(
            h.polygon
              .attr("points", points)
              .attr("fill", colors.fill)
              .attr("stroke", colors.border)
              .attr("stroke-width", String(resolveTrueOutlineStrokeWidth(strokeWidth, canvasStyle)))
              .attr("stroke-linejoin", "round"),
          );
    },
  },
  /*
   * Moved from CanvasStage's grouped rule (octagon shares this
   * transparent-button treatment with triangle). Paint declarations moved
   * here; octagon carries no additional per-shape follow-up rule.
   */
  css: `
        .interactive-canvas-object-octagon {
          border: none;
          border-radius: 0;
          background: transparent !important;
          box-shadow: none;
          overflow: visible;
        }
`,
  catalog: { label: "Octagon", keywords: ["octagon", "polygon", "eight-sided"] },
};

export const octagonDef = shapeObjectDef(octagonShapeDef);
