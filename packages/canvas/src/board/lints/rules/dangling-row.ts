/**
 * dangling-row — a wire end that names an entity row the card does not have
 * (error tier).
 *
 * A row end (`CanvasConnectionEndpoint.rowId`) says which field a relation
 * joins. When the row id is not on the card (the row was removed, or the end
 * sits on an object that is no entity), the router falls back to the card
 * edge (connectors/row-endpoints.ts), so the wire still draws but points at
 * the wrong field. A collapsed card keeps its rows, so a row end on it is no
 * finding. A missing object is integrity's dangling wire, not this rule's.
 */
import { isEntity } from "../../../objects/entity/layout";
import { rectOf } from "../geometry";

import type { CanvasConnectionEndpoint, InteractiveCanvasObject } from "../../../state/schema";
import type { Diagnostic, LayoutRule } from "../types";

const GUIDANCE = `A wire end that names an entity row the card does not have. Blocking (error tier):
- the row was removed or renamed by id — change_connection to repoint the end at a row the card has;
- the end sits on an object that is not an entity — change_connection to drop the rowId, or move the end to an entity card.`;

type Finding = Omit<Diagnostic, "id">;

/** Why `endpoint`'s row cannot be found on `object`, or null when it can (or the end names no row). */
function missingRow(endpoint: CanvasConnectionEndpoint, object: InteractiveCanvasObject): string | null {
  const rowId = endpoint.rowId;
  if (rowId === undefined) return null;
  if (!isEntity(object)) return `${object.id} is not an entity card, so it has no row ${rowId}`;
  if ((object.rows ?? []).some((row) => row.id === rowId)) return null;
  return `entity ${object.id} has no row ${rowId}`;
}

export const rule: LayoutRule = {
  id: "dangling-row",
  title: "Dangling row",
  tier: "error",
  guidance: GUIDANCE,
  check(document) {
    const byId = new Map(document.objects.map((object) => [object.id, object]));
    const findings: Finding[] = [];
    for (const edge of document.connections) {
      for (const end of ["from", "to"] as const) {
        const endpoint = edge[end];
        const object = byId.get(endpoint.objectId);
        if (!object) continue;
        const why = missingRow(endpoint, object);
        if (why === null) continue;
        findings.push({
          rule: "dangling-row",
          severity: "error",
          at: [edge.id, object.id],
          where: rectOf(object),
          message: `wire ${edge.id} ${end} end names row ${endpoint.rowId}: ${why}`,
          suggestion: isEntity(object)
            ? `change_connection ${edge.id} to a row ${object.id} has, or drop its rowId`
            : `change_connection ${edge.id} to drop its rowId, or move that end to an entity card`,
        });
      }
    }
    return findings;
  },
};
