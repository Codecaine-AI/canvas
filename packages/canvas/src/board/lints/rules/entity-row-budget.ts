/**
 * entity-row-budget — an expanded entity card with more rows than one card
 * reads well (warning tier).
 *
 * This rule is the single owner of the row cap on `type: "entity"` cards, on
 * any board, with or without a family. The cap is the data-model row of
 * FAMILY_LIMITS (`maxEntityRows`), so the guides quote one number.
 * family-limit never counts an entity card's rows, so a data-model board gets
 * one finding per card, not two. A collapsed card shows its pill, not its
 * rows, so it is no finding.
 */
import { entityCardBounds, isEntity } from "../../../objects/entity/layout";
import { FAMILY_LIMITS } from "../family-limits";

import type { Diagnostic, LayoutRule } from "../types";

/** The most rows an expanded entity card shows before this rule warns. */
export const ENTITY_ROW_BUDGET = FAMILY_LIMITS["data-model"].maxEntityRows ?? 8;

const GUIDANCE = `An expanded entity card shows at most ${ENTITY_ROW_BUDGET} rows. Advisory (warning tier):
- collapse the card with edit_rows when its fields are not the point of the board;
- or keep the key and core rows and drop audit columns;
- or split it into a core entity and a detail entity.
A collapsed card is no finding.`;

type Finding = Omit<Diagnostic, "id">;

export const rule: LayoutRule = {
  id: "entity-row-budget",
  title: "Entity row budget",
  tier: "warning",
  guidance: GUIDANCE,
  check(document) {
    const findings: Finding[] = [];
    for (const object of document.objects) {
      if (!isEntity(object) || object.collapsed) continue;
      const rows = (object.rows ?? []).length;
      if (rows <= ENTITY_ROW_BUDGET) continue;
      findings.push({
        rule: "entity-row-budget",
        severity: "warning",
        at: [object.id],
        where: entityCardBounds(object),
        message: `entity ${object.id} shows ${rows} rows, over the budget of ${ENTITY_ROW_BUDGET}`,
        suggestion: `collapse ${object.id} with edit_rows, or keep its key and core rows, or split it into a core entity and a detail entity`,
      });
    }
    return findings;
  },
};
