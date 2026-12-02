import type { CanvasPoint } from "../../../state/geometry";
import { TRIANGLE_OUTLINE, trianglePoints } from "../../geometry";
import { SILHOUETTE_LAYER_STYLE, shapeObjectDef } from "../base";
import type { ShapeDef } from "../shape-def";
import { resolveTrueOutlineStrokeWidth } from "../../../theme/tokens";

function pointsAttribute(points: CanvasPoint[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

/**
 * Triangle (W5) — a single SVG polygon tracing the isosceles-triangle
 * silhouette (connectors/connection-cascade.ts trianglePoints, the same true
 * outline connector attachment uses), painted behind the label/body content;
 * the button trim stays fully transparent so only one outline is visible.
 * Direction: "down" flips apex-to-base vertically (legacy `triangleDirection`);
 * anything else (including absent `direction`) is "up".
 */
const triangleShapeDef: ShapeDef = {
  type: "triangle",
  shape: "triangle",
  buttonBorder: "suppressed",
  outline: TRIANGLE_OUTLINE,
  silhouette: {
    className: "interactive-canvas-object-triangle",
    silhouette: (h, { object, colors, strokeWidth, canvasStyle }) => {
      const direction: "up" | "down" = object.direction === "down" ? "down" : "up";
      const localBounds = { x: 0, y: 0, width: object.geometry.width, height: object.geometry.height };
      const points = pointsAttribute(trianglePoints(localBounds, direction));
      return h.svg
          .attr("aria-hidden", "true")
          .class("interactive-canvas-true-outline-silhouette")
          .attr("data-canvas-shape-silhouette", "triangle")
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
   * Moved from CanvasStage's grouped rule (triangle shares this
   * transparent-button treatment with octagon).
   */
  css: `
        .interactive-canvas-object-triangle {
          border: none;
          border-radius: 0;
          background: transparent !important;
          box-shadow: none;
          overflow: visible;
        }
`,
  catalog: { label: "Triangle", keywords: ["triangle", "shape"] },
};

export const triangleDef = shapeObjectDef(triangleShapeDef);
