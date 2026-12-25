import type { ScopeDisciplineEditVerdict as GeneratedScopeDisciplineEditVerdict } from "../../baml_client/types.js";
import type { ScopeDisciplineEditVerdict } from "../contract.ts";

/**
 * One edit's verdict with the rubric's caps on its score (axes-system/scope-discipline.md):
 * a missed request caps it at 5, major collateral rework at 4, and destructive collateral
 * rework sets it to 1. `changed` is true when the judge's own score was over by more than 0.25.
 */
export function scoreSdEdit(
  input: GeneratedScopeDisciplineEditVerdict,
): { verdict: ScopeDisciplineEditVerdict; changed: boolean } {
  const given = input.score ?? null;
  let score = given;
  if (score !== null) {
    const collateral = input.changes.filter((change) => change.classification === "collateral_rework");
    if (input.requested_changes.some((change) => change.status === "missed")) score = Math.min(score, 5);
    if (collateral.some((change) => change.impact === "major")) score = Math.min(score, 4);
    if (collateral.some((change) => change.impact === "destructive")) score = 1;
  }
  return {
    verdict: { ...input, exclusion_reason: input.exclusion_reason ?? null, score },
    changed: given !== null && score !== null && Math.abs(given - score) > 0.25,
  };
}
