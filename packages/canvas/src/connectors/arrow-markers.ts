import type { Html } from "@effect/ui/html";

import { ARROWHEAD_TIP_OVERSHOOT_RATIO, arrowheadStrokeRatio } from "./arrowhead";

export type ArrowMarkerDirection = "forward" | "back";

/**
 * Each mounted CanvasStage owns its arrowhead `<marker>` defs. Element ids are
 * page-global, so two stages showing the same document (an inline embed plus
 * its fullscreen viewer) must not share ids: `url(#id)` resolves to the first
 * match in the page, and a marker inside a hidden stage paints nothing. The
 * stage builds one per-instance scope with `arrowMarkerScope` and passes it
 * as `markerScope` to every connector and drag preview it draws.
 */

/** A stage-unique marker scope from the document id and a per-instance id. */
export function arrowMarkerScope(documentId: string, instanceId: string): string {
  return `${documentId}-${instanceId.replace(/[^A-Za-z0-9_-]/g, "")}`;
}

function arrowMarkerId(scope: string, direction: ArrowMarkerDirection): string {
  return `${scope}-arrow-${direction}`;
}

/** The `url(#…)` for the stage's marker in `scope`. */
export function arrowMarkerUrl(scope: string, direction: ArrowMarkerDirection): string {
  return `url(#${arrowMarkerId(scope, direction)})`;
}

export interface ArrowMarkerDefsArgs {
  readonly markerScope: string;
  /** The style's connector stroke width (CanvasStyle.connectorStrokeWidthPx). */
  readonly connectorStrokeWidthPx: number;
}

/**
 * The stage's `<defs>` with its two arrowhead markers. markerUnits defaults to
 * "strokeWidth", so the geometry is in units of the connector's own stroke
 * width: a solid triangle arrowRatio units long and wide (./arrowhead.ts: 5x
 * the style stroke, floored at the minimum head size; render/static-svg.ts
 * paints the same head). `fill="context-stroke"`: the head inherits the
 * referencing path's stroke, so per-connection colors and selection
 * recoloring need no per-color marker defs.
 */
export const ArrowMarkerDefs = <M>(h: Html.H<M>, args: ArrowMarkerDefsArgs) => {
  const arrowRatio = arrowheadStrokeRatio(args.connectorStrokeWidthPx);
  const head = `M 0 0 L ${arrowRatio} ${arrowRatio / 2} L 0 ${arrowRatio} Z`;
  const marker = (direction: ArrowMarkerDirection, orient: string) =>
    h.marker
      .key(direction)
      .attr("id", arrowMarkerId(args.markerScope, direction))
      .attr("markerHeight", String(arrowRatio))
      .attr("markerWidth", String(arrowRatio))
      .attr("orient", orient)
      .attr("refX", String(arrowRatio - ARROWHEAD_TIP_OVERSHOOT_RATIO))
      .attr("refY", String(arrowRatio / 2))
      .children(h.path.attr("d", head).attr("fill", "context-stroke"));
  return h.defs.children(marker("forward", "auto"), marker("back", "auto-start-reverse"));
};
