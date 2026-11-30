import { expect, test } from "bun:test";
import { stepInteraction } from "../../pipeline/core";
import { IDLE_INTERACTION_STATE } from "../../pipeline/state";
import type { InteractionContext } from "../../pipeline/state";
import type { CanvasPointerEvent } from "../../../../interaction/types";
import { DEFAULT_CANVAS_STYLE, resolveCanvasStyle } from "../../../../theme/canvas-style";

import { createInteractiveCanvasState, reduceInteractiveCanvasState } from "../../../../state/actions";

const event = {
  type: "down",
  button: 0,
  world: { x: 128, y: 128 },
  screen: { x: 128, y: 128 },
  hit: { kind: "canvas" },
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
} satisfies CanvasPointerEvent;

const context: InteractionContext = {
  document: { schemaVersion: 1, id: "probe", mode: "diagram", objects: [], connections: [] },
  selection: { kind: "none" },
  tool: "sticky",
  viewport: { x: 0, y: 0, zoom: 1 },
  canvasStyle: DEFAULT_CANVAS_STYLE,
};

function dragAndRelease(ctx: InteractionContext) {
  const down = stepInteraction(IDLE_INTERACTION_STATE, event, ctx);
  const point = { x: 320, y: 256 };
  const moved = stepInteraction(down.state, { ...event, type: "move", world: point, screen: point }, ctx);
  const released = stepInteraction(moved.state, { ...event, type: "up", world: point, screen: point }, ctx);
  const preview = moved.overlay.placePreviewObject;
  const saved = released.dispatch.reduce(reduceInteractiveCanvasState, createInteractiveCanvasState(ctx.document));
  const [added] = saved.document.objects;
  if (!preview || !added) throw new Error("missing preview or placement");
  return { preview: preview.geometry.height, committed: added.geometry.height };
}

test("the dragged paper sticky preview and placement have the same height", () => {
  expect(dragAndRelease({ ...context, canvasStyle: resolveCanvasStyle({ theme: "figjam", themes: {} }) })).toEqual({
    preview: 128,
    committed: 128,
  });
});

test("the dragged card note preview matches the height that release saves", () => {
  const { preview, committed } = dragAndRelease(context);
  expect(preview).toBe(committed);
});
