import { afterEach, expect, test } from "bun:test";
import { fireEvent } from "@testing-library/dom";

import type { InteractiveCanvasDocument } from "../../../state/schema";
import { mountView, settle, unmountViews } from "../../__tests__/canvas-stage-test-utils";
import { CanvasViewer } from "../CanvasViewer";

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "pan-mode-probe",
  mode: "diagram",
  objects: [],
  connections: [],
};

afterEach(unmountViews);

test("normal release restores the viewer's idle pan cursor", async () => {
  const { container } = await mountView(CanvasViewer, { document: board, interactive: true, bare: true });
  const stage = container.querySelector<HTMLElement>("[data-canvas-stage='true']")!;
  fireEvent.pointerDown(stage, { button: 0, pointerId: 1 });
  await settle();
  expect(stage.style.cursor).toBe("grabbing");
  fireEvent.pointerUp(stage, { button: 0, pointerId: 1 });
  await settle();
  expect(stage.style.cursor).toBe("grab");
});

test("a pan that interactivity cut off adds nothing to the next pan", async () => {
  const { container, setProps } = await mountView(CanvasViewer, { document: board, interactive: true, bare: true });
  const stage = container.querySelector<HTMLElement>("[data-canvas-stage='true']")!;
  const world = container.querySelector<HTMLElement>(".interactive-canvas-world-layer")!;
  const requestFrame = globalThis.requestAnimationFrame;
  fireEvent.pointerDown(stage, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
  // The frame that would commit this move never comes.
  globalThis.requestAnimationFrame = () => 0;
  fireEvent.pointerMove(stage, { pointerId: 1, clientX: 300, clientY: 0 });
  globalThis.requestAnimationFrame = requestFrame;
  await setProps({ document: board, interactive: false, bare: true });
  await setProps({ document: board, interactive: true, bare: true });
  const before = world.style.transform;

  fireEvent.pointerDown(stage, { button: 0, pointerId: 2, clientX: 0, clientY: 0 });
  fireEvent.pointerMove(stage, { pointerId: 2, clientX: 10, clientY: 0 });
  fireEvent.pointerUp(stage, { button: 0, pointerId: 2, clientX: 10, clientY: 0 });
  await settle();
  const x = (transform: string) => Number(/translate\(([-\d.]+)px/.exec(transform)?.[1]);
  expect(x(world.style.transform) - x(before)).toBe(10);
});

test("disabling interactivity ends a pan before re-enabling navigation", async () => {
  const { container, setProps } = await mountView(CanvasViewer, { document: board, interactive: true, bare: true });
  const stage = container.querySelector<HTMLElement>("[data-canvas-stage='true']")!;
  const captured = new Set<number>();
  stage.setPointerCapture = (id) => { captured.add(id); };
  stage.hasPointerCapture = (id) => captured.has(id);
  stage.releasePointerCapture = (id) => { captured.delete(id); };
  fireEvent.pointerDown(stage, { button: 0, pointerId: 1 });
  await settle();
  expect(stage.style.cursor).toBe("grabbing");
  fireEvent.pointerDown(stage, { button: 0, pointerId: 2 });
  expect(captured.has(2)).toBe(true);
  await setProps({ document: board, interactive: false, bare: true });
  expect(captured.size).toBe(0);
  fireEvent.pointerUp(stage, { button: 0, pointerId: 1 });
  await setProps({ document: board, interactive: true, bare: true });
  expect(stage.style.cursor).toBe("grab");
});
