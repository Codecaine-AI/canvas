/**
 * Where a quality climb keeps its inputs and outputs.
 *
 * Inputs are committed: the brief sets (`eval-suite/climb/sets.json`) and the
 * frozen briefs (`eval-suite/scenarios-system/<id>/brief.md`). Outputs are
 * machine-local: `eval-suite/runs/climb/round-<n>/<brief>/` holds one drawer
 * run and its render, and `round-<n>/scores/<judge>.json` holds one judge's
 * scores for that round.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";

import { InvalidInput, IoFailed, MissingPath, parseJsonRaw } from "../lib/files.ts";

const RUNNER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const EVAL_SUITE_ROOT = resolve(RUNNER_ROOT, "..");
/** The canvas checkout this runner lives in. */
export const CANVAS_REPO_ROOT = resolve(EVAL_SUITE_ROOT, "..", "..");
export const SCENARIOS_ROOT = resolve(EVAL_SUITE_ROOT, "scenarios-system");
export const DEFAULT_CLIMB_ROOT = resolve(EVAL_SUITE_ROOT, "runs", "climb");
export const DEFAULT_SETS_PATH = resolve(EVAL_SUITE_ROOT, "climb", "sets.json");

export const SET_NAMES = ["climb", "heldOut"] as const;
export type SetName = (typeof SET_NAMES)[number];
export type BriefSets = Record<SetName, string[]>;

export function roundDir(climbRoot: string, round: number): string {
  return resolve(climbRoot, `round-${round}`);
}

/** The brief sets file. It reads synchronously, so a test can run it with Effect.runSync. */
export const readSets = Effect.fn("readSets")(function* (path: string = DEFAULT_SETS_PATH) {
  const text = yield* Effect.try({ try: () => readFileSync(path, "utf8"), catch: (cause) => new IoFailed({ path, cause }) });
  const value = (yield* parseJsonRaw(text)) as Record<string, unknown>;
  const sets = {} as BriefSets;
  for (const name of SET_NAMES) {
    const ids = value[name];
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === "string" && id)) {
      return yield* new InvalidInput({ message: `${path}: "${name}" must be a non-empty list of brief ids` });
    }
    sets[name] = ids as string[];
  }
  const all = [...sets.climb, ...sets.heldOut];
  const repeated = all.find((id, index) => all.indexOf(id) !== index);
  if (repeated) return yield* new InvalidInput({ message: `${path}: brief ${repeated} is in more than one set` });
  return sets;
});

/** The set a brief belongs to, or undefined when no set lists it. */
export function setOf(sets: BriefSets, brief: string): SetName | undefined {
  return SET_NAMES.find((name) => sets[name].includes(brief));
}

export function briefPath(brief: string): Effect.Effect<string, MissingPath> {
  const path = resolve(SCENARIOS_ROOT, brief, "brief.md");
  if (!existsSync(path)) return Effect.fail(new MissingPath({ message: `No brief for ${brief}: ${path}` }));
  return Effect.succeed(path);
}

/** The diagram family a brief's config.json declares, or undefined when it declares none. */
export const briefFamily = Effect.fn("briefFamily")(function* (brief: string) {
  const path = resolve(SCENARIOS_ROOT, brief, "config.json");
  if (!existsSync(path)) return undefined;
  const text = yield* Effect.try({ try: () => readFileSync(path, "utf8"), catch: (cause) => new IoFailed({ path, cause }) });
  const family = ((yield* parseJsonRaw(text)) as Record<string, unknown>).family;
  if (family === undefined) return undefined;
  if (typeof family !== "string" || !family) return yield* new InvalidInput({ message: `${path}: "family" must be a family name` });
  return family;
});

export function roundNumber(value: string | undefined, flag = "--round"): Effect.Effect<number, InvalidInput> {
  const round = Number(value);
  if (value === undefined || !Number.isInteger(round) || round < 0) {
    return Effect.fail(new InvalidInput({ message: `${flag} must be a round number (0, 1, 2, ...)` }));
  }
  return Effect.succeed(round);
}

/** `--flag value` pairs and bare `--switch`es, in any order. */
export function parseFlags(
  argv: string[],
  valued: readonly string[],
  switches: readonly string[] = [],
): Effect.Effect<Map<string, string>, InvalidInput> {
  const flags = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] ?? "";
    if (switches.includes(flag)) {
      flags.set(flag, "true");
    } else if (valued.includes(flag)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        return Effect.fail(new InvalidInput({ message: `${flag} requires a value` }));
      }
      flags.set(flag, value);
      index += 1;
    } else {
      return Effect.fail(new InvalidInput({ message: `Unknown argument: ${flag}` }));
    }
  }
  return Effect.succeed(flags);
}

/**
 * The folder of one draw of a brief in a round. Draw 1 keeps the plain brief
 * id, so a one-draw round looks as before; draw n > 1 is `<brief>--<n>`.
 */
export function drawDirName(brief: string, draw: number): string {
  return draw === 1 ? brief : `${brief}--${draw}`;
}

/** The brief and draw a round or frozen-set folder name holds: `<brief>--<n>`, or a plain brief id for draw 1. */
export function parseDrawDir(name: string): { brief: string; draw: number } {
  const match = /^(.+)--(\d+)$/.exec(name);
  return match ? { brief: match[1]!, draw: Number(match[2]) } : { brief: name, draw: 1 };
}
