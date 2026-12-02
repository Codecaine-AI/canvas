import { describe, expect, it } from "bun:test";
import { routeConnection } from "../../../../../connectors/routing";
import type { CanvasAction } from "../../../../../state/actions";
import type { InteractiveCanvasDocument } from "../../../../../state/schema";
import { resolveCanvasStyle } from "../../../../../theme/canvas-style-context";
import {
  changedConnectionLabel,
  changedObjectText,
  commitConnectionLabel,
  commitObjectText,
  initialTextEditingState,
  labelEditPoint,
  openConnectionLabelEditor,
  openObjectTextEditor,
} from "../text-editing-model";

const document: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "text-editing-test",
  mode: "diagram",
  viewport: { x: 0, y: 0, zoom: 1 },
  size: { width: 1200, height: 800 },
  objects: [
    {
      id: "sticky-a",
      type: "sticky",
      text: "line one\n- bullet",
      geometry: { x: 80, y: 100, width: 240, height: 220 },
      style: { shape: "note" },
    },
    {
      id: "shape-a",
      type: "process",
      text: "Shape label",
      geometry: { x: 400, y: 100, width: 160, height: 96 },
      style: { shape: "rounded-rect" },
    },
    {
      id: "human-a",
      type: "icon",
      icon: "human",
      text: "Hello text",
      geometry: { x: 10, y: 20, width: 120, height: 140 },
      style: { shape: "icon" },
    },
    {
      id: "section-a",
      type: "section",
      text: "Section title",
      color: "gray",
      geometry: { x: 40, y: 400, width: 480, height: 360 },
      style: { shape: "section" },
    },
  ],
  connections: [
    {
      id: "connection-a",
      from: { objectId: "shape-a", anchor: "right" },
      to: { objectId: "human-a", anchor: "left" },
      label: "Old connector label",
      style: "solid",
      arrow: "forward",
    },
  ],
};

/** The style the editor resolves with no workspace input (the React hook's default context). */
const style = resolveCanvasStyle();

describe("text editing object targets (single unified text field, D3/D11)", () => {
  it("opens sticky editing seeded with its text and commits a text patch at the height the text needs", () => {
    const opened = openObjectTextEditor(initialTextEditingState, document, "sticky-a");
    expect(opened.objectTextEditValue).toBe("line one\n- bullet");

    const { state, actions } = commitObjectText(changedObjectText(opened, "new body\n- item"), document, style);

    expect(actions).toHaveLength(1);
    const action = actions[0] as Extract<CanvasAction, { type: "canvas.updateObject" }>;
    expect(action.objectId).toBe("sticky-a");
    // A schematic card note takes its text's height: 14 + two 24px lines + 14 = 76, on the grid 80.
    expect(action.patch).toEqual({ text: "new body\n- item", geometry: { x: 80, y: 100, width: 240, height: 80 } });
    expect(state.objectTextEditId).toBeNull();
  });

  it.each([
    ["below-slot icon", "human-a", "Hello text", "a\nb\nc"],
    ["plain shape", "shape-a", "Shape label", "Renamed shape"],
  ])("commits %s text as a text-only object patch", (_label, objectId, initialText, nextText) => {
    const opened = openObjectTextEditor(initialTextEditingState, document, objectId);
    expect(opened.objectTextEditValue).toBe(initialText);

    const { actions } = commitObjectText(changedObjectText(opened, nextText), document, style);

    expect(actions).toEqual([{ type: "canvas.updateObject", objectId, patch: { text: nextText } }]);
    const action = actions[0] as Extract<CanvasAction, { type: "canvas.updateObject" }>;
    expect("geometry" in action.patch).toBe(false);
  });

  it("keeps a section's previous title when committed empty", () => {
    const opened = openObjectTextEditor(initialTextEditingState, document, "section-a");

    const { actions } = commitObjectText(changedObjectText(opened, "   "), document, style);

    expect(actions).toEqual([{ type: "canvas.updateObject", objectId: "section-a", patch: { text: "Section title" } }]);
  });
});

describe("text editing connector labels", () => {
  it("opens connector label editing at the routed midpoint and commits through updateConnection", () => {
    const connection = document.connections[0]!;
    const fromObject = document.objects.find((object) => object.id === connection.from.objectId)!;
    const toObject = document.objects.find((object) => object.id === connection.to.objectId)!;
    const routed = routeConnection(fromObject, toObject, connection, document.objects);

    const opened = openConnectionLabelEditor(initialTextEditingState, document, "connection-a");

    expect(opened.labelEditConnectionId).toBe("connection-a");
    expect(opened.labelEditValue).toBe("Old connector label");
    expect(labelEditPoint(opened, document, style)).toEqual(routed.labelPoint);

    const { state, actions } = commitConnectionLabel(changedConnectionLabel(opened, "New connector label"));

    expect(actions).toEqual([{
      type: "canvas.updateConnection",
      connectionId: "connection-a",
      patch: { label: "New connector label" },
    }]);
    expect(state.labelEditConnectionId).toBeNull();
  });

  it("commits an empty connector label as undefined", () => {
    const opened = openConnectionLabelEditor(initialTextEditingState, document, "connection-a");

    const { actions } = commitConnectionLabel(changedConnectionLabel(opened, "   "));

    expect(actions).toEqual([{
      type: "canvas.updateConnection",
      connectionId: "connection-a",
      patch: { label: undefined },
    }]);
  });
});
