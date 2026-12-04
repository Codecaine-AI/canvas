/**
 * Craft-target gate: every craft-target dimension sits above the lint floor on
 * its matching axis and stays internally coherent.
 */
import { describe, expect, test } from "bun:test";

import { CRAFT_TARGETS } from "../../authoring/craft-targets";
import { AGENT_GRID } from "../tools/grid";

describe("craft targets", () => {
  // The 16px clearance floors the craft targets must clear (containment
  // tolerates 16px of bleed past the page).
  const LINT_FLOORS = {
    nodeGapRow: 16,
    nodeGapColumn: 16,
    arrowCorridor: 16,
    framePadding: 16,
  } as const;

  test("every clearance target sits strictly above its matching lint floor", () => {
    expect(CRAFT_TARGETS.nodeGapRow).toBeGreaterThan(LINT_FLOORS.nodeGapRow);
    expect(CRAFT_TARGETS.nodeGapColumn).toBeGreaterThan(LINT_FLOORS.nodeGapColumn);
    expect(CRAFT_TARGETS.arrowCorridor).toBeGreaterThan(LINT_FLOORS.arrowCorridor);
    expect(CRAFT_TARGETS.framePadding).toBeGreaterThan(LINT_FLOORS.framePadding);
  });

  test("dimensions and gutters stay coherent", () => {
    expect(CRAFT_TARGETS.nodeMinWidth).toBeLessThan(CRAFT_TARGETS.nodeWidth);
    expect(CRAFT_TARGETS.sectionGutterSideBySide).toBeGreaterThanOrEqual(
      CRAFT_TARGETS.nodeGapRow,
    );
    expect(CRAFT_TARGETS.sectionGutterStacked).toBeGreaterThan(
      CRAFT_TARGETS.sectionGutterSideBySide,
    );

  });

  test("every numeric field is positive and finite", () => {
    for (const [field, value] of Object.entries(CRAFT_TARGETS)) {
      expect(Number.isFinite(value), field).toBe(true);
      expect(value, field).toBeGreaterThan(0);
      expect(value % AGENT_GRID, `${field} must match the enforced agent grid`).toBe(0);
    }
  });
});
