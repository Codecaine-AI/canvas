/**
 * family-limit — a board over its diagram family's budget (warning tier).
 *
 * A board that declares a family is held to that family's row in
 * FAMILY_LIMITS. Each count over its limit is one warning with a concrete
 * split, because a crowded diagram reads better as an overview board and
 * detail boards. It never blocks: the budget is advice, not a defect. A board
 * with no family has no budget and gets no finding.
 *
 * A self-loop counts as a wire, and a state-machine also caps the loops on one
 * state. An entity card's rows are entity-row-budget's: this rule counts rows
 * only on a data-model box drawn as text, so no card gets two findings.
 */
import { isSelfLoop } from "../../../connectors/self-loop";
import { isEntity } from "../../../objects/entity/layout";
import { kindOf, pageFrameOf } from "../../helpers";
import { PAGE_FRAME_ID } from "../../page-frame";
import { FAMILY_LIMITS, type FamilyLimits } from "../family-limits";
import { rectOf } from "../geometry";

import type { CanvasDiagramFamily, InteractiveCanvasDocument, InteractiveCanvasObject } from "../../../state/schema";
import type { Diagnostic, LayoutRule } from "../types";

const GUIDANCE = `A board that declares a family is held to that family's budget. Advisory (warning tier):
- system-map: 9 nodes, 12 arrows, 3 sections;
- flow: 9 nodes, 12 arrows, 3 exits from one decision;
- hierarchy: depth 4, 12 nodes;
- state-machine: 9 states, 12 transitions (a self-loop is one), 2 self-loops per state;
- data-model: 9 entities per section, 8 field rows in a box drawn as text (entity-row-budget owns an entity card's rows).
Each warning names a split: an overview board plus detail boards. A board with no family has no budget.`;

/** What each family calls its boxes and wires, for the message. */
const NOUNS: Record<CanvasDiagramFamily, { nodes: string; arrows: string }> = {
  "system-map": { nodes: "nodes", arrows: "arrows" },
  flow: { nodes: "steps", arrows: "arrows" },
  hierarchy: { nodes: "nodes", arrows: "links" },
  "state-machine": { nodes: "states", arrows: "transitions" },
  "data-model": { nodes: "entities", arrows: "links" },
};

/** The split each family takes when it outgrows one board. */
const SPLIT: Record<CanvasDiagramFamily, string> = {
  "system-map": "Split into an overview board and per-subsystem detail boards",
  flow: "Split into a main flow board and one sub-flow board per branch or phase",
  hierarchy: "Split into a top-level tree board and one board per subtree",
  "state-machine": "Split into a top-level state board and one board per composite state",
  "data-model": "Split into one board per domain, and repeat each shared entity as a reference",
};

type Finding = Omit<Diagnostic, "id">;

function warning(at: string[], message: string, suggestion: string, where?: Finding["where"]): Finding {
  return { rule: "family-limit", severity: "warning", at, ...(where ? { where } : {}), message, suggestion };
}

/** Levels in the longest wire path through the boxes (a root is level 1). Cycles end a path. */
function treeDepth(boxes: readonly InteractiveCanvasObject[], document: InteractiveCanvasDocument): number {
  const ids = new Set(boxes.map((box) => box.id));
  const children = new Map<string, string[]>();
  for (const edge of document.connections) {
    const from = edge.from.objectId;
    const to = edge.to.objectId;
    if (!ids.has(from) || !ids.has(to) || from === to) continue;
    children.set(from, [...(children.get(from) ?? []), to]);
  }
  const memo = new Map<string, number>();
  const onPath = new Set<string>();
  const depth = (id: string): number => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    if (onPath.has(id)) return 0;
    onPath.add(id);
    const below = Math.max(0, ...(children.get(id) ?? []).map(depth));
    onPath.delete(id);
    memo.set(id, below + 1);
    return below + 1;
  };
  return Math.max(0, ...boxes.map((box) => depth(box.id)));
}

/**
 * Field rows in a box drawn as text: its non-empty text lines after the name.
 * Never called on an entity card (entity-row-budget counts its `rows`).
 */
function textRows(object: InteractiveCanvasObject): number {
  const lines = (object.text ?? "").split("\n").filter((line) => line.trim() !== "");
  return Math.max(0, lines.length - 1);
}

/**
 * Nearest owning domain section for a node via parentId.
 * Walks up parentId chains (guarding against cycles) until it finds a domain
 * section in `domainSectionIds`. A node with no parentId, an orphan parentId,
 * or whose only ancestor section is the page frame returns null (ungrouped).
 */
function owningDomainSection(
  object: InteractiveCanvasObject,
  byId: ReadonlyMap<string, InteractiveCanvasObject>,
  domainSectionIds: ReadonlySet<string>,
): string | null {
  const seen = new Set<string>([object.id]);
  let parentId = object.parentId ?? null;
  while (parentId !== null) {
    if (seen.has(parentId)) return null;
    seen.add(parentId);
    if (domainSectionIds.has(parentId)) return parentId;
    const parent = byId.get(parentId);
    if (!parent) return null;
    parentId = parent.parentId ?? null;
  }
  return null;
}

export function familyLimitFindings(document: InteractiveCanvasDocument): Finding[] {
  const family = document.family;
  if (family === undefined) return [];
  const limits: FamilyLimits = FAMILY_LIMITS[family];
  const nouns = NOUNS[family];
  const split = SPLIT[family];
  const findings: Finding[] = [];
  const boxes = document.objects.filter((object) => kindOf(object) === "node");
  const page = pageFrameOf(document);
  const isPageFrame = (section: InteractiveCanvasObject): boolean => {
    if (section.id === PAGE_FRAME_ID) return true;
    if (!page || section.id !== page.id) return false;
    return document.objects.some(
      (child) => kindOf(child) === "section" && child.parentId === section.id,
    );
  };
  const sections = document.objects.filter(
    (object) => kindOf(object) === "section" && !isPageFrame(object),
  );

  if (limits.maxNodes !== undefined && boxes.length > limits.maxNodes) {
    findings.push(warning(
      [],
      `${family} board has ${boxes.length} ${nouns.nodes}, over its budget of ${limits.maxNodes}`,
      `${split}, each at most ${limits.maxNodes} ${nouns.nodes}`,
    ));
  }
  if (limits.maxNodesPerSection !== undefined) {
    const byId = new Map(document.objects.map((object) => [object.id, object]));
    const domainSectionIds = new Set(sections.map((section) => section.id));
    const countsBySection = new Map<string, InteractiveCanvasObject[]>();
    const ungrouped: InteractiveCanvasObject[] = [];
    for (const box of boxes) {
      const owner = owningDomainSection(box, byId, domainSectionIds);
      if (owner === null) {
        ungrouped.push(box);
      } else {
        const list = countsBySection.get(owner);
        if (list) list.push(box);
        else countsBySection.set(owner, [box]);
      }
    }
    for (const section of sections) {
      const members = countsBySection.get(section.id) ?? [];
      if (members.length <= limits.maxNodesPerSection) continue;
      findings.push(warning(
        [section.id, ...members.map((box) => box.id)],
        `section ${section.id} has ${members.length} ${nouns.nodes}, over the ${family} budget of ${limits.maxNodesPerSection} per section`,
        `${split}, each at most ${limits.maxNodesPerSection} ${nouns.nodes} per section`,
        rectOf(section),
      ));
    }
    if (ungrouped.length > limits.maxNodesPerSection) {
      findings.push(warning(
        ungrouped.map((box) => box.id),
        `${family} board has ${ungrouped.length} ungrouped ${nouns.nodes}, over its budget of ${limits.maxNodesPerSection} per section`,
        `${split}, or group related ${nouns.nodes} into domain sections of at most ${limits.maxNodesPerSection} ${nouns.nodes}`,
      ));
    }
  }
  if (limits.maxArrows !== undefined && document.connections.length > limits.maxArrows) {
    findings.push(warning(
      [],
      `${family} board has ${document.connections.length} ${nouns.arrows}, over its budget of ${limits.maxArrows}`,
      `${split}, each at most ${limits.maxArrows} ${nouns.arrows}`,
    ));
  }
  if (limits.maxSections !== undefined && sections.length > limits.maxSections) {
    findings.push(warning(
      sections.map((section) => section.id),
      `${family} board has ${sections.length} sections, over its budget of ${limits.maxSections}`,
      `${split}: one detail board for each section past the first ${limits.maxSections}`,
    ));
  }
  if (limits.maxDecisionExits !== undefined) {
    for (const decision of boxes.filter((box) => box.type === "decision")) {
      const exits = document.connections.filter((edge) => edge.from.objectId === decision.id);
      if (exits.length <= limits.maxDecisionExits) continue;
      findings.push(warning(
        [decision.id, ...exits.map((edge) => edge.id)],
        `decision ${decision.id} has ${exits.length} exits, over the flow budget of ${limits.maxDecisionExits}`,
        `Chain ${decision.id} into smaller decisions of at most ${limits.maxDecisionExits} exits, or move the extra branches to a sub-flow board`,
        rectOf(decision),
      ));
    }
  }
  if (limits.maxDepth !== undefined) {
    const depth = treeDepth(boxes, document);
    if (depth > limits.maxDepth) {
      findings.push(warning(
        [],
        `${family} board is ${depth} levels deep, over its budget of ${limits.maxDepth}`,
        `${split}: keep the top ${limits.maxDepth} levels here and give each deeper subtree its own board`,
      ));
    }
  }
  if (limits.maxSelfLoops !== undefined) {
    for (const box of boxes) {
      const loops = document.connections.filter((edge) => isSelfLoop(edge) && edge.from.objectId === box.id);
      if (loops.length <= limits.maxSelfLoops) continue;
      findings.push(warning(
        [box.id, ...loops.map((edge) => edge.id)],
        `${box.id} has ${loops.length} self-loops, over the ${family} budget of ${limits.maxSelfLoops}`,
        `Keep the ${limits.maxSelfLoops} main loops on ${box.id} and fold the rest into one labeled loop, or into a note`,
        rectOf(box),
      ));
    }
  }
  if (limits.maxEntityRows !== undefined) {
    for (const entity of boxes) {
      if (isEntity(entity)) continue;
      const rows = textRows(entity);
      if (rows <= limits.maxEntityRows) continue;
      findings.push(warning(
        [entity.id],
        `entity ${entity.id} has ${rows} field rows, over the data-model budget of ${limits.maxEntityRows}`,
        `Keep the key and core fields of ${entity.id} and drop audit columns, or split it into a core entity and a detail entity`,
        rectOf(entity),
      ));
    }
  }
  return findings;
}

export const rule: LayoutRule = {
  id: "family-limit",
  title: "Family limit",
  tier: "warning",
  guidance: GUIDANCE,
  check(document) {
    return familyLimitFindings(document);
  },
};
