import type { Html } from "@effect/ui/html";
import { flat } from "@codecaine-ai/design-system";

import type { SpacingHint } from "./snapping";
import { worldToScreen, type ViewportState } from "../../../viewport";
import { stageMarkColors, type CanvasStyle } from "../../../../theme/canvas-style";

export interface SpacingChipsArgs {
  readonly viewport: ViewportState;
  /** Every spacing hint of the overlay. */
  readonly hints: readonly SpacingHint[];
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

/**
 * Small pill chips showing the px gap value, each centered on an equal-gap
 * segment (FigJam-style spacing hint): one chip per segment of each hint,
 * keyed `spacing-${hintIndex}-${index}`. A stage mark in the board's ink
 * (decision 56): the fill and border are the stage's ink variables
 * (theme/tokens.ts canvasSurfaceStyle), the text the ink itself; radius and
 * type are resolved design-system base tokens (the stage never reads host
 * CSS). React drew one hint per call; the chips of every hint now come from
 * one call so their keys stay apart among the overlay's siblings.
 */
export const SpacingChips = <M>(h: Html.H<M>, args: SpacingChipsArgs) => {
  const { viewport } = args;
  const { ink } = stageMarkColors(args.style);
  return args.hints.flatMap((hint, hintIndex) =>
    hint.segments.map((segment, index) => {
      const mid = (segment.start + segment.end) / 2;
      const center =
        hint.axis === "x"
          ? worldToScreen(viewport, { x: mid, y: segment.cross })
          : worldToScreen(viewport, { x: segment.cross, y: mid });
      return h.div
        .key(`spacing-${hintIndex}-${index}`)
        .attr("data-canvas-spacing-chip", "true")
        .style({
          position: "absolute",
          left: `${center.x}px`,
          top: `${center.y}px`,
          transform: "translate(-50%, -50%)",
          background: "var(--interactive-canvas-highlight)",
          color: ink,
          border: "1px solid var(--interactive-canvas-guide)",
          borderRadius: flat.base["radius.pill"],
          padding: "1px 6px",
          fontSize: flat.base["font.size.micro"],
          fontWeight: String(flat.base["font.weight.semibold"]),
          whiteSpace: "nowrap",
          pointerEvents: "none",
        })
        .children(String(Math.round(hint.gap)));
    }),
  );
};
