/**
 * Test helper: draw under the figjam theme EXPLICITLY.
 *
 * The default theme is schematic-light (DEFAULT_CANVAS_THEME_ID), so a test
 * that pins figjam output must say so: through these mounts for a stage or a
 * viewer, or by passing `FIGJAM_CANVAS_STYLE` as the `canvasStyle` argument
 * of a pure function (static SVG, routing, geometry, text slots) or the
 * `style` of a view function.
 */
import { mountStage, mountView, type MountedStage, type StageTestArgs } from "../../stage/__tests__/canvas-stage-test-utils";
import { CanvasViewer, type CanvasViewerProps } from "../../stage/viewer/CanvasViewer";
import { FIGJAM_CANVAS_STYLE } from "../canvas-style";

export { FIGJAM_CANVAS_STYLE };

/** `mountStage` under the figjam theme (an explicit `canvasStyle` wins). */
export function mountFigjamStage(args: StageTestArgs): Promise<MountedStage> {
  return mountStage({ canvasStyle: FIGJAM_CANVAS_STYLE, ...args });
}

/** The read-only CanvasViewer under the figjam theme (an explicit `canvasStyle` wins). */
export function mountFigjamViewer(props: CanvasViewerProps) {
  return mountView(CanvasViewer, { canvasStyle: FIGJAM_CANVAS_STYLE, ...props });
}
