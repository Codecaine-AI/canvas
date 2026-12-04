/**
 * The always-on and finishing layout-lint registries.
 *
 * LAYOUT_RULES runs on every edit and at spawn. FINISHING_RULES is what the
 * finalize gate and canvas_check run; today it is the same set.
 *
 * A lint reports only a defect the system cannot prevent: content covering
 * content (covered-content: box on box, section on section). Everything else
 * is structural: the router keeps wires out of boxes and their own captions,
 * the renderer places label chips clear, nodes grow to fit their text,
 * sections grow to hold their children, and edits refuse broken wires.
 * integrity reports what those fixes would have prevented, only where
 * something bypassed them (a Studio edit, an older file, a route with no
 * clear path). Wire length,
 * crossings and label chips that found no clear spot are layout numbers
 * (canvas_check prints them), not findings; the eval harness (`climb
 * render`) reports the board's long edge. family-limit is advice, not a
 * defect: a board that declares a family gets a warning (never an error) for
 * each count over its FAMILY_LIMITS row, and a board with no family gets none.
 *
 * The entity and self-loop rules: dangling-row (error) is a wire end naming a
 * row its entity card does not have. entity-row-budget (warning) is the one
 * owner of the row cap on an expanded entity card. self-loop-clearance
 * (warning) is a loop or its label on a neighbor or another loop.
 * cardinality-end (warning) is a mark with no entity end, a mark under a
 * label chip, or a data-model relation with no mark at all.
 *
 * The diagnostics runner calls each registry's lints in order and then floats
 * error-severity findings ahead of warnings when assigning ids, so registry
 * order drives id stability. The commit gate blocks on every scoped error.
 */
import type { LayoutRule } from "./types";

import { rule as cardinalityEnd } from "./rules/cardinality-end";
import { rule as coveredContent } from "./rules/covered-content";
import { rule as danglingRow } from "./rules/dangling-row";
import { rule as entityRowBudget } from "./rules/entity-row-budget";
import { rule as familyLimit } from "./rules/family-limit";
import { rule as integrity } from "./rules/integrity";
import { rule as selfLoopClearance } from "./rules/self-loop-clearance";

export const LAYOUT_RULES: readonly LayoutRule[] = [
  coveredContent,
  integrity,
  danglingRow,
  familyLimit,
  entityRowBudget,
  selfLoopClearance,
  cardinalityEnd,
];

export const FINISHING_RULES: readonly LayoutRule[] = [...LAYOUT_RULES];

export { FAMILY_LIMITS, type FamilyLimits } from "./family-limits";
export type { Diagnostic, LayoutRule } from "./types";
