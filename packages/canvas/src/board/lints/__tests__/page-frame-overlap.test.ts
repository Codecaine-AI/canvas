/**
 * The page frame canvas_create writes is the page, not content: a section
 * that hangs past the page edge is not a covered-content overlap. Two
 * ordinary sections that overlap still are.
 */
import { describe, expect, test } from "bun:test";

import { box, makeDocument } from "../../../session/__tests__/synthetic";
import { FINISHING_RULES } from "..";
import { runDiagnostics } from "../run";

describe("page frame and section overlap", () => {
  test("a section straddling the page frame edge raises no finding", () => {
    const document = makeDocument([
      box("page-frame", 32, 32, 1136, 656, "section"),
      box("outer", 1000, 400, 480, 360, "section"),
    ]);
    expect(runDiagnostics(document, FINISHING_RULES)).toEqual([]);
  });

  test("two ordinary sections that overlap are still an error", () => {
    const document = makeDocument([
      box("page-frame", 32, 32, 1136, 656, "section"),
      box("left", 1000, 400, 480, 360, "section"),
      box("right", 1400, 400, 480, 360, "section"),
    ]);
    const findings = runDiagnostics(document, FINISHING_RULES);
    expect(findings.filter((finding) => finding.rule === "covered-content").map((finding) => finding.message))
      .toEqual(["sections left and right overlap by 80×360px"]);
  });
});
