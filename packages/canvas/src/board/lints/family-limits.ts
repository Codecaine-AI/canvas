/**
 * The warning budget of each diagram family: one table, read by the
 * family-limit lint and quoted by the family guides. A board over a limit
 * still saves and still passes the commit gate; the lint only warns and names
 * a split. A board with no family has no budget.
 *
 * What each count measures (rules/family-limit.ts):
 * - maxNodes: boxes (shapes and icons; never sections or stickies). A
 *   state-machine's states are its boxes.
 * - maxNodesPerSection: boxes per domain section (and per ungrouped pool when
 *   not inside a domain section). A data-model's entities use this instead of
 *   a flat per-board cap so multi-domain schemas can stay on one board.
 * - maxArrows: wires. A state-machine's transitions.
 * - maxSections: sections other than the page frame.
 * - maxDecisionExits: wires leaving one decision box.
 * - maxDepth: levels in the longest root-to-leaf wire path (a root is level 1).
 * - maxSelfLoops: self-loops on one box. A self-loop also counts as a wire.
 * - maxEntityRows: field rows in one box drawn as text (its text lines after
 *   the name). An entity card's rows are not counted here: entity-row-budget
 *   owns that cap, on every board, and reads this number.
 */
import type { CanvasDiagramFamily } from "../../state/schema";

export interface FamilyLimits {
  readonly maxNodes?: number;
  readonly maxNodesPerSection?: number;
  readonly maxArrows?: number;
  readonly maxSections?: number;
  readonly maxDecisionExits?: number;
  readonly maxDepth?: number;
  readonly maxSelfLoops?: number;
  readonly maxEntityRows?: number;
}

export const FAMILY_LIMITS: Readonly<Record<CanvasDiagramFamily, FamilyLimits>> = {
  "system-map": { maxNodes: 9, maxArrows: 12, maxSections: 3 },
  flow: { maxNodes: 9, maxArrows: 12, maxDecisionExits: 3 },
  hierarchy: { maxDepth: 4, maxNodes: 12 },
  "state-machine": { maxNodes: 9, maxArrows: 12, maxSelfLoops: 2 },
  "data-model": { maxNodesPerSection: 9, maxEntityRows: 8 },
};
