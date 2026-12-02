#!/usr/bin/env bun
/**
 * `canvas` — command-line entry for the canvas MCP.
 *
 *   canvas mcp [--workspace <dir>] [--canvases <dir>] [--exclude <dir>]...   serve the canvas tools over stdio
 *   canvas instructions                    print the prompt block (MCP instructions)
 *   canvas manifest                        print the rule-unit manifest as JSON
 *
 * Three roots, one role each:
 * - Containment root: `--workspace`, else the project root. canvas_open opens
 *   nothing outside it.
 * - Project root: `CLAUDE_PROJECT_DIR` (set by Claude Code), else the current
 *   directory. A relative board path resolves against it first.
 * - Boards folder: the standalone boards that ids, canvas_list and
 *   canvas_create use.
 * - Excluded folders: each `--exclude` (repeatable, default none). No board
 *   inside one opens or is created, even inside the containment root.
 * stdout carries the MCP protocol, so diagnostics go to stderr only.
 *
 * This module is the one runner: it reads Config from the process environment
 * and then the shared Codecaine env file (see codecaine-env.ts), and it is the
 * only place that turns a failure into stderr text and exit code 1.
 */
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Cause, Config, Console, Data, Effect, Layer, Runtime } from "effect";
import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";

import { CodecaineEnvLive } from "./codecaine-env";
import { guidanceManifest } from "./guidance-manifest";
import { INSTRUCTIONS, serveStdio } from "./mcp";

const USAGE = "Codecaine Canvas\n\n  mcp [--workspace PATH] [--canvases DIR] [--exclude DIR]...   Serve the canvas editing tools over stdio (boards in the project's canvases/, else PATH/canvases, else DIR)\n  instructions   Print the prompt block (MCP instructions)\n  manifest   Print the rule-unit manifest as JSON";

/** A command the CLI does not know. The usage is already on stderr, so the runner only exits 1. */
class UnknownCommand extends Data.TaggedError("UnknownCommand")<{ readonly command: string }> {
  override readonly [Runtime.errorReported] = false;
}

const args = process.argv.slice(2);
const command = args.shift() ?? "help";

function option(name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

/** A root in canonical form, so the cwd (always real) and a symlinked `--workspace` compare. */
function root(path: string): string {
  return existsSync(path) ? realpathSync(path) : resolve(path);
}

/** Every value of a repeatable option, in order. */
function options(name: string): string[] {
  return args.flatMap((arg, index) => {
    const value = args[index + 1];
    return arg === name && value !== undefined ? [value] : [];
  });
}

const serve = Effect.gen(function* () {
  const project = root(yield* Config.String("CLAUDE_PROJECT_DIR").pipe(Config.withDefault(process.cwd())));
  const workspace = root(option("--workspace") ?? project);
  const exclude = options("--exclude").map(root);
  /**
   * The boards folder: `<project>/canvases`, else `<workspace>/canvases`, the
   * first that exists outside every `--exclude`. Else `--canvases`, else the canvas repo this package
   * lives in, so a user-scoped install always has a board set to edit.
   */
  const notExcluded = (dir: string) => !exclude.some((root) => dir === root || dir.startsWith(`${root}/`));
  const canvasesDir = [join(project, "canvases"), join(workspace, "canvases")].find((dir) => existsSync(dir) && notExcluded(dir))
    ?? resolve(option("--canvases") ?? resolve(import.meta.dir, "../../../canvases"));
  yield* serveStdio({ workspace, project, canvasesDir, exclude });
});

const program = Effect.gen(function* () {
  switch (command) {
    case "mcp":
      return yield* serve;
    case "instructions":
      return yield* Console.log(INSTRUCTIONS);
    case "manifest":
      return yield* Console.log(JSON.stringify(guidanceManifest(), null, 2));
    default:
      yield* Console.error(USAGE);
      if (command !== "help") return yield* new UnknownCommand({ command });
  }
});

/** The one place that turns a failure into what a person sees: its message on stderr. */
const report = (cause: Cause.Cause<unknown>) => {
  if (Cause.hasInterruptsOnly(cause)) return Effect.void;
  const error = Cause.squash(cause);
  if (error instanceof UnknownCommand) return Effect.void;
  return Console.error(error instanceof Error ? error.message : String(error));
};

program.pipe(
  Effect.tapCause(report),
  Effect.provide(CodecaineEnvLive.pipe(Layer.provideMerge(BunServices.layer))),
  BunRuntime.runMain({ disableErrorReporting: true }),
);
