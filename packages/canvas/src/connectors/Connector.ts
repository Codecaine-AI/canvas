/**
 * Connector view functions: the routed connection path, and the selection
 * trim for endpoint and bend editing.
 *
 * Stroke width, ink, label chip (size, font, colors, corner radius) and elbow
 * bend radius come from the resolved canvas style (`style`, theme/canvas-style.ts);
 * the chip's geometry is shared with the static renderer and the agent lints
 * (./label-chip.ts). The selection trim is a stage mark in the board's colors
 * (decision 56, stageMarkColors, resolved hex): accent pills and rings,
 * board-surface endpoint bodies. The static renderer draws no selection trim.
 *
 * Input: these views carry `data-canvas-connection-id`, `data-canvas-endpoint`
 * and `data-canvas-bend-segment` and no handlers. The stage input mount
 * resolves a pointer press or a double click (the React `onDoubleClick`, which
 * surfaced editConnectionLabel) from those attributes.
 */
import type { Html } from "@effect/ui/html";

import {
  cardinalityNotationOf,
  connectionArrow,
  type InteractiveCanvasConnection,
  type InteractiveCanvasDocument,
  type InteractiveCanvasObject,
} from "../state/schema";
import { connectorBendSegments } from "./bend-editing";
import { cardinalityEnds, cardinalityMarkElement, type CardinalityEnd, type CardinalityPaint } from "./cardinality";
import { placedLabelPoint, routedConnectionIn } from "./label-placement";
import { isSelfLoop } from "./self-loop";
import { connectorDashArray } from "./def";
import { CONNECTION_LABEL_CHIP, connectionLabelChipMetrics } from "./label-chip";
import { resolveConnectorPaint, resolveLabelChipBorder, resolveLabelChipText } from "../theme/palette";
import { FIRST_USE_COLORS } from "../state/schema/object-defaults";
import { CANVAS_MONO_FONT_STACK } from "../theme/fonts";
import { stageMarkColors, type CanvasStyle } from "../theme/canvas-style";
import { arrowMarkerUrl } from "./arrow-markers";

const CONNECTION_HIT_WIDTH = 14;
const ENDPOINT_HANDLE_RADIUS_PX = 7.5;
const ENDPOINT_HANDLE_STROKE_WIDTH_PX = 2.5;
const BEND_HANDLE_LENGTH_PX = 26;
const BEND_HANDLE_THICKNESS_PX = 8;
const BEND_HANDLE_RADIUS_PX = 4;
const BEND_HANDLES_MIN_ZOOM = 0.4;

/**
 * The cardinality marks of one end (./cardinality.ts): the elements the
 * static renderer writes too, in a group that names the end and its value.
 */
const CardinalityEndMarks = <M>(h: Html.H<M>, end: CardinalityEnd, paint: CardinalityPaint, opacity: string) =>
  h.g
    .key(`cardinality-${end.end}`)
    .attr("data-canvas-cardinality", end.end)
    .attr("data-cardinality", end.value)
    .attr("data-cardinality-notation", end.notation)
    .attr("opacity", opacity)
    .attr("pointer-events", "none")
    .children(
      end.marks.map((mark, index) => {
        const attrs = Object.fromEntries(cardinalityMarkElement(mark, paint).attributes);
        if (mark.kind === "line") return h.line.key(String(index)).attrs(attrs);
        if (mark.kind === "circle") return h.circle.key(String(index)).attrs(attrs);
        return h.svgText.key(String(index)).attrs(attrs).style({ userSelect: "none" }).children(mark.text);
      }),
    );

export interface ConnectorArgs {
  readonly document: InteractiveCanvasDocument;
  readonly connection: InteractiveCanvasConnection;
  readonly fromObject: InteractiveCanvasObject;
  readonly toObject: InteractiveCanvasObject;
  /** True while this connector's own endpoint is mid-drag: the visible path dims. */
  readonly dimmed?: boolean | undefined;
  readonly zoom: number;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
  /** The stage's arrow marker scope (arrowMarkerScope in ./arrow-markers.ts). */
  readonly markerScope: string;
}

/**
 * One routed connector: an invisible wide hit path (for click-to-select),
 * the visible routed path (elbow, with forward/back/both arrowheads), and an
 * optional label chip. Selection trim (endpoint handles, bend pills) is NOT
 * drawn here: the stage draws ConnectorSelectionTrim in a layer ABOVE the
 * object layer, so shape bodies/borders never paint over the affordances.
 * The root `<g>` is keyed by the connection id.
 */
export const Connector = <M>(h: Html.H<M>, args: ConnectorArgs) => {
  const { document: doc, connection, fromObject, toObject, dimmed, style } = args;
  const routed = routedConnectionIn(doc, connection, fromObject, toObject, style);
  // FigJam's dash pattern scaled with the style's line width (./def.ts).
  const strokeDasharray = connection.style === "dashed" ? connectorDashArray(style) : undefined;
  const arrow = connectionArrow(connection);
  const showForwardArrow = arrow === "forward" || arrow === "both";
  const showBackArrow = arrow === "back" || arrow === "both";
  // Per-connection color pick resolved to the theme's ink, falling back to the
  // neutral "gray" pick. Arrowheads inherit via the markers' context-stroke.
  const stroke = resolveConnectorPaint(connection.color ?? FIRST_USE_COLORS.connector, style).stroke;
  const label = connection.label?.trim() ? connection.label : null;
  // The placed chip center (./label-placement.ts): midpoint or pin, moved
  // along the wire off boxes, chips and wires.
  const labelPoint = placedLabelPoint(routed, connection, doc, style);
  const chip = label ? connectionLabelChipMetrics(label, style) : null;
  const opacity = dimmed ? "0.35" : "1";
  // Cardinality marks at the ends, in the board's one notation.
  const cardinalityPaint: CardinalityPaint = {
    stroke,
    strokeWidth: style.connectorStrokeWidthPx,
    text: resolveLabelChipText(style),
    background: style.boardBackground,
  };
  const cardinality = cardinalityEnds(routed, connection, cardinalityNotationOf(doc), style);

  return h.g
    .key(connection.id)
    .attr("data-canvas-connection-group", connection.id)
    .children(
      h.path
        .attr("d", routed.path)
        .attr("fill", "none")
        .attr("stroke", "transparent")
        .attr("stroke-width", String(CONNECTION_HIT_WIDTH))
        .attr("stroke-linecap", "round")
        .attr("data-canvas-connection-id", connection.id)
        // No cursor override: hovering a line keeps the stage's own cursor.
        .style({ pointerEvents: "stroke" }),
      h.path
        .attr("d", routed.path)
        .attr("fill", "none")
        .attr("stroke", stroke)
        .attr("stroke-width", String(style.connectorStrokeWidthPx))
        .attr("stroke-linecap", "butt")
        .attr("stroke-dasharray", strokeDasharray)
        .attr("opacity", opacity)
        .attr("pointer-events", "none")
        .attr("marker-end", showForwardArrow ? arrowMarkerUrl(args.markerScope, "forward") : undefined)
        .attr("marker-start", showBackArrow ? arrowMarkerUrl(args.markerScope, "back") : undefined),
      cardinality.map((end) => CardinalityEndMarks(h, end, cardinalityPaint, opacity)),
      label && chip
        ? h.g
            .attr("data-canvas-connection-label", connection.id)
            .attr("data-canvas-connection-id", connection.id)
            .attr("transform", `translate(${labelPoint.x} ${labelPoint.y})`)
            .attr("opacity", opacity)
            .style({ pointerEvents: "all" })
            .children(
              h.rect
                .attr("x", String(-chip.width / 2))
                .attr("y", String(-chip.height / 2))
                .attr("width", String(chip.width))
                .attr("height", String(chip.height))
                .attr("rx", String(style.labelChipCornerRadiusPx))
                .attr("fill", style.connectorLabelBackground)
                .attr("stroke", resolveLabelChipBorder(style, stroke))
                .attr("stroke-width", String(CONNECTION_LABEL_CHIP.borderWidthPx)),
              h.svgText
                .attr("text-anchor", "middle")
                .attr("dominant-baseline", "central")
                .attr("fill", resolveLabelChipText(style))
                .attr("font-size", String(chip.fontSizePx))
                .attr("font-weight", String(chip.fontWeight))
                .attr("font-family", chip.font === "mono" ? CANVAS_MONO_FONT_STACK : undefined)
                .style({ pointerEvents: "none", userSelect: "none" })
                .children(label),
            )
        : null,
    );
};

export interface ConnectorSelectionTrimArgs {
  readonly document: InteractiveCanvasDocument;
  readonly connection: InteractiveCanvasConnection;
  readonly fromObject: InteractiveCanvasObject;
  readonly toObject: InteractiveCanvasObject;
  readonly zoom: number;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

/**
 * Selection trim for the selected connection: accent bend pills on every
 * segment plus endpoint handles at the routed start/end (the endpoint-drag
 * hit targets). The stage draws it in its own world-space SVG layer ABOVE the
 * object layer: shapes paint over connector LINES by design, but the
 * selection affordances must never be covered by a shape body/border.
 */
export const ConnectorSelectionTrim = <M>(h: Html.H<M>, args: ConnectorSelectionTrimArgs) => {
  const { document: doc, connection, fromObject, toObject, zoom, style } = args;
  const marks = stageMarkColors(style);
  const routed = routedConnectionIn(doc, connection, fromObject, toObject, style);
  const safeZoom = Math.max(zoom, 0.001);
  const label = connection.label?.trim() ? connection.label : null;
  const endpointRadius = ENDPOINT_HANDLE_RADIUS_PX / safeZoom;
  const endpointStrokeWidth = ENDPOINT_HANDLE_STROKE_WIDTH_PX / safeZoom;
  const bendHandleLength = BEND_HANDLE_LENGTH_PX / safeZoom;
  const bendHandleThickness = BEND_HANDLE_THICKNESS_PX / safeZoom;
  const bendHandleRadius = BEND_HANDLE_RADIUS_PX / safeZoom;
  const labelWidth = label ? connectionLabelChipMetrics(label, style).width : 0;
  // A self-loop has no bend pills: routeSelfLoop draws it, and stores no bends.
  const bendSegments =
    safeZoom >= BEND_HANDLES_MIN_ZOOM && !isSelfLoop(connection)
      ? connectorBendSegments(routed.points ?? [], {
          // Handles dodge the chip where it actually sits (pin), not the
          // route midpoint.
          labelPoint: label ? placedLabelPoint(routed, connection, doc, style) : null,
          ...(label ? { labelClearancePx: labelWidth / 2 + bendHandleLength / 2 } : {}),
        })
      : [];
  const endpoint = (end: "from" | "to", point: { readonly x: number; readonly y: number }) =>
    h.circle
      .key(`endpoint-${end}`)
      .attr("cx", String(point.x))
      .attr("cy", String(point.y))
      .attr("r", String(endpointRadius))
      .attr("fill", marks.surface)
      .attr("stroke", marks.accent)
      .attr("stroke-width", String(endpointStrokeWidth))
      .attr("data-canvas-endpoint", end)
      .attr("data-canvas-connection-id", connection.id)
      .style({ pointerEvents: "all", cursor: "default" });

  return h.g.attr("data-canvas-connection-trim", connection.id).children(
    bendSegments.map((segment) =>
      h.rect
        .key(`bend-segment-${segment.index}`)
        .attr("x", String(segment.handlePoint.x - bendHandleLength / 2))
        .attr("y", String(segment.handlePoint.y - bendHandleThickness / 2))
        .attr("width", String(bendHandleLength))
        .attr("height", String(bendHandleThickness))
        .attr("rx", String(bendHandleRadius))
        .attr("fill", marks.accent)
        .attr("data-canvas-bend-segment", String(segment.index))
        .attr("data-canvas-connection-id", connection.id)
        .attr(
          "transform",
          segment.axis === "vertical"
            ? `rotate(90 ${segment.handlePoint.x} ${segment.handlePoint.y})`
            : undefined,
        )
        .style({
          pointerEvents: "all",
          cursor: segment.axis === "horizontal" ? "ns-resize" : "ew-resize",
        }),
    ),
    endpoint("from", routed.start),
    endpoint("to", routed.end),
  );
};
