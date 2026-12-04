/**
 * `climb draw`: the fixed drawer. One headless Claude Code process per brief
 * (Opus 5.5, high effort, the canvas MCP and nothing else) draws the brief
 * on a new board in `round-<n>/<brief>/`. `--draws <n>` draws each brief n
 * times: draw 1 goes to `<brief>/`, draw k > 1 to `<brief>--<k>/`
 * (drawDirName). Up to `--parallel` drawers (default and max 16) run at once.
 *
 * The drawer must be the same in every round, so it runs in bare mode: no
 * CLAUDE.md discovery, hooks, plugins or skills, and no built-in tools. Auth
 * comes from the user settings file passed with `--settings` (its
 * `apiKeyHelper`), the only setting bare mode reads from it that matters here.
 */
import { existsSync, renameSync, rmdirSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { Console, Data, Effect, FileSystem, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { InvalidInput, makeDir, parseJsonRaw, readText, removeTree, writeText } from "../lib/files.ts";
import {
  CANVAS_REPO_ROOT,
  DEFAULT_CLIMB_ROOT,
  briefFamily,
  briefPath,
  drawDirName,
  parseFlags,
  readSets,
  roundDir,
  roundNumber,
} from "./paths.ts";

export const DRAWER_MODEL = "claude-opus-5-5";
export const DRAWER_EFFORT = "high";
const MCP_SERVER = "canvas";
/** The most drawers that run at once, and the default for `--parallel`. */
export const MAX_PARALLEL = 16;
const DEFAULT_TIMEOUT_MINUTES = 45;

/** The session variables of the Claude Code that launched the climb, which must not leak into a drawer. */
const PARENT_SESSION_VARIABLES = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_AGENT_SDK_VERSION",
  "CLAUDE_EFFORT",
  "CLAUDE_PID",
];

export interface DrawRecord {
  brief: string;
  round: number;
  /** Which draw of the brief this is: 1, or n for the `<brief>--<n>` folder (`--draws`). Absent in older records means 1. */
  draw?: number;
  model: string;
  effort: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  durationMs: number;
  startedAt: string;
  /** The board file relative to the brief folder, or null when the drawer made none. */
  board: string | null;
}

export function drawerPrompt(brief: string, briefText: string, family?: string): string {
  const create = family === undefined
    ? `canvas_create, canvas id "${brief}"`
    : `canvas_create, canvas id "${brief}" and family "${family}"`;
  return [
    "Draw the diagram this brief asks for as a new Codecaine Canvas board.",
    `Create the board with ${create}. Every edit saves to the board file by itself.`,
    "Stop when the board is finished.",
    "",
    "<brief>",
    briefText.trim(),
    "</brief>",
  ].join("\n");
}

/** The drawer's environment on top of this process's: the parent session variables removed. */
function drawerEnv(dir: string): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = Object.fromEntries(PARENT_SESSION_VARIABLES.map((name) => [name, undefined]));
  // The drawer's canvas calls go to a log in its own folder, not the shared action log.
  env.CODECAINE_ACTION_LOG = resolve(dir, "action-log.sqlite");
  return env;
}

/** The signal a process died of, from the spawner's failure text, else null. */
const signalOf = (error: unknown): string | null => /signal: '([A-Z0-9]+)'/.exec(String(error))?.[1] ?? null;

export function drawerArgs(dir: string, prompt: string, settingsPath: string): string[] {
  const mcpConfig = {
    mcpServers: {
      [MCP_SERVER]: {
        command: process.execPath,
        args: [resolve(CANVAS_REPO_ROOT, "packages/canvas-mcp/src/cli.ts"), "mcp", "--workspace", dir],
        env: { CODECAINE_ACTION_LOG: resolve(dir, "action-log.sqlite") },
      },
    },
  };
  return [
    "-p", prompt,
    "--model", DRAWER_MODEL,
    "--effort", DRAWER_EFFORT,
    "--bare",
    "--settings", settingsPath,
    "--mcp-config", JSON.stringify(mcpConfig),
    "--strict-mcp-config",
    "--tools", "",
    "--allowedTools", `mcp__${MCP_SERVER}`,
    "--disable-slash-commands",
    "--no-session-persistence",
    "--output-format", "stream-json",
    "--verbose",
  ];
}

/** Draw one brief in its own folder, unless a finished board is already there. */
const drawOne = Effect.fn("drawOne")(function* (options: {
  brief: string;
  round: number;
  draw: number;
  climbRoot: string;
  settingsPath: string;
  timeoutMs: number;
}) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const { brief, round, draw } = options;
  const name = drawDirName(brief, draw);
  const dir = resolve(roundDir(options.climbRoot, round), name);
  // A rerun of a round redraws only the briefs that have no finished board.
  const recordPath = resolve(dir, "draw.json");
  if (existsSync(recordPath)) {
    const previous = (yield* parseJsonRaw(yield* readText(recordPath))) as DrawRecord;
    if (previous.exitCode === 0 && previous.board) {
      yield* Console.log(`${name}: already drawn in round ${round}, skipped`);
      return previous;
    }
  }
  yield* removeTree(dir);
  const canvasesDir = resolve(dir, "canvases");
  yield* makeDir(canvasesDir);

  const prompt = drawerPrompt(brief, yield* readText(yield* briefPath(brief)), yield* briefFamily(brief));
  const startedAt = new Date();
  let timedOut = false;
  const [exitCode, signal] = yield* Effect.scoped(Effect.gen(function* () {
    const child = yield* spawner.spawn(ChildProcess.make("claude", drawerArgs(dir, prompt, options.settingsPath), {
      cwd: dir,
      env: drawerEnv(dir),
      extendEnv: true,
      stdin: "ignore",
    }));
    yield* Effect.forkScoped(Effect.sleep(options.timeoutMs).pipe(
      Effect.andThen(Effect.sync(() => { timedOut = true; })),
      Effect.andThen(child.kill({ killSignal: "SIGTERM" })),
      Effect.ignore,
    ));
    const [, , code] = yield* Effect.all([
      Stream.run(child.stdout, fs.sink(resolve(dir, "transcript.jsonl"))),
      Stream.run(child.stderr, fs.sink(resolve(dir, "stderr.log"))),
      child.exitCode.pipe(Effect.result),
    ], { concurrency: "unbounded" });
    // A drawer killed by a signal has no exit code: the record keeps the signal instead.
    return code._tag === "Success"
      ? [Number(code.success), null] as const
      : [null, signalOf(code.failure)] as const;
  }));

  // The board moves up beside its transcript; the empty canvases folder goes.
  const created = resolve(canvasesDir, `${brief}.canvas.json`);
  const board = `${brief}.canvas.json`;
  const hasBoard = existsSync(created);
  if (hasBoard) renameSync(created, resolve(dir, board));
  yield* Effect.sync(() => rmdirSync(canvasesDir)).pipe(Effect.ignore); // keep a folder the drawer put other files in

  const record: DrawRecord = {
    brief,
    round,
    draw,
    model: DRAWER_MODEL,
    effort: DRAWER_EFFORT,
    exitCode,
    signal,
    timedOut,
    durationMs: Date.now() - startedAt.getTime(),
    startedAt: startedAt.toISOString(),
    board: hasBoard ? board : null,
  };
  yield* writeText(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  const seconds = Math.round(record.durationMs / 1000);
  yield* Console.log(`${name}: exit ${exitCode ?? signal}${timedOut ? " (timed out)" : ""} · ${seconds} s · board ${hasBoard ? "saved" : "missing"}`);
  return record;
});

/** The drawers that did not finish a board. The climb CLI exits 1 after it prints them. */
export class DrawersFailed extends Data.TaggedError("DrawersFailed")<{ readonly failed: readonly string[]; readonly total: number }> {
  override get message(): string {
    return `${this.failed.length} of ${this.total} drawers failed: ${this.failed.join(", ")}`;
  }
}

/** `--parallel`: how many drawers run at once, 1 to MAX_PARALLEL. No value means MAX_PARALLEL. */
export function parallelLimit(value: string | undefined): Effect.Effect<number, InvalidInput> {
  if (value === undefined) return Effect.succeed(MAX_PARALLEL);
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PARALLEL) {
    return Effect.fail(new InvalidInput({ message: `--parallel must be a whole number from 1 to ${MAX_PARALLEL}` }));
  }
  return Effect.succeed(limit);
}

export const runDraw = Effect.fn("runDraw")(function* (argv: string[]) {
  const flags = yield* parseFlags(argv, ["--round", "--set", "--briefs", "--climb-root", "--settings", "--timeout-min", "--parallel", "--draws"]);
  const parallel = yield* parallelLimit(flags.get("--parallel"));
  const draws = Number(flags.get("--draws") ?? 1);
  if (!Number.isInteger(draws) || draws < 1) return yield* new InvalidInput({ message: "--draws must be a whole number of draws per brief (1, 2, ...)" });
  const round = yield* roundNumber(flags.get("--round"));
  const sets = yield* readSets();
  const setName = flags.get("--set") ?? (flags.has("--briefs") ? undefined : "climb");
  let briefs: string[];
  if (setName === "climb" || setName === "heldOut") briefs = sets[setName];
  else if (setName === "all") briefs = [...sets.climb, ...sets.heldOut];
  else if (setName === undefined) briefs = [];
  else return yield* new InvalidInput({ message: `--set must be climb, heldOut or all, not ${setName}` });
  const briefsFlag = flags.get("--briefs");
  if (briefsFlag !== undefined) {
    const picked = briefsFlag.split(",").map((id) => id.trim()).filter(Boolean);
    briefs = setName === undefined ? picked : briefs.filter((id) => picked.includes(id));
  }
  if (briefs.length === 0) return yield* new InvalidInput({ message: "No briefs to draw" });
  for (const brief of briefs) yield* briefPath(brief);

  const timeoutMinutes = Number(flags.get("--timeout-min") ?? DEFAULT_TIMEOUT_MINUTES);
  if (!(timeoutMinutes > 0)) return yield* new InvalidInput({ message: "--timeout-min must be a positive number" });
  const settingsPath = flags.get("--settings") ?? resolve(homedir(), ".claude", "settings.json");
  if (!existsSync(settingsPath)) {
    return yield* new InvalidInput({ message: `No Claude Code settings file at ${settingsPath} (pass --settings)` });
  }
  const climbRoot = resolve(flags.get("--climb-root") ?? DEFAULT_CLIMB_ROOT);

  // Draw 1 of every brief first, so a cut-short round still has one board per brief.
  const jobs = Array.from({ length: draws }, (_, index) => briefs.map((brief) => ({ brief, draw: index + 1 }))).flat();
  const records = yield* Effect.forEach(
    jobs,
    ({ brief, draw }) => drawOne({ brief, round, draw, climbRoot, settingsPath, timeoutMs: timeoutMinutes * 60_000 }),
    { concurrency: parallel },
  );
  const failed = records.filter((record) => record.exitCode !== 0 || !record.board);
  if (failed.length > 0) {
    return yield* new DrawersFailed({ failed: failed.map((record) => drawDirName(record.brief, record.draw ?? 1)), total: records.length });
  }
});
