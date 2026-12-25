import { expect, it } from "bun:test";
import {
  createInteractiveCanvasState,
  reduceInteractiveCanvasState,
} from "@codecaine-ai/canvas";
import {
  adaptProjectCanvasToStudio,
  adaptStudioDocumentToProject,
} from "./docs-board-adapter";

it("keeps a reconnected project edge on its automatic route after save and reload", () => {
  const savedBoard = {
    schemaVersion: 1,
    id: "project-board",
    title: "Project board",
    mode: "diagram",
    objects: ["a", "b", "c"].map((id, index) => ({
      id, type: "process", text: id,
      geometry: { x: 120 + index * 240, y: 120, width: 100, height: 80 },
    })),
    connections: [{
      id: "route",
      from: { objectId: "a", anchor: "right" },
      to: { objectId: "b", anchor: "left" },
      waypoints: [[260, 160], [260, 280], [310, 280], [310, 160]],
      docsOnly: "preserve me",
    }],
  };
  const loaded = adaptProjectCanvasToStudio(savedBoard);
  if (!loaded.ok) throw new Error(loaded.detail);
  const unchanged = adaptStudioDocumentToProject(loaded.document, savedBoard);
  expect(unchanged.connections).toMatchObject([
    { waypoints: [[260, 160], [260, 280], [310, 280], [310, 160]] },
  ]);
  expect(unchanged).not.toHaveProperty("description");
  const reconnected = reduceInteractiveCanvasState(createInteractiveCanvasState(loaded.document), {
    type: "canvas.updateConnection",
    connectionId: "route",
    patch: { to: { objectId: "c", anchor: "top" } },
  });
  expect(reconnected.document.connections[0]?.waypoints).toBeUndefined();
  const wire = adaptStudioDocumentToProject(reconnected.document, savedBoard);
  expect(wire.connections).toMatchObject([{ docsOnly: "preserve me" }]);
  const reloaded = adaptProjectCanvasToStudio(JSON.parse(JSON.stringify(wire)));
  if (!reloaded.ok) throw new Error(reloaded.detail);
  expect(reloaded.document.connections[0]?.to).toEqual({ objectId: "c", anchor: "top" });
  expect(reloaded.document.connections[0]?.waypoints).toBeUndefined();
});

/** Saves `state`'s board over `saved`, and loads the written sidecar again. */
function saveAndReload(state: ReturnType<typeof createInteractiveCanvasState>, saved: unknown) {
  const wire = JSON.parse(JSON.stringify(adaptStudioDocumentToProject(state.document, saved)));
  const reloaded = adaptProjectCanvasToStudio(wire);
  if (!reloaded.ok) throw new Error(reloaded.detail);
  return { wire, document: reloaded.document };
}

const boardWithEdge = (edge: Record<string, unknown>) => ({
  schemaVersion: 1,
  id: "project-board",
  mode: "diagram",
  objects: ["a", "b"].map((id, index) => ({
    id, type: "process", text: id, geometry: { x: index * 240, y: 0, width: 100, height: 80 },
  })),
  connections: [{ id: "edge", from: { objectId: "a" }, to: { objectId: "b" }, docsOnly: "preserve me", ...edge }],
});

it.each([
  { field: "label", value: "old" },
  { field: "color", value: "red" },
] as const)("a connection's cleared $field stays cleared after save and reload", ({ field, value }) => {
  const savedBoard = boardWithEdge({ [field]: value });
  const loaded = adaptProjectCanvasToStudio(savedBoard);
  if (!loaded.ok) throw new Error(loaded.detail);
  expect(loaded.document.connections[0]?.[field]).toBe(value);
  const cleared = reduceInteractiveCanvasState(createInteractiveCanvasState(loaded.document), {
    type: "canvas.updateConnection",
    connectionId: "edge",
    patch: { [field]: undefined },
  });
  const { wire, document } = saveAndReload(cleared, savedBoard);
  expect(document.connections[0]?.[field]).toBeUndefined();
  expect(wire.connections).toMatchObject([{ docsOnly: "preserve me" }]);
});

it("keeps connection values the editor cannot show through an unrelated rename", () => {
  const foreign = { label: { en: "Sends", fr: "Envoie" }, color: "purple", labelPosition: { side: "above" } };
  const savedBoard = boardWithEdge(foreign);
  const loaded = adaptProjectCanvasToStudio(savedBoard);
  if (!loaded.ok) throw new Error(loaded.detail);
  const wire = adaptStudioDocumentToProject({ ...loaded.document, title: "Renamed" }, savedBoard);
  expect(wire.connections).toMatchObject([foreign]);
});

/** The board's "node" object (a save adds a page frame around loose objects). */
const nodeOf = <T extends { id: string }>(board: { objects: T[] }) => board.objects.find(({ id }) => id === "node");
type SavedNode = { id: string; style?: unknown };
const setTriangle = { type: "canvas.setObjectType", objectId: "node", objectType: "triangle" } as const;
const setDashed = { type: "canvas.updateObject", objectId: "node", patch: { style: { strokeStyle: "dashed" } } } as const;

it.each([
  { edit: "border style", type: "section", action: setDashed, key: "strokeStyle", saved: "dashed" },
  { edit: "shape swap", type: "process", action: setTriangle, key: "shape", saved: "triangle" },
] as const)("an undone $edit stays undone after save and reload", ({ type, action, key, saved }) => {
  const savedBoard = {
    schemaVersion: 1,
    id: "project-board",
    mode: "diagram",
    objects: [{ id: "node", type, text: "Node", geometry: { x: 0, y: 0, width: 200, height: 120 }, style: { docsOnly: 1 } }],
    connections: [],
  };
  const loaded = adaptProjectCanvasToStudio(savedBoard);
  if (!loaded.ok) throw new Error(loaded.detail);
  const edited = reduceInteractiveCanvasState(createInteractiveCanvasState(loaded.document), action);
  const first = saveAndReload(edited, savedBoard);
  expect(nodeOf(first.document)?.style?.[key]).toBe(saved);
  const second = saveAndReload(reduceInteractiveCanvasState(edited, { type: "canvas.undo" }), first.wire);
  expect(nodeOf(second.document)?.type).toBe(type);
  expect(nodeOf(second.document)?.style?.[key]).toBeUndefined();
  expect(nodeOf<SavedNode>(second.wire)?.style).toEqual({ docsOnly: 1 });
});

it("keeps object style values the editor cannot show through an unrelated rename", () => {
  const style = { strokeStyle: "wavy", strokeWidth: "thick" };
  const node = { id: "node", type: "process", text: "Node", geometry: { x: 0, y: 0, width: 200, height: 120 }, style };
  const savedBoard = { schemaVersion: 1, id: "project-board", mode: "diagram", objects: [node], connections: [] };
  const loaded = adaptProjectCanvasToStudio(savedBoard);
  if (!loaded.ok) throw new Error(loaded.detail);
  const { wire } = saveAndReload(createInteractiveCanvasState({ ...loaded.document, title: "Renamed" }), savedBoard);
  expect(nodeOf<SavedNode>(wire)?.style).toEqual(style);
});

it("loads the board's Markdown description from a current project sidecar", () => {
  const loaded = adaptProjectCanvasToStudio({
    schemaVersion: 1,
    id: "described-board",
    title: "Described board",
    description: "Queue flow\n\n- Intake\n- Delivery",
    mode: "diagram",
    objects: [],
    connections: [],
  });
  if (!loaded.ok) throw new Error(loaded.detail);
  expect(loaded.document.description).toBe("Queue flow\n\n- Intake\n- Delivery");
});

it.each([
  { change: "adds", original: {}, edit: "New **description**", expected: "New **description**" },
  { change: "updates", original: { description: "Old description" }, edit: "Updated **description**", expected: "Updated **description**" },
  { change: "removes", original: { description: "Old description" }, edit: "", expected: undefined },
])("$change the project board description through save and reload", ({ original, edit, expected }) => {
  const savedBoard = {
    schemaVersion: 1,
    id: "described-board",
    ...original,
    docsOnly: { audience: "Operators" },
    mode: "diagram",
    objects: [],
    connections: [],
  };
  const loaded = adaptProjectCanvasToStudio(savedBoard);
  if (!loaded.ok) throw new Error(loaded.detail);
  const edited = reduceInteractiveCanvasState(createInteractiveCanvasState(loaded.document), {
    type: "canvas.applyAgentPatch",
    operations: [{ type: "updateDescription", description: edit }],
  });
  const wire = adaptStudioDocumentToProject(edited.document, savedBoard);
  expect(wire.docsOnly).toEqual({ audience: "Operators" });
  if (expected === undefined) expect(wire).not.toHaveProperty("description");
  else expect(wire.description).toBe(expected);
  const reloaded = adaptProjectCanvasToStudio(JSON.parse(JSON.stringify(wire)));
  if (!reloaded.ok) throw new Error(reloaded.detail);
  expect(reloaded.document.description).toBe(expected);
});

it.each([{ en: "A saved description", fr: "Une description" }, null])(
  "preserves an opaque Docs description through an unrelated rename",
  (description) => {
    const raw = { schemaVersion: 1, id: "translated", mode: "diagram", title: "Original",
      description, objects: [], connections: [] };
    const loaded = adaptProjectCanvasToStudio(raw);
    if (!loaded.ok) throw new Error(loaded.detail);
    const renamed = { ...loaded.document, title: "Renamed" };
    const saved = adaptStudioDocumentToProject(renamed, raw);
    expect(saved.title).toBe("Renamed");
    expect(saved.description).toEqual(description);
    expect(adaptStudioDocumentToProject({ ...renamed, description: "New Markdown" }, raw).description)
      .toBe("New Markdown");
  },
);
