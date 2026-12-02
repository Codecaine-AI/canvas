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
