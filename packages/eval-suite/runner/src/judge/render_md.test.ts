import { expect, test } from "bun:test";

import type { AnyJudgeEnvelope } from "../contract.ts";
import { judgeSummary, renderJudgeMarkdown } from "./render_md.ts";

/** An axis with no score: its judge failed, or it had nothing to judge. */
const unscored = (axis: "rc" | "sd", reason: string, flag: string): AnyJudgeEnvelope => ({
  axis,
  scenario: "kb-ownership-map",
  run_id: "2026-01-01-run",
  judge: { model: "model", reasoning_effort: "low", baml_fn: "Judge", attempts: 0 },
  score: null,
  verdict: { skipped_reason: reason },
  usage: { input_tokens: 0, output_tokens: 0 },
  flags: [flag],
} as AnyJudgeEnvelope);

const failed = unscored("rc", "Request timed out", "ERROR(Request timed out)");
const skipped = unscored("sd", "no edits", "SKIPPED(no edits)");

test("the judge command names a failed axis ERROR and an axis with no inputs SKIPPED", () => {
  expect(judgeSummary([failed, skipped])).toBe("kb-ownership-map RC=ERROR SD=SKIPPED");
});

test("a failed axis's page says it failed, and a skipped axis's page says why", () => {
  const page = renderJudgeMarkdown(failed);
  expect(page).toContain("Score: ERROR\n");
  expect(page).toContain("Failed: Request timed out\n");
  expect(renderJudgeMarkdown(skipped)).toContain("Score: SKIPPED\n");
  expect(renderJudgeMarkdown(skipped)).toContain("Skipped: no edits\n");
});
