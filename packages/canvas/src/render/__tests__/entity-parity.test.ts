/**
 * Cross-renderer parity for entity cards: the Effect UI stage
 * (objects/entity/def.ts, connectors/Connector.ts) and the static renderer
 * (render/static-svg.ts) must draw one card, attach row wires at one y, and
 * draw one set of cardinality marks.
 *
 * Each case renders the same board through both and reads the two results
 * back: the card's elements, the wire paths and the marks.
 */
import { describe, expect, it } from "bun:test";

import { layoutEntityCard } from "../../objects/entity/layout";
import { renderStageHtml } from "../../stage/__tests__/canvas-stage-test-utils";
import type { CanvasCardinalityNotation, InteractiveCanvasDocument, InteractiveCanvasObject } from "../../state/schema";
import { renderDocumentToSvg } from "../static-svg";

const SESSIONS_ROWS = [
  { id: "r1", name: "id", type: "text", key: "PK" as const },
  { id: "r2", name: "started_at", type: "number" },
  { id: "r3", name: "status", type: '"open" | "done"', optional: true },
];

function entityBoard(collapsed: boolean, notation: CanvasCardinalityNotation): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: `entity-parity-${collapsed ? "collapsed" : "expanded"}-${notation}`,
    mode: "diagram",
    cardinalityNotation: notation,
    objects: [
      {
        id: "runs",
        type: "entity",
        text: "agent_runs",
        stereotype: "table",
        geometry: { x: 80, y: 120, width: 300, height: 176 },
        rows: [
          { id: "r1", name: "id", type: "text", key: "PK" },
          { id: "r2", name: "session_id", type: "text", key: "FK" },
          { id: "r3", name: "parent_run_id", type: "text", key: "PK FK", optional: true },
        ],
        methods: ["cancel(): void"],
      },
      {
        id: "sessions",
        type: "entity",
        text: "harness_sessions",
        geometry: { x: 640, y: 320, width: 240, height: 128 },
        rows: SESSIONS_ROWS,
        ...(collapsed ? { collapsed: true } : {}),
      },
      { id: "file", type: "icon", icon: "document", text: "Transcript", geometry: { x: 120, y: 480, width: 80, height: 80 } },
    ],
    connections: [
      {
        id: "fk",
        from: { objectId: "runs", rowId: "r2" },
        to: { objectId: "sessions", rowId: "r1" },
        cardinality: { from: "0..*", to: "1" },
      },
      {
        id: "log",
        from: { objectId: "file" },
        to: { objectId: "sessions", rowId: "r3", anchor: "left" },
        cardinality: { from: "1..*", to: "0..1" },
      },
    ],
  };
}

/** One drawn element, as both renderers must write it: its name, attributes and text. */
type Drawn = { name: string; attributes: Record<string, string>; text: string; runs: Array<[fill: string | null, text: string]> };

function drawn(element: Element): Drawn {
  const attributes: Record<string, string> = {};
  for (const attribute of element.attributes) {
    // The stage adds inline style (text selection); it is not part of the drawing.
    if (attribute.name !== "style") attributes[attribute.name] = attribute.value;
  }
  return {
    name: element.tagName.toLowerCase(),
    attributes,
    text: element.textContent ?? "",
    runs: [...element.querySelectorAll("tspan")].map((run) => [run.getAttribute("fill"), run.textContent ?? ""]),
  };
}

function translateOf(group: Element): { x: number; y: number } {
  const [x, y] = /translate\(([^)]+)\)/.exec(group.getAttribute("transform") ?? "")![1]!.trim().split(/[ ,]+/).map(Number);
  return { x: x!, y: y! };
}

/** Where a path starts and ends: the first and last coordinate pair of its `d`. */
function pathEnds(d: string): { start: { x: number; y: number }; end: { x: number; y: number } } {
  const numbers = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  return {
    start: { x: numbers[0]!, y: numbers[1]! },
    end: { x: numbers[numbers.length - 2]!, y: numbers[numbers.length - 1]! },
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

const CASES = [
  { state: "expanded", collapsed: false, notation: "text" },
  { state: "expanded", collapsed: false, notation: "crows-foot" },
  { state: "collapsed", collapsed: true, notation: "text" },
  { state: "collapsed", collapsed: true, notation: "crows-foot" },
] as const;

describe.each(CASES)("entity parity · $state card, $notation ends", ({ collapsed, notation }) => {
  const document = entityBoard(collapsed, notation);
  const entities = document.objects.filter((object) => object.type === "entity");
  const byId = (id: string): InteractiveCanvasObject => document.objects.find((object) => object.id === id)!;

  it("draws each card's elements the same in the stage and in the static SVG, at the layout's size", async () => {
    const { stage, svg } = await renderBoth(document);
    for (const entity of entities) {
      const stageCard = stage.querySelector(`svg[data-canvas-entity-card="${entity.id}"]`)!;
      const staticCard = svg.querySelector(`g[data-canvas-entity-card="${entity.id}"]`)!;
      const stageParts = [...stageCard.querySelectorAll("[data-entity-part]")].map(drawn);
      const staticParts = [...staticCard.querySelectorAll("[data-entity-part]")].map(drawn);
      expect(stageParts.length).toBeGreaterThan(0);
      expect(stageParts).toEqual(staticParts);

      // Both place the card at its stored corner, at the size layoutEntityCard gives.
      const layout = layoutEntityCard(entity);
      const button = stage.querySelector<HTMLElement>(`button[data-canvas-object-id="${entity.id}"]`)!;
      expect(translateOf(staticCard)).toEqual({ x: entity.geometry.x, y: entity.geometry.y });
      expect({
        left: button.style.left,
        top: button.style.top,
        width: button.style.width,
        height: button.style.height,
      }).toEqual({
        left: `${entity.geometry.x}px`,
        top: `${entity.geometry.y}px`,
        width: `${layout.size.width}px`,
        height: `${layout.size.height}px`,
      });
      // The outer frame both drew spans that same box, less its hairline.
      const frame = staticParts[0]!;
      expect(frame.attributes["data-entity-part"]).toBe(layout.collapsed ? "pill" : "panel");
      expect(Number(frame.attributes.width) + Number(frame.attributes["stroke-width"])).toBe(layout.size.width);
      expect(Number(frame.attributes.height) + Number(frame.attributes["stroke-width"])).toBe(layout.size.height);
    }
  });

  it("draws one row a field on an expanded card, and the pill alone on a collapsed one", async () => {
    const { stage, svg } = await renderBoth(document);
    const sessions = byId("sessions");
    for (const card of [
      stage.querySelector('svg[data-canvas-entity-card="sessions"]')!,
      svg.querySelector('g[data-canvas-entity-card="sessions"]')!,
    ]) {
      const rowNames = [...card.querySelectorAll('[data-entity-part="row-name"]')];
      const text = (card.textContent ?? "").replace(/\s+/g, " ");
      if (collapsed) {
        expect(rowNames).toHaveLength(0);
        expect(card.querySelector('[data-entity-part="pill"]')).not.toBeNull();
        expect(text).toContain("harness_sessions");
        expect(text).toContain("· 3 cols");
      } else {
        expect(rowNames.map((name) => [name.getAttribute("data-entity-row"), name.textContent])).toEqual([
          ["r1", "id"],
          ["r2", "started_at"],
          ["r3", "status"],
        ]);
        // Each name sits at the y of its row's wire end.
        const layout = layoutEntityCard(sessions);
        expect(rowNames.map((name) => Number(name.getAttribute("y")))).toEqual(layout.rows.map((row) => row.anchorY));
      }
    }
  });

  it("routes each wire the same in both, with a row end at its row's y and a collapsed end on the pill's edge", async () => {
    const { stage, svg } = await renderBoth(document);
    const staticWires = [...svg.querySelectorAll('path[stroke-linecap="butt"]')].map((path) => path.getAttribute("d")!);
    const stageWires = document.connections.map(
      (connection) =>
        stage
          .querySelector(`[data-canvas-connection-group="${connection.id}"] path[stroke-linecap="butt"]`)!
          .getAttribute("d")!,
    );
    expect(stageWires).toEqual(staticWires);

    const runs = byId("runs");
    const sessions = byId("sessions");
    const fk = pathEnds(stageWires[0]!);
    // The wire leaves runs.r2 level, so its drawn start keeps the row's y.
    expect(fk.start.y).toBe(runs.geometry.y + layoutEntityCard(runs).rows[1]!.anchorY);
    const sessionsLayout = layoutEntityCard(sessions);
    if (collapsed) {
      // No rows to attach to: both ends on `sessions` meet the pill, inside its height.
      for (const end of [fk.end, pathEnds(stageWires[1]!).end]) {
        expect(end.y).toBeGreaterThanOrEqual(sessions.geometry.y);
        expect(end.y).toBeLessThanOrEqual(sessions.geometry.y + sessionsLayout.size.height);
      }
    } else {
      expect(fk.end.y).toBe(sessions.geometry.y + sessionsLayout.rows[0]!.anchorY);
      expect(pathEnds(stageWires[1]!).end.y).toBe(sessions.geometry.y + sessionsLayout.rows[2]!.anchorY);
    }
  });

  it("draws the same cardinality marks at every end, in the board's notation", async () => {
    const { stage, svg } = await renderBoth(document);
    const marks = (root: Document | Element) =>
      [...root.querySelectorAll("[data-canvas-cardinality]")].map((group) => ({
        end: group.getAttribute("data-canvas-cardinality"),
        value: group.getAttribute("data-cardinality"),
        notation: group.getAttribute("data-cardinality-notation"),
        marks: [...group.children].map(drawn),
      }));
    const staticMarks = marks(svg);
    expect(marks(stage)).toEqual(staticMarks);
    expect(staticMarks.map((mark) => [mark.end, mark.value, mark.notation])).toEqual([
      ["from", "0..*", notation],
      ["to", "1", notation],
      ["from", "1..*", notation],
      ["to", "0..1", notation],
    ]);
    for (const mark of staticMarks) expect(mark.marks.length).toBeGreaterThan(0);
  });
});
