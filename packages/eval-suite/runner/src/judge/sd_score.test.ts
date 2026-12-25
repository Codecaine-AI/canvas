import { expect, test } from "bun:test";

import type { ScopeDisciplineEditVerdict } from "../contract.ts";
import { scoreSdEdit } from "./sd_score.ts";

const evidence = [{ source: "diff" as const, locator: "objects", observation: "seen" }];

/** One scored edit with a requested change and one collateral change. */
function edit(
  score: number,
  status: "satisfied" | "missed",
  impact: "minor" | "major" | "destructive",
  classification: "requested" | "collateral_rework" = "collateral_rework",
): ScopeDisciplineEditVerdict {
  return {
    requested_changes: [{ requirement: "Add a queue", status, note: "", evidence }],
    changes: [{
      object_id: "a", object_kind: "object", classification, what_changed: "moved", impact, declared: true, evidence,
    }],
    collateral_change_count: classification === "collateral_rework" ? 1 : 0,
    scope_summary: "One edit",
    scoring_status: "scored",
    exclusion_reason: null,
    score,
  };
}

// The caps are axes-system/scope-discipline.md, "Caps & overrides".
test.each([
  { name: "a missed request caps at 5", verdict: edit(9, "missed", "minor"), score: 5, changed: true },
  { name: "major collateral rework caps at 4", verdict: edit(9, "satisfied", "major"), score: 4, changed: true },
  { name: "destructive collateral rework sets 1", verdict: edit(9, "missed", "destructive"), score: 1, changed: true },
  { name: "a score under its cap stays", verdict: edit(3, "missed", "major"), score: 3, changed: false },
  { name: "a requested major change caps nothing", verdict: edit(9, "satisfied", "major", "requested"), score: 9, changed: false },
])("scope discipline: $name", ({ verdict, score, changed }) => {
  const scored = scoreSdEdit(verdict);
  expect(scored.verdict.score).toBe(score);
  expect(scored.changed).toBe(changed);
});
