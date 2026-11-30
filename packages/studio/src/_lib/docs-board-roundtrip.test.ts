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
  const reconnected = reduceInteractiveCanvasState(createInteractiveCanvasState(loaded.document), {
    type: "canvas.updateConnection",
    connectionId: "route",
    patch: { to: { objectId: "c", anchor: "top" } },
  });
  expect(reconnected.document.connections[0]?.waypoints).toBeUndefined();
  const wire = JSON.parse(JSON.stringify(adaptStudioDocumentToProject(reconnected.document, savedBoard)));
  expect(wire.connections[0]?.docsOnly).toBe("preserve me");
  const reloaded = adaptProjectCanvasToStudio(wire);
  if (!reloaded.ok) throw new Error(reloaded.detail);
  expect(reloaded.document.connections[0]?.to).toEqual({ objectId: "c", anchor: "top" });
  expect(reloaded.document.connections[0]?.waypoints).toBeUndefined();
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

it("writes the updated Markdown description into the project sidecar", () => {
  const savedBoard = {
    schemaVersion: 1,
    id: "described-board",
    description: "Old description",
    mode: "diagram",
    objects: [],
    connections: [],
  };
  const loaded = adaptProjectCanvasToStudio(savedBoard);
  if (!loaded.ok) throw new Error(loaded.detail);
  const edited = reduceInteractiveCanvasState(createInteractiveCanvasState(loaded.document), {
    type: "canvas.applyAgentPatch",
    operations: [{ type: "updateDescription", description: "Updated **description**" }],
  });
  expect(edited.document.description).toBe("Updated **description**");
  const wire = JSON.parse(JSON.stringify(adaptStudioDocumentToProject(edited.document, savedBoard)));
  expect(wire.description).toBe("Updated **description**");
});
