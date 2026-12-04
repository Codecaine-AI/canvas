/**
 * `climb pairs` and `climb tally`: pairwise judging of an engine change.
 *
 * `pairs` takes two render folders of the same boards (each board folder has
 * a `view/` from `climb render` or `climb frozen render`) and builds one pair
 * folder per board. The judging is blind: the two views are named `a` and `b`,
 * and a random side order per board (crypto random) decides which is BEFORE.
 *
 *   <out>/<board>/a/        view A (overview.png, section-<nn>-<slug>.png or tile-<r>-<c>.png)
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
 * A verdict counts only from a JUDGES file whose `judge` field names that
 * same judge, with the brief's required fields. Tally counts only the boards
 * key.json lists, and each must have its a/ and b/ folders.
 *
 * `pairs` never rebuilds: it refuses an --out that exists and is not empty,
 * and publishes the whole pairs folder at once, only when every board was
 * copied (`writeFreshOut`). So the images of a pairs folder never change
 * after a judge has seen them. Only regular files that VIEW_PNG names and
 * that start with the PNG signature are copied: a symlink, a folder or a
 * non-PNG file in a view is skipped.
 *
 * A pair compares two renders of one input board. Each board folder's
 * `input.json` (beside its view) holds the fingerprint of the board it was
 * drawn from. `pairs` refuses, before any write, a board whose two
 * fingerprints differ or that lacks one.
 *
 * `--before-sub` and `--after-sub` name a folder inside each board folder,
 * for `climb frozen tighten` output: `--before-sub old --after-sub new`.
 *
 * `--redraw` pairs two independent draws of each brief instead (a round's
 * draws against round 0's, board folders matched by name). Their boards
 * differ by design, so no fingerprint is checked, and each pair.json says
 * `"redraw": true`: the judges then score the whole layout of each draw
 * (pair-judge-brief.md, "Redraw pairs").
 */
import { randomInt } from "node:crypto";
import { constants, existsSync, readdirSync, statSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Console, Effect } from "effect";

import { CommandFailed, InvalidInput, IoFailed, MissingPath, makeDir, parseJson, parseJsonRaw, readText, writeText } from "../lib/files.ts";
import { parseFlags } from "./paths.ts";
import { VIEW_PNG, isPngFile, readInputFingerprint, writeFreshOut } from "./view.ts";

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
  /** The two views are independent draws of one brief, not two renders of one board. */
  redraw?: true;
  a: { files: string[] };
  b: { files: string[] };
  /** Where each judge writes its verdict, relative to the pair folder. */
  verdicts: Record<JudgeName, string>;
}

const KEY_FILE = "key.json";
const verdictPath = (judge: JudgeName): string => `verdicts/${judge}.json`;

const MAX_REASONS = 5;
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/**
 * The content of `verdicts/<judge>.json`, checked against the pair brief's
 * schema: the verdict, or what is wrong with it. The `judge` field must name
 * the judge of the file, so a copied verdict never counts twice.
 */
export function parseVerdict(value: unknown, pair: string, judge: JudgeName): PairVerdict | string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "not a JSON object";
  const record = value as Record<string, unknown>;
  if (record.judge !== judge) return `"judge" is ${JSON.stringify(record.judge)}, not "${judge}"`;
  if (record.prefer !== "a" && record.prefer !== "b" && record.prefer !== "tie") {
    return `"prefer" must be "a", "b" or "tie", not ${JSON.stringify(record.prefer)}`;
  }
  if (record.pair !== pair) return `"pair" is ${JSON.stringify(record.pair)}, not "${pair}"`;
  const reasons = record.reasons;
  if (!Array.isArray(reasons) || reasons.length === 0 || reasons.length > MAX_REASONS || !reasons.every(isText)) {
    return `"reasons" must be 1 to ${MAX_REASONS} sentences`;
  }
  if (!isText(record.worstFault)) return `"worstFault" must be one sentence`;
  return { judge, pair, prefer: record.prefer, reasons, worstFault: record.worstFault };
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
    if (board === "" || board === "." || board === ".." || /[/\\]/.test(board)) return `board "${board}" is not a folder name`;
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

/**
 * The board folders of a render folder whose judge view has an
 * `overview.png` that `isPngFile` accepts (in `<board>/<sub>/view/` when
 * `sub` is set), by name, sorted.
 */
const viewBoards = (dir: string, sub: string) =>
  Effect.try({
    try: () => readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isPngFile(resolve(dir, entry.name, sub, "view", "overview.png")))
      .map((entry) => entry.name)
      .sort(),
    catch: (cause) => new IoFailed({ path: dir, cause }),
  });

/** The judge view images in `dir`: regular files that VIEW_PNG names and that start with the PNG signature, sorted. */
const viewPngs = (dir: string) =>
  Effect.try({
    try: () => readdirSync(dir).filter((name) => VIEW_PNG.test(name) && isPngFile(resolve(dir, name))).sort(),
    catch: (cause) => new IoFailed({ path: dir, cause }),
  });

/** Copy one regular file. Fails when `to` exists. */
const copyRegularFile = (from: string, to: string) =>
  Effect.tryPromise({ try: () => copyFile(from, to, constants.COPYFILE_EXCL), catch: (cause) => new IoFailed({ path: from, cause }) });

/** A JSON file's value. Bad JSON fails with an InvalidInput that names the file. */
const readJson = (path: string) => readText(path).pipe(Effect.flatMap((text) => parseJson(text, path)));

/** A fair coin: true puts the BEFORE view in `a/`. */
const fairCoin = (): boolean => randomInt(2) === 0;

/**
 * `climb pairs --before <dir> --after <dir> --out <dir>`. `beforeIsAFor`
 * decides each board's side order. `--out` must not exist or be empty.
 */
export const runPairs = Effect.fn("runPairs")(function* (argv: string[], beforeIsAFor: (board: string) => boolean = fairCoin) {
  const flags = yield* parseFlags(argv, ["--before", "--after", "--out", "--before-sub", "--after-sub"], ["--redraw"]);
  const redraw = flags.has("--redraw");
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
  const before = yield* viewBoards(paths.before, sub.before);
  const after = new Set(yield* viewBoards(paths.after, sub.after));
  const both = before.filter((board) => after.has(board));
  for (const board of [...before.filter((name) => !after.has(name)), ...[...after].filter((name) => !before.includes(name))]) {
    yield* Console.log(`${board}: only one side has a view, skipped`);
  }
  if (both.length === 0) return yield* new MissingPath({ message: "No board has a view on both sides (run climb render or climb frozen render first)" });

  const mismatched: string[] = [];
  for (const board of redraw ? [] : both) {
    const fingerprint = {
      before: yield* readInputFingerprint(resolve(paths.before, board, sub.before)),
      after: yield* readInputFingerprint(resolve(paths.after, board, sub.after)),
    };
    if (fingerprint.before === undefined || fingerprint.after === undefined || fingerprint.before !== fingerprint.after) {
      mismatched.push(`${board} (before ${fingerprint.before ?? "none"}, after ${fingerprint.after ?? "none"})`);
    }
  }
  if (mismatched.length > 0) {
    return yield* new InvalidInput({
      message: `A pair must compare two renders of one input board. These boards have different or missing input fingerprints (input.json inputSha256): ${mismatched.join(", ")}. `
        + `Render both sides from the same frozen set.`,
    });
  }

  yield* writeFreshOut(paths.out, (temp) => Effect.gen(function* () {
    const key: KeyFile = {};
    for (const board of both) {
      // Which version is view A is a coin flip per board. Only key.json records it.
      const pairKey: PairKey = beforeIsAFor(board) ? { a: "before", b: "after" } : { a: "after", b: "before" };
      key[board] = pairKey;
      const dir = resolve(temp, board);
      const files: Record<Side, string[]> = { a: [], b: [] };
      for (const side of ["a", "b"] as const) {
        const version = pairKey[side];
        const viewDir = resolve(paths[version], board, sub[version], "view");
        yield* makeDir(resolve(dir, side));
        files[side] = yield* viewPngs(viewDir);
        for (const name of files[side]) yield* copyRegularFile(resolve(viewDir, name), resolve(dir, side, name));
      }
      yield* makeDir(resolve(dir, "verdicts"));
      const manifest: PairManifest = {
        pair: board,
        ...(redraw ? { redraw: true as const } : {}),
        a: { files: files.a },
        b: { files: files.b },
        verdicts: Object.fromEntries(JUDGES.map((judge) => [judge, verdictPath(judge)])) as Record<JudgeName, string>,
      };
      yield* writeText(resolve(dir, "pair.json"), `${JSON.stringify(manifest, null, 2)}\n`);
      yield* Console.log(`${board}: pair ready · A ${manifest.a.files.length} PNGs · B ${manifest.b.files.length} PNGs`);
    }
    yield* writeText(resolve(temp, KEY_FILE), `${JSON.stringify(key, null, 2)}\n`);
    return { published: true, result: undefined };
  }));
  yield* Console.log(`${both.length} pairs in ${paths.out}. Each judge writes <pair>/verdicts/<${JUDGES.join("|")}>.json. The a/b key is in ${resolve(paths.out, KEY_FILE)}: judges must not open it.`);
});

/**
 * `climb tally --dir <pairs dir>`. Counts the boards key.json lists, and only
 * those: each must have its a/ and b/ folders. Exits 1 while a verdict is
 * missing or invalid.
 */
export const runTally = Effect.fn("runTally")(function* (argv: string[]) {
  const flags = yield* parseFlags(argv, ["--dir"]);
  const dirFlag = flags.get("--dir");
  if (dirFlag === undefined) return yield* new InvalidInput({ message: "--dir is required" });
  const dir = resolve(dirFlag);
  if (!existsSync(dir)) return yield* new MissingPath({ message: `No folder: ${dir}` });
  if (!statSync(dir).isDirectory()) return yield* new InvalidInput({ message: `Not a folder: ${dir}` });

  const keyPath = resolve(dir, KEY_FILE);
  if (!existsSync(keyPath)) return yield* new MissingPath({ message: `No ${KEY_FILE} in ${dir} (run climb pairs first)` });
  const key = parseKeyFile(yield* readJson(keyPath));
  if (typeof key === "string") return yield* new InvalidInput({ message: `${keyPath}: ${key}` });
  const pairs = Object.keys(key).sort();
  if (pairs.length === 0) return yield* new InvalidInput({ message: `${keyPath}: lists no boards` });
  const incomplete = pairs.flatMap((pair) =>
    (["a", "b"] as const).filter((side) => !existsSync(resolve(dir, pair, side)) || !statSync(resolve(dir, pair, side)).isDirectory())
      .map((side) => resolve(dir, pair, side)));
  if (incomplete.length > 0) {
    return yield* new MissingPath({ message: `${keyPath} lists boards without their view folders: ${incomplete.join(", ")}` });
  }

  const outcomes = { after: 0, "not-after": 0, incomplete: 0 };
  for (const pair of pairs) {
    const pairKey = key[pair]!;
    const verdicts: Partial<Record<JudgeName, ResolvedVerdict>> = {};
    const notes: string[] = [];
    for (const judge of JUDGES) {
      const path = resolve(dir, pair, verdictPath(judge));
      if (!existsSync(path)) continue;
      const parsed = yield* readText(path).pipe(Effect.flatMap(parseJsonRaw), Effect.map((value) => parseVerdict(value, pair, judge)), Effect.result);
      const verdict = parsed._tag === "Failure" ? parsed.failure.message : parsed.success;
      if (typeof verdict === "string") notes.push(`${judge}: invalid verdict in ${path} (${verdict})`);
      else verdicts[judge] = resolveVerdict(verdict, pairKey);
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
