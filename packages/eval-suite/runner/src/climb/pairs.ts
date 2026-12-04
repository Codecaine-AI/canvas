/**
 * `climb pairs` and `climb tally`: pairwise judging of an engine change.
 *
 * `pairs` takes two render folders of the same boards (each board folder has
 * a `view/` from `climb render` or `climb frozen render`) and builds one pair
 * folder per board. The judging is blind: the two views are named `a` and `b`,
 * and a random side order per board (crypto random) decides which is BEFORE.
 *
 *   <out>/<board>/a/        view A (overview.png, section-<id>.png)
 *   <out>/<board>/b/        view B
 *   <out>/<board>/pair.json the manifest: file lists and verdict paths only
 *   <out>/<board>/verdicts/ one `<judge>.json` per judge, written by the judge
 *   <out>/key.json          which of a/b is BEFORE, per board. Judges never read it.
 *
 * Three judges (JUDGES) read `eval-suite/climb/pair-judge-brief.md` and each
 * write a verdict per pair, preferring "a", "b" or "tie". `tally` reads
 * key.json, maps each verdict back to before/after, and applies the rule:
 * AFTER wins a board when at least 2 of the 3 judges prefer it.
 *
 * `--before-sub` and `--after-sub` name a folder inside each board folder,
 * for `climb frozen tighten` output: `--before-sub old --after-sub new`.
 */
import { existsSync, readdirSync } from "node:fs";
import { randomInt } from "node:crypto";
import { resolve } from "node:path";
import { Console, Effect } from "effect";

import { CommandFailed, InvalidInput, MissingPath, copyTree, makeDir, parseJsonRaw, readText, removeTree, writeText } from "../lib/files.ts";
import { parseFlags } from "./paths.ts";

/** The pair judges, one agent each. */
export const JUDGES = ["neon", "sol", "fable"] as const;
export type JudgeName = (typeof JUDGES)[number];
/** The AFTER votes a board needs to count as better. */
export const WIN_VOTES = 2;

/** What a judge sees: view A, view B, or no difference. */
export type Side = "a" | "b";
export type BlindPreference = Side | "tie";
/** What a verdict means once the key maps a/b back. */
export type Preference = "before" | "after" | "tie";
export type Version = "before" | "after";

/** A verdict file, as the judge wrote it. */
export interface PairVerdict {
  judge: string;
  pair: string;
  prefer: BlindPreference;
  reasons: string[];
  worstFault: string;
}

/** A verdict with its a/b preference mapped to before/after. */
export type ResolvedVerdict = Omit<PairVerdict, "prefer"> & { prefer: Preference };

/** Which version sits behind each side of one board. */
export type PairKey = Record<Side, Version>;
/** key.json: the PairKey of every board, keyed by board name. */
export type KeyFile = Record<string, PairKey>;

export interface PairManifest {
  pair: string;
  a: { files: string[] };
  b: { files: string[] };
  /** Where each judge writes its verdict, relative to the pair folder. */
  verdicts: Record<JudgeName, string>;
}

const KEY_FILE = "key.json";
const verdictPath = (judge: JudgeName): string => `verdicts/${judge}.json`;

/** A verdict file's content, checked against the pair brief's schema: the verdict, or what is wrong with it. */
export function parseVerdict(value: unknown, pair: string): PairVerdict | string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "not a JSON object";
  const record = value as Record<string, unknown>;
  if (record.prefer !== "a" && record.prefer !== "b" && record.prefer !== "tie") {
    return `"prefer" must be "a", "b" or "tie", not ${JSON.stringify(record.prefer)}`;
  }
  if (record.pair !== pair) return `"pair" is ${JSON.stringify(record.pair)}, not "${pair}"`;
  const reasons = Array.isArray(record.reasons) ? record.reasons.filter((reason): reason is string => typeof reason === "string") : [];
  return {
    judge: typeof record.judge === "string" ? record.judge : "",
    pair,
    prefer: record.prefer,
    reasons,
    worstFault: typeof record.worstFault === "string" ? record.worstFault : "",
  };
}

/** Map a judge's a/b preference to before/after through the board's key. */
export function resolveVerdict(verdict: PairVerdict, key: PairKey): ResolvedVerdict {
  return { ...verdict, prefer: verdict.prefer === "tie" ? "tie" : key[verdict.prefer] };
}

/** key.json's content, or what is wrong with it. */
export function parseKeyFile(value: unknown): KeyFile | string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "not a JSON object";
  const key: KeyFile = {};
  for (const [board, entry] of Object.entries(value)) {
    const sides = entry as Partial<Record<Side, unknown>> | null;
    const a = sides?.a;
    const b = sides?.b;
    const valid = (a === "before" && b === "after") || (a === "after" && b === "before");
    if (!valid) return `board "${board}" must map a and b to "before" and "after"`;
    key[board] = { a, b } as PairKey;
  }
  return key;
}

export interface PairTally {
  after: number;
  before: number;
  tie: number;
  /** Judges with no valid verdict yet. */
  missing: JudgeName[];
  /**
   * `after`: at least WIN_VOTES judges prefer AFTER. `not-after`: AFTER can no
   * longer reach WIN_VOTES. `incomplete`: the missing verdicts can still decide it.
   */
  outcome: "after" | "not-after" | "incomplete";
}

/** The 2-of-3 rule over one pair's verdicts. */
export function tallyPair(verdicts: Partial<Record<JudgeName, ResolvedVerdict>>): PairTally {
  const given = JUDGES.flatMap((judge) => verdicts[judge] ? [verdicts[judge]] : []);
  const count = (prefer: Preference) => given.filter((verdict) => verdict.prefer === prefer).length;
  const missing = JUDGES.filter((judge) => !verdicts[judge]);
  const after = count("after");
  const outcome = after >= WIN_VOTES ? "after" : after + missing.length >= WIN_VOTES ? "incomplete" : "not-after";
  return { after, before: count("before"), tie: count("tie"), missing, outcome };
}

/** The board folders of a render folder that hold a judge view (in `<board>/<sub>/view/` when `sub` is set), by name. */
function viewBoards(dir: string, sub: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(resolve(dir, entry.name, sub, "view", "overview.png")))
    .map((entry) => entry.name)
    .sort();
}

const pngsIn = (dir: string): string[] => readdirSync(dir).filter((name) => name.endsWith(".png")).sort();

/** A fair coin: true puts the BEFORE view in `a/`. */
const fairCoin = (): boolean => randomInt(2) === 0;

/** `climb pairs --before <dir> --after <dir> --out <dir>`. `beforeIsA` decides each board's side order. */
export const runPairs = Effect.fn("runPairs")(function* (argv: string[], beforeIsAFor: (board: string) => boolean = fairCoin) {
  const flags = yield* parseFlags(argv, ["--before", "--after", "--out", "--before-sub", "--after-sub"]);
  const sub = { before: flags.get("--before-sub") ?? "", after: flags.get("--after-sub") ?? "" };
  const paths: Record<"before" | "after" | "out", string> = { before: "", after: "", out: "" };
  for (const key of ["before", "after", "out"] as const) {
    const value = flags.get(`--${key}`);
    if (value === undefined) return yield* new InvalidInput({ message: `--${key} is required` });
    paths[key] = resolve(value);
  }
  for (const key of ["before", "after"] as const) {
    if (!existsSync(paths[key])) return yield* new MissingPath({ message: `No folder: ${paths[key]}` });
  }
  const before = viewBoards(paths.before, sub.before);
  const after = new Set(viewBoards(paths.after, sub.after));
  const both = before.filter((board) => after.has(board));
  for (const board of [...before.filter((name) => !after.has(name)), ...[...after].filter((name) => !before.includes(name))]) {
    yield* Console.log(`${board}: only one side has a view, skipped`);
  }
  if (both.length === 0) return yield* new MissingPath({ message: "No board has a view on both sides (run climb render or climb frozen render first)" });

  const key: KeyFile = {};
  for (const board of both) {
    const dir = resolve(paths.out, board);
    // Which version is view A is a coin flip per board. Only key.json records it.
    const beforeIsA = beforeIsAFor(board);
    key[board] = beforeIsA ? { a: "before", b: "after" } : { a: "after", b: "before" };
    // A rebuild keeps the judges' verdicts and replaces the views.
    for (const side of ["a", "b"] as const) {
      const version = key[board][side];
      yield* removeTree(resolve(dir, side));
      yield* copyTree(resolve(paths[version], board, sub[version], "view"), resolve(dir, side));
    }
    yield* removeTree(resolve(dir, "before"));
    yield* removeTree(resolve(dir, "after"));
    yield* makeDir(resolve(dir, "verdicts"));
    const manifest: PairManifest = {
      pair: board,
      a: { files: pngsIn(resolve(dir, "a")) },
      b: { files: pngsIn(resolve(dir, "b")) },
      verdicts: Object.fromEntries(JUDGES.map((judge) => [judge, verdictPath(judge)])) as Record<JudgeName, string>,
    };
    yield* writeText(resolve(dir, "pair.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    yield* Console.log(`${board}: pair ready · A ${manifest.a.files.length} PNGs · B ${manifest.b.files.length} PNGs`);
  }
  yield* writeText(resolve(paths.out, KEY_FILE), `${JSON.stringify(key, null, 2)}\n`);
  yield* Console.log(`${both.length} pairs in ${paths.out}. Each judge writes <pair>/verdicts/<${JUDGES.join("|")}>.json. The a/b key is in ${resolve(paths.out, KEY_FILE)}: judges must not open it.`);
});

/** `climb tally --dir <pairs dir>`. Exits 1 while a verdict is missing or invalid. */
export const runTally = Effect.fn("runTally")(function* (argv: string[]) {
  const flags = yield* parseFlags(argv, ["--dir"]);
  const dirFlag = flags.get("--dir");
  if (dirFlag === undefined) return yield* new InvalidInput({ message: "--dir is required" });
  const dir = resolve(dirFlag);
  if (!existsSync(dir)) return yield* new MissingPath({ message: `No folder: ${dir}` });
  const pairs = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(resolve(dir, entry.name, "pair.json")))
    .map((entry) => entry.name)
    .sort();
  if (pairs.length === 0) return yield* new MissingPath({ message: `No pair folders in ${dir}` });

  const keyPath = resolve(dir, KEY_FILE);
  if (!existsSync(keyPath)) return yield* new MissingPath({ message: `No ${KEY_FILE} in ${dir} (run climb pairs first)` });
  const parsedKey = parseKeyFile(yield* readText(keyPath).pipe(Effect.flatMap(parseJsonRaw)));
  if (typeof parsedKey === "string") return yield* new InvalidInput({ message: `${keyPath}: ${parsedKey}` });

  const outcomes = { after: 0, "not-after": 0, incomplete: 0 };
  for (const pair of pairs) {
    const verdicts: Partial<Record<JudgeName, ResolvedVerdict>> = {};
    const notes: string[] = [];
    const pairKey = parsedKey[pair];
    if (pairKey === undefined) notes.push(`no entry for "${pair}" in ${KEY_FILE}`);
    for (const judge of JUDGES) {
      const path = resolve(dir, pair, verdictPath(judge));
      if (!existsSync(path)) continue;
      const parsed = yield* readText(path).pipe(Effect.flatMap(parseJsonRaw), Effect.map((value) => parseVerdict(value, pair)), Effect.result);
      const verdict = parsed._tag === "Failure" ? parsed.failure.message : parsed.success;
      if (typeof verdict === "string") notes.push(`${judge}: invalid verdict (${verdict})`);
      else if (pairKey !== undefined) verdicts[judge] = resolveVerdict(verdict, pairKey);
    }
    const tally = tallyPair(verdicts);
    outcomes[tally.outcome] += 1;
    const votes = JUDGES.map((judge) => `${judge} ${verdicts[judge]?.prefer ?? "-"}`).join(", ");
    yield* Console.log(`${pair}: ${tally.after}/${JUDGES.length} prefer after (${votes}) → ${tally.outcome.toUpperCase()}`);
    for (const judge of JUDGES) {
      const fault = verdicts[judge]?.worstFault;
      if (fault) yield* Console.log(`  ${judge} worst fault: ${fault}`);
    }
    for (const note of notes) yield* Console.log(`  ${note}`);
  }
  yield* Console.log(`\nAFTER wins ${outcomes.after} of ${pairs.length} boards (${WIN_VOTES} of ${JUDGES.length} judges) · not after ${outcomes["not-after"]} · incomplete ${outcomes.incomplete}`);
  if (outcomes.incomplete > 0) return yield* new CommandFailed({ reason: `${outcomes.incomplete} pairs still need verdicts` });
});
