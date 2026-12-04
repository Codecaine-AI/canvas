import { describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";

import { listBoards, runFreeze, runFrozenRender, runFrozenTighten } from "./frozen.ts";
import { runPairs } from "./pairs.ts";
import { CANVAS_REPO_ROOT } from "./paths.ts";

const sha256 = (bytes: string | Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** A climb root whose round 0 holds one drawn board per folder name, with the given board file text. */
function climbRootWith(boards: Record<string, string>): string {
  const climbRoot = mkdtempSync(join(tmpdir(), "climb-freeze-"));
  for (const [folder, text] of Object.entries(boards)) {
    const dir = join(climbRoot, "round-0", folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "board.canvas.json"), text);
    writeFileSync(join(dir, "draw.json"), JSON.stringify({ brief: folder, round: 0, draw: 1, exitCode: 0, board: "board.canvas.json" }));
  }
  return climbRoot;
}

/** Run a command with console.log silenced; its result. */
async function quiet<A, E>(effect: Effect.Effect<A, E>) {
  const spy = spyOn(console, "log").mockImplementation(() => {});
  try {
    return await Effect.runPromise(effect.pipe(Effect.result));
  } finally {
    spy.mockRestore();
  }
}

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
        expect(manifest.inputSha256).toBe(sha256(`{"draw":${draw}}`));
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

  test("refuses to freeze another round into a set, and writes nothing", async () => {
    const climbRoot = roundWithTwoDraws();
    const out = join(climbRoot, "frozen");
    try {
      await Effect.runPromise(runFreeze(["--round", "0", "--climb-root", climbRoot, "--out", out]));
      mkdirSync(join(climbRoot, "round-1", "kb-map"), { recursive: true });
      writeFileSync(join(climbRoot, "round-1", "kb-map", "kb-map.canvas.json"), `{"round":1}`);
      writeFileSync(join(climbRoot, "round-1", "kb-map", "draw.json"), JSON.stringify({ brief: "kb-map", round: 1, draw: 1, exitCode: 0, board: "kb-map.canvas.json" }));

      const result = await Effect.runPromise(runFreeze(["--round", "1", "--climb-root", climbRoot, "--out", out]).pipe(Effect.result));
      expect(result._tag).toBe("Failure");
      expect(result._tag === "Failure" && result.failure._tag).toBe("InvalidInput");
      expect(JSON.parse(readFileSync(join(out, "kb-map--1", "manifest.json"), "utf8")).sourceRound).toBe(0);
      expect(readFileSync(join(out, "kb-map--1", "kb-map.canvas.json"), "utf8")).toBe(`{"draw":1}`);
    } finally {
      rmSync(climbRoot, { recursive: true, force: true });
    }
  });
});

describe("climb frozen freeze source", () => {
  test("refuses round 0 of a second climb root into a set frozen from round 0 of another root, names the folder, and adds nothing", async () => {
    const first = climbRootWith({ example: "{}" });
    const second = climbRootWith({ beta: "{}" });
    const out = join(first, "frozen");
    try {
      expect((await quiet(runFreeze(["--round", "0", "--climb-root", first, "--out", out])))._tag).toBe("Success");
      const result = await quiet(runFreeze(["--round", "0", "--climb-root", second, "--out", out]));
      expect(result._tag === "Failure" && result.failure._tag).toBe("InvalidInput");
      expect(result._tag === "Failure" && result.failure.message).toContain(`example--1 (${join(first, "round-0")}, round 0,`);
      expect(readdirSync(out)).toEqual(["example--1"]);
    } finally {
      rmSync(first, { recursive: true, force: true });
      rmSync(second, { recursive: true, force: true });
    }
  });
});

describe("climb frozen --from", () => {
  test.each([
    ["a regular file", (dir: string) => { writeFileSync(join(dir, "board.canvas.json"), "{}"); return join(dir, "board.canvas.json"); }],
    ["a manifest with no board field", (dir: string) => {
      writeFileSync(join(dir, "manifest.json"), JSON.stringify({ brief: "kb", draw: 1, sourceRound: 0, sourceDir: "/x", sourceCommit: "abc", frozenAt: "t" }));
      return dir;
    }],
    ["a manifest that is not JSON", (dir: string) => { writeFileSync(join(dir, "manifest.json"), "{"); return dir; }],
  ])("fails with InvalidInput naming the path for %s", async (_name, make) => {
    const dir = mkdtempSync(join(tmpdir(), "climb-from-"));
    try {
      const result = await Effect.runPromise(listBoards(make(dir)).pipe(Effect.result));
      expect(result._tag === "Failure" && result.failure._tag).toBe("InvalidInput");
      expect(result._tag === "Failure" && result.failure.message).toContain(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/** A board of three boxes in three sections, `wired` with a loop of three wires, else with none. */
function threeBoxBoard(wired: boolean): unknown {
  const band = (id: string, y: number) => ({ id, type: "section", text: id, label: id, title: id, tint: "gray", geometry: { x: 0, y, width: 512, height: 97 } });
  const processAt = (id: string, [x, y]: [number, number]) => ({ id, type: "process", text: id, label: id, geometry: { x, y, width: 97, height: 51 } });
  const wire = (from: string, to: string) => ({ id: `${from}-${to}`, from: { objectId: from }, to: { objectId: to }, style: "solid", arrow: "forward" });
  return {
    schemaVersion: 1,
    id: "three",
    title: "Three",
    mode: "diagram",
    size: { width: 512, height: 353 },
    objects: [band("s1", 0), processAt("a", [207, 30]), band("s2", 128), processAt("b", [207, 158]), band("s3", 256), processAt("c", [216, 281])],
    connections: wired ? [wire("a", "b"), wire("b", "c"), wire("c", "a")] : [],
  };
}

/** A frozen set holding one folder per board name: `wired` boards tighten, the others make tighten_wires refuse. */
function frozenSet(boards: Record<string, boolean>): string {
  const set = mkdtempSync(join(tmpdir(), "climb-tighten-"));
  for (const [name, wired] of Object.entries(boards)) {
    mkdirSync(join(set, "set", name), { recursive: true });
    writeFileSync(join(set, "set", name, "three.canvas.json"), JSON.stringify(threeBoxBoard(wired)));
    writeFileSync(join(set, "set", name, "manifest.json"), JSON.stringify({ brief: name, draw: 1, board: "three.canvas.json", sourceRound: 0, sourceDir: "/round-0", sourceCommit: "abc", frozenAt: "t" }));
  }
  return set;
}

/** Run `climb frozen render` of the set into `<set>/out` with this checkout's engine; the command result. */
async function render(set: string) {
  const spy = spyOn(console, "log").mockImplementation(() => {});
  try {
    return await Effect.runPromise(runFrozenRender(["--from", join(set, "set"), "--out", join(set, "out"), "--canvas-root", CANVAS_REPO_ROOT]).pipe(Effect.result));
  } finally {
    spy.mockRestore();
  }
}

describe("climb frozen render fresh output", () => {
  test("refuses an --out that holds files, names it, and leaves it as it was", async () => {
    const set = frozenSet({ looped: true });
    try {
      mkdirSync(join(set, "out", "gone"), { recursive: true });
      writeFileSync(join(set, "out", "gone", "metrics.json"), "old");
      const result = await render(set);
      expect(result._tag === "Failure" && result.failure._tag).toBe("InvalidInput");
      expect(result._tag === "Failure" && result.failure.message).toContain(join(set, "out"));
      expect(readdirSync(join(set, "out"))).toEqual(["gone"]);
      expect(readFileSync(join(set, "out", "gone", "metrics.json"), "utf8")).toBe("old");
    } finally {
      rmSync(set, { recursive: true, force: true });
    }
  });

  test("a run where one board does not render leaves no --out and no temp folder", async () => {
    const set = frozenSet({ looped: true, broken: true });
    try {
      writeFileSync(join(set, "set", "broken", "three.canvas.json"), "{");
      const result = await render(set);
      expect(result._tag === "Failure" && result.failure._tag).toBe("CommandFailed");
      expect(readdirSync(set)).toEqual(["set"]);
    } finally {
      rmSync(set, { recursive: true, force: true });
    }
  });
});

describe("climb frozen render input fingerprint", () => {
  const original = JSON.stringify({ ...(threeBoxBoard(true) as object), title: "Original text" });
  const unrelated = JSON.stringify({ ...(threeBoxBoard(true) as object), title: "Unrelated text" });

  /** Freeze round 0 of a climb root holding `example` with `text`, and render the set into `<root>/<render>`. */
  async function freezeAndRender(text: string, renders: string[]): Promise<string> {
    const climbRoot = climbRootWith({ example: text });
    expect((await quiet(runFreeze(["--round", "0", "--climb-root", climbRoot, "--out", join(climbRoot, "frozen")])))._tag).toBe("Success");
    for (const name of renders) {
      const result = await quiet(runFrozenRender(["--from", join(climbRoot, "frozen"), "--out", join(climbRoot, name), "--canvas-root", CANVAS_REPO_ROOT]));
      expect(result._tag).toBe("Success");
    }
    return climbRoot;
  }

  test("two renders of one set carry the frozen board's sha256 and pair", async () => {
    const root = await freezeAndRender(original, ["render-a", "render-b"]);
    try {
      for (const name of ["render-a", "render-b"]) {
        expect(JSON.parse(readFileSync(join(root, name, "example--1", "input.json"), "utf8"))).toEqual({ inputSha256: sha256(original) });
      }
      const result = await quiet(runPairs(["--before", join(root, "render-a"), "--after", join(root, "render-b"), "--out", join(root, "pairs")]));
      expect(result._tag).toBe("Success");
      expect(Object.keys(JSON.parse(readFileSync(join(root, "pairs", "key.json"), "utf8")))).toEqual(["example--1"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("pairs refuses example--1 rendered from two sets that hold different boards, and names both fingerprints", async () => {
    const before = await freezeAndRender(original, ["render"]);
    const after = await freezeAndRender(unrelated, ["render"]);
    try {
      const out = join(before, "pairs");
      const result = await quiet(runPairs(["--before", join(before, "render"), "--after", join(after, "render"), "--out", out]));
      expect(result._tag === "Failure" && result.failure._tag).toBe("InvalidInput");
      expect(result._tag === "Failure" && result.failure.message).toContain(`example--1 (before ${sha256(original)}, after ${sha256(unrelated)})`);
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(before, { recursive: true, force: true });
      rmSync(after, { recursive: true, force: true });
    }
  });

  test("refuses a frozen board changed after the freeze, and writes no --out", async () => {
    const root = climbRootWith({ example: original });
    try {
      await quiet(runFreeze(["--round", "0", "--climb-root", root, "--out", join(root, "frozen")]));
      writeFileSync(join(root, "frozen", "example--1", "board.canvas.json"), unrelated);
      const result = await quiet(runFrozenRender(["--from", join(root, "frozen"), "--out", join(root, "render"), "--canvas-root", CANVAS_REPO_ROOT]));
      expect(result._tag === "Failure" && result.failure._tag).toBe("InvalidInput");
      expect(result._tag === "Failure" && result.failure.message).toContain(`example--1 (manifest ${sha256(original)}, file ${sha256(unrelated)})`);
      expect(existsSync(join(root, "render"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/** Run `climb frozen tighten` with this checkout as both engines; the printed lines and the command result. */
async function tighten(set: string) {
  const lines: string[] = [];
  const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => { lines.push(args.join(" ")); });
  try {
    const argv = ["--from", join(set, "set"), "--out", join(set, "out"), "--old-root", CANVAS_REPO_ROOT, "--new-root", CANVAS_REPO_ROOT];
    const result = await Effect.runPromise(runFrozenTighten(argv).pipe(Effect.result));
    return { result, output: lines.join("\n"), report: JSON.parse(readFileSync(join(set, "out", "tighten.json"), "utf8")) };
  } finally {
    spy.mockRestore();
  }
}

describe("climb frozen tighten", () => {
  test("marks a board the tool refused as REFUSED with its reason, and compares only the applied board", async () => {
    const set = frozenSet({ looped: true, unwired: false });
    try {
      const { result, output, report } = await tighten(set);
      expect(result._tag).toBe("Success");
      expect(output).toContain("unwired: REFUSED\n  old · REFUSED: ERROR · tighten_wires — the board has no wires to tighten");
      expect(output).toContain("1 of 2 boards REFUSED (1 on both sides)");
      expect(report.boards.map((entry: { board: string; old: { status: string }; new: { status: string } }) => [entry.board, entry.old.status, entry.new.status]))
        .toEqual([["looped", "applied", "applied"], ["unwired", "refused", "refused"]]);
      expect(JSON.parse(readFileSync(join(set, "out", "unwired", "new", "tighten.json"), "utf8")).status).toBe("refused");
      // A refused side gets no judge view, so climb pairs cannot compare it.
      expect(existsSync(join(set, "out", "unwired", "new", "view"))).toBe(false);
      expect(existsSync(join(set, "out", "looped", "new", "view", "overview.png"))).toBe(true);
      // Both sides carry the board before either side tightened it, so the old and new views pair.
      const frozenSha = sha256(readFileSync(join(set, "set", "looped", "three.canvas.json")));
      for (const side of ["old", "new"]) {
        expect(JSON.parse(readFileSync(join(set, "out", "looped", side, "input.json"), "utf8"))).toEqual({ inputSha256: frozenSha });
      }
      const pairs = await quiet(runPairs(["--before", join(set, "out"), "--after", join(set, "out"), "--before-sub", "old", "--after-sub", "new", "--out", join(set, "pairs")]));
      expect(pairs._tag).toBe("Success");
    } finally {
      rmSync(set, { recursive: true, force: true });
    }
  });

  test("fails when the tool refused every board on both sides", async () => {
    const set = frozenSet({ unwired: false });
    try {
      const { result, report } = await tighten(set);
      expect(result._tag === "Failure" && result.failure._tag).toBe("CommandFailed");
      expect(report).toMatchObject({ refused: 1, refusedBoth: 1 });
    } finally {
      rmSync(set, { recursive: true, force: true });
    }
  });
});
