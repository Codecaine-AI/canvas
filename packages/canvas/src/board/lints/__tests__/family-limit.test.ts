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
      "data-model": { maxNodesPerSection: 9, maxEntityRows: 8 },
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
    for (const family of ["system-map", "flow", "state-machine"] as const) {
      const findings = familyFindings(withFamily(chain(14), family));
      expect(findings.map((finding) => finding.message).filter((message) => message.includes("over its budget of 9")), family).toHaveLength(1);
      expect(findings.map((finding) => finding.message).filter((message) => message.includes("over its budget of 12")), family).toHaveLength(1);
    }
    const hierarchy = familyFindings(withFamily(makeDocument([page, ...boxes(13)]), "hierarchy"));
    expect(hierarchy.map((finding) => finding.message)).toEqual(["hierarchy board has 13 nodes, over its budget of 12"]);
  });

  test("data-model counts entities per domain section and has no flat per-board entity or link cap", () => {
    const s1 = { ...box("domain-a", 40, 40, 1200, 1000, "section"), parentId: "page-frame" };
    const s2 = { ...box("domain-b", 1300, 40, 1200, 1000, "section"), parentId: "page-frame" };
    const aEntities = boxes(8).map((node, index) => ({ ...node, id: `a${index}`, parentId: "domain-a" }));
    const bEntities = boxes(8).map((node, index) => ({ ...node, id: `b${index}`, parentId: "domain-b" }));
    // 16 entities total and 15 links across 2 domain sections: under 9 per section, so 0 warnings.
    const links = Array.from({ length: 15 }, (_, index) =>
      connect(`l${index}`, index < 8 ? `a${index}` : `b${index - 8}`, index < 7 ? `a${index + 1}` : `b${(index - 7) % 8}`),
    );
    expect(familyFindings(withFamily(makeDocument([page, s1, s2, ...aEntities, ...bEntities], links), "data-model"))).toEqual([]);

    // 10 entities in domain-a warns on domain-a specifically.
    const crowdedA = boxes(10).map((node, index) => ({ ...node, id: `a${index}`, parentId: "domain-a" }));
    const findings = familyFindings(withFamily(makeDocument([page, s1, s2, ...crowdedA, ...bEntities]), "data-model"));
    expect(findings.map((finding) => finding.message)).toEqual([
      "section domain-a has 10 entities, over the data-model budget of 9 per section",
    ]);
  });

  test("data-model counts page-frame children and orphan parentIds as ungrouped and handles single domain section without page-frame", () => {
    // 6 page-frame children + 4 orphan parentIds = 10 ungrouped entities -> warns.
    const pageChildren = boxes(6).map((node, index) => ({ ...node, id: `p${index}`, parentId: "page-frame" }));
    const orphans = boxes(4).map((node, index) => ({ ...node, id: `o${index}`, parentId: "missing-section" }));
    const ungroupedFindings = familyFindings(withFamily(makeDocument([page, ...pageChildren, ...orphans]), "data-model"));
    expect(ungroupedFindings.map((finding) => finding.message)).toEqual([
      "data-model board has 10 ungrouped entities, over its budget of 9 per section",
    ]);

    // Single parentless domain section (no page-frame) with 6 entities + 6 ungrouped entities -> 0 warnings.
    const onlyDomain = box("core-domain", 40, 40, 1200, 1000, "section");
    const inside = boxes(6).map((node, index) => ({ ...node, id: `in${index}`, parentId: "core-domain" }));
    const outside = boxes(6).map((node, index) => ({ ...node, id: `out${index}` }));
    expect(familyFindings(withFamily(makeDocument([onlyDomain, ...inside, ...outside]), "data-model"))).toEqual([]);

    // Nested domain sections: each entity counts once under its nearest owning domain section.
    const outer = { ...box("outer", 40, 40, 1200, 1000, "section"), parentId: "page-frame" };
    const inner = { ...box("inner", 80, 80, 600, 600, "section"), parentId: "outer" };
    const outerNodes = boxes(5).map((node, index) => ({ ...node, id: `on${index}`, parentId: "outer" }));
    const innerNodes = boxes(5).map((node, index) => ({ ...node, id: `in${index}`, parentId: "inner" }));
    expect(familyFindings(withFamily(makeDocument([page, outer, inner, ...outerNodes, ...innerNodes]), "data-model"))).toEqual([]);

    // Frameless outer domain section (non-white, parentless) with a nested sub-domain and 4 loose entities:
    // outer stays a domain section (6 entities), loose entities stay ungrouped (4 entities) -> 0 warnings.
    const framelessOuter = { ...box("outer-domain", 40, 40, 1200, 1000, "section"), color: "blue" as const };
    const nestedDomain = { ...box("nested-domain", 80, 80, 500, 500, "section"), parentId: "outer-domain" };
    const outerSix = boxes(6).map((node, index) => ({ ...node, id: `fo${index}`, parentId: "outer-domain" }));
    const looseFour = boxes(4).map((node, index) => ({ ...node, id: `fl${index}` }));
    expect(familyFindings(withFamily(makeDocument([framelessOuter, nestedDomain, ...outerSix, ...looseFour]), "data-model"))).toEqual([]);

    // Legacy white parentless page section (non-PAGE_FRAME_ID) with 6 direct entities + 4 loose entities -> 10 ungrouped warning.
    const legacyPage = { ...box("board-bg", 0, 0, 4000, 4000, "section"), color: "white" as const };
    const legacyChildren = boxes(6).map((node, index) => ({ ...node, id: `lc${index}`, parentId: "board-bg" }));
    const legacyLoose = boxes(4).map((node, index) => ({ ...node, id: `ll${index}` }));
    expect(familyFindings(withFamily(makeDocument([legacyPage, ...legacyChildren, ...legacyLoose]), "data-model")).map((finding) => finding.message)).toEqual([
      "data-model board has 10 ungrouped entities, over its budget of 9 per section",
    ]);

    // System-map maxSections preserves pageFrameOf exclusion on legacy page + 3 orphan sections.
    const orphanSections = ["a", "b", "c"].map((id, index) => ({
      ...box(`s-${id}`, 40 + index * 500, 1000, 400, 300, "section"),
      parentId: "missing-parent",
    }));
    expect(familyFindings(withFamily(makeDocument([legacyPage, ...orphanSections]), "system-map"))).toEqual([]);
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
