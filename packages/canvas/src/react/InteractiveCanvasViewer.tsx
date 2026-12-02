/**
 * The React `InteractiveCanvasViewer` that hosts imported before the flip:
 * the old props, over the Effect UI viewer (stage/viewer/CanvasViewer.ts)
 * through the one mount entry. The document, the style and the other data
 * props cross as Schema-encoded data, and the viewer's events come back as
 * the host's callbacks.
 *
 * What differs from the React viewer:
 * - The context-menu callbacks get an event-like object, not a React
 *   `MouseEvent`: `clientX`, `clientY`, and `preventDefault` /
 *   `stopPropagation`, which do nothing more. The viewer has already
 *   cancelled the browser's menu and stopped the event when a callback is
 *   passed, as the React handlers did before they called the host.
 * - The viewer's root `<section>` is a sibling right after an empty
 *   `<template data-canvas-mount>` anchor, in the element the host renders
 *   the viewer into.
 *
 * Wave 5 deletes this file with the mount entry.
 */
import { Layer } from "effect";
import { memo, useMemo, useRef } from "react";

import type { CanvasBounds } from "../state/geometry";
import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../state/schema";
import { CanvasViewer, CanvasViewerProps, type CanvasViewerEvents } from "../stage/viewer/CanvasViewer";
import type { CanvasStyle } from "../theme/canvas-style";
import { CanvasMount } from "./CanvasMount";

/** What a context-menu callback gets in place of the React mouse event. */
export interface CanvasViewerMouseEvent {
  readonly clientX: number;
  readonly clientY: number;
  /** Does nothing more: the viewer already cancelled the browser's menu. */
  readonly preventDefault: () => void;
  /** Does nothing more: the viewer already stopped the event. */
  readonly stopPropagation: () => void;
}

export interface InteractiveCanvasViewerProps {
  document: InteractiveCanvasDocument;
  selectedObjectIds?: string[] | undefined;
  changedObjectIds?: string[] | undefined;
  compact?: boolean | undefined;
  /** When set, fits the viewport to this section object's bounds (D4 view-cropping). */
  view?: string | undefined;
  /** Enables wheel/pinch zoom and drag/trackpad panning without enabling edits. */
  interactive?: boolean | undefined;
  /** With `interactive`, a plain mouse wheel zooms toward the cursor instead of panning. */
  wheelZoom?: boolean | undefined;
  /** Removes the document card trim and makes the stage fill its parent. */
  bare?: boolean | undefined;
  /** Shows compact fit/zoom controls over an interactive stage. */
  showNavigationControls?: boolean | undefined;
  onObjectSelect?: ((objectId: string) => void) | undefined;
  onCanvasSelect?: (() => void) | undefined;
  onCanvasContextMenu?: ((event: CanvasViewerMouseEvent, bounds: CanvasBounds) => void) | undefined;
  onObjectContextMenu?:
    | ((event: CanvasViewerMouseEvent, object: InteractiveCanvasObject, bounds: CanvasBounds) => void)
    | undefined;
  className?: string | undefined;
  /** Workspace canvas style overrides (corner radii, border/stroke widths), over the default style. */
  canvasStyle?: Partial<CanvasStyle> | undefined;
}

const view = { component: CanvasViewer, props: CanvasViewerProps };
// The viewer needs no service from its host.
const layer = Layer.empty;

const mouseEvent = (clientX: number, clientY: number): CanvasViewerMouseEvent => ({
  clientX,
  clientY,
  preventDefault: () => {},
  stopPropagation: () => {},
});

export const InteractiveCanvasViewer = memo(function InteractiveCanvasViewer(props: InteractiveCanvasViewerProps) {
  const latest = useRef(props);
  latest.current = props;
  const {
    document,
    selectedObjectIds,
    changedObjectIds,
    compact,
    view: viewId,
    interactive,
    wheelZoom,
    bare,
    showNavigationControls,
    className,
    canvasStyle,
  } = props;
  const selectable = props.onObjectSelect !== undefined;
  const objectContextMenu = props.onObjectContextMenu !== undefined;
  const canvasContextMenu = props.onCanvasContextMenu !== undefined;
  // One object while nothing changed: the mount entry then leaves the view alone.
  const encoded = useMemo(
    () => ({
      document,
      selectedObjectIds,
      changedObjectIds,
      compact,
      view: viewId,
      interactive,
      wheelZoom,
      bare,
      showNavigationControls,
      className,
      canvasStyle,
      selectable,
      objectContextMenu,
      canvasContextMenu,
    }),
    [
      document,
      selectedObjectIds,
      changedObjectIds,
      compact,
      viewId,
      interactive,
      wheelZoom,
      bare,
      showNavigationControls,
      className,
      canvasStyle,
      selectable,
      objectContextMenu,
      canvasContextMenu,
    ],
  );
  const onEvent = useRef((event: CanvasViewerEvents) => {
    const host = latest.current;
    switch (event._tag) {
      case "ObjectSelected":
        return host.onObjectSelect?.(event.objectId);
      case "CanvasSelected":
        return host.onCanvasSelect?.();
      case "CanvasContextMenuOpened":
        return host.onCanvasContextMenu?.(mouseEvent(event.clientX, event.clientY), event.bounds);
      case "ObjectContextMenuOpened": {
        const object = host.document.objects.find((item) => item.id === event.objectId);
        if (!object) return;
        return host.onObjectContextMenu?.(mouseEvent(event.clientX, event.clientY), object, event.bounds);
      }
    }
  }).current;
  return <CanvasMount view={view} props={encoded} layer={layer} onEvent={onEvent} />;
});
