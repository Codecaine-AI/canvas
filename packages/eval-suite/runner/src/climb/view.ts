/**
 * The judge view of one board: `view/overview.png` (the whole board, the same
 * PNG as `board.png`) and real-size (1:1 world scale) crops. A judge reads the
 * overview for the flow and the crops for the wires, chips and gaps the
 * overview scales down.
 *
 * - `view/section-<id>.png`, one per section `viewSections` picks. A crop is
 *   the engine's section view (`renderSectionView`): the section, all it
 *   holds, and its own padding (24 world px plus the title chip). Wires that
 *   leave the section draw up to the crop edge.
 * - `view/tile-<row>-<col>.png`, a 2-by-2 grid of the whole board, when the
 *   board has no inner section to crop (no section, or one page frame with no
 *   section inside) and its long edge is over JUDGE_PNG_MAX_EDGE. There the
 *   overview scales down and a page frame crop is the same scaled board.
 */
import { resolve } from "node:path";
import { Console, Effect } from "effect";

import { JUDGE_PNG_MAX_EDGE } from "../../../../canvas/src/render/judge-size.ts";
import { makeDir, messageOf, removeTree, writeBytes } from "../lib/files.ts";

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
 * The sections a judge view crops: the top-level sections. A lone section
 * gives way to its child sections only when it is a wrapper:
 *
 * - a page frame (it holds every object on the board but its own ancestors)
 *   with 2 or more child sections, or
 * - a section whose only direct content is one child section.
 *
 * A lone section that holds one child section beside other content, or that
 * sits beside loose objects, is a real section and keeps its own crop.
 */
export function viewSections<T extends SectionLike>(objects: readonly T[]): T[] {
  const sections = objects.filter((object) => object.type === "section");
  const childSections = (id: string | null) => sections.filter((section) => (section.parentId ?? null) === id);
  let picked = childSections(null);
  const ancestors = new Set<string>();
  while (picked.length === 1) {
    const lone = picked[0]!;
    const children = childSections(lone.id);
    if (children.length === 0) break;
    const held = descendantIds(objects, lone.id);
    const pageFrame = objects.every((object) => object.id === lone.id || ancestors.has(object.id) || held.has(object.id));
    const directContent = objects.filter((object) => object.parentId === lone.id).length;
    const wrapper = (pageFrame && children.length >= 2) || directContent === 1;
    if (!wrapper) break;
    ancestors.add(lone.id);
    picked = children;
  }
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

/** A file-name-safe form of an object id. */
const safeId = (id: string): string => id.replace(/[^A-Za-z0-9._-]+/g, "_");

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
  return viewSections(objects).map((section) => ({ name: `section-${safeId(section.id)}`, section: section.id }));
}

function renderCrop(canvas: ViewModules, document: unknown, crop: Crop, canvasStyle: unknown) {
  if ("section" in crop) return renderSectionCrop(canvas, document, crop.section, canvasStyle);
  const rendered = canvas.render.renderDocumentToSvg!(document, { cropRect: crop.rect, width: cropWidth(crop.rect), padding: 0, canvasStyle });
  return canvas.rasterize.rasterizeSvgToPng(rendered.svg);
}

/** Write `<dir>/view/`: the overview PNG and its real-size crops (section crops or board tiles). Returns the files written. */
export const writeJudgeView = Effect.fn("writeJudgeView")(function* (options: {
  canvas: ViewModules;
  document: unknown;
  canvasStyle: unknown;
  overview: Uint8Array;
  dir: string;
  label: string;
}) {
  const viewDir = resolve(options.dir, "view");
  yield* removeTree(viewDir);
  yield* makeDir(viewDir);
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
