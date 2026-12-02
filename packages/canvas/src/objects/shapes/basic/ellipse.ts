import { ELLIPSE_OUTLINE } from "../../geometry";
import { SILHOUETTE_LAYER_STYLE, shapeObjectDef } from "../base";
import type { ShapeDef } from "../shape-def";
import { resolveTrueOutlineStrokeWidth } from "../../../theme/tokens";

/**
 * Ellipse (W5, Wave A) — a true-outline SVG silhouette (an explicit stroke
 * traces the actual ellipse, not the bounding box) behind the slot text;
 * the button trim stays fully transparent so only one outline is visible.
 */
const ellipseShapeDef: ShapeDef = {
  type: "ellipse",
  shape: "ellipse",
  buttonBorder: "suppressed",
  outline: ELLIPSE_OUTLINE,
  silhouette: {
    className: "interactive-canvas-object-ellipse",
    silhouette: (h, { object, colors, strokeWidth, canvasStyle }) => h.svg
        .attr("aria-hidden", "true")
        .class("interactive-canvas-true-outline-silhouette")
        .attr("data-canvas-shape-silhouette", "ellipse")
        .attr("viewBox", `0 0 ${object.geometry.width} ${object.geometry.height}`)
        .attr("preserveAspectRatio", "none")
        .style(SILHOUETTE_LAYER_STYLE)
        .children(
          h.ellipse
            .attr("cx", "50%")
            .attr("cy", "50%")
            .attr("rx", "50%")
            .attr("ry", "50%")
            .attr("fill", colors.fill)
            .attr("stroke", colors.border)
            .attr("stroke-width", String(resolveTrueOutlineStrokeWidth(strokeWidth, canvasStyle))),
        ),
  },
  css: `
        .interactive-canvas-object-ellipse {
          border: none;
          border-radius: 0;
          background: transparent !important;
          box-shadow: none;
          overflow: visible;
        }
`,
  catalog: { label: "Ellipse", keywords: ["ellipse", "oval", "circle"] },
};

export const ellipseDef = shapeObjectDef(ellipseShapeDef);
