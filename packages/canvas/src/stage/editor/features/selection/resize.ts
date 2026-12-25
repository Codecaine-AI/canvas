"use client";

/**
 * Resize gesture: dragging one of the 8 handles on a selected object, with
 * handle-aware snap correction (only the edges the handle actually moves are
 * corrected/guided) and min-size clamping. Also owns the pure handle math
 * (applyResizeHandle) and the handle→CSS-cursor mapping consumed by
 * CanvasStage via the interaction barrel.
 */
import type { CanvasAction } from "../../../../state/actions";
import type { CanvasPoint } from "../../../../state/geometry";
import { computeSnapGuides, type SnapGuide } from "../snapping/snapping";
import { gatherSnapCandidates } from "../../../../interaction/hit-testing";
import { hitBoundsForObject } from "../../../../objects/geometry";
import { grownToAspect, naturalAspectOf } from "../../../../objects/natural-aspect";
import { noteNeededHeight } from "../../../../objects/sticky/note-fit";
import type { CanvasGeometry, InteractiveCanvasDocument } from "../../../../state/schema";
import {
  SNAP_THRESHOLD_SCREEN_PX,
  type CanvasPointerEvent,
  type ResizeHandle,
} from "../../../../interaction/types";
import type { ViewportState } from "../../../viewport";
import { DEFAULT_CANVAS_STYLE, type CanvasStyle } from "../../../../theme/canvas-style";

export type ResizeGesture = {
  kind: "resize";
  startWorld: CanvasPoint;
  objectId: string;
  handle: ResizeHandle;
  startGeometry: CanvasGeometry;
  hasEmitted: boolean;
};

type ResizeContext = {
  document: InteractiveCanvasDocument;
  viewport: ViewportState;
  /** Workspace style: sizes below-band captions in snap bounds. Default when omitted. */
  canvasStyle?: CanvasStyle;
};

type ResizeResult = {
  state: ResizeGesture | { kind: "idle" };
  dispatch: CanvasAction[];
  overlay: { guides?: SnapGuide[] };
};

/** Minimum object size enforced by direct (handle) resize. */
export const MIN_DIRECT_RESIZE_SIZE = 48;
/** How far a box edge can be from a guide line and still count as on it. */
const GUIDE_EPSILON_PX = 0.5;

/**
 * Applies a resize handle drag to a start geometry, anchoring the opposite edge/
 * corner and clamping both dimensions to `minSize`.
 */
export function applyResizeHandle(
  startGeometry: CanvasGeometry,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  minSize: number = MIN_DIRECT_RESIZE_SIZE,
): CanvasGeometry {
  const left = startGeometry.x;
  const top = startGeometry.y;
  const right = startGeometry.x + startGeometry.width;
  const bottom = startGeometry.y + startGeometry.height;

  let newLeft = left;
  let newTop = top;
  let newRight = right;
  let newBottom = bottom;

  const affectsWest = handle === "w" || handle === "nw" || handle === "sw";
  const affectsEast = handle === "e" || handle === "ne" || handle === "se";
  const affectsNorth = handle === "n" || handle === "nw" || handle === "ne";
  const affectsSouth = handle === "s" || handle === "sw" || handle === "se";

  if (affectsWest) newLeft = left + dx;
  if (affectsEast) newRight = right + dx;
  if (affectsNorth) newTop = top + dy;
  if (affectsSouth) newBottom = bottom + dy;

  // Clamp so the moving edge cannot cross the anchored opposite edge/corner
  // beyond minSize.
  if (affectsWest && newRight - newLeft < minSize) newLeft = newRight - minSize;
  if (affectsEast && newRight - newLeft < minSize) newRight = newLeft + minSize;
  if (affectsNorth && newBottom - newTop < minSize) newTop = newBottom - minSize;
  if (affectsSouth && newBottom - newTop < minSize) newBottom = newTop + minSize;

  return {
    x: newLeft,
    y: newTop,
    width: newRight - newLeft,
    height: newBottom - newTop,
  };
}

/**
 * `geometry` (a handle-resized box) brought back to `aspect` (width / height)
 * for a fixed-aspect shape (objects/natural-aspect.ts). An edge handle drives
 * the other side, centered on the start box's middle; a corner handle takes
 * the larger of the two sides it implies and holds the opposite corner.
 */
function lockResizeAspect(
  geometry: CanvasGeometry,
  startGeometry: CanvasGeometry,
  handle: ResizeHandle,
  aspect: number,
): CanvasGeometry {
  if (handle === "e" || handle === "w") {
    const height = geometry.width / aspect;
    return { ...geometry, y: startGeometry.y + (startGeometry.height - height) / 2, height };
  }
  if (handle === "n" || handle === "s") {
    const width = geometry.height * aspect;
    return { ...geometry, x: startGeometry.x + (startGeometry.width - width) / 2, width };
  }
  const { width, height } = grownToAspect(geometry, aspect);
  const right = startGeometry.x + startGeometry.width;
  const bottom = startGeometry.y + startGeometry.height;
  return {
    x: handle === "nw" || handle === "sw" ? right - width : startGeometry.x,
    y: handle === "nw" || handle === "ne" ? bottom - height : startGeometry.y,
    width,
    height,
  };
}

export function resizeCursorFor(handle: ResizeHandle): string {
  switch (handle) {
    case "n":
    case "s":
      return "ns-resize";
    case "e":
    case "w":
      return "ew-resize";
    case "ne":
    case "sw":
      return "nesw-resize";
    case "nw":
    case "se":
    default:
      return "nwse-resize";
  }
}

export function stepFromResize(
  state: ResizeGesture,
  event: CanvasPointerEvent,
  ctx: ResizeContext,
): ResizeResult {
  if (event.type === "cancel") {
    return {
      state: { kind: "idle" },
      dispatch: [
        {
          type: "canvas.updateObjectGeometries",
          geometries: { [state.objectId]: state.startGeometry },
          recordHistory: false,
          snap: false,
          summary: "Cancelled resize",
        },
      ],
      overlay: {},
    };
  }

  if (event.type === "up") {
    return {
      state: { kind: "idle" },
      dispatch: [{ type: "canvas.reconcileSectionMembership", recordHistory: false }],
      overlay: {},
    };
  }

  if (event.type !== "move") return { state, dispatch: [], overlay: {} };

  const dx = event.world.x - state.startWorld.x;
  const dy = event.world.y - state.startWorld.y;
  const rawGeometry = applyResizeHandle(state.startGeometry, state.handle, dx, dy);
  const target = ctx.document.objects.find((object) => object.id === state.objectId);
  const snapBounds = target
    ? hitBoundsForObject({ ...target, geometry: rawGeometry }, ctx.canvasStyle)
    : rawGeometry;

  // Live snap guides for resize: snap only the edges the handle actually
  // moves (the anchored opposite edge/corner must not move — applyResizeHandle
  // already clamps it, so we correct just the moving edge(s) toward alignment).
  const candidates = gatherSnapCandidates(ctx.document, [state.objectId], ctx.canvasStyle);
  const threshold = SNAP_THRESHOLD_SCREEN_PX / ctx.viewport.zoom;
  const affectsWest = state.handle === "w" || state.handle === "nw" || state.handle === "sw";
  const affectsEast = state.handle === "e" || state.handle === "ne" || state.handle === "se";
  const affectsNorth = state.handle === "n" || state.handle === "nw" || state.handle === "ne";
  const affectsSouth = state.handle === "s" || state.handle === "sw" || state.handle === "se";
  const snap = computeSnapGuides(snapBounds, candidates, threshold, {
    x: affectsWest ? "start" : affectsEast ? "end" : undefined,
    y: affectsNorth ? "start" : affectsSouth ? "end" : undefined,
  });

  // A snap that would make the box smaller than the minimum is left out: the
  // minimum would then push the fixed edge away.
  const snappedWidth = rawGeometry.width + (affectsWest ? -snap.dx : affectsEast ? snap.dx : 0);
  const snappedHeight = rawGeometry.height + (affectsNorth ? -snap.dy : affectsSouth ? snap.dy : 0);
  const snapsX = (affectsWest || affectsEast) && snappedWidth >= MIN_DIRECT_RESIZE_SIZE;
  const snapsY = (affectsNorth || affectsSouth) && snappedHeight >= MIN_DIRECT_RESIZE_SIZE;
  let geometry: CanvasGeometry = {
    x: snapsX && affectsWest ? rawGeometry.x + snap.dx : rawGeometry.x,
    y: snapsY && affectsNorth ? rawGeometry.y + snap.dy : rawGeometry.y,
    width: snapsX ? snappedWidth : rawGeometry.width,
    height: snapsY ? snappedHeight : rawGeometry.height,
  };

  // A card note is never shorter than its text needs at the dragged width
  // (objects/sticky/note-fit.ts): a north handle holds the bottom edge.
  const needed = target ? noteNeededHeight({ ...target, geometry }, ctx.canvasStyle ?? DEFAULT_CANVAS_STYLE) : undefined;
  if (needed !== undefined && geometry.height < needed) {
    geometry = affectsNorth
      ? { ...geometry, y: geometry.y + geometry.height - needed, height: needed }
      : { ...geometry, height: needed };
  }

  // A fixed-aspect shape keeps its ratio under every handle.
  const aspect = target ? naturalAspectOf(target) : null;
  if (aspect !== null) geometry = lockResizeAspect(geometry, state.startGeometry, state.handle, aspect);

  // The minimum text height or the aspect lock can move an edge off its
  // guide again: show only the guides the final box still touches.
  const drawn = target ? hitBoundsForObject({ ...target, geometry }, ctx.canvasStyle) : geometry;
  const edgeX = affectsWest ? drawn.x : drawn.x + drawn.width;
  const edgeY = affectsNorth ? drawn.y : drawn.y + drawn.height;
  const guides = snap.guides.filter((guide) =>
    guide.axis === "x"
      ? (affectsWest || affectsEast) && Math.abs(edgeX - guide.position) < GUIDE_EPSILON_PX
      : (affectsNorth || affectsSouth) && Math.abs(edgeY - guide.position) < GUIDE_EPSILON_PX);

  const nextState: ResizeGesture = { ...state, hasEmitted: true };
  return {
    state: nextState,
    dispatch: [
      {
        type: "canvas.updateObjectGeometries",
        geometries: { [state.objectId]: geometry },
        recordHistory: !state.hasEmitted,
        snap: false,
        summary: "Resized object",
      },
    ],
    overlay: { guides },
  };
}
