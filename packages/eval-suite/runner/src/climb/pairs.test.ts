import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";

import { parseKeyFile, parseVerdict, resolveVerdict, runPairs, runTally, tallyPair, type PairKey, type PairVerdict, type ResolvedVerdict, type Preference } from "./pairs.ts";

const resolved = (prefer: Preference): ResolvedVerdict => ({ judge: "", pair: "b", prefer, reasons: [], worstFault: "" });
const blind = (prefer: PairVerdict["prefer"], pair = "b", judge = "sol"): PairVerdict => ({ judge, pair, prefer, reasons: [], worstFault: "" });

describe("climb tally 2-of-3 rule", () => {
  test.each([
    [{ neon: "after", sol: "after", fable: "before" }, "after", 2],
    [{ neon: "after", sol: "after", fable: "after" }, "after", 3],
    [{ neon: "after", sol: "tie", fable: "before" }, "not-after", 1],
    [{ neon: "tie", sol: "tie", fable: "after" }, "not-after", 1],
    [{ neon: "after", sol: "after" }, "after", 2],
    [{ neon: "after", sol: "before" }, "incomplete", 1],
    [{ neon: "before", sol: "tie" }, "not-after", 0],
    [{}, "incomplete", 0],
  ] as const)("%p → %p", (prefs, outcome, after) => {
    const verdicts = Object.fromEntries(Object.entries(prefs).map(([judge, prefer]) => [judge, resolved(prefer)]));
    const tally = tallyPair(verdicts);
    expect(tally.outcome).toBe(outcome);
    expect(tally.after).toBe(after);
  });

  test("lists the judges whose verdict is missing", () => {
    expect(tallyPair({ sol: resolved("after") }).missing).toEqual(["neon", "fable"]);
  });
});

describe("climb tally verdict file", () => {
  test("reads a verdict on the brief's schema", () => {
    expect(parseVerdict({ judge: "sol", pair: "b", prefer: "tie", reasons: ["same"], worstFault: "a crossing" }, "b"))
      .toEqual({ judge: "sol", pair: "b", prefer: "tie", reasons: ["same"], worstFault: "a crossing" });
  });

  test.each([
    [{ pair: "b", prefer: "after" }, `"prefer" must be "a", "b" or "tie", not "after"`],
    [{ pair: "other", prefer: "a" }, `"pair" is "other", not "b"`],
    [["a"], "not a JSON object"],
  ])("refuses %p", (value, problem) => {
    expect(parseVerdict(value, "b")).toBe(problem);
  });
});

describe("climb tally key", () => {
  test.each([
    [{ a: "before", b: "after" }, "a", "before"],
    [{ a: "before", b: "after" }, "b", "after"],
    [{ a: "after", b: "before" }, "a", "after"],
    [{ a: "after", b: "before" }, "b", "before"],
    [{ a: "after", b: "before" }, "tie", "tie"],
  ] as const)("key %p, judge prefers %p → %p", (key: PairKey, prefer, expected) => {
    expect(resolveVerdict(blind(prefer), key).prefer).toBe(expected);
  });

  test("refuses a key where both sides are the same version", () => {
    expect(parseKeyFile({ kb: { a: "after", b: "after" } })).toBe(`board "kb" must map a and b to "before" and "after"`);
  });
});

/** A render folder with one board whose overview.png holds `marker`. */
function renderFolder(root: string, name: string, boards: string[]): string {
  const dir = join(root, name);
  for (const board of boards) {
    mkdirSync(join(dir, board, "view"), { recursive: true });
    writeFileSync(join(dir, board, "view", "overview.png"), `${name}:${board}`);
    writeFileSync(join(dir, board, "view", "section-s1.png"), `${name}:${board}:s1`);
  }
  return dir;
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const BOARDS = ["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8"];

async function buildPairs(): Promise<{ out: string; key: Record<string, PairKey> }> {
  // The source folders are named "before" and "after" so a leaked path shows.
  const root = mkdtempSync(join(tmpdir(), "climb-pairs-"));
  roots.push(root);
  const before = renderFolder(root, "before", BOARDS);
  const after = renderFolder(root, "after", BOARDS);
  const out = join(root, "pairs");
  // Alternate the side order, so both orders occur on every run.
  await Effect.runPromise(runPairs(["--before", before, "--after", after, "--out", out], (board) => BOARDS.indexOf(board) % 2 === 0));
  return { out, key: JSON.parse(readFileSync(join(out, "key.json"), "utf8")) };
}

describe("climb pairs blind layout", () => {
  test("a and b hold the version key.json says, and both orders occur", async () => {
    const { out, key } = await buildPairs();
    for (const board of BOARDS) {
      const { a, b } = key[board]!;
      expect(readFileSync(join(out, board, "a", "overview.png"), "utf8")).toBe(`${a}:${board}`);
      expect(readFileSync(join(out, board, "b", "overview.png"), "utf8")).toBe(`${b}:${board}`);
    }
    expect(new Set(BOARDS.map((board) => key[board]!.a)).size).toBe(2);
  });

  test("no file or path in a board folder names before or after", async () => {
    const { out } = await buildPairs();
    expect(existsSync(join(out, "key.json"))).toBe(true);
    for (const board of BOARDS) {
      const boardDir = join(out, board);
      const files = filesUnder(boardDir);
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const relative = file.slice(boardDir.length);
        expect(relative).not.toMatch(/before|after/i);
        if (file.endsWith(".json")) expect(readFileSync(file, "utf8")).not.toMatch(/before|after/i);
      }
    }
  });
});

describe("climb tally end to end", () => {
  test("maps each judge's a/b verdict back through key.json", async () => {
    const { out, key } = await buildPairs();
    const board = BOARDS[0]!;
    // Every judge prefers the side that is really AFTER, so the board must say 3/3.
    const afterSide = key[board]!.a === "after" ? "a" : "b";
    for (const judge of ["neon", "sol", "fable"]) {
      writeFileSync(join(out, board, "verdicts", `${judge}.json`), JSON.stringify({ judge, pair: board, prefer: afterSide, reasons: ["r"], worstFault: "f" }));
    }
    const lines: string[] = [];
    const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => { lines.push(args.join(" ")); });
    try {
      // The other boards have no verdicts yet, so tally exits with a failure.
      await Effect.runPromise(runTally(["--dir", out]).pipe(Effect.result));
    } finally {
      spy.mockRestore();
    }
    expect(lines.find((line) => line.startsWith(`${board}:`))).toContain("3/3 prefer after");
  });
});
