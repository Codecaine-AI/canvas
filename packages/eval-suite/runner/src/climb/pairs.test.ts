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
    expect(parseVerdict({ judge: "sol", pair: "b", prefer: "tie", reasons: ["same"], worstFault: "a crossing" }, "b", "sol"))
      .toEqual({ judge: "sol", pair: "b", prefer: "tie", reasons: ["same"], worstFault: "a crossing" });
  });

  const valid = { judge: "sol", pair: "b", prefer: "a", reasons: ["A: one bend less."], worstFault: "A: a crossing." };
  test.each([
    [{ ...valid, prefer: "after" }, `"prefer" must be "a", "b" or "tie", not "after"`],
    [{ ...valid, pair: "other" }, `"pair" is "other", not "b"`],
    [{ ...valid, judge: "neon" }, `"judge" is "neon", not "sol"`],
    [{ ...valid, judge: undefined }, `"judge" is undefined, not "sol"`],
    [{ ...valid, reasons: [] }, `"reasons" must be 1 to 5 sentences`],
    [{ ...valid, reasons: undefined }, `"reasons" must be 1 to 5 sentences`],
    [{ ...valid, reasons: ["a", "b", "c", "d", "e", "f"] }, `"reasons" must be 1 to 5 sentences`],
    [{ ...valid, worstFault: "" }, `"worstFault" must be one sentence`],
    [["a"], "not a JSON object"],
  ])("refuses %p in sol.json", (value, problem) => {
    expect(parseVerdict(value, "b", "sol")).toBe(problem);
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

/**
 * A render folder whose board views hold `<name>:<board>` in overview.png,
 * a section crop, and a metadata.json that names the version (a file no
 * judge may see).
 */
function renderFolder(root: string, name: string, boards: string[], mark = ""): string {
  const dir = join(root, name);
  for (const board of boards) {
    mkdirSync(join(dir, board, "view"), { recursive: true });
    writeFileSync(join(dir, board, "view", "overview.png"), `${name}:${board}${mark}`);
    writeFileSync(join(dir, board, "view", "section-s1.png"), `${name}:${board}:s1`);
    writeFileSync(join(dir, board, "view", "metadata.json"), JSON.stringify({ version: name }));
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

interface Built { root: string; before: string; after: string; out: string; key: Record<string, PairKey> }

async function buildPairs(): Promise<Built> {
  // The source folders are named "before" and "after" so a leaked path shows.
  const root = mkdtempSync(join(tmpdir(), "climb-pairs-"));
  roots.push(root);
  const before = renderFolder(root, "before", BOARDS);
  const after = renderFolder(root, "after", BOARDS);
  const out = join(root, "pairs");
  // Alternate the side order, so both orders occur on every run.
  await Effect.runPromise(runPairs(["--before", before, "--after", after, "--out", out], (board) => BOARDS.indexOf(board) % 2 === 0));
  return { root, before, after, out, key: readKey(out) };
}

const readKey = (out: string): Record<string, PairKey> => JSON.parse(readFileSync(join(out, "key.json"), "utf8"));

/** Write `judge`'s verdict for `board` into `file` (default: the judge's own file). */
function writeVerdict(out: string, board: string, judge: string, prefer: "a" | "b" | "tie", file = judge): void {
  writeFileSync(join(out, board, "verdicts", `${file}.json`), JSON.stringify({ judge, pair: board, prefer, reasons: ["r"], worstFault: "f" }));
}

/** The tally's line for `board`. The other boards have no verdicts, so the command itself fails. */
async function tallyLine(out: string, board: string): Promise<string | undefined> {
  const lines: string[] = [];
  const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => { lines.push(args.join(" ")); });
  try {
    await Effect.runPromise(runTally(["--dir", out]).pipe(Effect.result));
  } finally {
    spy.mockRestore();
  }
  return lines.find((line) => line.startsWith(`${board}:`));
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
    for (const judge of ["neon", "sol", "fable"]) writeVerdict(out, board, judge, afterSide);
    expect(await tallyLine(out, board)).toContain("3/3 prefer after");
  });

  test("one judge's verdict copied into another judge's file counts once", async () => {
    const { out, key } = await buildPairs();
    const board = BOARDS[0]!;
    const afterSide = key[board]!.a === "after" ? "a" : "b";
    writeVerdict(out, board, "sol", afterSide);
    writeVerdict(out, board, "sol", afterSide, "neon");
    // A file for a judge outside the three never votes.
    writeVerdict(out, board, "gpt", afterSide);
    const line = await tallyLine(out, board);
    expect(line).toContain("1/3 prefer after (neon -, sol after, fable -) → INCOMPLETE");
  });
});

describe("climb pairs rebuild", () => {
  test("keeps each board's side order, so a verdict keeps naming the version its judge saw", async () => {
    const built = await buildPairs();
    const board = BOARDS[0]!;
    const afterSide = built.key[board]!.a === "after" ? "a" : "b";
    writeVerdict(built.out, board, "neon", afterSide);
    writeVerdict(built.out, board, "sol", afterSide);
    // The rebuild's coin gives every board the opposite order of the first build.
    await Effect.runPromise(runPairs(["--before", built.before, "--after", built.after, "--out", built.out], (name) => BOARDS.indexOf(name) % 2 !== 0));
    expect(readKey(built.out)).toEqual(built.key);
    expect(await tallyLine(built.out, board)).toContain("2/3 prefer after (neon after, sol after, fable -) → AFTER");
  });

  test("deletes a board's verdicts when its images change", async () => {
    const built = await buildPairs();
    const [changed, same] = [BOARDS[0]!, BOARDS[1]!];
    for (const board of [changed, same]) writeVerdict(built.out, board, "neon", "a");
    renderFolder(built.root, "after", [changed], ":rerendered");
    await Effect.runPromise(runPairs(["--before", built.before, "--after", built.after, "--out", built.out]));
    expect(existsSync(join(built.out, changed, "verdicts", "neon.json"))).toBe(false);
    expect(existsSync(join(built.out, same, "verdicts", "neon.json"))).toBe(true);
  });
});
