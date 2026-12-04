/**
 * self-loop-clearance — a self-loop, or its label chip, that sits on a
 * neighboring box or on another self-loop (warning tier).
 *
 * The router plans every loop of one object together (connectors/self-loop.ts)
 * and sizes each loop for its own chip, but it cannot move the neighbors: a
 * box placed close to a face, or a loop on the next box over, can still meet
 * a loop. This rule reads the drawn loop (`routedPolyline`) and the drawn chip
 * (`chipFor`), and reports:
 * - a loop's run that crosses a neighboring box, unless integrity already
 *   reports that run as drawn through the box (the router found no clear face);
 * - a loop's label chip on a neighboring box;
 * - two self-loops whose runs cross, or where one's chip sits on the other's
 *   run or chip. Each pair is reported once.
 */
import { routeThroughBoxIds } from "../../../connectors/routing";
import { isSelfLoop } from "../../../connectors/self-loop";
import {
  chipFor, crossingPoints, intersects, paintedRects, pathBoxViolationIds, polylineLengthInRect, routedPolyline,
  type Chip, type Point,
} from "../geometry";

import type { InteractiveCanvasConnection } from "../../../state/schema";
import type { Diagnostic, LayoutRule } from "../types";

const GUIDANCE = `A self-loop or its label sits on a neighboring box or on another self-loop. Advisory (warning tier):
- move the neighbor, or the looped object, so the loop's face has room;
- move_label the chip clear, or shorten the label with style_edge;
- for two loops that meet, move one of their objects apart, or change_connection one loop to another side.`;

type Finding = Omit<Diagnostic, "id">;

interface Loop {
  readonly edge: InteractiveCanvasConnection;
  readonly owner: string;
  readonly points: readonly Point[];
  readonly chip: Chip | undefined;
}

function warning(at: string[], message: string, suggestion: string, where?: Finding["where"]): Finding {
  return { rule: "self-loop-clearance", severity: "warning", at, ...(where ? { where } : {}), message, suggestion };
}

export const rule: LayoutRule = {
  id: "self-loop-clearance",
  title: "Self-loop clearance",
  tier: "warning",
  guidance: GUIDANCE,
  check(document, context) {
    const canvasStyle = context?.canvasStyle;
    const byId = new Map(document.objects.map((object) => [object.id, object]));
    const loops: Loop[] = document.connections
      .filter((edge) => isSelfLoop(edge) && byId.has(edge.from.objectId))
      .map((edge) => ({
        edge,
        owner: edge.from.objectId,
        points: routedPolyline(edge, document, canvasStyle),
        chip: chipFor(edge, document, canvasStyle),
      }));
    if (loops.length === 0) return [];
    const findings: Finding[] = [];
    const neighbors = document.objects.filter((object) => object.type !== "section");

    for (const loop of loops) {
      const owner = byId.get(loop.owner)!;
      // A run integrity already blocks on is not repeated here.
      const blocked = new Set(routeThroughBoxIds(owner, owner, loop.edge, document.objects, canvasStyle, document.connections));
      const crossed = pathBoxViolationIds(loop.points, loop.owner, loop.owner, document.objects, canvasStyle)
        .filter((id) => !blocked.has(id));
      for (const id of crossed) {
        findings.push(warning(
          [loop.edge.id, loop.owner, id],
          `self-loop ${loop.edge.id} on ${loop.owner} runs over ${id}`,
          `move ${id} or ${loop.owner} apart so the loop has room, or change_connection ${loop.edge.id} to another side`,
          byId.get(id)!.geometry,
        ));
      }
      const chip = loop.chip;
      if (!chip) continue;
      const covered = neighbors
        .filter((object) => object.id !== loop.owner)
        .filter((object) => paintedRects(object, canvasStyle).some((rect) => intersects(chip.rect, rect)))
        .map((object) => object.id);
      if (covered.length > 0) {
        findings.push(warning(
          [loop.edge.id, ...covered],
          `self-loop ${loop.edge.id}'s label "${chip.label}" sits on ${covered.join(", ")}`,
          `move ${covered.join(" or ")} clear of ${loop.owner}, or move_label ${loop.edge.id}`,
          chip.rect,
        ));
      }
    }

    for (let i = 0; i < loops.length; i += 1) {
      for (let j = i + 1; j < loops.length; j += 1) {
        const a = loops[i]!;
        const b = loops[j]!;
        const runsCross = crossingPoints(a.points, b.points).length > 0;
        const chipOnRun = (chip: Chip | undefined, points: readonly Point[]) =>
          chip !== undefined && polylineLengthInRect(points, chip.rect) > 0;
        const chipsMeet = a.chip !== undefined && b.chip !== undefined && intersects(a.chip.rect, b.chip.rect);
        if (!runsCross && !chipOnRun(a.chip, b.points) && !chipOnRun(b.chip, a.points) && !chipsMeet) continue;
        const what = runsCross ? "cross" : chipsMeet ? "have touching labels" : "meet: a label sits on the other loop";
        const apart = a.owner === b.owner
          ? `change_connection ${b.edge.id} to another side of ${a.owner}`
          : `move ${a.owner} and ${b.owner} apart, or change_connection ${b.edge.id} to another side`;
        findings.push(warning(
          [a.edge.id, b.edge.id],
          `self-loops ${a.edge.id} and ${b.edge.id} ${what}`,
          apart,
          (a.chip ?? b.chip)?.rect,
        ));
      }
    }
    return findings;
  },
};
