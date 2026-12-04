/**
 * The judge view of one board: `view/overview.png` (the whole board, the same
 * PNG as `board.png`) and one `view/section-<id>.png` per top-level section
 * at real size (1:1 world scale). A judge reads the overview for the flow and
 * the crops for the wires, chips and gaps the overview scales down.
 *
 * A crop is the engine's section view (`renderSectionView`): the section, all
 * it holds, and its own padding (24 world px plus the title chip). Wires that
 * leave the section draw up to the crop edge.
 */
import { resolve } from "node:path";
import { Console, Effect } from "effect";

import { makeDir, messageOf, removeTree, writeBytes } from "../lib/files.ts";

interface WorldRect { x: number; y: number; width: number; height: number }

/** The slice of the canvas render modules a judge view calls. */
export interface ViewModules {
  render: {
    renderSectionView(document: unknown, sectionId: string, opts: { width: number; canvasStyle?: unknown }): { svg: string; camera: WorldRect };
  };
  rasterize: { rasterizeSvgToPng(svg: string): { png: Buffer; width: number; height: number } };
}

interface SectionLike { id: string; type: string; parentId?: string | null | undefined }

/** The rasterizer's own bound on a PNG edge (render/rasterize.ts MAX_RASTER_DIMENSION). */
const MAX_CROP_EDGE = 4096;
/** Passes that settle the crop width: the camera grows with title chips, whose size moves with the zoom. */
const SETTLE_PASSES = 4;

/**
 * The sections a judge view crops: the top-level sections. When one top-level
 * section holds the whole board (a page frame), its child sections take its
 * place, as often as that repeats.
 */
export function viewSections<T extends SectionLike>(objects: readonly T[]): T[] {
  const sections = objects.filter((object) => object.type === "section");
  const childrenOf = (id: string | null) => sections.filter((section) => (section.parentId ?? null) === id);
  let picked = childrenOf(null);
  while (picked.length === 1) {
    const children = childrenOf(picked[0]!.id);
    if (children.length === 0) break;
    picked = children;
  }
  return picked;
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

/** One section at 1:1 world scale, or scaled down only past the rasterizer's edge bound. */
function renderSectionCrop(canvas: ViewModules, document: unknown, sectionId: string, canvasStyle: unknown) {
  const view = (width: number) => canvas.render.renderSectionView(document, sectionId, { width, canvasStyle });
  const widthFor = (camera: WorldRect) =>
    Math.max(1, Math.round(camera.width * Math.min(1, MAX_CROP_EDGE / Math.max(camera.width, camera.height))));
  let rendered = view(1000);
  let width = widthFor(rendered.camera);
  for (let pass = 0; pass < SETTLE_PASSES; pass += 1) {
    rendered = view(width);
    const next = widthFor(rendered.camera);
    if (next === width) break;
    width = next;
  }
  return canvas.rasterize.rasterizeSvgToPng(rendered.svg);
}

/** Write `<dir>/view/`: the overview PNG and one real-size crop per top-level section. Returns the files written. */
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
  for (const section of viewSections(objectsOf(options.document))) {
    const crop = yield* Effect.try({
      try: () => renderSectionCrop(options.canvas, options.document, section.id, options.canvasStyle),
      catch: (cause) => messageOf(cause),
    }).pipe(Effect.result);
    if (crop._tag === "Failure") {
      yield* Console.log(`${options.label}: section ${section.id} crop failed: ${crop.failure}`);
      continue;
    }
    const name = `section-${safeId(section.id)}.png`;
    yield* writeBytes(resolve(viewDir, name), crop.success.png);
    files.push(name);
  }
  return files;
});
