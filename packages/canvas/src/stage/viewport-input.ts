/**
 * Pure viewport math of the stage input mount (./stage-input.ts): the wheel
 * input of one animation frame, and what a fit shows. It is stage core, below
 * navigation/: the mount lives on the stage root, and the controls a
 * component draws over the stage (fit, zoom in, zoom out) are in
 * navigation/canvas-viewport.ts. The coordinate math itself is ./viewport.ts.
 */
import { documentBounds, type CanvasBounds, type CanvasPoint } from "../state/geometry";
import type { InteractiveCanvasDocument } from "../state/schema";
import { clampZoom, panBy, zoomAtPoint, type ViewportState } from "./viewport";

const fitBoundsByDocument = new WeakMap<InteractiveCanvasDocument, CanvasBounds>();

/**
 * What a fit shows when no view is named: the document's raw extent
 * (`documentBounds(document, 0)`; `fitBounds` adds the padding). Kept per
 * document object, so a view that asks on every render pays for it once.
 */
export function documentFitBounds(document: InteractiveCanvasDocument): CanvasBounds {
  const known = fitBoundsByDocument.get(document);
  if (known) return known;
  const bounds = documentBounds(document, 0);
  fitBoundsByDocument.set(document, bounds);
  return bounds;
}

export function sameViewport(a: ViewportState, b: ViewportState): boolean {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}

/** The parts of a wheel event the navigation math reads. */
type WheelInput = {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
};

/**
 * The wheel input of one animation frame. A fast trackpad pinch or mouse
 * wheel fires many events within a frame: pan deltas add up and zoom factors
 * multiply, and the stage commits the frame once.
 */
export type WheelFrame = {
  panDx: number;
  panDy: number;
  /** Multiplicative: successive zoom events within one frame compound. */
  zoomFactor: number;
  /** Stage-relative point of the latest zoom event: the point that stays fixed. */
  zoomPoint: CanvasPoint | null;
};

export function emptyWheelFrame(): WheelFrame {
  return { panDx: 0, panDy: 0, zoomFactor: 1, zoomPoint: null };
}

/**
 * True when a wheel event zooms: ctrl/meta (a trackpad pinch also arrives as
 * a ctrl wheel), or any wheel without shift when `wheelZoom` is set.
 */
function isWheelZoom(event: Pick<WheelInput, "ctrlKey" | "metaKey" | "shiftKey">, wheelZoom: boolean): boolean {
  return event.ctrlKey || event.metaKey || (wheelZoom && !event.shiftKey);
}

/**
 * Adds one wheel event to `frame` in place. `point` is the cursor in stage
 * coordinates. A mouse-wheel notch reports about 100px (or a line count),
 * which would zoom about 2.7x per notch, so with `wheelZoom` each event is
 * capped to a gentle step. Pinch deltas are small and pass through unchanged.
 */
export function accumulateWheel(
  frame: WheelFrame,
  event: WheelInput,
  point: CanvasPoint,
  wheelZoom: boolean,
): void {
  if (isWheelZoom(event, wheelZoom)) {
    const deltaY = wheelZoom
      ? Math.max(-30, Math.min(30, event.deltaY * (event.deltaMode === 1 ? 16 : 1)))
      : event.deltaY;
    frame.zoomFactor *= Math.exp(-deltaY * 0.01);
    frame.zoomPoint = point;
    return;
  }
  frame.panDx += event.deltaX;
  frame.panDy += event.deltaY;
}

/** `viewport` after one frame of wheel input: the pan first, then the zoom toward the latest cursor point. */
export function applyWheelFrame(viewport: ViewportState, frame: WheelFrame): ViewportState {
  const panned =
    frame.panDx !== 0 || frame.panDy !== 0 ? panBy(viewport, frame.panDx, frame.panDy) : viewport;
  if (frame.zoomFactor === 1 || !frame.zoomPoint) return panned;
  return zoomAtPoint(panned, frame.zoomPoint, clampZoom(panned.zoom * frame.zoomFactor));
}
