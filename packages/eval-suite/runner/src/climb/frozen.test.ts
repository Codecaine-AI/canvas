import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";

import { listBoards, runFreeze } from "./frozen.ts";

/** A round 0 with two draws of one brief, as `climb draw --draws 2` leaves it. */
function roundWithTwoDraws(): string {
  const climbRoot = mkdtempSync(join(tmpdir(), "climb-freeze-"));
  for (const [folder, draw] of [["kb-map", 1], ["kb-map--2", 2]] as const) {
    const dir = join(climbRoot, "round-0", folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "kb-map.canvas.json"), `{"draw":${draw}}`);
    writeFileSync(join(dir, "draw.json"), JSON.stringify({ brief: "kb-map", round: 0, draw, exitCode: 0, board: "kb-map.canvas.json" }));
  }
  // A drawer that made no board is not frozen.
  mkdirSync(join(climbRoot, "round-0", "failed"));
  writeFileSync(join(climbRoot, "round-0", "failed", "draw.json"), JSON.stringify({ brief: "failed", round: 0, exitCode: 1, board: null }));
  return climbRoot;
}

describe("climb frozen freeze", () => {
  test("copies both draws of a brief into <brief>--<draw>/ with a manifest, and render reads the set back", async () => {
    const climbRoot = roundWithTwoDraws();
    const out = join(climbRoot, "frozen");
    try {
      await Effect.runPromise(runFreeze(["--round", "0", "--climb-root", climbRoot, "--out", out]));

      for (const draw of [1, 2]) {
        const dir = join(out, `kb-map--${draw}`);
        const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
        expect(manifest).toMatchObject({ brief: "kb-map", draw, board: "kb-map.canvas.json", sourceRound: 0, sourceDir: join(climbRoot, "round-0", draw === 1 ? "kb-map" : "kb-map--2") });
        expect(manifest.sourceCommit).toMatch(/^[0-9a-f]{40}$/);
        expect(readFileSync(join(dir, "kb-map.canvas.json"), "utf8")).toBe(`{"draw":${draw}}`);
      }

      const boards = await Effect.runPromise(listBoards(out));
      expect(boards.map(({ id, brief, draw }) => ({ id, brief, draw }))).toEqual([
        { id: "kb-map--1", brief: "kb-map", draw: 1 },
        { id: "kb-map--2", brief: "kb-map", draw: 2 },
      ]);
    } finally {
      rmSync(climbRoot, { recursive: true, force: true });
    }
  });

  test("a second freeze keeps the folders already frozen", async () => {
    const climbRoot = roundWithTwoDraws();
    const out = join(climbRoot, "frozen");
    try {
      await Effect.runPromise(runFreeze(["--round", "0", "--climb-root", climbRoot, "--out", out]));
      writeFileSync(join(climbRoot, "round-0", "kb-map", "kb-map.canvas.json"), `{"redrawn":true}`);
      await Effect.runPromise(runFreeze(["--round", "0", "--climb-root", climbRoot, "--out", out]));
      expect(readFileSync(join(out, "kb-map--1", "kb-map.canvas.json"), "utf8")).toBe(`{"draw":1}`);
    } finally {
      rmSync(climbRoot, { recursive: true, force: true });
    }
  });
});
