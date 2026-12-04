import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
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

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** A file that starts with the PNG signature and then holds `text`. */
const png = (text: string): Buffer => Buffer.concat([PNG_SIGNATURE, Buffer.from(text)]);
/** The text after the PNG signature of a view file. */
const pngText = (path: string): string => readFileSync(path).subarray(PNG_SIGNATURE.length).toString("utf8");

/** The input fingerprint of `board` in the fixtures: one per board name, so both sides match. */
const shaOf = (board: string): string => createHash("sha256").update(board).digest("hex");

/**
 * A render folder whose board views hold `<name>:<board>` in overview.png,
 * a section crop, and a metadata.json that names the version (a file no
 * judge may see). Each board's input.json holds `inputSha(board)`, or none when it returns undefined.
 */
function renderFolder(root: string, name: string, boards: string[], inputSha: (board: string) => string | undefined = shaOf): string {
  const dir = join(root, name);
  for (const board of boards) {
    mkdirSync(join(dir, board, "view"), { recursive: true });
    writeFileSync(join(dir, board, "view", "overview.png"), png(`${name}:${board}`));
    writeFileSync(join(dir, board, "view", "section-s1.png"), png(`${name}:${board}:s1`));
    writeFileSync(join(dir, board, "view", "metadata.json"), JSON.stringify({ version: name }));
    const sha = inputSha(board);
    if (sha !== undefined) writeFileSync(join(dir, board, "input.json"), JSON.stringify({ inputSha256: sha }));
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

/** The lines tally prints. Boards without verdicts make the command itself fail. */
async function tallyLines(out: string): Promise<string[]> {
  const lines: string[] = [];
  const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => { lines.push(args.join(" ")); });
  try {
    await Effect.runPromise(runTally(["--dir", out]).pipe(Effect.result));
  } finally {
    spy.mockRestore();
  }
  return lines.flatMap((line) => line.split("\n")).filter((line) => line !== "");
}

/** The tally's line for `board`. */
async function tallyLine(out: string, board: string): Promise<string | undefined> {
  return (await tallyLines(out)).find((line) => line.startsWith(`${board}:`));
}

describe("climb pairs blind layout", () => {
  test("a and b hold the version key.json says, and both orders occur", async () => {
    const { out, key } = await buildPairs();
    for (const board of BOARDS) {
      const { a, b } = key[board]!;
      expect(pngText(join(out, board, "a", "overview.png"))).toBe(`${a}:${board}`);
      expect(pngText(join(out, board, "b", "overview.png"))).toBe(`${b}:${board}`);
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

async function pairsResult(built: Built, out = built.out) {
  return Effect.runPromise(runPairs(["--before", built.before, "--after", built.after, "--out", out]).pipe(Effect.result));
}

describe("climb pairs fresh output", () => {
  test("refuses an --out that holds a run, names it, and leaves its key and verdicts as they were", async () => {
    const built = await buildPairs();
    writeVerdict(built.out, BOARDS[0]!, "neon", "a");
    const result = await pairsResult(built);
    expect(result._tag === "Failure" && result.failure._tag).toBe("InvalidInput");
    expect(result._tag === "Failure" && result.failure.message).toContain(built.out);
    expect(readKey(built.out)).toEqual(built.key);
    expect(existsSync(join(built.out, BOARDS[0]!, "verdicts", "neon.json"))).toBe(true);
  });

  test("a run that fails on one board leaves no --out and no temp folder", async () => {
    const built = await buildPairs();
    // A view folder that cannot be listed (search only, no read) makes the last board fail.
    const unreadable = join(built.after, BOARDS[7]!, "view");
    chmodSync(unreadable, 0o100);
    const out = join(built.root, "pairs-2");
    try {
      const result = await pairsResult(built, out);
      expect(result._tag === "Failure" && result.failure._tag).toBe("IoFailed");
    } finally {
      chmodSync(unreadable, 0o755);
    }
    expect(existsSync(out)).toBe(false);
    expect(readdirSync(built.root).sort()).toEqual(["after", "before", "pairs"]);
  });

  test.each([
    ["a symlink to a file that names the version", (view: string) => symlinkSync(join(view, "metadata.json"), join(view, "section-x.png"))],
    ["a folder", (view: string) => mkdirSync(join(view, "section-x.png"))],
    ["a JSON file", (view: string) => writeFileSync(join(view, "section-99-fake.png"), `{"version":"after"}`)],
  ])("skips %s named like a view image (section-x.png, section-99-fake.png)", async (_name, plant) => {
    const root = mkdtempSync(join(tmpdir(), "climb-pairs-"));
    roots.push(root);
    const before = renderFolder(root, "before", ["b1"]);
    const after = renderFolder(root, "after", ["b1"]);
    plant(join(after, "b1", "view"));
    const out = join(root, "pairs");
    await Effect.runPromise(runPairs(["--before", before, "--after", after, "--out", out]));
    for (const side of ["a", "b"]) expect(readdirSync(join(out, "b1", side)).sort()).toEqual(["overview.png", "section-s1.png"]);
    const manifest = JSON.parse(readFileSync(join(out, "b1", "pair.json"), "utf8"));
    expect([manifest.a.files, manifest.b.files]).toEqual([["overview.png", "section-s1.png"], ["overview.png", "section-s1.png"]]);
  });
});

describe("climb pairs input fingerprints", () => {
  const other = createHash("sha256").update("another board").digest("hex");
  test.each([
    ["different fingerprints", shaOf, (board: string) => board === "b2" ? other : shaOf(board), `b2 (before ${shaOf("b2")}, after ${other})`],
    ["no fingerprint on the after side", shaOf, (board: string) => board === "b2" ? undefined : shaOf(board), `b2 (before ${shaOf("b2")}, after none)`],
    ["no fingerprint on either side", () => undefined, () => undefined, "b1 (before none, after none), b2 (before none, after none)"],
  ])("refuses a board with %s, names it and both fingerprints, and writes no --out", async (_name, beforeSha, afterSha, named) => {
    const root = mkdtempSync(join(tmpdir(), "climb-pairs-"));
    roots.push(root);
    const before = renderFolder(root, "before", ["b1", "b2"], beforeSha);
    const after = renderFolder(root, "after", ["b1", "b2"], afterSha);
    const out = join(root, "pairs");
    const result = await Effect.runPromise(runPairs(["--before", before, "--after", after, "--out", out]).pipe(Effect.result));
    expect(result._tag === "Failure" && result.failure._tag).toBe("InvalidInput");
    expect(result._tag === "Failure" && result.failure.message).toContain(`(input.json inputSha256): ${named}. Render`);
    expect(existsSync(out)).toBe(false);
  });
});

describe("climb pairs --redraw", () => {
  test("pairs two independent draws whose boards differ, and marks each pair a redraw for the judges", async () => {
    const root = mkdtempSync(join(tmpdir(), "climb-pairs-"));
    roots.push(root);
    const before = renderFolder(root, "before", ["b1", "b2"]);
    const after = renderFolder(root, "after", ["b1", "b2"], (board) => shaOf(`${board} redrawn`));
    const out = join(root, "pairs");
    await Effect.runPromise(runPairs(["--before", before, "--after", after, "--out", out, "--redraw"]));
    expect(Object.keys(readKey(out))).toEqual(["b1", "b2"]);
    expect(JSON.parse(readFileSync(join(out, "b1", "pair.json"), "utf8")).redraw).toBe(true);
  });
});

describe("climb tally boards", () => {
  test("counts only the boards key.json lists", async () => {
    const built = await buildPairs();
    // A pair folder key.json does not list, with three AFTER-looking votes.
    mkdirSync(join(built.out, "stale", "verdicts"), { recursive: true });
    writeFileSync(join(built.out, "stale", "pair.json"), "{}");
    for (const judge of ["neon", "sol", "fable"]) writeVerdict(built.out, "stale", judge, "a");
    const lines = await tallyLines(built.out);
    expect(lines.some((line) => line.startsWith("stale"))).toBe(false);
    expect(lines.at(-1)).toContain(`AFTER wins 0 of ${BOARDS.length} boards`);
  });

  test("fails with MissingPath naming a listed board's missing b/ folder", async () => {
    const built = await buildPairs();
    rmSync(join(built.out, BOARDS[2]!, "b"), { recursive: true });
    const result = await Effect.runPromise(runTally(["--dir", built.out]).pipe(Effect.result));
    expect(result._tag === "Failure" && result.failure._tag).toBe("MissingPath");
    expect(result._tag === "Failure" && result.failure.message).toContain(join(built.out, BOARDS[2]!, "b"));
  });

  test("a key.json that is not JSON fails with InvalidInput naming the file", async () => {
    const built = await buildPairs();
    writeFileSync(join(built.out, "key.json"), "{");
    const result = await Effect.runPromise(runTally(["--dir", built.out]).pipe(Effect.result));
    expect(result._tag === "Failure" && result.failure._tag).toBe("InvalidInput");
    expect(result._tag === "Failure" && result.failure.message).toContain(join(built.out, "key.json"));
  });

  test("a verdict that is not JSON is reported with its path and does not vote", async () => {
    const built = await buildPairs();
    const path = join(built.out, BOARDS[0]!, "verdicts", "sol.json");
    writeFileSync(path, "{");
    const lines = await tallyLines(built.out);
    expect(lines.find((line) => line.startsWith(`${BOARDS[0]}:`))).toContain("sol -");
    expect(lines.some((line) => line.includes("sol: invalid verdict") && line.includes(path))).toBe(true);
  });
});
