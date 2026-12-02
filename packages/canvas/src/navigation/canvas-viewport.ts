/**
 * Pure viewport navigation math for the components that draw a stage: the
 * read-only viewer and the editor.
 *
 * It replaces the React hook `useCanvasViewport`: the hook's state is now a
 * `viewport` field in the Model of the component that draws the stage, its
 * listeners are the stage input mount (stage/stage-input.ts), and what is
 * left is this math. The coordinate math itself stays in stage/viewport.ts,
 * and the mount's own frame math is stage/viewport-input.ts.
 *
 * | React (`useCanvasViewport`)   | Now                                              |
 * |-------------------------------|--------------------------------------------------|
 * | `viewport`                    | the component's Model                            |
 * | `setViewport(next)`           | `update` writes the Model field                  |
 * | `isPanning`                   | the mount's `PanStarted` / `PanEnded` results    |
 * | `controls.fit()`              | `fitViewport(fitBounds, screen)`                 |
 * | `controls.zoomIn()`           | `zoomInViewport(viewport, screen)`               |
 * | `controls.zoomOut()`          | `zoomOutViewport(viewport, screen)`              |
 * | `controls.zoomTo100()`        | `zoomTo100Viewport(viewport, screen)`            |
 * | `screenToWorld(point)`        | `screenToWorld(viewport, point)` (viewport.ts)   |
 *
 * `screen` is the stage's layout size, which the mount reports as `Measured`.
 */
import { clampZoom, fitBounds, zoomAtPoint, type ScreenSize, type ViewportState } from "../stage/viewport";
import type { CanvasBounds } from "../state/geometry";

export { documentFitBounds } from "../stage/viewport-input";

/** One zoom-control step: each press multiplies or divides the zoom by this. */
const ZOOM_STEP = 1.2;

/** The viewport a stage draws before its first fit. */
export const INITIAL_VIEWPORT: ViewportState = { x: 0, y: 0, zoom: 1 };

/** The viewport that shows `bounds` centered in `screen` (the fit control and fit on mount). */
export function fitViewport(bounds: CanvasBounds, screen: ScreenSize): ViewportState {
  return fitBounds(bounds, screen);
}

/** `viewport` at `nextZoom`, zoomed around the center of `screen` (the origin when the stage is unmeasured). */
function zoomAroundCenter(viewport: ViewportState, screen: ScreenSize | null, nextZoom: number): ViewportState {
  const center = screen ? { x: screen.width / 2, y: screen.height / 2 } : { x: 0, y: 0 };
  return zoomAtPoint(viewport, center, nextZoom);
}

export function zoomInViewport(viewport: ViewportState, screen: ScreenSize | null): ViewportState {
  return zoomAroundCenter(viewport, screen, clampZoom(viewport.zoom * ZOOM_STEP));
}

export function zoomOutViewport(viewport: ViewportState, screen: ScreenSize | null): ViewportState {
  return zoomAroundCenter(viewport, screen, clampZoom(viewport.zoom / ZOOM_STEP));
}

export function zoomTo100Viewport(viewport: ViewportState, screen: ScreenSize | null): ViewportState {
  return zoomAroundCenter(viewport, screen, 1);
}
