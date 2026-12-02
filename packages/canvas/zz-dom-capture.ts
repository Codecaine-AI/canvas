/**
 * zz-dom-capture — renders the DOM-equivalence corpus through CanvasStage
 * (the Effect UI stage, written by the server renderer) under three prop
 * profiles and writes { [docName]: { [profile]: html } } to a JSON file.
 *
 * The committed baselines were captured from the React stage, before the
 * flip to Effect UI, and the gate compares the Effect UI stage with them. A
 * capture taken now is the Effect UI stage's own markup: recapture a
 * baseline only when rendering changes on purpose.
 *
 * Usage:
 *   bun packages/canvas/zz-dom-capture.ts <out.json>
 *   bun packages/canvas/zz-dom-capture.ts --themes <out.json>
 *   bun packages/canvas/zz-dom-capture.ts --compare <a.json> <b.json>
 *
 * `--themes` captures the THEMED corpus (the schematic themes, plus the
 * detail doc in all three themes) for packages/canvas/zz-dom-baseline-themes.json;
 * recapture it whenever schematic-theme rendering changes on purpose.
 *
 * ZZ_CANVASES_DIR overrides the repo-root canvases/ fixture directory (used
 * to capture in an older worktree against the CURRENT fixture documents so
 * only rendering-code differences show up).
 *
 * Captures measure text the way the hosts and the test preload do: the exact
 * HarfBuzz backend of @codecaine-ai/text-measure is loaded before anything
 * renders (caption bands and chips are measured widths).
 */

import { readFileSync, writeFileSync } from "node:fs";
import { activeBackend, useHarfBuzz } from "@codecaine-ai/text-measure/headless";
import {
  buildCorpus,
  buildThemedCorpus,
  captureCorpus,
  captureThemedCorpus,
  compareCaptures,
  partitionByAdversarial,
  type Capture,
} from "./src/zz-dom-fixtures";

function runCompare(pathA: string, pathB: string): number {
  const a = JSON.parse(readFileSync(pathA, "utf8")) as Capture;
  const b = JSON.parse(readFileSync(pathB, "utf8")) as Capture;
  const result = compareCaptures(a, b);
  const failures = partitionByAdversarial(result.failures);
  const warnings = partitionByAdversarial(result.warnings);

  if (failures.normal.length === 0 && warnings.normal.length === 0) {
    console.log("OK: all non-adversarial docs/profiles are DOM-equivalent.");
  }
  if (failures.normal.length > 0) {
    console.log(`\nFAILURES (${failures.normal.length}):`);
    for (const line of failures.normal) console.log(`  - ${line}`);
  }
  if (warnings.normal.length > 0) {
    console.log(`\nWARNINGS (${warnings.normal.length}) — manual cascade audit:`);
    for (const line of warnings.normal) console.log(`  - ${line}`);
  }
  if (failures.adversarial.length > 0 || warnings.adversarial.length > 0) {
    console.log(
      `\nADVERSARIAL DIFFS (${failures.adversarial.length + warnings.adversarial.length}) — adjudicated by the orchestrator, not auto-fail:`,
    );
    for (const line of failures.adversarial) console.log(`  - [diff] ${line}`);
    for (const line of warnings.adversarial) console.log(`  - [warn] ${line}`);
  } else {
    console.log("\nAdversarial docs: no diffs.");
  }
  return failures.normal.length > 0 ? 1 : 0;
}

async function runCapture(outPath: string, themed = false): Promise<number> {
  // ZZ_CANVASES_DIR is read here, at the script's edge: the fixtures module takes the directory as an argument.
  const canvasesDir = process.env.ZZ_CANVASES_DIR;
  const corpus = themed ? buildThemedCorpus(canvasesDir) : buildCorpus(canvasesDir);
  if (corpus.failures.length > 0) {
    console.warn(`Fixture load/validation failures (${corpus.failures.length}):`);
    for (const failure of corpus.failures) console.warn(`  - ${failure.file}: ${failure.message}`);
    return 1;
  }
  const capture = themed ? await captureThemedCorpus(corpus) : await captureCorpus(corpus);
  writeFileSync(outPath, JSON.stringify(capture, null, 1));
  console.log(
    `Captured ${corpus.entries.length} documents${themed ? " (themed profiles)" : " x 3 profiles"} (${corpus.entries.filter((e) => e.adversarial).length} adversarial) -> ${outPath}`,
  );
  return 0;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args[0] === "--compare") {
    const [, pathA, pathB] = args;
    if (!pathA || !pathB) {
      console.error("Usage: bun packages/canvas/zz-dom-capture.ts --compare <a.json> <b.json>");
      return 2;
    }
    return runCompare(pathA, pathB);
  }
  if (args[0] === "--themes") {
    const themedOut = args[1];
    if (!themedOut) {
      console.error("Usage: bun packages/canvas/zz-dom-capture.ts --themes <out.json>");
      return 2;
    }
    return runCapture(themedOut, true);
  }
  const outPath = args[0];
  if (!outPath) {
    console.error("Usage: bun packages/canvas/zz-dom-capture.ts <out.json>");
    return 2;
  }
  return runCapture(outPath);
}

await useHarfBuzz();
if (!activeBackend().exact) {
  // A capture on an inexact backend would record wrong widths: refuse, exit 1 as a crash would.
  console.error(`zz-dom-capture: text-measure is on the ${activeBackend().name} backend, not HarfBuzz`);
  process.exit(1);
}
process.exit(await main());
