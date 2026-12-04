/**
 * cardinality-end — a cardinality mark that reads wrong, or a data-model
 * relation with none (warning tier).
 *
 * A cardinality mark says how many records of an end take part in a relation
 * (connectors/cardinality.ts). It reads only between records, and only when
 * nothing paints over it. This rule reports:
 * - a wire with a mark where neither end is an entity card: no record, so the
 *   mark says nothing;
 * - a mark (text or crow's foot) that a label chip sits on, judged on the
 *   drawn marks (`cardinalityEnds`) and the drawn chip (`chipFor`);
 * - on a board whose family is data-model, a wire between two entity cards
 *   with no mark at either end: a relation with no cardinality.
 */
import { cardinalityEndBounds, cardinalityEnds } from "../../../connectors/cardinality";
import { routedConnectionIn } from "../../../connectors/label-placement";
import { isEntity } from "../../../objects/entity/layout";
import { cardinalityNotationOf } from "../../../state/schema/document";
import { DEFAULT_CANVAS_STYLE } from "../../../theme/canvas-style";
import { chipFor, intersects, type Chip } from "../geometry";

import type { Diagnostic, LayoutRule } from "../types";

const GUIDANCE = `A cardinality mark that reads wrong, or a relation with none. Advisory (warning tier):
- a mark on a wire with no entity end — style_edge to clear its cardinality, or connect entity cards;
- a mark a label chip sits on — move_label the chip clear of the wire's ends;
- on a data-model board, a wire between two entity cards with no mark at either end — style_edge to set its cardinality.`;

type Finding = Omit<Diagnostic, "id">;

function warning(at: string[], message: string, suggestion: string, where?: Finding["where"]): Finding {
  return { rule: "cardinality-end", severity: "warning", at, ...(where ? { where } : {}), message, suggestion };
}

export const rule: LayoutRule = {
  id: "cardinality-end",
  title: "Cardinality end",
  tier: "warning",
  guidance: GUIDANCE,
  check(document, context) {
    const canvasStyle = context?.canvasStyle ?? DEFAULT_CANVAS_STYLE;
    const byId = new Map(document.objects.map((object) => [object.id, object]));
    const notation = cardinalityNotationOf(document);
    const findings: Finding[] = [];
    let chips: Chip[] | undefined;

    for (const edge of document.connections) {
      const from = byId.get(edge.from.objectId);
      const to = byId.get(edge.to.objectId);
      if (!from || !to) continue;
      const marked = edge.cardinality?.from !== undefined || edge.cardinality?.to !== undefined;
      const entityEnds = isEntity(from) || isEntity(to);

      if (!marked) {
        if (document.family === "data-model" && isEntity(from) && isEntity(to)) {
          findings.push(warning(
            [edge.id, from.id, to.id],
            `relation ${edge.id} (${from.id}→${to.id}) has no cardinality at either end`,
            `style_edge ${edge.id} to set its cardinality, such as 1 to 0..*`,
          ));
        }
        continue;
      }
      if (!entityEnds) {
        findings.push(warning(
          [edge.id, from.id, to.id],
          `wire ${edge.id} (${from.id}→${to.id}) has a cardinality mark but no entity end`,
          `style_edge ${edge.id} to clear its cardinality, or connect entity cards`,
        ));
        continue;
      }

      chips ??= document.connections
        .map((connection) => chipFor(connection, document, canvasStyle))
        .filter((chip): chip is Chip => chip !== undefined);
      if (chips.length === 0) continue;
      const routed = routedConnectionIn(document, edge, from, to, canvasStyle);
      for (const end of cardinalityEnds(routed, edge, notation, canvasStyle)) {
        const bounds = cardinalityEndBounds(end);
        if (!bounds) continue;
        const over = chips.filter((chip) => intersects(bounds, chip.rect));
        if (over.length === 0) continue;
        const owners = over.map((chip) => chip.edge.id);
        findings.push(warning(
          [edge.id, ...owners.filter((id) => id !== edge.id)],
          `the ${end.value} mark at the ${end.end} end of ${edge.id} sits under the label of ${owners.join(", ")}`,
          `move_label ${owners.join(" and ")} clear of the wire's ends`,
          bounds,
        ));
      }
    }
    return findings;
  },
};
