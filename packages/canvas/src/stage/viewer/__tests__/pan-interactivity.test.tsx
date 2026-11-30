import { afterEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { InteractiveCanvasViewer } from "../InteractiveCanvasViewer";
import type { InteractiveCanvasDocument } from "../../../state/schema";

const board: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "pan-mode-probe",
  mode: "diagram",
  objects: [],
  connections: [],
};

afterEach(cleanup);

test("normal release restores the viewer's idle pan cursor", () => {
  const { container } = render(<InteractiveCanvasViewer document={board} interactive bare />);
  const stage = container.querySelector<HTMLElement>("[data-canvas-stage='true']")!;
  fireEvent.pointerDown(stage, { button: 0, pointerId: 1 });
  expect(stage.style.cursor).toBe("grabbing");
  fireEvent.pointerUp(stage, { button: 0, pointerId: 1 });
  expect(stage.style.cursor).toBe("grab");
});

test("disabling interactivity ends a pan before re-enabling navigation", () => {
  const { container, rerender } = render(<InteractiveCanvasViewer document={board} interactive bare />);
  const stage = container.querySelector<HTMLElement>("[data-canvas-stage='true']")!;
  const captured = new Set<number>();
  stage.setPointerCapture = (id) => { captured.add(id); };
  stage.hasPointerCapture = (id) => captured.has(id);
  stage.releasePointerCapture = (id) => { captured.delete(id); };
  fireEvent.pointerDown(stage, { button: 0, pointerId: 1 });
  expect(stage.style.cursor).toBe("grabbing");
  fireEvent.pointerDown(stage, { button: 0, pointerId: 2 });
  expect(captured.has(2)).toBe(true);
  rerender(<InteractiveCanvasViewer document={board} interactive={false} bare />);
  expect(captured.size).toBe(0);
  fireEvent.pointerUp(stage, { button: 0, pointerId: 1 });
  rerender(<InteractiveCanvasViewer document={board} interactive bare />);
  expect(stage.style.cursor).toBe("grab");
});
