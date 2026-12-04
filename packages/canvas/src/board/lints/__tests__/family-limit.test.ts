/**
 * family-limit warns, never blocks, when a board that declares a family goes
 * over its FAMILY_LIMITS row, and stays silent for a board with no family.
 */
import { describe, expect, test } from "bun:test";

import type { CanvasDiagramFamily, InteractiveCanvasDocument, InteractiveCanvasObject } from "../../../state/schema";

import { box, connect, makeDocument } from "../../../session/__tests__/synthetic";
import { FAMILY_LIMITS, FINISHING_RULES } from "..";
import { runDiagnostics } from "../run";

function withFamily(
  document: InteractiveCanvasDocument,
  family?: CanvasDiagramFamily,
): InteractiveCanvasDocument {
  return family === undefined ? document : { ...document, family };
}

const page = box("page-frame", 0, 0, 4000, 4000, "section");

function boxes(count: number): InteractiveCanvasObject[] {
  return Array.from({ length: count }, (_, index) => box(`n${index}`, 40 + (index % 10) * 200, 40 + Math.floor(index / 10) * 200));
}

/** A chain n0 → n1 → … over `count` boxes: count - 1 wires, count levels deep. */
function chain(count: number): InteractiveCanvasDocument {
  return makeDocument(
    [page, ...boxes(count)],
    Array.from({ length: count - 1 }, (_, index) => connect(`e${index}`, `n${index}`, `n${index + 1}`)),
  );
}

function familyFindings(document: InteractiveCanvasDocument) {
  return runDiagnostics(document, FINISHING_RULES).filter((finding) => finding.rule === "family-limit");
}

describe("family-limit", () => {
  test("the limits table holds one row per family with the agreed budgets", () => {
    expect(FAMILY_LIMITS).toEqual({
      "system-map": { maxNodes: 9, maxArrows: 12, maxSections: 3 },
      flow: { maxNodes: 9, maxArrows: 12, maxDecisionExits: 3 },
      hierarchy: { maxDepth: 4, maxNodes: 12 },
      "state-machine": { maxNodes: 9, maxArrows: 12, maxSelfLoops: 2 },
      "data-model": { maxNodes: 9, maxArrows: 12, maxEntityRows: 8 },
    });
  });

  const overBudget: Array<{ family: CanvasDiagramFamily; document: InteractiveCanvasDocument; message: string; split: string }> = [
    {
      family: "system-map",
      document: makeDocument([
        page,
        ...boxes(2),
        ...["a", "b", "c", "d"].map((id, index) => ({ ...box(`s-${id}`, 40 + index * 500, 1000, 400, 300, "section"), parentId: "page-frame" })),
      ]),
      message: "system-map board has 4 sections, over its budget of 3",
      split: "Split into an overview board and per-subsystem detail boards",
    },
    {
      family: "flow",
      document: makeDocument(
        [page, box("choose", 40, 40, 160, 96, "decision"), ...boxes(4).map((node, index) => ({ ...node, geometry: { ...node.geometry, y: 400 + index * 120 } }))],
        [0, 1, 2, 3].map((index) => connect(`x${index}`, "choose", `n${index}`)),
      ),
      message: "decision choose has 4 exits, over the flow budget of 3",
      split: "move the extra branches to a sub-flow board",
    },
    {
      family: "hierarchy",
      document: chain(5),
      message: "hierarchy board is 5 levels deep, over its budget of 4",
      split: "Split into a top-level tree board and one board per subtree",
    },
    {
      family: "state-machine",
      document: chain(10),
      message: "state-machine board has 10 states, over its budget of 9",
      split: "Split into a top-level state board and one board per composite state",
    },
    {
      family: "state-machine",
      document: makeDocument([page, box("idle", 400, 400)], ["retry", "tick", "ping"].map((id) => connect(id, "idle", "idle"))),
      message: "idle has 3 self-loops, over the state-machine budget of 2",
      split: "fold the rest into one labeled loop",
    },
    {
      family: "data-model",
      document: makeDocument([
        page,
        { ...box("order", 40, 40, 240, 400), text: ["Order", ...Array.from({ length: 9 }, (_, index) => `field${index}: text`)].join("\n") },
      ]),
      message: "entity order has 9 field rows, over the data-model budget of 8",
      split: "split it into a core entity and a detail entity",
    },
  ];

  for (const { family, document, message, split } of overBudget) {
    test(`${family} over budget warns with a split hint and no error`, () => {
      const findings = familyFindings(withFamily(document, family));
      expect(findings.length).toBeGreaterThan(0);
      expect(findings.every((finding) => finding.severity === "warning")).toBe(true);
      const hit = findings.find((finding) => finding.message === message);
      expect(hit?.suggestion).toContain(split);
    });
  }

  test("each family's node and wire budgets warn one over the limit", () => {
    for (const family of ["system-map", "flow", "state-machine", "data-model"] as const) {
      const findings = familyFindings(withFamily(chain(14), family));
      expect(findings.map((finding) => finding.message).filter((message) => message.includes("over its budget of 9")), family).toHaveLength(1);
      expect(findings.map((finding) => finding.message).filter((message) => message.includes("over its budget of 12")), family).toHaveLength(1);
    }
    const hierarchy = familyFindings(withFamily(makeDocument([page, ...boxes(13)]), "hierarchy"));
    expect(hierarchy.map((finding) => finding.message)).toEqual(["hierarchy board has 13 nodes, over its budget of 12"]);
  });

  test("boards at their budget get no family-limit warning", () => {
    const atBudget: Array<[CanvasDiagramFamily, InteractiveCanvasDocument]> = [
      ["system-map", makeDocument(
        [
          page,
          ...boxes(9),
          ...["a", "b", "c"].map((id, index) => ({ ...box(`s-${id}`, 40 + index * 500, 1000, 400, 300, "section"), parentId: "page-frame" })),
        ],
        Array.from({ length: 8 }, (_, index) => connect(`e${index}`, `n${index}`, `n${index + 1}`)),
      )],
      ["flow", makeDocument(
        [page, box("choose", 40, 1000, 160, 96, "decision"), ...boxes(8)],
        [0, 1, 2].map((index) => connect(`x${index}`, "choose", `n${index}`)),
      )],
      ["hierarchy", chain(4)],
      ["state-machine", { ...chain(9), connections: [...chain(9).connections, connect("retry", "n0", "n0"), connect("tick", "n0", "n0")] }],
      ["data-model", makeDocument([
        page,
        { ...box("order", 40, 40, 240, 400), text: ["Order", ...Array.from({ length: 8 }, (_, index) => `field${index}: text`)].join("\n") },
      ])],
    ];
    for (const [family, document] of atBudget) {
      expect(familyFindings(withFamily(document, family)), family).toEqual([]);
    }
  });

  test("a board with no family gets no family-limit warning however large it is", () => {
    const large = makeDocument(
      [page, ...boxes(20), box("choose", 40, 2000, 160, 96, "decision")],
      [
        ...Array.from({ length: 19 }, (_, index) => connect(`e${index}`, `n${index}`, `n${index + 1}`)),
        ...[0, 1, 2, 3, 4].map((index) => connect(`x${index}`, "choose", `n${index}`)),
      ],
    );
    expect(large.family).toBeUndefined();
    expect(familyFindings(large)).toEqual([]);
  });
});
