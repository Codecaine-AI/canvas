/**
 * `climb frozen <freeze | render | tighten>`: test an engine change on the
 * same boards every time, with no drawer in the loop.
 *
 * - `freeze` copies each drawn board of a round into a frozen set:
 *   `<out>/<brief>--<draw>/` with the board file, its `draw.json`, and a
 *   `manifest.json` (brief, draw, source round, source commit).
 * - `render` re-renders each board through the engine of `--canvas-root`.
 *   The board file is never changed: the engine routes the wires again and
 *   draws the board. It writes `board.png`, the judge view and a
 *   `metrics.json` with the lint counts and the layout numbers.
 * - `tighten` runs `tighten_wires` on a copy of each board with the old
 *   engine and with the new engine, writes both result boards, renders and
 *   numbers, and prints the number deltas per board.
 *
 * `--from` takes a round folder, a frozen set, or one board folder. The canvas
 * modules load by path at run time, so `--canvas-root`, `--old-root` and
 * `--new-root` can be any canvas checkout with its dependencies installed
 * (a `node_modules` that resolves `effect` and `@codecaine-ai/text-measure`).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { basename, resolve } from "node:path";
import { Console, Data, Effect } from "effect";

import { JUDGE_PNG_MAX_EDGE } from "../../../../canvas/src/render/judge-size.ts";
import { CommandFailed, InvalidInput, MissingPath, copyTree, makeDir, messageOf, parseJsonRaw, readText, removeTree, writeBytes, writeText } from "../lib/files.ts";
import type { DrawRecord } from "./draw.ts";
import { CANVAS_REPO_ROOT, DEFAULT_CLIMB_ROOT, parseDrawDir, parseFlags, roundDir, roundNumber } from "./paths.ts";
import { CanvasLoadFailed, countBy, loadCanvas, renderBoardPng, type CanvasFile, type CanvasModules } from "./render.ts";
import { writeJudgeView } from "./view.ts";

/** The canvas style file a board folder can hold beside the board (toolkit `loadCanvasStyle`). */
const CANVAS_STYLE_FILE = "canvas-style.json";

/** One frozen set folder's record of where its board came from. */
export interface FreezeManifest {
  brief: string;
  draw: number;
  /** The board file in this folder. */
  board: string;
  sourceRound: number;
  /** The round folder the board was copied from. */
  sourceDir: string;
  /** `git rev-parse HEAD` of the runner's canvas checkout at freeze time. */
  sourceCommit: string;
  frozenAt: string;
}

/** A board that `--from` names: its folder, its board file, and its brief and draw. */
export interface BoardEntry {
  /** The folder name, which names the board in every output: `<brief>` or `<brief>--<draw>`. */
  id: string;
  brief: string;
  draw: number;
  dir: string;
  boardPath: string;
}

/** The folder name of a board in a frozen set. It always carries the draw, also for draw 1. */
export const frozenDirName = (brief: string, draw: number): string => `${brief}--${draw}`;

/** The board a folder holds, from its `manifest.json` (frozen set) or `draw.json` (round), else undefined. */
const boardIn = Effect.fn("boardIn")(function* (dir: string) {
  const name = basename(dir);
  const manifestPath = resolve(dir, "manifest.json");
  if (existsSync(manifestPath)) {
    const manifest = (yield* parseJsonRaw(yield* readText(manifestPath))) as FreezeManifest;
    const entry: BoardEntry = { id: name, brief: manifest.brief, draw: manifest.draw, dir, boardPath: resolve(dir, manifest.board) };
    return entry;
  }
  const drawPath = resolve(dir, "draw.json");
  if (!existsSync(drawPath)) return undefined;
  const record = (yield* parseJsonRaw(yield* readText(drawPath))) as DrawRecord;
  if (!record.board) return undefined;
  const entry: BoardEntry = { id: name, brief: record.brief, draw: record.draw ?? parseDrawDir(name).draw, dir, boardPath: resolve(dir, record.board) };
  return entry;
});

/** Every board `--from` names: the folder itself when it holds one board, else each sub-folder that does. */
export const listBoards = Effect.fn("listBoards")(function* (from: string) {
  if (!existsSync(from)) return yield* new MissingPath({ message: `No folder: ${from}` });
  const own = yield* boardIn(from);
  if (own) return [own];
  const boards: BoardEntry[] = [];
  const names = readdirSync(from, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  for (const name of names) {
    const board = yield* boardIn(resolve(from, name));
    if (board) boards.push(board);
  }
  if (boards.length === 0) return yield* new MissingPath({ message: `No boards in ${from} (no sub-folder with a manifest.json or a draw.json that names a board)` });
  return boards;
});

/** Copy a board file, and the canvas style beside it when there is one, into `toDir`. Returns the copy's path. */
const copyBoard = Effect.fn("copyBoard")(function* (board: BoardEntry, toDir: string) {
  yield* makeDir(toDir);
  const target = resolve(toDir, basename(board.boardPath));
  yield* copyTree(board.boardPath, target);
  const style = resolve(board.dir, CANVAS_STYLE_FILE);
  if (existsSync(style)) yield* copyTree(style, resolve(toDir, CANVAS_STYLE_FILE));
  return target;
});

const gitHead = (root: string) =>
  Effect.try({
    try: () => execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    catch: (cause) => new InvalidInput({ message: `git rev-parse HEAD failed in ${root}: ${messageOf(cause)}` }),
  });

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

/** The toolkit call and layout numbers, beside the modules `climb render` loads. */
interface Engine {
  root: string;
  canvas: CanvasModules;
  callToolkitTool(file: CanvasFile, name: string, args: Record<string, unknown>): Promise<{ isError?: boolean; text: string }>;
  layoutNumbers(document: unknown, canvasStyle?: unknown): Record<string, unknown>;
}

const loadEngine = (root: string): Effect.Effect<Engine, CanvasLoadFailed | InvalidInput> =>
  Effect.gen(function* () {
    if (!existsSync(resolve(root, "packages/canvas/src/toolkit/index.ts"))) {
      return yield* new InvalidInput({ message: `${root} is not a canvas checkout (no packages/canvas/src/toolkit/index.ts)` });
    }
    const canvas = yield* loadCanvas(root);
    const extra = yield* Effect.tryPromise({
      try: async () => ({
        toolkit: (await import(resolve(root, "packages/canvas/src/toolkit/index.ts"))) as Pick<Engine, "callToolkitTool">,
        layout: (await import(resolve(root, "packages/canvas/src/board/layout-numbers.ts"))) as Pick<Engine, "layoutNumbers">,
      }),
      catch: (cause) => new CanvasLoadFailed({ cause }),
    });
    const engine: Engine = {
      root,
      canvas,
      callToolkitTool: extra.toolkit.callToolkitTool,
      layoutNumbers: extra.layout.layoutNumbers,
    };
    return engine;
  });

/** A board that did not render: canvas_check refused it, or the render threw. */
class BoardRenderFailed extends Data.TaggedError("BoardRenderFailed")<{ readonly message: string }> {}

/**
 * Render one board file through `engine` into `outDir`: `board.png`, the judge
 * view and `metrics.json`. The board file is only read.
 */
const renderBoard = Effect.fn("renderBoard")(function* (engine: Engine, boardPath: string, outDir: string, label: string) {
  const { canvas } = engine;
  const opened = yield* Effect.try({
    try: () => canvas.toolkit.openCanvasFile(boardPath),
    catch: (cause) => new BoardRenderFailed({ message: messageOf(cause) }),
  });
  const check = canvas.toolkit.checkCanvasFile(opened, label);
  if (check.isError) return yield* new BoardRenderFailed({ message: check.text });
  const board = yield* Effect.try({
    try: () => renderBoardPng(canvas, opened, undefined),
    catch: (cause) => new BoardRenderFailed({ message: messageOf(cause) }),
  });
  yield* makeDir(outDir);
  yield* writeBytes(resolve(outDir, "board.png"), board.png);
  yield* writeJudgeView({ canvas, document: opened.persisted, canvasStyle: opened.session.canvasStyle, overview: board.png, dir: outDir, label });

  const diagnostics = canvas.lints.sessionDiagnostics(opened.session, canvas.lints.FINISHING_RULES);
  const bySeverity = (severity: string) => countBy(diagnostics.filter((d) => d.severity === severity), (d) => d.rule);
  const layout = yield* Effect.try({
    try: () => engine.layoutNumbers(opened.persisted, opened.session.canvasStyle),
    catch: (cause) => new BoardRenderFailed({ message: `layoutNumbers: ${messageOf(cause)}` }),
  });
  const metrics = {
    board: label,
    canvasRoot: engine.root,
    summary: check.text.split("\n")[0],
    png: board.size,
    extent: board.board,
    lints: {
      errors: diagnostics.filter((d) => d.severity === "error").length,
      warnings: diagnostics.filter((d) => d.severity === "warning").length,
      notes: diagnostics.filter((d) => d.severity === "note").length,
      errorsByRule: bySeverity("error"),
      warningsByRule: bySeverity("warning"),
      notesByRule: bySeverity("note"),
    },
    layout: { ...layout },
  };
  yield* writeText(resolve(outDir, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
  return metrics;
});

type BoardMetrics = Effect.Success<ReturnType<typeof renderBoard>>;

/** The numbers a delta table compares: the lint counts and every number in the layout block. */
export function comparableNumbers(metrics: { lints: { errors: number; warnings: number; notes: number }; layout: Record<string, unknown> }): Record<string, number> {
  const numbers: Record<string, number> = {
    lintErrors: metrics.lints.errors,
    lintWarnings: metrics.lints.warnings,
    lintNotes: metrics.lints.notes,
  };
  for (const [key, value] of Object.entries(metrics.layout)) {
    if (typeof value === "number") numbers[key] = value;
    else if (Array.isArray(value)) numbers[`${key}.count`] = value.length;
  }
  return numbers;
}

/** One table row per number either side has: old, new, and new minus old. A number one side lacks prints as "-". */
export function deltaRows(old: Record<string, number>, next: Record<string, number>): string[][] {
  const keys = [...new Set([...Object.keys(old), ...Object.keys(next)])];
  const shown = (value: number | undefined) => value === undefined ? "-" : String(Math.round(value * 10) / 10);
  return keys.map((key) => {
    const a = old[key];
    const b = next[key];
    const delta = a === undefined || b === undefined ? "-" : `${b - a > 0 ? "+" : ""}${shown(b - a)}`;
    return [key, shown(a), shown(b), delta];
  });
}

function formatTable(rows: string[][]): string {
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
  return rows.map((row) => row.map((cell, column) => column === 0 ? cell.padEnd(widths[column]!) : cell.padStart(widths[column]!)).join("  ")).join("\n");
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const requiredPath = (flags: Map<string, string>, flag: string) => {
  const value = flags.get(flag);
  return value === undefined ? Effect.fail(new InvalidInput({ message: `${flag} is required` })) : Effect.succeed(resolve(value));
};

/** `climb frozen freeze --round <n> --out <dir>`. A folder already in the set is kept as it is. */
export const runFreeze = Effect.fn("runFreeze")(function* (argv: string[]) {
  const flags = yield* parseFlags(argv, ["--round", "--out", "--climb-root"]);
  const round = yield* roundNumber(flags.get("--round"));
  const out = yield* requiredPath(flags, "--out");
  const source = roundDir(resolve(flags.get("--climb-root") ?? DEFAULT_CLIMB_ROOT), round);
  const boards = yield* listBoards(source);
  const sourceCommit = yield* gitHead(CANVAS_REPO_ROOT);
  yield* makeDir(out);
  for (const board of boards) {
    const name = frozenDirName(board.brief, board.draw);
    const dir = resolve(out, name);
    if (existsSync(resolve(dir, "manifest.json"))) {
      yield* Console.log(`${name}: already frozen, kept`);
      continue;
    }
    yield* copyBoard(board, dir);
    const drawPath = resolve(board.dir, "draw.json");
    if (existsSync(drawPath)) yield* copyTree(drawPath, resolve(dir, "draw.json"));
    const manifest: FreezeManifest = {
      brief: board.brief,
      draw: board.draw,
      board: basename(board.boardPath),
      sourceRound: round,
      sourceDir: board.dir,
      sourceCommit,
      frozenAt: new Date().toISOString(),
    };
    yield* writeText(resolve(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    yield* Console.log(`${name}: frozen from round ${round} (${sourceCommit.slice(0, 8)})`);
  }
});

/** `climb frozen render --from <dir> --out <dir> [--canvas-root <checkout>]`. */
export const runFrozenRender = Effect.fn("runFrozenRender")(function* (argv: string[]) {
  const flags = yield* parseFlags(argv, ["--from", "--out", "--canvas-root"]);
  const boards = yield* listBoards(yield* requiredPath(flags, "--from"));
  const out = yield* requiredPath(flags, "--out");
  const engine = yield* loadEngine(resolve(flags.get("--canvas-root") ?? CANVAS_REPO_ROOT));
  let failures = 0;
  for (const board of boards) {
    const result = yield* renderBoard(engine, board.boardPath, resolve(out, board.id), board.id).pipe(Effect.result);
    if (result._tag === "Failure") {
      yield* Console.log(`${board.id}: render failed\n${result.failure.message}`);
      failures += 1;
      continue;
    }
    const metrics = result.success;
    yield* Console.log(
      `${board.id}: board.png ${metrics.png.width}×${metrics.png.height}`
      + ` · long edge ${metrics.extent.longEdge}px${metrics.extent.overJudgeCap ? ` (over ${JUDGE_PNG_MAX_EDGE})` : ""}`
      + ` · ${metrics.lints.errors} errors · ${metrics.lints.warnings} warnings`
      + ` · wire ${String(metrics.layout.wireLength ?? "-")}px · ${String(metrics.layout.crossings ?? "-")} crossings`,
    );
  }
  if (failures > 0) return yield* new CommandFailed({ reason: `${failures} boards did not render` });
});

/** `climb frozen tighten --from <dir> --out <dir> --old-root <checkout> [--new-root <checkout>]`. */
export const runFrozenTighten = Effect.fn("runFrozenTighten")(function* (argv: string[]) {
  const flags = yield* parseFlags(argv, ["--from", "--out", "--old-root", "--new-root"]);
  const boards = yield* listBoards(yield* requiredPath(flags, "--from"));
  const out = yield* requiredPath(flags, "--out");
  const oldRoot = yield* requiredPath(flags, "--old-root");
  const newRoot = resolve(flags.get("--new-root") ?? CANVAS_REPO_ROOT);
  const oldEngine = yield* loadEngine(oldRoot);
  const newEngine = newRoot === oldRoot ? oldEngine : yield* loadEngine(newRoot);

  /** Tighten a copy of the board with one engine, then render the result. */
  const side = Effect.fn("tightenSide")(function* (engine: Engine, board: BoardEntry, name: "old" | "new") {
    const dir = resolve(out, board.id, name);
    yield* removeTree(dir);
    const copy = yield* copyBoard(board, dir);
    const tightened = yield* Effect.tryPromise({
      try: () => engine.callToolkitTool(engine.canvas.toolkit.openCanvasFile(copy), "tighten_wires", {}),
      catch: (cause) => new BoardRenderFailed({ message: `tighten_wires: ${messageOf(cause)}` }),
    });
    yield* writeText(resolve(dir, "tighten.json"), `${JSON.stringify({ root: engine.root, isError: tightened.isError ?? false, text: tightened.text }, null, 2)}\n`);
    const metrics: BoardMetrics = yield* renderBoard(engine, copy, dir, `${board.id} (${name})`);
    return { metrics, summary: tightened.text.split("\n")[0] ?? "" };
  });

  let failures = 0;
  for (const board of boards) {
    const result = yield* Effect.all([side(oldEngine, board, "old"), side(newEngine, board, "new")]).pipe(Effect.result);
    if (result._tag === "Failure") {
      yield* Console.log(`${board.id}: failed\n${result.failure.message}`);
      failures += 1;
      continue;
    }
    const [old, next] = result.success;
    const rows = deltaRows(comparableNumbers(old.metrics), comparableNumbers(next.metrics));
    yield* Console.log([
      `${board.id}`,
      `  old · ${old.summary}`,
      `  new · ${next.summary}`,
      formatTable([["number", "old", "new", "delta"], ...rows]).replace(/^/gm, "  "),
      "",
    ].join("\n"));
  }
  if (failures > 0) return yield* new CommandFailed({ reason: `${failures} boards failed` });
});

export const FROZEN_USAGE = [
  "climb frozen freeze --round <n> --out <dir> [--climb-root <dir>]",
  "climb frozen render --from <round, set or board dir> --out <dir> [--canvas-root <checkout>]",
  "climb frozen tighten --from <round, set or board dir> --out <dir> --old-root <checkout> [--new-root <checkout>]",
].join(" | ");

export const runFrozen = Effect.fn("runFrozen")(function* (argv: string[]) {
  const [command, ...rest] = argv;
  if (command === "freeze") return yield* runFreeze(rest);
  if (command === "render") return yield* runFrozenRender(rest);
  if (command === "tighten") return yield* runFrozenTighten(rest);
  return yield* new InvalidInput({ message: `Usage: ${FROZEN_USAGE}` });
});
