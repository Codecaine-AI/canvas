/**
 * Self-loops in both renderers: the Effect UI stage (connectors/Connector.ts)
 * and the static renderer (render/static-svg.ts) must draw one loop, one
 * arrowhead, one label chip and one set of cardinality marks for a state
 * loop and for a row-to-row loop on an entity card.
 */
import { describe, expect, it } from "bun:test";

import { connectionLabelChipMetrics } from "../../connectors/label-chip";
import { routeSelfLoop } from "../../connectors/routing";
import { entityCardBounds } from "../../objects/entity/layout";
import { renderStageHtml } from "../../stage/__tests__/canvas-stage-test-utils";
import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../../state/schema";
import { paintedBounds } from "../painted-bounds";
import { renderDocumentToSvg } from "../static-svg";

const idle: InteractiveCanvasObject = {
  id: "idle",
  type: "process",
  text: "Idle",
  geometry: { x: 200, y: 200, width: 160, height: 80 },
};

function runsCard(): InteractiveCanvasObject {
  const card: InteractiveCanvasObject = {
    id: "runs",
    type: "entity",
    text: "agent_runs",
    geometry: { x: 600, y: 200, width: 1, height: 1 },
    rows: [
      { id: "r1", name: "id", type: "text", key: "PK" },
      { id: "r2", name: "parent_run_id", type: "text", key: "FK", optional: true },
      { id: "r3", name: "status", type: "text" },
    ],
  };
  return { ...card, geometry: entityCardBounds(card) };
}

const runs = runsCard();

function board(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "self-loop-render",
    mode: "diagram",
    cardinalityNotation: "crows-foot",
    objects: [idle, runs],
    connections: [
      { id: "retry", from: { objectId: "idle" }, to: { objectId: "idle" }, label: "retry" },
      { id: "beat", from: { objectId: "idle" }, to: { objectId: "idle" }, label: "heartbeat", style: "dashed" },
      {
        id: "parent",
        from: { objectId: "runs", rowId: "r2" },
        to: { objectId: "runs", rowId: "r1" },
        label: "parent",
        cardinality: { from: "0..*", to: "0..1" },
      },
    ],
  };
}

async function renderBoth(document: InteractiveCanvasDocument) {
  const stage = new DOMParser().parseFromString(
    await renderStageHtml({ document, viewport: { x: 0, y: 0, zoom: 1 } }),
    "text/html",
  );
  const svg = new DOMParser().parseFromString(renderDocumentToSvg(document).svg, "image/svg+xml");
  return { stage, svg };
}

/** One drawn mark primitive: its element name and attributes, without the stage's inline style. */
function drawn(element: Element): { name: string; attributes: Record<string, string> } {
  const attributes: Record<string, string> = {};
  for (const attribute of element.attributes) {
    if (attribute.name !== "style") attributes[attribute.name] = attribute.value;
  }
  return { name: element.tagName.toLowerCase(), attributes };
}

const num = (element: Element, name: string) => Number(element.getAttribute(name));

describe("self-loops · static SVG", () => {
  const document = board();
  const svg = new DOMParser().parseFromString(renderDocumentToSvg(document).svg, "image/svg+xml");
  const wires = [...svg.querySelectorAll('path[stroke-linecap="butt"]')];

  it("draws each loop on the path routeSelfLoop gives, in document order", () => {
    const expected = document.connections.map((connection) => {
      const object = document.objects.find((candidate) => candidate.id === connection.from.objectId)!;
      return routeSelfLoop(object, connection, document.objects, undefined, document.connections).path;
    });
    expect(wires.map((wire) => wire.getAttribute("d"))).toEqual(expected);
    // Three loops, three different paths: the two state loops do not share one.
    expect(new Set(expected).size).toBe(3);
  });

  it("keeps a loop's line style, and draws an arrowhead for a loop with an arrow", () => {
    expect(wires[0]!.getAttribute("stroke-dasharray")).toBeNull();
    expect(wires[1]!.getAttribute("stroke-dasharray")).not.toBeNull();
    // The two state loops point forward. The row loop carries cardinality marks and no arrowhead.
    expect(svg.querySelectorAll("polygon")).toHaveLength(2);
  });

  it("draws each loop's label chip clear of the loop's own box", () => {
    const labels = [...svg.querySelectorAll("text")].filter((text) =>
      ["retry", "heartbeat", "parent"].includes(text.textContent ?? ""),
    );
    expect(labels.map((text) => text.textContent)).toEqual(["retry", "heartbeat", "parent"]);
    const chipOf = (text: Element, label: string) => {
      const { width, height } = connectionLabelChipMetrics(label);
      return { x: num(text, "x") - width / 2, y: num(text, "y") - height / 2, width, height };
    };
    const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
      Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) &&
      Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
    expect(overlaps(chipOf(labels[0]!, "retry"), idle.geometry)).toBe(false);
    expect(overlaps(chipOf(labels[1]!, "heartbeat"), idle.geometry)).toBe(false);
    expect(overlaps(chipOf(labels[2]!, "parent"), runs.geometry)).toBe(false);
    expect(overlaps(chipOf(labels[0]!, "retry"), chipOf(labels[1]!, "heartbeat"))).toBe(false);
  });

  it("counts the loops and their chips in the painted bounds", () => {
    const bounds = paintedBounds(document)!;
    // The first state loop sits over the box, the second under it, the row loop right of the card.
    expect(bounds.y).toBeLessThan(idle.geometry.y - 32);
    expect(bounds.y + bounds.height).toBeGreaterThan(idle.geometry.y + idle.geometry.height + 32);
    expect(bounds.x + bounds.width).toBeGreaterThan(runs.geometry.x + runs.geometry.width + 32);
  });
});

describe("self-loops · stage and static SVG parity", () => {
  const document = board();

  it("draws each loop on the same path in the stage and in the static SVG", async () => {
    const { stage, svg } = await renderBoth(document);
    const staticWires = [...svg.querySelectorAll('path[stroke-linecap="butt"]')].map((path) => path.getAttribute("d")!);
    const stageWires = document.connections.map(
      (connection) =>
        stage
          .querySelector(`[data-canvas-connection-group="${connection.id}"] path[stroke-linecap="butt"]`)!
          .getAttribute("d")!,
    );
    expect(stageWires).toEqual(staticWires);
  });

  it("puts each label chip at the same center in both", async () => {
    const { stage, svg } = await renderBoth(document);
    const staticCenters = new Map(
      [...svg.querySelectorAll("text")].map((text) => [text.textContent ?? "", { x: num(text, "x"), y: num(text, "y") }]),
    );
    for (const connection of document.connections) {
      const chip = stage.querySelector(`[data-canvas-connection-label="${connection.id}"]`)!;
      const [x, y] = /translate\(([^)]+)\)/.exec(chip.getAttribute("transform")!)![1]!.trim().split(/[ ,]+/).map(Number);
      expect({ x, y }).toEqual(staticCenters.get(connection.label!)!);
      expect(chip.textContent).toBe(connection.label!);
    }
  });

  it("gives the two state loops an arrowhead in the stage, and the row loop none", async () => {
    const { stage } = await renderBoth(document);
    const markerOf = (id: string) =>
      stage
        .querySelector(`[data-canvas-connection-group="${id}"] path[stroke-linecap="butt"]`)!
        .getAttribute("marker-end");
    expect(markerOf("retry")).toMatch(/^url\(#/);
    expect(markerOf("beat")).toMatch(/^url\(#/);
    expect(markerOf("parent")).toBeNull();
  });

  it("draws the row loop's cardinality marks the same in both, one set an end", async () => {
    const { stage, svg } = await renderBoth(document);
    for (const end of ["from", "to"] as const) {
      const stageMarks = [...stage.querySelectorAll(`[data-canvas-connection-group="parent"] [data-canvas-cardinality="${end}"] > *`)].map(drawn);
      const staticMarks = [...svg.querySelectorAll(`[data-canvas-cardinality="${end}"] > *`)].map(drawn);
      expect(stageMarks.length).toBeGreaterThan(0);
      expect(stageMarks).toEqual(staticMarks);
    }
  });

  it("draws no bend pill on a selected self-loop, and keeps its two endpoint handles", async () => {
    const stage = new DOMParser().parseFromString(
      await renderStageHtml({ document, viewport: { x: 0, y: 0, zoom: 1 }, selectedConnectionId: "retry" }),
      "text/html",
    );
    const trim = stage.querySelector('[data-canvas-connection-trim="retry"]')!;
    expect(trim.querySelectorAll("[data-canvas-bend-segment]")).toHaveLength(0);
    expect(trim.querySelectorAll("[data-canvas-endpoint]")).toHaveLength(2);
  });
});
