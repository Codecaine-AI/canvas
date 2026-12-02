/**
 * The React entry of the canvas package, for React hosts (docs-workbench):
 * the mount entry, and the React viewer hosts imported before the flip.
 * Effect UI hosts use `CanvasViewer` and `CanvasEditor` directly.
 */
export { CanvasMount, type CanvasMountProps } from "./CanvasMount";
export {
  InteractiveCanvasViewer,
  type CanvasViewerMouseEvent,
  type InteractiveCanvasViewerProps,
} from "./InteractiveCanvasViewer";
