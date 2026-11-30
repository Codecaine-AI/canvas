import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema";

import { useAnnotateMode } from "../use-annotate-mode";
import { resolveHit } from "../../../pipeline/use-interaction-pipeline";
import { CanvasStyleProvider } from "../../../../../theme/canvas-style-context";
import { canvasThemePreset } from "../../../../../theme/canvas-style";

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "caption",
  mode: "diagram",
  objects: [{
    id: "icon",
    type: "icon",
    text: "Caption",
    geometry: { x: 0, y: 0, width: 100, height: 100 },
  }],
  connections: [],
};
const style = canvasThemePreset("figjam");

test.each([
  ["icon body", { x: 50, y: 50 }],
  ["FigJam caption", { x: 50, y: 112 }],
] as const)("highlights and opens an annotation popup from the %s that selection can hit", (_label, point) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  const root = createRoot(container);
  function Harness() {
    const { popup, hint, hoveredObjectId, handleStagePointerDown, handleStagePointerMove } = useAnnotateMode({
      document: board,
      enabled: true,
      dispatch: () => {},
      screenToWorld: () => point,
    });
    return (
      <div data-stage onPointerDown={handleStagePointerDown} onPointerMove={handleStagePointerMove}>
        <div data-canvas-object-id="icon"><span data-caption>Caption</span></div>
        {hoveredObjectId && <div data-hover-target={hoveredObjectId} />}
        {popup && <div role="dialog">{popup.objectId}</div>}
        {hint && <div role="status">{hint.message}</div>}
      </div>
    );
  }
  try {
    act(() => root.render(<CanvasStyleProvider value={style}><Harness /></CanvasStyleProvider>));
    const caption = container.querySelector("[data-caption]")!;
    expect(resolveHit(caption, board, point, { canvasStyle: style })).toEqual({ kind: "object", objectId: "icon" });
    act(() => {
      caption.dispatchEvent(new PointerEvent("pointermove", {
        bubbles: true, clientX: point.x, clientY: point.y,
      }));
    });
    expect(container.querySelector("[data-hover-target]")?.getAttribute("data-hover-target")).toBe("icon");
    act(() => {
      caption.dispatchEvent(new PointerEvent("pointerdown", {
        button: 0, bubbles: true, clientX: point.x, clientY: point.y,
      }));
    });
    expect(container.querySelector('[role="dialog"]')?.textContent).toBe("icon");
  } finally {
    act(() => root.unmount());
  }
});
