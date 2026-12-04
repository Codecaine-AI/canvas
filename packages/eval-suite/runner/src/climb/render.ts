/**
 * `climb render`: for each drawn board in a round, `board.png` (the whole
 * board, framed as `canvas_check` frames it) and `metrics.json` (lint
 * findings by rule id, layout numbers from this checkout, tool calls,
 * tokens, PNG size, and the board's long edge with an `overJudgeCap` flag
 * past JUDGE_PNG_MAX_EDGE), plus the judge view in `view/` (view.ts: the
 * overview and real-size section crops).
 *
 * Judges score `board.png` at 1:1 world scale, capped so its long edge is at
 * most 2576 px, the largest image Opus reads without scaling it down
 * (`judgePngSize`, packages/canvas/src/render/judge-size.ts). `canvas_check`
 * renders at the same size. `--view-width <px>` renders at a fixed width
 * instead.
 *
 * The PNG always comes from this checkout, because the board look is what the
 * climb changes. The lints come from `--lint-root`, a canvas checkout whose
 * rules judge the board: the guard runs them with the round 0 rules, so a
 * weaker lint cannot hide a fault. The canvas modules load by path at run
 * time, so this runner's type check never compiles the canvas package.
 */
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { Console, Data, Effect } from "effect";

import { JUDGE_PNG_MAX_EDGE, renderAtJudgeSize, type PngSize } from "../../../../canvas/src/render/judge-size.ts";
import { CommandFailed, InvalidInput, MissingPath, messageOf, parseJsonRaw, readText, writeBytes, writeText } from "../lib/files.ts";
import type { DrawRecord } from "./draw.ts";
import { CANVAS_REPO_ROOT, DEFAULT_CLIMB_ROOT, parseDrawDir, parseFlags, roundDir, roundNumber } from "./paths.ts";
import { sha256File, writeJudgeView } from "./view.ts";

/** The slice of `@codecaine-ai/canvas` this command calls. */
export interface CanvasFile { session: { canvasStyle: unknown }; persisted: unknown }
interface Toolkit {
  openCanvasFile(path: string): CanvasFile;
  checkCanvasFile(file: CanvasFile, label: string): { isError?: boolean; text: string; pngs?: Buffer[] };
}
interface Lints {
  FINISHING_RULES: readonly unknown[];
  sessionDiagnostics(session: unknown, rules: readonly unknown[]): Array<{ rule: string; severity: string }>;
}
interface Headless { useHarfBuzz(): Promise<void> }
interface WorldRect { x: number; y: number; width: number; height: number }
interface Render {
  renderBoardView(board: unknown, opts: { width: number; canvasStyle?: unknown }): { svg: string; camera: WorldRect };
  renderSectionView(board: unknown, sectionId: string, opts: { width: number; canvasStyle?: unknown }): { svg: string; camera: WorldRect };
}
interface Rasterize { rasterizeSvgToPng(svg: string): { png: Buffer; width: number; height: number } }
interface Views { BOARD_VIEW_WIDTH: number }

export interface CanvasModules { toolkit: Toolkit; lints: Lints; render: Render; rasterize: Rasterize; views: Views }
interface Layout { layoutNumbers(board: unknown, canvasStyle?: unknown): LayoutNumbersSlice }

/** The slice of canvas `LayoutNumbers` (board/layout-numbers.ts) that metrics.json keeps. */
export interface LayoutNumbersSlice {
  wireLength: number;
  crossings: number;
  crossingsNearSharedNodes: number;
  sectionTraversals: number;
  bends: number;
  collinearOverlap: number;
  crowdedEnds: number;
  crowdedPins: number;
  offGridEnds: number;
  jogs: number;
  reversals: number;
  topCrossingPairs: { a: string; b: string; crossings: number }[];
  topTraversals: { wire: string; section: string; run: number }[];
  topBendWires: { wire: string; bends: number }[];
  topOverlapPairs: { a: string; b: string; overlap: number }[];
  topOffGridEnds: { wire: string; end: "from" | "to"; lane: number }[];
  topJogWires: { wire: string; jogs: number }[];
}

/**
 * The `layout` key of metrics.json: the board's layout numbers, px lengths
 * rounded to whole px (lanes stay exact: how far off the grid is the point).
 */
export function layoutMetrics(numbers: LayoutNumbersSlice): LayoutNumbersSlice {
  return {
    wireLength: Math.round(numbers.wireLength),
    crossings: numbers.crossings,
    crossingsNearSharedNodes: numbers.crossingsNearSharedNodes,
    sectionTraversals: numbers.sectionTraversals,
    bends: numbers.bends,
    collinearOverlap: Math.round(numbers.collinearOverlap),
    crowdedEnds: numbers.crowdedEnds,
    crowdedPins: numbers.crowdedPins,
    offGridEnds: numbers.offGridEnds,
    jogs: numbers.jogs,
    reversals: numbers.reversals,
    topCrossingPairs: numbers.topCrossingPairs.map(({ a, b, crossings }) => ({ a, b, crossings })),
    topTraversals: numbers.topTraversals.map(({ wire, section, run }) => ({ wire, section, run: Math.round(run) })),
    topBendWires: numbers.topBendWires.map(({ wire, bends }) => ({ wire, bends })),
    topOverlapPairs: numbers.topOverlapPairs.map(({ a, b, overlap }) => ({ a, b, overlap: Math.round(overlap) })),
    topOffGridEnds: numbers.topOffGridEnds.map(({ wire, end, lane }) => ({ wire, end, lane })),
    topJogWires: numbers.topJogWires.map(({ wire, jogs }) => ({ wire, jogs })),
  };
}

/** A canvas module did not load, or text-measure did not start. */
export class CanvasLoadFailed extends Data.TaggedError("CanvasLoadFailed")<{ readonly cause: unknown }> {
  override get message(): string {
    return messageOf(this.cause);
  }
}

/** A canvas checkout's modules, loaded by path at run time. */
export const loadCanvas = (root: string): Effect.Effect<CanvasModules, CanvasLoadFailed> =>
  Effect.tryPromise({
    try: async () => {
      const packages = resolve(root, "packages");
      const headless = (await import(resolve(packages, "text-measure/src/headless.ts"))) as Headless;
      // Lints and renders measure text; measure it exactly, as the canvas MCP does.
      await headless.useHarfBuzz();
      return {
        toolkit: (await import(resolve(packages, "canvas/src/toolkit/index.ts"))) as Toolkit,
        lints: (await import(resolve(packages, "canvas/src/lints.ts"))) as Lints,
        render: (await import(resolve(packages, "canvas/src/render/index.ts"))) as Render,
        rasterize: (await import(resolve(packages, "canvas/src/render/rasterize.ts"))) as Rasterize,
        views: (await import(resolve(packages, "canvas/src/session/perception/views.ts"))) as Views,
      };
    },
    catch: (cause) => new CanvasLoadFailed({ cause }),
  });

/** A canvas checkout's layout numbers module, loaded by path at run time. */
const loadLayout = (root: string): Effect.Effect<Layout, CanvasLoadFailed> =>
  Effect.tryPromise({
    try: async () => (await import(resolve(root, "packages/canvas/src/board/layout-numbers.ts"))) as Layout,
    catch: (cause) => new CanvasLoadFailed({ cause }),
  });

/**
 * The whole board as saved, rendered at `viewWidth` px, or at the judged size
 * (renderAtJudgeSize, the same render `canvas_check` returns) when
 * `viewWidth` is undefined.
 */
export function renderBoardPng(
  canvas: CanvasModules,
  file: CanvasFile,
  viewWidth: number | undefined,
): { png: Buffer; size: PngSize; board: BoardExtent } {
  const view = (width: number) =>
    canvas.render.renderBoardView(file.persisted, { width, canvasStyle: file.session.canvasStyle });
  const rendered = viewWidth === undefined ? renderAtJudgeSize(view, canvas.views.BOARD_VIEW_WIDTH).rendered : view(viewWidth);
  const png = canvas.rasterize.rasterizeSvgToPng(rendered.svg);
  return {
    png: png.png,
    size: { width: png.width, height: png.height, scale: png.width / rendered.camera.width },
    board: boardExtent(rendered.camera),
  };
}

/**
 * The board's whole extent in world px, padding included, as the judged
 * render frames it. Past JUDGE_PNG_MAX_EDGE on the long edge the judge PNG
 * scales down and every label prints smaller than drawn. Not a lint: the
 * drawer is never asked to fix it; the climb reads it here.
 */
export interface BoardExtent {
  longEdge: number;
  overJudgeCap: boolean;
}

export function boardExtent(camera: { width: number; height: number }): BoardExtent {
  const extent = Math.max(camera.width, camera.height);
  return { longEdge: Math.round(extent), overJudgeCap: extent > JUDGE_PNG_MAX_EDGE };
}

export interface TranscriptMetrics {
  toolCalls: { total: number; byTool: Record<string, number> };
  tokens: { input: number; output: number; uncachedInput: number; cacheRead: number; cacheCreation: number };
  costUsd: number | null;
  numTurns: number | null;
  resultSubtype: string | null;
}

/**
 * Tool calls and tokens from a Claude Code `stream-json` transcript. Tool
 * calls are the `tool_use` blocks of the assistant messages; tokens are the
 * final `result` event's usage, whose input splits into uncached, cache-read
 * and cache-write parts (`input` is their sum).
 */
export function transcriptMetrics(jsonl: string): TranscriptMetrics {
  const byTool: Record<string, number> = {};
  let total = 0;
  let result: Record<string, unknown> | undefined;
  for (const line of jsonl.split("\n")) {
    if (!line.trim()) continue;
    let event: Record<string, unknown>;
    try { event = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    if (event.type === "result") result = event;
    if (event.type !== "assistant") continue;
    const content = (event.message as { content?: unknown } | undefined)?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content as Array<{ type?: string; name?: string }>) {
      if (block.type !== "tool_use") continue;
      total += 1;
      const name = (block.name ?? "unknown").replace(/^mcp__canvas__/, "");
      byTool[name] = (byTool[name] ?? 0) + 1;
    }
  }
  const usage = (result?.usage ?? {}) as Record<string, unknown>;
  const count = (key: string): number => {
    const value = usage[key];
    return typeof value === "number" ? value : 0;
  };
  const uncachedInput = count("input_tokens");
  const cacheRead = count("cache_read_input_tokens");
  const cacheCreation = count("cache_creation_input_tokens");
  return {
    toolCalls: { total, byTool },
    tokens: { input: uncachedInput + cacheRead + cacheCreation, output: count("output_tokens"), uncachedInput, cacheRead, cacheCreation },
    costUsd: typeof result?.total_cost_usd === "number" ? result.total_cost_usd : null,
    numTurns: typeof result?.num_turns === "number" ? result.num_turns : null,
    resultSubtype: typeof result?.subtype === "string" ? result.subtype : null,
  };
}

export function countBy<T>(items: T[], key: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[key(item)] = (counts[key(item)] ?? 0) + 1;
  return counts;
}

/** A board that did not render: canvas_check refused it, or the render threw. */
class RenderFailed extends Data.TaggedError("RenderFailed")<{ readonly message: string }> {}

export const runRender = Effect.fn("runRender")(function* (argv: string[]) {
  const flags = yield* parseFlags(argv, ["--round", "--lint-root", "--climb-root", "--view-width"]);
  const viewWidthFlag = flags.get("--view-width");
  const viewWidth = viewWidthFlag === undefined ? undefined : Number(viewWidthFlag);
  if (viewWidth !== undefined && (!Number.isInteger(viewWidth) || viewWidth <= 0)) {
    return yield* new InvalidInput({ message: "--view-width must be a width in px (1600, ...)" });
  }
  const round = yield* roundNumber(flags.get("--round"));
  const dir = roundDir(resolve(flags.get("--climb-root") ?? DEFAULT_CLIMB_ROOT), round);
  if (!existsSync(dir)) return yield* new MissingPath({ message: `No round folder: ${dir}` });
  const lintRoot = resolve(flags.get("--lint-root") ?? CANVAS_REPO_ROOT);
  if (!existsSync(resolve(lintRoot, "packages/canvas/src/lints.ts"))) {
    return yield* new InvalidInput({ message: `--lint-root ${lintRoot} is not a canvas checkout (no packages/canvas/src/lints.ts)` });
  }

  const look = yield* loadCanvas(CANVAS_REPO_ROOT);
  const layout = yield* loadLayout(CANVAS_REPO_ROOT);
  const judge = lintRoot === CANVAS_REPO_ROOT ? look : yield* loadCanvas(lintRoot);
  const briefs = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(resolve(dir, entry.name, "draw.json")))
    .map((entry) => entry.name)
    .sort();
  if (briefs.length === 0) return yield* new MissingPath({ message: `No drawn briefs in ${dir}` });

  let failures = 0;
  for (const brief of briefs) {
    const briefDir = resolve(dir, brief);
    const draw = (yield* parseJsonRaw(yield* readText(resolve(briefDir, "draw.json")))) as DrawRecord;
    if (!draw.board) {
      yield* Console.log(`${brief}: no board, skipped`);
      failures += 1;
      continue;
    }
    const boardPath = resolve(briefDir, draw.board);
    const inputSha256 = yield* sha256File(boardPath);
    const file = look.toolkit.openCanvasFile(boardPath);
    const check = look.toolkit.checkCanvasFile(file, brief);
    const rendered = yield* Effect.try({
      try: () => check.isError ? null : renderBoardPng(look, file, viewWidth),
      catch: (cause) => new RenderFailed({ message: messageOf(cause) }),
    }).pipe(
      Effect.flatMap((board) => board === null ? Effect.fail(new RenderFailed({ message: check.text })) : Effect.succeed(board)),
      Effect.result,
    );
    if (rendered._tag === "Failure") {
      yield* Console.log(`${brief}: render failed\n${rendered.failure.message}`);
      failures += 1;
      continue;
    }
    const board = rendered.success;
    yield* writeBytes(resolve(briefDir, "board.png"), board.png);
    yield* writeJudgeView({
      canvas: look,
      document: file.persisted,
      canvasStyle: file.session.canvasStyle,
      overview: board.png,
      dir: briefDir,
      label: brief,
      inputSha256,
    });

    const diagnostics = judge.lints.sessionDiagnostics(judge.toolkit.openCanvasFile(boardPath).session, judge.lints.FINISHING_RULES);
    const bySeverity = (severity: string) => countBy(diagnostics.filter((d) => d.severity === severity), (d) => d.rule);
    const transcriptPath = resolve(briefDir, "transcript.jsonl");
    const transcript = transcriptMetrics(existsSync(transcriptPath) ? yield* readText(transcriptPath) : "");
    const { brief: briefId, draw: drawNumber } = parseDrawDir(brief);
    const metrics = {
      brief: briefId,
      draw: drawNumber,
      round,
      lintRoot,
      summary: check.text.split("\n")[0],
      png: board.size,
      board: board.board,
      lints: {
        errors: diagnostics.filter((d) => d.severity === "error").length,
        warnings: diagnostics.filter((d) => d.severity === "warning").length,
        notes: diagnostics.filter((d) => d.severity === "note").length,
        errorsByRule: bySeverity("error"),
        warningsByRule: bySeverity("warning"),
        notesByRule: bySeverity("note"),
      },
      layout: layoutMetrics(layout.layoutNumbers(file.persisted, file.session.canvasStyle)),
      ...transcript,
      durationMs: draw.durationMs,
      model: draw.model,
      effort: draw.effort,
    };
    yield* writeText(resolve(briefDir, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
    yield* Console.log(
      `${brief}: board.png ${board.size.width}×${board.size.height} at ${board.size.scale.toFixed(3)}`
      + ` · long edge ${board.board.longEdge}px${board.board.overJudgeCap ? ` (over ${JUDGE_PNG_MAX_EDGE})` : ""}`
      + ` · ${metrics.lints.errors} errors · ${metrics.lints.warnings} warnings`
      + ` · ${transcript.toolCalls.total} tool calls · ${transcript.tokens.input} in / ${transcript.tokens.output} out tokens`,
    );
  }
  if (failures > 0) return yield* new CommandFailed({ reason: `${failures} boards did not render` });
});
