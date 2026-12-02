/**
 * Editor-owned interaction feedback for the canvas stage slots.
 * Keeps ephemeral drag/selection/guide trim out of document rendering.
 *
 * Both views return their top-level nodes as one flat array (`FeedbackNodes`)
 * for the caller to place in the stage's world overlay or screen overlay:
 * `.children(InteractionFeedbackScreen(h, args))`.
 *
 * React to Effect UI mapping:
 * | React                                         | Effect UI                                                      |
 * | --------------------------------------------- | -------------------------------------------------------------- |
 * | `children?: ReactNode` (world)                | `children?: View.Input<M>`                                     |
 * | `useState` hovered anchor dot (screen)        | `hoveredAnchorDot` arg, kept by the caller                     |
 * | `setHoveredAnchorDot` from AnchorDots         | `onHoveredAnchorChange: (port) => M` (AnchorDot's `HoveredAnchorChanged { port }`) |
 * | canvas style context / arrow marker context   | `style: CanvasStyle`, `markerScope: string`                    |
 *
 * The caller keeps `hoveredAnchorDot` and sets it from `onHoveredAnchorChange`.
 * React also reset it when the dots unmounted; Effect UI has no unmount event,
 * so a stale port stays, but it draws nothing: the quick-connect preview
 * needs its object among the objects that show dots, interaction enabled and
 * no hand tool. A caller may also clear it when the selection empties.
 */
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { ConnectorDragPreview } from "../../../connectors/ConnectorDragPreview";
import { AnchorDots, type ActivePort } from "../../../connectors/AnchorDots";
import { quickConnectClickPoint } from "../../../connectors/gestures";
import { objectById } from "../../../state/geometry";
import type { CanvasTool } from "../../../state/actions";
import type { InteractionOverlay } from "./state";
import type { CanvasColor, InteractiveCanvasDocument } from "../../../state/schema";
import { ObjectShape } from "../../ObjectShape";
import type { ViewportState } from "../../viewport";
import type { CanvasStyle } from "../../../theme/canvas-style";
import { SelectionBox } from "../components/SelectionBox";
import { HoverHighlight } from "../components/HoverHighlight";
import { DragSelectRect } from "../features/selection/DragSelectRect";
import { PlacePreview } from "../features/place/PlacePreview";
import { SnapGuideLine } from "../features/snapping/SnapGuideLine";
import { DistributionGuideLine } from "../features/snapping/DistributionGuideLine";
import { SpacingChips } from "../features/snapping/SpacingChips";

/** The place ghost is a draft, not in the document: no section depth and no container color. */
const NO_SECTION_DEPTHS: ReadonlyMap<string, number> = new Map();
const NO_CONTAINER_COLORS: ReadonlyMap<string, CanvasColor | null> = new Map();

/** A flat list of top-level nodes (holes allowed), for one `.children(...)` argument. */
export type FeedbackNodes<M> = ReadonlyArray<View.Content<M> | string | null | false | undefined>;

const asNodes = <M>(input: View.Input<M>): FeedbackNodes<M> =>
  Array.isArray(input) ? input : [input as View.Content<M> | string | null | false | undefined];

interface InteractionFeedbackBaseArgs {
  readonly document: InteractiveCanvasDocument;
  readonly viewport: ViewportState;
  readonly interactionOverlay?: InteractionOverlay | undefined;
  readonly activeTool?: CanvasTool | undefined;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

export interface InteractionFeedbackWorldArgs<M> extends InteractionFeedbackBaseArgs {
  readonly compact?: boolean | undefined;
  readonly children?: View.Input<M>;
}

export const InteractionFeedbackWorld = <M>(
  h: Html.H<M>,
  args: InteractionFeedbackWorldArgs<M>,
): FeedbackNodes<M> => {
  const { viewport, interactionOverlay, activeTool, style } = args;
  return [
    // Armed-tool ghost preview: the full draft object the placement will
    // create (overlay.placePreviewObject, built by the same draftPlacedObject
    // the canvas.addObject reducer uses), drawn through the real ObjectShape
    // registry semi-transparent, so the cursor ghost IS the shape (glyph,
    // direction, label), not a generic box. Lives in this
    // pointer-events-none world layer so it pans/zooms with the canvas and
    // can never intercept the placement click.
    interactionOverlay?.placePreviewObject
      ? h.div
          .key("place-ghost")
          .attr("data-canvas-place-ghost", "true")
          .style({ opacity: "0.55" })
          .children(
            ObjectShape(h, {
              object: interactionOverlay.placePreviewObject,
              selected: false,
              changed: false,
              compact: args.compact,
              editable: false,
              zoom: viewport.zoom,
              style,
              sectionDepths: NO_SECTION_DEPTHS,
              containerColors: NO_CONTAINER_COLORS,
            }),
          )
      : null,
    ...(activeTool !== "hand" ? asNodes(args.children) : []),
  ];
};

export interface InteractionFeedbackScreenArgs<M> extends InteractionFeedbackBaseArgs {
  readonly selectedObjectIds?: readonly string[] | undefined;
  readonly hoveredObjectId?: string | null | undefined;
  readonly interactionEnabled?: boolean | undefined;
  /** The stage's arrow marker scope (connectors/arrow-markers.ts). */
  readonly markerScope: string;
  /** The anchor dot under the pointer (from `onHoveredAnchorChange`), for the quick-connect preview. */
  readonly hoveredAnchorDot?: ActivePort | null | undefined;
  readonly onHoveredAnchorChange?: ((port: ActivePort | null) => M) | undefined;
}

/**
 * The objects that show anchor dots: in connector mode the hovered object and
 * the drag source; otherwise the selection plus the drag source.
 */
function anchorDotObjectIds(args: {
  readonly document: InteractiveCanvasDocument;
  readonly activeTool?: CanvasTool | undefined;
  readonly selectedObjectIds?: readonly string[] | undefined;
  readonly hoveredObjectId?: string | null | undefined;
  readonly interactionOverlay?: InteractionOverlay | undefined;
}): string[] {
  const connectorDragSourceObjectId = args.interactionOverlay?.connectorDrag?.fromObjectId ?? null;
  const documentObjectIds = new Set(args.document.objects.map((object) => object.id));
  const ids = args.activeTool === "connector" ? [] : [...(args.selectedObjectIds ?? [])];
  const extra =
    args.activeTool === "connector"
      ? [args.hoveredObjectId ?? null, connectorDragSourceObjectId]
      : [connectorDragSourceObjectId];
  for (const objectId of extra) {
    if (objectId && documentObjectIds.has(objectId) && !ids.includes(objectId)) ids.push(objectId);
  }
  return ids;
}

export const InteractionFeedbackScreen = <M>(
  h: Html.H<M>,
  args: InteractionFeedbackScreenArgs<M>,
): FeedbackNodes<M> => {
  const { document: doc, viewport, interactionOverlay, activeTool, style, markerScope } = args;
  const selectedObjectIds = args.selectedObjectIds ?? [];
  const hoveredObjectId = args.hoveredObjectId ?? null;
  const interactionEnabled = args.interactionEnabled ?? false;
  const hoveredAnchorDot = args.hoveredAnchorDot ?? null;
  const handToolActive = activeTool === "hand";
  const connectorToolActive = activeTool === "connector";
  const activeConnectorDrag = interactionOverlay?.connectorDrag ?? null;
  const connectorDragSourceObjectId = interactionOverlay?.connectorDrag?.fromObjectId ?? null;
  const connectorDragSourceAnchor = interactionOverlay?.connectorDrag?.fromAnchor ?? null;
  const dotObjectIds = anchorDotObjectIds({
    document: doc,
    activeTool,
    selectedObjectIds,
    hoveredObjectId,
    interactionOverlay,
  });
  const hoveredQuickConnectDrag =
    !activeConnectorDrag &&
    interactionEnabled &&
    !handToolActive &&
    hoveredAnchorDot &&
    dotObjectIds.includes(hoveredAnchorDot.objectId)
      ? (() => {
          const object = objectById(doc, hoveredAnchorDot.objectId);
          if (!object) return null;
          return {
            fromObjectId: hoveredAnchorDot.objectId,
            fromAnchor: hoveredAnchorDot.anchor,
            point: quickConnectClickPoint(object, hoveredAnchorDot.anchor, style),
          } satisfies NonNullable<InteractionOverlay["connectorDrag"]>;
        })()
      : null;

  return [
    !connectorToolActive
      ? SelectionBox(h, {
          document: doc,
          viewport,
          selectedObjectIds,
          interactiveHandles: !handToolActive,
          style,
        })?.key("selection-box")
      : null,
    interactionEnabled && !handToolActive
      ? HoverHighlight(h, {
          document: doc,
          viewport,
          objectId: connectorToolActive && !activeConnectorDrag ? hoveredObjectId : null,
          style,
        })?.key("hover-highlight")
      : null,
    // Connector previews must paint below anchor-dot buttons so hovered dots stay visually solid.
    ...(hoveredQuickConnectDrag
      ? ConnectorDragPreview(h, { document: doc, viewport, drag: hoveredQuickConnectDrag, style, markerScope }) ?? []
      : []),
    ...(activeConnectorDrag
      ? ConnectorDragPreview(h, { document: doc, viewport, drag: activeConnectorDrag, style, markerScope }) ?? []
      : []),
    // Anchor dots (D5/D15): def-derived connection anchors on every selected
    // object, editor-only (pointer events wired + not the hand tool). Drawn in
    // this screen-space overlay, NOT in object trim: the object button clips
    // overflow, and true-outline anchors sit off the bbox edge.
    ...(interactionEnabled && !handToolActive
      ? AnchorDots(h, {
          document: doc,
          viewport,
          selectedObjectIds: dotObjectIds,
          activePort:
            connectorDragSourceObjectId && connectorDragSourceAnchor
              ? { objectId: connectorDragSourceObjectId, anchor: connectorDragSourceAnchor }
              : null,
          interactive: true,
          bypassZoomGate: connectorToolActive,
          onHoveredAnchorChange: args.onHoveredAnchorChange,
          style,
        }) ?? []
      : []),
    interactionOverlay?.dragSelect
      ? DragSelectRect(h, { viewport, bounds: interactionOverlay.dragSelect, style }).key("drag-select")
      : null,
    // Dashed-box fallback only when no full draft object accompanies the
    // bounds (all armed-tool paths now provide one; see placePreviewObject).
    interactionOverlay?.placePreview && !interactionOverlay.placePreviewObject
      ? PlacePreview(h, { viewport, bounds: interactionOverlay.placePreview, style }).key("place-preview")
      : null,
    ...(interactionOverlay?.guides ?? []).map((guide, index) =>
      SnapGuideLine(h, { viewport, guide }).key(`guide-${guide.axis}-${index}`),
    ),
    ...(interactionOverlay?.distributionGuides ?? []).map((segment, index) =>
      DistributionGuideLine(h, { viewport, segment, style }).key(`distribution-${index}`),
    ),
    ...SpacingChips(h, { viewport, hints: interactionOverlay?.spacing ?? [], style }),
  ];
};
