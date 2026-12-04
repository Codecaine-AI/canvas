/**
 * Connector drag previews draw live routed paths, anchor emphasis, and
 * quick-connect ghosts during connector gestures.
 *
 * The bend preview path and the port dots are stage marks in the board's
 * colors (decision 56, stageMarkColors): accent strokes, rings and snapped
 * fills, board-surface dot bodies and outline-snap ring. Preview stroke (the
 * default pick's ink), width + bend radius: the canvas style's connector
 * settings, so the preview matches the connector it becomes.
 */
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { flat } from "@codecaine-ai/design-system";

import { objectById, type CanvasPoint } from "../state/geometry";
import { connectionBoundsForObject, getConnectionAnchors } from "../objects/geometry";
import { connectorDashArray } from "./def";
import {
  autoPickAnchors,
  connectorPathFromPoints,
  routeConnection,
  routeConnectionToPoint,
  type Anchor,
} from "./routing";
import { worldToScreen, type ViewportState } from "../stage/viewport";
import { ObjectShape } from "../stage/ObjectShape";
import { resolveConnectorPaint } from "../theme/palette";
import { FIRST_USE_COLORS } from "../state/schema/object-defaults";
import {
  connectionArrow,
  type CanvasColor,
  type InteractiveCanvasConnection,
  type InteractiveCanvasDocument,
  type InteractiveCanvasObject,
} from "../state/schema";
import type { ConnectorDragOverlay } from "./types";
import { arrowMarkerUrl } from "./arrow-markers";
import { stageMarkColors, type CanvasStyle } from "../theme/canvas-style";

const CONNECTOR_PREVIEW_OPACITY = "0.6";
const PORT_ANCHOR_NAMES: readonly Anchor[] = ["top", "bottom", "left", "right"];
/** A ghost is not in the document: no section depth and no container color. */
const NO_SECTION_DEPTHS: ReadonlyMap<string, number> = new Map();
const NO_CONTAINER_COLORS: ReadonlyMap<string, CanvasColor | null> = new Map();

function quickConnectGhostId(
  source: InteractiveCanvasObject,
  objects: ReadonlyArray<InteractiveCanvasObject>,
): string {
  const baseId = `${source.id}-quick-connect-ghost`;
  if (!objects.some((object) => object.id === baseId)) return baseId;

  let suffix = 2;
  while (objects.some((object) => object.id === `${baseId}-${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}-${suffix}`;
}

function quickConnectGhostWorldGeometry(
  source: InteractiveCanvasObject,
  center: CanvasPoint,
): InteractiveCanvasObject["geometry"] {
  return {
    x: center.x - source.geometry.width / 2,
    y: center.y - source.geometry.height / 2,
    width: source.geometry.width,
    height: source.geometry.height,
  };
}

function quickConnectGhostObject(
  source: InteractiveCanvasObject,
  geometry: InteractiveCanvasObject["geometry"],
  id: string,
): InteractiveCanvasObject {
  return {
    id,
    type: source.type,
    text: "",
    ...(source.color ? { color: source.color } : {}),
    parentId: null,
    geometry,
    ...(source.style ? { style: { ...source.style } } : {}),
    ...(source.layout ? { layout: { ...source.layout } } : {}),
    ...(source.direction ? { direction: source.direction } : {}),
    ...(typeof source.author === "string" ? { author: source.author } : {}),
    ...(source.icon ? { icon: source.icon } : {}),
  };
}

export interface ConnectorDragPreviewArgs {
  readonly document: InteractiveCanvasDocument;
  readonly viewport: ViewportState;
  readonly drag: ConnectorDragOverlay;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
  /** The stage's arrow marker scope (arrowMarkerScope in ./arrow-markers.ts). */
  readonly markerScope: string;
}

const overlaySvgStyle = {
  position: "absolute",
  left: "0",
  top: "0",
  overflow: "visible",
  pointerEvents: "none",
} as const;

/**
 * Live preview drawn while a connector endpoint is being dragged (3.2.2
 * reconnect) or a brand-new connector is being pulled from a port (3.3.2
 * create): a routed path from the fixed end to either the hovered candidate's
 * anchor point or the raw pointer position, plus 4 anchor dots on the
 * currently-hovered candidate object (the snapped one emphasized).
 *
 * Returns the preview's top-level nodes (an array, or null when there is
 * nothing to draw); the caller places them in the screen-space overlay.
 */
export const ConnectorDragPreview = <M>(
  h: Html.H<M>,
  args: ConnectorDragPreviewArgs,
): ReadonlyArray<View.Content<M> | null> | null => {
  const { document: doc, viewport, drag, style } = args;
  const marks = stageMarkColors(style);
  if (drag.connectionId && drag.points && drag.points.length >= 2) {
    const connection = doc.connections.find((item) => item.id === drag.connectionId);
    if (!connection) return null;

    const previewPath = connectorPathFromPoints(drag.points, style);
    const strokeDasharray = connection.style === "dashed" ? connectorDashArray(style) : undefined;

    return [
      h.svg
        .key("bend-preview")
        .style(overlaySvgStyle)
        .attr("aria-hidden", "true")
        .children(
          h.g.attr("transform", worldSvgTransform(viewport)).children(
            h.path
              .attr("d", previewPath)
              .attr("fill", "none")
              .attr("stroke", marks.accent)
              .attr("stroke-width", String(style.connectorStrokeWidthPx))
              .attr("stroke-linecap", "butt")
              .attr("stroke-dasharray", strokeDasharray)
              .attr("data-canvas-connector-bend-preview-path", "true"),
          ),
        ),
    ];
  }

  const candidateObject = drag.candidate ? objectById(doc, drag.candidate.objectId) ?? undefined : undefined;
  const sourceObject = drag.fromObjectId ? objectById(doc, drag.fromObjectId) ?? undefined : undefined;
  const ghostWorldObject =
    !drag.connectionId && !candidateObject && sourceObject
      ? quickConnectGhostObject(
          sourceObject,
          quickConnectGhostWorldGeometry(sourceObject, drag.point),
          quickConnectGhostId(sourceObject, doc.objects),
        )
      : null;
  const previewPath = routedPreviewPath(doc, drag, sourceObject, candidateObject, ghostWorldObject, style);
  if (!previewPath) return null;
  const markerEnd = previewShowsForwardArrowhead(doc, drag)
    ? arrowMarkerUrl(args.markerScope, "forward")
    : undefined;

  // True-outline port anchors (connection-cascade.ts getConnectionAnchors) in
  // a stable top/bottom/left/right order (matching its candidates array).
  const portAnchors = candidateObject ? getConnectionAnchors(candidateObject, style) : [];
  const snappedWorld = drag.candidate?.snapKind === "outline" ? drag.candidate.point : undefined;
  // The ghost renders at WORLD size inside a zoom-scaled wrapper (below), NOT
  // at pre-multiplied screen size. Size-derived rendering (the icon glyph
  // stroke step-down, logical-px shape borders) must see the same dimensions
  // the placed object will have, or the ghost's line weight comes out 1/zoom
  // heavier than the real thing.
  const ghostScreenOrigin = ghostWorldObject
    ? worldToScreen(viewport, { x: ghostWorldObject.geometry.x, y: ghostWorldObject.geometry.y })
    : null;
  const ghostObject = ghostWorldObject
    ? { ...ghostWorldObject, geometry: { ...ghostWorldObject.geometry, x: 0, y: 0 } }
    : null;
  const snappedScreen = snappedWorld ? worldToScreen(viewport, snappedWorld) : null;

  return [
    ghostObject && ghostScreenOrigin
      ? h.div
          .key("quick-connect-ghost")
          .attr("data-canvas-quick-connect-ghost", "true")
          .style({
            position: "absolute",
            left: `${ghostScreenOrigin.x}px`,
            top: `${ghostScreenOrigin.y}px`,
            transform: `scale(${viewport.zoom})`,
            transformOrigin: "0 0",
            opacity: "0.35",
            pointerEvents: "none",
          })
          .children(
            ObjectShape(h, {
              object: ghostObject,
              selected: false,
              changed: false,
              editable: false,
              zoom: viewport.zoom,
              style,
              sectionDepths: NO_SECTION_DEPTHS,
              containerColors: NO_CONTAINER_COLORS,
            }),
          )
      : null,
    h.svg
      .key("preview")
      .style(overlaySvgStyle)
      .attr("aria-hidden", "true")
      .children(
        h.g.attr("transform", worldSvgTransform(viewport)).children(
          h.path
            .attr("d", previewPath)
            .attr("fill", "none")
            .attr("stroke", resolveConnectorPaint(FIRST_USE_COLORS.connector, style).stroke)
            .attr("stroke-width", String(style.connectorStrokeWidthPx))
            .attr("stroke-linecap", "butt")
            .attr("marker-end", markerEnd)
            .attr("opacity", CONNECTOR_PREVIEW_OPACITY)
            .attr("data-canvas-connector-preview-path", "true"),
        ),
      ),
    // FigJam-style hover ports (W3b): 4 board-surface-fill, accent-ring
    // circles on the hovered object's true outline; the anchor the cascade
    // snapped to renders emphasized (bigger, filled with the accent).
    ...portAnchors.map((portAnchor, index) => {
      const screenPoint = worldToScreen(viewport, portAnchor.point);
      const isSnapped =
        drag.candidate?.snapKind === "anchor" &&
        !!drag.candidate.point &&
        Math.abs(drag.candidate.point.x - portAnchor.point.x) < 0.5 &&
        Math.abs(drag.candidate.point.y - portAnchor.point.y) < 0.5;
      const name = PORT_ANCHOR_NAMES[index];
      return h.div
        .key(`anchor-${name ?? index}`)
        .attr("data-canvas-anchor-dot", name)
        .attr("data-canvas-anchor-snapped", isSnapped ? "" : undefined)
        .style({
          position: "absolute",
          left: `${screenPoint.x}px`,
          top: `${screenPoint.y}px`,
          width: isSnapped ? "12px" : "8px",
          height: isSnapped ? "12px" : "8px",
          transform: "translate(-50%, -50%)",
          borderRadius: flat.base["radius.pill"],
          background: isSnapped ? marks.accent : marks.surface,
          border: `1.5px solid ${marks.accent}`,
          pointerEvents: "none",
        });
    }),
    // Off-anchor outline snap: a filled dot at the exact outline point the
    // endpoint will attach to (stored as `position` on drop).
    snappedScreen
      ? h.div
          .key("outline-snap")
          .attr("data-canvas-outline-snap-dot", "")
          .style({
            position: "absolute",
            left: `${snappedScreen.x}px`,
            top: `${snappedScreen.y}px`,
            width: "10px",
            height: "10px",
            transform: "translate(-50%, -50%)",
            borderRadius: flat.base["radius.pill"],
            background: marks.accent,
            border: `1.5px solid ${marks.surface}`,
            pointerEvents: "none",
          })
      : null,
  ];
};

function routedPreviewPath(
  doc: InteractiveCanvasDocument,
  drag: ConnectorDragOverlay,
  sourceObject: InteractiveCanvasObject | undefined,
  candidateObject: InteractiveCanvasObject | undefined,
  ghostWorldObject: InteractiveCanvasObject | null,
  canvasStyle: CanvasStyle,
): string | null {
  if (drag.connectionId) {
    const connection = doc.connections.find((item) => item.id === drag.connectionId);
    if (!connection || !drag.end) return null;
    const fromObject = objectById(doc, connection.from.objectId);
    const toObject = objectById(doc, connection.to.objectId);
    if (!fromObject || !toObject) return null;

    if (candidateObject && drag.candidate) {
      const candidateEndpoint = {
        objectId: candidateObject.id,
        anchor: drag.candidate.anchor,
        ...(drag.candidate.position ? { position: drag.candidate.position } : {}),
      };
      const previewConnection: InteractiveCanvasConnection = {
        id: `${connection.id}-preview`,
        from: drag.end === "from" ? candidateEndpoint : connection.from,
        to: drag.end === "to" ? candidateEndpoint : connection.to,
      };
      const previewFromObject = drag.end === "from" ? candidateObject : fromObject;
      const previewToObject = drag.end === "to" ? candidateObject : toObject;
      // Routed under the stored wire's id, in place of the stored wire, so a
      // row end's pin (./row-endpoints.ts) and side pins (./side-pins.ts)
      // preview where they land on drop.
      const previewed = { ...previewConnection, id: connection.id };
      return routeConnection(
        previewFromObject,
        previewToObject,
        previewed,
        doc.objects,
        canvasStyle,
        // The board as it stands after the drop, so pins match the commit.
        doc.connections.map((other) => (other.id === connection.id ? previewed : other)),
      ).path;
    }

    const routed = routeConnection(fromObject, toObject, connection, doc.objects, canvasStyle, doc.connections);
    const fixedObject = drag.end === "from" ? toObject : fromObject;
    const fixedAnchor = drag.end === "from" ? routed.endAnchor : routed.startAnchor;
    return routeConnectionToPoint(fixedObject, fixedAnchor, drag.point, canvasStyle).path;
  }

  if (!sourceObject) return null;

  const fromAnchor =
    drag.fromAnchor ??
    autoPickAnchors(connectionBoundsForObject(sourceObject, canvasStyle), {
      x: drag.point.x,
      y: drag.point.y,
      width: 0,
      height: 0,
    }).startAnchor;

  if (candidateObject && drag.candidate) {
    const previewConnection: InteractiveCanvasConnection = {
      id: `${sourceObject.id}-${candidateObject.id}-preview`,
      from: { objectId: sourceObject.id, anchor: fromAnchor },
      to: {
        objectId: candidateObject.id,
        anchor: drag.candidate.anchor,
        ...(drag.candidate.position ? { position: drag.candidate.position } : {}),
      },
    };
    return routeConnection(sourceObject, candidateObject, previewConnection, doc.objects, canvasStyle, doc.connections)
      .path;
  }

  if (ghostWorldObject) {
    const previewConnection: InteractiveCanvasConnection = {
      id: `${sourceObject.id}-${ghostWorldObject.id}-preview`,
      from: { objectId: sourceObject.id, anchor: fromAnchor },
      to: { objectId: ghostWorldObject.id },
    };
    return routeConnection(sourceObject, ghostWorldObject, previewConnection, doc.objects, canvasStyle, doc.connections)
      .path;
  }

  return routeConnectionToPoint(sourceObject, fromAnchor, drag.point, canvasStyle).path;
}

function previewShowsForwardArrowhead(
  doc: InteractiveCanvasDocument,
  drag: ConnectorDragOverlay,
): boolean {
  if (!drag.connectionId) return true;
  if (drag.end !== "to") return false;
  const connection = doc.connections.find((item) => item.id === drag.connectionId);
  const arrow = connection ? connectionArrow(connection) : "forward";
  return arrow === "forward" || arrow === "both";
}

function worldSvgTransform(viewport: ViewportState): string {
  return `translate(${-viewport.x * viewport.zoom} ${-viewport.y * viewport.zoom}) scale(${viewport.zoom})`;
}
