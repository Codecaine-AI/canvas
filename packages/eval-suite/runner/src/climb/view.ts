/**
 * The judge view of one board: `view/overview.png` (the whole board, the same
 * PNG as `board.png`) and real-size (1:1 world scale) crops. A judge reads the
 * overview for the flow and the crops for the wires, chips and gaps the
 * overview scales down.
 *
 * - `view/section-<nn>-<slug>.png`, one per section `viewSections` picks. `nn`
 *   is the crop's position (1-based, zero-padded), so two ids that differ only
 *   in case never share a file on a case-insensitive disk. `slug` is the
 *   lowercased id with unsafe characters replaced. A crop is the engine's
 *   section view (`renderSectionView`): the section, all it holds, and its own
 *   padding (24 world px plus the title chip). Wires that leave the section
 *   draw up to the crop edge.
 * - `view/tile-<row>-<col>.png`, a 2-by-2 grid of the whole board, when the
 *   board has no inner section to crop (no section, or one page frame with no
 *   section inside) and its long edge is over JUDGE_PNG_MAX_EDGE. There the
 *   overview scales down and a page frame crop is the same scaled board.
 *
 * VIEW_PNG names these files. Nothing else in a view folder reaches a judge.
 *
 * Beside `view/`, `input.json` holds `inputSha256`: the sha256 of the board
 * file bytes the view was drawn from (for a tighten side, the board before
 * either side edited it). `climb pairs` pairs two views only when their
 * fingerprints match.
 */
import { createHash, randomUUID } from "node:crypto";
import { closeSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { rename } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { Console, Effect } from "effect";

import { JUDGE_PNG_MAX_EDGE } from "../../../../canvas/src/render/judge-size.ts";
import { InvalidInput, IoFailed, makeDir, messageOf, parseJson, readBytes, readText, removeTree, writeBytes, writeText } from "../lib/files.ts";

interface WorldRect { x: number; y: number; width: number; height: number }

/** The slice of the canvas render modules a judge view calls. */
export interface ViewModules {
  render: {
    renderBoardView(document: unknown, opts: { width: number; canvasStyle?: unknown }): { svg: string; camera: WorldRect };
    renderSectionView(document: unknown, sectionId: string, opts: { width: number; canvasStyle?: unknown }): { svg: string; camera: WorldRect };
    /** Optional in the type only: every canvas checkout's render/index.ts exports it. Without it a board gets no tiles. */
    renderDocumentToSvg?(document: unknown, options: { cropRect: WorldRect; width: number; padding: number; canvasStyle?: unknown }): { svg: string };
  };
  rasterize: { rasterizeSvgToPng(svg: string): { png: Buffer; width: number; height: number } };
}

interface SectionLike { id: string; type: string; parentId?: string | null | undefined }

/** The rasterizer's own bound on a PNG edge (render/rasterize.ts MAX_RASTER_DIMENSION). */
const MAX_CROP_EDGE = 4096;
/** Passes that settle the crop width: the camera grows with title chips, whose size moves with the zoom. */
const SETTLE_PASSES = 4;

/** World px each tile reaches past the board's middle, so an object on a tile edge shows whole on one tile. */
const TILE_OVERLAP = 48;

/** The ids of the objects `id` holds, at any depth (parentId chains). */
function descendantIds(objects: readonly SectionLike[], id: string): Set<string> {
  const held = new Set<string>();
  let frontier = [id];
  while (frontier.length > 0) {
    const next = objects.filter((object) => object.parentId != null && frontier.includes(object.parentId) && !held.has(object.id)).map((object) => object.id);
    for (const child of next) held.add(child);
    frontier = next;
  }
  return held;
}

/**
 * The sections a judge view crops, parents before their children:
 *
 * - every top-level section, and
 * - the child sections of every expanded section, at any depth.
 *
 * A section expands when it is a page frame (it holds every object on the
 * board but its own ancestors) or when its only direct content is one child
 * section. An expanded section keeps its own crop: a child crop never stands
 * in for its parent, because the parent crop alone shows the parent's edges
 * and the wires that cross them.
 */
export function viewSections<T extends SectionLike>(objects: readonly T[]): T[] {
  const sections = objects.filter((object) => object.type === "section");
  const childSections = (id: string | null) => sections.filter((section) => (section.parentId ?? null) === id);
  const picked: T[] = [];
  const visit = (section: T, ancestors: ReadonlySet<string>) => {
    picked.push(section);
    const children = childSections(section.id);
    if (children.length === 0) return;
    const held = descendantIds(objects, section.id);
    const pageFrame = objects.every((object) => object.id === section.id || ancestors.has(object.id) || held.has(object.id));
    const wrapper = objects.filter((object) => object.parentId === section.id).length === 1;
    if (!pageFrame && !wrapper) return;
    const inner = new Set([...ancestors, section.id]);
    for (const child of children) visit(child, inner);
  };
  for (const top of childSections(null)) visit(top, new Set());
  return picked;
}

/**
 * True when the judge view tiles the board in place of section crops: the
 * board has no section, or one section that holds the whole board and no
 * section inside it, and its long edge (world px) is over JUDGE_PNG_MAX_EDGE.
 */
export function tilesBoard(objects: readonly SectionLike[], boardLongEdge: number): boolean {
  if (boardLongEdge <= JUDGE_PNG_MAX_EDGE) return false;
  const sections = objects.filter((object) => object.type === "section");
  if (sections.length === 0) return true;
  if (sections.length > 1) return false;
  const frame = sections[0]!;
  const held = descendantIds(objects, frame.id);
  return objects.every((object) => object.id === frame.id || held.has(object.id));
}

/** The 2-by-2 tiles of a board camera, row by row, each reaching TILE_OVERLAP past the middle. */
export function boardTiles(camera: WorldRect): { name: string; rect: WorldRect }[] {
  const halves = (start: number, size: number): [number, number][] => {
    const middle = start + size / 2;
    const reach = Math.min(TILE_OVERLAP, size / 2);
    return [[start, middle + reach], [middle - reach, start + size]];
  };
  const columns = halves(camera.x, camera.width);
  return halves(camera.y, camera.height).flatMap(([top, bottom], row) =>
    columns.map(([left, right], column) => ({
      name: `tile-${row + 1}-${column + 1}`,
      rect: { x: left, y: top, width: right - left, height: bottom - top },
    })));
}

/** The objects of a saved board that carry a string id and type. */
function objectsOf(document: unknown): SectionLike[] {
  const objects = (document as { objects?: unknown } | null)?.objects;
  if (!Array.isArray(objects)) return [];
  return objects.filter((object): object is SectionLike =>
    typeof object === "object" && object !== null
    && typeof (object as { id?: unknown }).id === "string"
    && typeof (object as { type?: unknown }).type === "string");
}

/** The judge view images: the overview, section crops and board tiles. */
export const VIEW_PNG = /^(overview|section-.+|tile-\d+-\d+)\.png$/;

/**
 * The file name (no extension) of the section crop at `index` (0-based) of
 * `count`: `section-<nn>-<slug>`. The position keeps names apart on a
 * case-insensitive disk. The slug is only for the reader.
 */
function sectionCropName(id: string, index: number, count: number): string {
  const nn = String(index + 1).padStart(Math.max(2, String(count).length), "0");
  const slug = id.toLowerCase().replace(/[^a-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 60) || "section";
  return `section-${nn}-${slug}`;
}

/** The output width that draws `rect` at 1:1, or scaled down only past the rasterizer's edge bound. */
const cropWidth = (rect: WorldRect): number =>
  Math.max(1, Math.round(rect.width * Math.min(1, MAX_CROP_EDGE / Math.max(rect.width, rect.height))));

/** A view rendered at the width `widthFor` asks of its own camera, settled over SETTLE_PASSES. */
function settledView(view: (width: number) => { svg: string; camera: WorldRect }, widthFor: (camera: WorldRect) => number) {
  let rendered = view(1000);
  let width = widthFor(rendered.camera);
  for (let pass = 0; pass < SETTLE_PASSES; pass += 1) {
    rendered = view(width);
    const next = widthFor(rendered.camera);
    if (next === width) break;
    width = next;
  }
  return rendered;
}

/** One section at 1:1 world scale, or scaled down only past the rasterizer's edge bound. */
function renderSectionCrop(canvas: ViewModules, document: unknown, sectionId: string, canvasStyle: unknown) {
  const rendered = settledView((width) => canvas.render.renderSectionView(document, sectionId, { width, canvasStyle }), cropWidth);
  return canvas.rasterize.rasterizeSvgToPng(rendered.svg);
}

/** The whole board's camera at 1:1 world scale (title chips at zoom 1). */
function boardCamera(canvas: ViewModules, document: unknown, canvasStyle: unknown): WorldRect {
  const widthFor = (camera: WorldRect) => Math.max(1, Math.round(camera.width));
  return settledView((width) => canvas.render.renderBoardView(document, { width, canvasStyle }), widthFor).camera;
}

/** A crop to render: a section by id, or a world rect. */
type Crop = { name: string; section: string } | { name: string; rect: WorldRect };

/** The crops of a board's judge view: the tiles when `tilesBoard` says so, else one per `viewSections` section. */
function cropsOf(canvas: ViewModules, document: unknown, canvasStyle: unknown): Crop[] {
  const objects = objectsOf(document);
  if (canvas.render.renderDocumentToSvg) {
    const camera = boardCamera(canvas, document, canvasStyle);
    if (tilesBoard(objects, Math.max(camera.width, camera.height))) return boardTiles(camera);
  }
  const sections = viewSections(objects);
  return sections.map((section, index) => ({ name: sectionCropName(section.id, index, sections.length), section: section.id }));
}

function renderCrop(canvas: ViewModules, document: unknown, crop: Crop, canvasStyle: unknown) {
  if ("section" in crop) return renderSectionCrop(canvas, document, crop.section, canvasStyle);
  const rendered = canvas.render.renderDocumentToSvg!(document, { cropRect: crop.rect, width: cropWidth(crop.rect), padding: 0, canvasStyle });
  return canvas.rasterize.rasterizeSvgToPng(rendered.svg);
}

/** The first 8 bytes of every PNG file. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** True when `path` is a regular file (not a symlink or folder) whose first 8 bytes are the PNG signature. */
export function isPngFile(path: string): boolean {
  let fd: number | undefined;
  try {
    if (!lstatSync(path).isFile()) return false;
    fd = openSync(path, "r");
    const head = Buffer.alloc(PNG_SIGNATURE.length);
    return readSync(fd, head, 0, head.length, 0) === head.length && head.equals(PNG_SIGNATURE);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** The file beside `view/` that names the board the view was drawn from. */
export const INPUT_FILE = "input.json";

const SHA256_HEX = /^[0-9a-f]{64}$/;

/** The sha256 (hex) of a file's bytes. */
export const sha256File = (path: string) =>
  readBytes(path).pipe(Effect.map((bytes) => createHash("sha256").update(bytes).digest("hex")));

/** True when `value` is a sha256 in hex. */
export const isSha256 = (value: unknown): value is string => typeof value === "string" && SHA256_HEX.test(value);

/**
 * The `inputSha256` of `<dir>/input.json`, or undefined when the file is
 * missing or holds no sha256. Bad JSON fails with an InvalidInput that names the file.
 */
export const readInputFingerprint = Effect.fn("readInputFingerprint")(function* (dir: string) {
  const path = resolve(dir, INPUT_FILE);
  if (!isRegularFile(path)) return undefined;
  const value = yield* readText(path).pipe(Effect.flatMap((text) => parseJson(text, path)));
  const sha = (value as { inputSha256?: unknown } | null)?.inputSha256;
  return isSha256(sha) ? sha : undefined;
});

function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Write `<dir>/view/` (the overview PNG and its real-size crops: section crops
 * or board tiles) and `<dir>/input.json` (`inputSha256`). Returns the view files written.
 */
export const writeJudgeView = Effect.fn("writeJudgeView")(function* (options: {
  canvas: ViewModules;
  document: unknown;
  canvasStyle: unknown;
  overview: Uint8Array;
  dir: string;
  label: string;
  /** The sha256 of the board file bytes the view is drawn from. */
  inputSha256: string;
}) {
  if (!isSha256(options.inputSha256)) return yield* new InvalidInput({ message: `${options.label}: inputSha256 must be a sha256 in hex, not ${JSON.stringify(options.inputSha256)}` });
  const viewDir = resolve(options.dir, "view");
  yield* removeTree(viewDir);
  yield* makeDir(viewDir);
  yield* writeText(resolve(options.dir, INPUT_FILE), `${JSON.stringify({ inputSha256: options.inputSha256 }, null, 2)}\n`);
  yield* writeBytes(resolve(viewDir, "overview.png"), options.overview);
  const files = ["overview.png"];
  const crops = yield* Effect.try({
    try: () => cropsOf(options.canvas, options.document, options.canvasStyle),
    catch: (cause) => messageOf(cause),
  }).pipe(Effect.result);
  if (crops._tag === "Failure") {
    yield* Console.log(`${options.label}: board camera failed, no crops: ${crops.failure}`);
    return files;
  }
  for (const crop of crops.success) {
    const png = yield* Effect.try({
      try: () => renderCrop(options.canvas, options.document, crop, options.canvasStyle),
      catch: (cause) => messageOf(cause),
    }).pipe(Effect.result);
    if (png._tag === "Failure") {
      yield* Console.log(`${options.label}: ${crop.name} crop failed: ${png.failure}`);
      continue;
    }
    const name = `${crop.name}.png`;
    yield* writeBytes(resolve(viewDir, name), png.success.png);
    files.push(name);
  }
  return files;
});

/**
 * Run `write` into a fresh temp folder beside `out`, then rename the temp
 * folder to `out`. The judge view commands (`climb pairs`, `climb frozen
 * render`, `climb frozen tighten`) write only through this, so an output
 * folder is always one whole run:
 *
 * - An `out` that exists and is not an empty folder is refused before any
 *   write, with an InvalidInput that names it. Nothing is merged or rebuilt.
 * - `write` returns whether every board succeeded. Only then is the temp
 *   folder renamed to `out`. A failed or interrupted run leaves no `out`.
 *
 * Returns `write`'s result.
 */
export const writeFreshOut = <A, E, R>(
  out: string,
  write: (temp: string) => Effect.Effect<{ readonly published: boolean; readonly result: A }, E, R>,
) =>
  Effect.gen(function* () {
    yield* refuseUsedOut(out);
    const temp = resolve(dirname(out), `.${basename(out)}.tmp-${randomUUID()}`);
    return yield* Effect.gen(function* () {
      yield* makeDir(temp);
      const run = yield* write(temp);
      if (run.published) {
        yield* Effect.tryPromise({ try: () => rename(temp, out), catch: (cause) => new IoFailed({ path: out, cause }) });
      }
      return run.result;
    }).pipe(Effect.ensuring(removeTree(temp).pipe(Effect.ignore)));
  });

/** Fail with an InvalidInput when `out` exists and is not an empty folder. */
const refuseUsedOut = (out: string) =>
  Effect.gen(function* () {
    const used = yield* Effect.try({
      try: () => {
        let stat;
        try {
          stat = lstatSync(out);
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code === "ENOENT") return undefined;
          throw cause;
        }
        if (!stat.isDirectory()) return "is not a folder";
        return readdirSync(out).length > 0 ? "is not empty" : undefined;
      },
      catch: (cause) => new IoFailed({ path: out, cause }),
    });
    if (used !== undefined) {
      return yield* new InvalidInput({ message: `--out ${out} ${used}. Each run writes a fresh output folder: pass a new --out, or remove this one.` });
    }
  });
