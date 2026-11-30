"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFrameCoalescer } from "../interaction/interaction";
import {
  clampZoom,
  fitBounds,
  fitDocument,
  panBy,
  screenToWorld as screenToWorldPure,
  zoomAtPoint,
  type ScreenSize,
  type ViewportState,
} from "../stage/viewport";
import type { CanvasBounds, CanvasPoint } from "../state/geometry";
import type { InteractiveCanvasDocument } from "../state/schema";

const ZOOM_STEP = 1.2;

export type UseCanvasViewportArgs = {
  document: InteractiveCanvasDocument;
  stageRef: React.RefObject<HTMLElement | null>;
  enabled?: boolean;
  /** Pan on plain left-drag (hand tool). Space/middle-mouse pan always works. */
  panOnPlainDrag?: boolean;
  /**
   * Plain mouse wheel zooms toward the cursor instead of panning (read-only
   * viewers). Shift+wheel still pans; ctrl/meta wheel zooms either way.
   */
  wheelZoom?: boolean;
  /** Optional bounds used by fit-on-mount and the public fit control. */
  fitTarget?: CanvasBounds | null;
  /** Changing this key re-fits the viewport, e.g. when a deep-linked section changes. */
  fitTargetKey?: string;
};

export type CanvasViewportControls = {
  fit: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomTo100: () => void;
};

export type UseCanvasViewportResult = {
  viewport: ViewportState;
  setViewport: (updater: ViewportState | ((viewport: ViewportState) => ViewportState)) => void;
  isPanning: boolean;
  controls: CanvasViewportControls;
  screenToWorld: (point: CanvasPoint) => CanvasPoint;
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

// Layout size, not getBoundingClientRect: a host's open animation can mount
// the stage under a scale transform, and fitting to the scaled rect strands
// the content at a tiny zoom in the top-left corner.
function stageScreenSize(stage: HTMLElement | null): ScreenSize | null {
  if (!stage) return null;
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function stagePointFromClient(
  stage: HTMLElement,
  clientX: number,
  clientY: number,
): CanvasPoint {
  const rect = stage.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

/**
 * Owns ViewportState for interactive canvas navigation: fit-on-mount, wheel
 * pan/zoom, space/plain/middle drag pan, and zoom controls.
 *
 * Mirrors term-draw's use-pointer-adapter.ts pattern: refs hold the latest
 * callback-relevant values so listeners can be attached once and stay live.
 */
export function useCanvasViewport({
  document,
  stageRef,
  enabled = true,
  panOnPlainDrag = false,
  wheelZoom = false,
  fitTarget = null,
  fitTargetKey,
}: UseCanvasViewportArgs): UseCanvasViewportResult {
  const [viewport, setViewportState] = useState<ViewportState>({ x: 0, y: 0, zoom: 1 });
  const [isPanning, setIsPanning] = useState(false);
  const hasFitRef = useRef(false);

  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const documentRef = useRef(document);
  documentRef.current = document;

  const fitTargetRef = useRef(fitTarget);
  fitTargetRef.current = fitTarget;

  const panOnPlainDragRef = useRef(panOnPlainDrag);
  panOnPlainDragRef.current = panOnPlainDrag;

  const wheelZoomRef = useRef(wheelZoom);
  wheelZoomRef.current = wheelZoom;

  const setViewport = useCallback(
    (updater: ViewportState | ((viewport: ViewportState) => ViewportState)) => {
      setViewportState((previous) =>
        typeof updater === "function"
          ? (updater as (viewport: ViewportState) => ViewportState)(previous)
          : updater,
      );
    },
    [],
  );

  const fit = useCallback(() => {
    const stage = stageRef.current;
    const screen = stageScreenSize(stage);
    if (!screen) return;
    setViewportState(
      fitTargetRef.current
        ? fitBounds(fitTargetRef.current, screen)
        : fitDocument(documentRef.current, screen),
    );
    hasFitRef.current = true;
  }, [stageRef]);

  const zoomAroundCenter = useCallback(
    (nextZoom: number) => {
      const stage = stageRef.current;
      const screen = stageScreenSize(stage);
      const center = screen
        ? { x: screen.width / 2, y: screen.height / 2 }
        : { x: 0, y: 0 };
      setViewportState((previous) => zoomAtPoint(previous, center, nextZoom));
    },
    [stageRef],
  );

  const zoomIn = useCallback(() => {
    zoomAroundCenter(clampZoom(viewportRef.current.zoom * ZOOM_STEP));
  }, [zoomAroundCenter]);

  const zoomOut = useCallback(() => {
    zoomAroundCenter(clampZoom(viewportRef.current.zoom / ZOOM_STEP));
  }, [zoomAroundCenter]);

  const zoomTo100 = useCallback(() => {
    zoomAroundCenter(1);
  }, [zoomAroundCenter]);

  const controls = useMemo<CanvasViewportControls>(
    () => ({ fit, zoomIn, zoomOut, zoomTo100 }),
    [fit, zoomIn, zoomOut, zoomTo100],
  );

  const screenToWorld = useCallback((point: CanvasPoint): CanvasPoint => {
    return screenToWorldPure(viewportRef.current, point);
  }, []);

  // Fit-to-content on mount, and re-fit when a caller changes the named
  // target (the viewer's ?view=<section-id> deep link). ResizeObserver is
  // only used to catch a stage that was initially unmeasurable; after the
  // first fit, resizing must not erase a user's pan/zoom exploration.
  useEffect(() => {
    if (!enabled) return;
    hasFitRef.current = false;
    const stage = stageRef.current;
    if (!stage) return;

    const fitOnce = () => {
      if (hasFitRef.current) return;
      const screen = stageScreenSize(stage);
      if (!screen) return;
      hasFitRef.current = true;
      setViewportState(
        fitTargetRef.current
          ? fitBounds(fitTargetRef.current, screen)
          : fitDocument(documentRef.current, screen),
      );
    };

    fitOnce();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fitOnce);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [document.id, enabled, fitTargetKey, stageRef]);

  // Wheel: plain pan, ctrl/meta = zoom toward cursor (trackpad pinch also
  // fires as a ctrlKey wheel event in browsers). With `wheelZoom`, a plain
  // wheel zooms too and only shift+wheel pans. Rapid wheel events (a fast
  // trackpad pinch or mouse wheel can fire many events within one frame) are
  // rAF-coalesced into a single viewport commit per frame (T1.1.2): each
  // event only accumulates into a pending "frame" of pan deltas + a
  // multiplicative zoom factor, and the coalescer commits (at most) once per
  // animation frame using the *latest* cursor screen point, so the point
  // under the cursor stays exactly fixed even though several wheel deltas
  // were merged. screenToWorld/zoomAtPoint (viewport.ts, pure) still do the
  // actual math — this effect only decides *when* to apply it.
  useEffect(() => {
    if (!enabled) return;
    const stage = stageRef.current;
    if (!stage) return;

    type PendingWheelFrame = {
      panDx: number;
      panDy: number;
      /** Multiplicative — successive zoom events within one frame compound (factorA * factorB). */
      zoomFactor: number;
      zoomPoint: CanvasPoint | null;
    };

    const emptyFrame = (): PendingWheelFrame => ({ panDx: 0, panDy: 0, zoomFactor: 1, zoomPoint: null });
    let pendingFrame = emptyFrame();

    // createFrameCoalescer's own "latest push wins" semantics would drop
    // earlier deltas within the same frame, so wheel accumulation happens in
    // `pendingFrame` (mutated in place, merging every event since the last
    // commit) and the coalescer is only used as the "run at most once per
    // rAF" trigger — it always re-pushes the same accumulator reference.
    const coalescer = createFrameCoalescer<PendingWheelFrame>((frame) => {
      pendingFrame = emptyFrame();
      setViewportState((previous) => {
        const panned =
          frame.panDx !== 0 || frame.panDy !== 0
            ? panBy(previous, frame.panDx, frame.panDy)
            : previous;
        if (frame.zoomFactor === 1 || !frame.zoomPoint) return panned;
        return zoomAtPoint(panned, frame.zoomPoint, clampZoom(panned.zoom * frame.zoomFactor));
      });
    });

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const zoomGesture =
        event.ctrlKey || event.metaKey || (wheelZoomRef.current && !event.shiftKey);
      if (zoomGesture) {
        const point = stagePointFromClient(stage, event.clientX, event.clientY);
        // A mouse-wheel notch reports ~100px (or a line count), which would
        // zoom ~2.7x per notch; read-only viewers cap each event to a gentle
        // step. Pinch deltas are small, so they pass through unchanged.
        const deltaY = wheelZoomRef.current
          ? Math.max(-30, Math.min(30, event.deltaY * (event.deltaMode === 1 ? 16 : 1)))
          : event.deltaY;
        const zoomFactor = Math.exp(-deltaY * 0.01);
        pendingFrame.zoomFactor *= zoomFactor;
        pendingFrame.zoomPoint = point;
      } else {
        pendingFrame.panDx += event.deltaX;
        pendingFrame.panDy += event.deltaY;
      }
      coalescer.push(pendingFrame);
    };

    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      stage.removeEventListener("wheel", onWheel);
      coalescer.cancel();
    };
  }, [enabled, stageRef]);

  // Space-held tracking + space/middle-mouse drag pan.
  useEffect(() => {
    if (!enabled) return;
    const stage = stageRef.current;
    if (!stage) return;

    let spaceHeld = false;
    let panState: { pointerId: number; lastX: number; lastY: number } | null = null;
    let pendingPan = { dx: 0, dy: 0 };
    const panCoalescer = createFrameCoalescer<typeof pendingPan>((frame) => {
      pendingPan = { dx: 0, dy: 0 };
      if (frame.dx === 0 && frame.dy === 0) return;
      setViewportState((previous) => panBy(previous, frame.dx, frame.dy));
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || isEditableTarget(event.target)) return;
      spaceHeld = true;
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      spaceHeld = false;
    };
    // A lost keyup leaves space-pan stuck on (e.g. macOS ⌘⇧4+Space screenshot
    // mode, app switches: the keydown reaches us, the keyup never does) —
    // after which every plain left-drag pans in select mode. Any focus loss
    // must reset the held state.
    const onFocusLost = () => {
      spaceHeld = false;
    };
    const onVisibilityChange = () => {
      // `document` is shadowed here by the canvas document — use the global.
      if (window.document.visibilityState === "hidden") spaceHeld = false;
    };

    const releasePanCapture = () => {
      if (panState && stage.hasPointerCapture?.(panState.pointerId)) {
        stage.releasePointerCapture(panState.pointerId);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const shouldPan =
        event.button === 1 ||
        (event.button === 0 && (spaceHeld || panOnPlainDragRef.current));
      if (!shouldPan) return;
      event.preventDefault();
      // Claim the pointer before React's root-delegated handlers run so an
      // object drag can't start alongside the pan gesture. setPointerCapture
      // throws NotFoundError for pointers the browser doesn't consider active
      // (fast release races, synthetic/automation events) — the pan must
      // survive that, so capture is best-effort.
      event.stopPropagation();
      // The latest pointer drives the pan. Release its predecessor before taking over.
      releasePanCapture();
      try {
        stage.setPointerCapture?.(event.pointerId);
      } catch {
        // best-effort capture only
      }
      panState = { pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY };
      setIsPanning(true);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!panState || panState.pointerId !== event.pointerId) return;
      const dx = panState.lastX - event.clientX;
      const dy = panState.lastY - event.clientY;
      panState.lastX = event.clientX;
      panState.lastY = event.clientY;
      pendingPan.dx += dx;
      pendingPan.dy += dy;
      panCoalescer.push(pendingPan);
    };

    const endPan = (event: PointerEvent) => {
      if (!panState || panState.pointerId !== event.pointerId) return;
      panCoalescer.flush();
      panState = null;
      setIsPanning(false);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onFocusLost);
    window.document.addEventListener("visibilitychange", onVisibilityChange);
    stage.addEventListener("pointerdown", onPointerDown, { capture: true });
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", endPan);
    stage.addEventListener("pointercancel", endPan);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onFocusLost);
      window.document.removeEventListener("visibilitychange", onVisibilityChange);
      stage.removeEventListener("pointerdown", onPointerDown, { capture: true });
      stage.removeEventListener("pointermove", onPointerMove);
      stage.removeEventListener("pointerup", endPan);
      stage.removeEventListener("pointercancel", endPan);
      panCoalescer.cancel();
      if (panState) {
        releasePanCapture();
        panState = null;
        setIsPanning(false);
      }
    };
  }, [enabled, stageRef]);

  return { viewport, setViewport, isPanning, controls, screenToWorld };
}
