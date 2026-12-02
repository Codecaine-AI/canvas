/**
 * Screen-space selection outline and resize-handle trim.
 *
 * The handles carry `data-canvas-handle` + `data-canvas-object-id` and no
 * handlers: the stage input mount resolves a press on them.
 */
import type { Html } from "@effect/ui/html";
import { flat } from "@codecaine-ai/design-system";

import { RESIZE_HANDLES, type ResizeHandle } from "../../../interaction/types";
import { worldToScreen, type ViewportState } from "../../viewport";
import type { InteractiveCanvasDocument } from "../../../state/schema";
import { objectDefForType } from "../../../objects/object-def";
import { stageMarkColors, type CanvasStyle } from "../../../theme/canvas-style";
import { resizeCursorFor } from "../features/selection/resize";

const HANDLE_SIZE = 12;
const SELECTION_BORDER_WIDTH = 2;
/** Grab thickness of the invisible per-edge resize strips. */
const EDGE_HIT_THICKNESS = 8;

/** Corner handles are the two-letter compass directions (nw/ne/se/sw). */
const CORNER_HANDLES = RESIZE_HANDLES.filter((handle) => handle.length === 2);
/** Edge handles are the single-letter compass directions (n/e/s/w). */
const EDGE_HANDLES = RESIZE_HANDLES.filter((handle) => handle.length === 1);

/** Corner-handle position as fractional offsets (0/1) within the bounds. */
const CORNER_POSITIONS: Record<string, { fx: number; fy: number }> = {
  nw: { fx: 0, fy: 0 },
  ne: { fx: 1, fy: 0 },
  se: { fx: 1, fy: 1 },
  sw: { fx: 0, fy: 1 },
};

export interface SelectionBoxArgs {
  readonly document: InteractiveCanvasDocument;
  readonly viewport: ViewportState;
  readonly selectedObjectIds: readonly string[];
  readonly interactiveHandles?: boolean | undefined;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

/**
 * Screen-space selection trim drawn in the stage's overlay slot.
 *
 * Single selection: outline, visible corner squares at a fixed screen size
 * (independent of zoom), and invisible full-edge grab strips for single-axis
 * resize. Multi-selection: outline only (group scaling is deferred beyond M1).
 * Returns null when nothing in the document is selected.
 */
export const SelectionBox = <M>(h: Html.H<M>, args: SelectionBoxArgs) => {
  const { document: doc, viewport, selectedObjectIds } = args;
  const interactiveHandles = args.interactiveHandles ?? true;
  // A stage mark in the board's colors (decision 56): the accent outline and
  // handle rings, board-surface handle bodies.
  const marks = stageMarkColors(args.style);
  if (selectedObjectIds.length === 0) return null;
  const objects = doc.objects.filter((object) => selectedObjectIds.includes(object.id));
  if (objects.length === 0) return null;

  const minX = Math.min(...objects.map((object) => object.geometry.x));
  const minY = Math.min(...objects.map((object) => object.geometry.y));
  const maxX = Math.max(...objects.map((object) => object.geometry.x + object.geometry.width));
  const maxY = Math.max(...objects.map((object) => object.geometry.y + object.geometry.height));

  const topLeft = worldToScreen(viewport, { x: minX, y: minY });
  const bottomRight = worldToScreen(viewport, { x: maxX, y: maxY });
  const screenBounds = {
    left: topLeft.x,
    top: topLeft.y,
    width: bottomRight.x - topLeft.x,
    height: bottomRight.y - topLeft.y,
  };

  const isSingle = objects.length === 1;
  const objectId = objects[0]!.id;
  // FigJam-style trim: visible squares at the corners only, plus invisible
  // full-length grab strips along each border edge for single-axis resizing.
  // Both carry data-canvas-handle, which is what hit-testing reads. Defs
  // registered with handles: "corners" (sections) opt out of the edge strips.
  const handleMode = isSingle ? objectDefForType(objects[0]!.type)?.handles : undefined;
  const withEdgeStrips = handleMode !== "corners";
  // Border centerline in padding-box coordinates (the container owns the
  // border): pulls trim back so it sits centered on the drawn outline.
  const centerline = (fraction: number, size: number) =>
    fraction * (size - SELECTION_BORDER_WIDTH) - SELECTION_BORDER_WIDTH / 2;
  const edgeStripRect = (handle: ResizeHandle) => {
    const along = { left: centerline(0, screenBounds.width), top: centerline(0, screenBounds.height) };
    const span = {
      width: screenBounds.width - SELECTION_BORDER_WIDTH,
      height: screenBounds.height - SELECTION_BORDER_WIDTH,
    };
    switch (handle) {
      case "n":
        return { left: along.left, top: centerline(0, screenBounds.height) - EDGE_HIT_THICKNESS / 2, width: span.width, height: EDGE_HIT_THICKNESS };
      case "s":
        return { left: along.left, top: centerline(1, screenBounds.height) - EDGE_HIT_THICKNESS / 2, width: span.width, height: EDGE_HIT_THICKNESS };
      case "w":
        return { left: centerline(0, screenBounds.width) - EDGE_HIT_THICKNESS / 2, top: along.top, width: EDGE_HIT_THICKNESS, height: span.height };
      default: // "e"
        return { left: centerline(1, screenBounds.width) - EDGE_HIT_THICKNESS / 2, top: along.top, width: EDGE_HIT_THICKNESS, height: span.height };
    }
  };
  const handlePointerEvents = interactiveHandles ? "auto" : "none";

  return h.div
    .class("interactive-canvas-selection-box")
    .attr("data-canvas-selection-box", "true")
    .style({
      position: "absolute",
      left: `${screenBounds.left}px`,
      top: `${screenBounds.top}px`,
      width: `${screenBounds.width}px`,
      height: `${screenBounds.height}px`,
      border: `${SELECTION_BORDER_WIDTH}px solid ${marks.accent}`,
      boxSizing: "border-box",
      pointerEvents: "none",
    })
    .children(
      isSingle && withEdgeStrips
        ? EDGE_HANDLES.map((handle) => {
            const rect = edgeStripRect(handle);
            return h.div
              .key(handle)
              .attr("data-canvas-handle", handle)
              .attr("data-canvas-object-id", objectId)
              .style({
                position: "absolute",
                left: `${rect.left}px`,
                top: `${rect.top}px`,
                width: `${rect.width}px`,
                height: `${rect.height}px`,
                cursor: resizeCursorFor(handle),
                pointerEvents: handlePointerEvents,
                touchAction: "none",
              });
          })
        : null,
      isSingle
        ? CORNER_HANDLES.map((handle) => {
            const { fx, fy } = CORNER_POSITIONS[handle]!;
            return h.div
              .key(handle)
              .attr("data-canvas-handle", handle)
              .attr("data-canvas-object-id", objectId)
              .style({
                position: "absolute",
                // Centered on the border centerline: the outline runs into
                // each square's middle. Drawn after the edge strips so the
                // corners win the pointer where they overlap.
                left: `${centerline(fx, screenBounds.width)}px`,
                top: `${centerline(fy, screenBounds.height)}px`,
                width: `${HANDLE_SIZE}px`,
                height: `${HANDLE_SIZE}px`,
                transform: "translate(-50%, -50%)",
                background: marks.surface,
                border: `2px solid ${marks.accent}`,
                borderRadius: flat.base["radius.base"],
                cursor: resizeCursorFor(handle),
                pointerEvents: handlePointerEvents,
                touchAction: "none",
              });
          })
        : null,
    );
};
