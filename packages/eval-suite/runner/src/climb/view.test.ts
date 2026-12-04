import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";

import { CANVAS_REPO_ROOT } from "./paths.ts";
import { loadCanvas } from "./render.ts";
import { boardTiles, viewSections, writeJudgeView } from "./view.ts";

const section = (id: string, parentId: string | null = null) => ({ id, type: "section", parentId });
const node = (id: string, parentId: string | null = null) => ({ id, type: "rect", parentId });

describe("judge view sections", () => {
  test.each([
    ["each top-level section, not nested ones or nodes", [section("api"), section("store"), section("cache", "store"), node("loose")], ["api", "store"]],
    ["the sections inside page frames that hold the whole board", [section("page"), section("frame", "page"), section("api", "frame"), section("store", "frame"), node("a", "api")], ["api", "store"]],
    ["a lone section that holds no sections", [section("only"), node("a", "only")], ["only"]],
    // A real section beside a loose node: its proxy has no other crop.
    ["a lone section that holds a nested section and other content, beside a loose node", [section("api"), node("proxy", "api"), section("retry", "api"), node("client")], ["api"]],
    ["a lone section that holds the whole board but one nested section beside other content", [section("api"), node("proxy", "api"), section("retry", "api"), node("call", "retry")], ["api"]],
    ["the sections of a page frame that also holds loose notes", [section("page"), section("api", "page"), section("store", "page"), node("note", "page")], ["api", "store"]],
  ])("crops %s", (_name, objects, ids) => {
    expect(viewSections(objects).map((s) => s.id)).toEqual(ids);
  });
});

describe("judge view tiles", () => {
  test("splits the board camera 2 by 2, each tile 48 px past the middle", () => {
    expect(boardTiles({ x: -10, y: 20, width: 4000, height: 1000 })).toEqual([
      { name: "tile-1-1", rect: { x: -10, y: 20, width: 2048, height: 548 } },
      { name: "tile-1-2", rect: { x: 1942, y: 20, width: 2048, height: 548 } },
      { name: "tile-2-1", rect: { x: -10, y: 472, width: 2048, height: 548 } },
      { name: "tile-2-2", rect: { x: 1942, y: 472, width: 2048, height: 548 } },
    ]);
  });
});

/** A board of one page frame `width` world px wide with two boxes and a wire, and no section inside. */
function pageFrameBoard(width: number, extraSection = false): unknown {
  const box = (id: string, x: number) => ({ id, type: "process", text: id, label: id, parentId: "page", geometry: { x, y: 120, width: 120, height: 60 } });
  return {
    schemaVersion: 1,
    id: "wide",
    title: "Wide",
    mode: "diagram",
    size: { width, height: 400 },
    objects: [
      { id: "page", type: "section", text: "Page", label: "Page", title: "Page", tint: "gray", geometry: { x: 0, y: 0, width, height: 400 } },
      box("left", 80),
      box("right", width - 200),
      ...(extraSection
        ? [{ id: "inner", type: "section", text: "Inner", label: "Inner", title: "Inner", tint: "gray", parentId: "page", geometry: { x: 400, y: 80, width: 400, height: 200 } }]
        : []),
    ],
    connections: [{ id: "w", from: { objectId: "left" }, to: { objectId: "right" }, style: "solid", arrow: "forward" }],
  };
}

/** The width and height of a PNG file, from its IHDR chunk. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const root = mkdtempSync(join(tmpdir(), "climb-view-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** Write the judge view of a page frame board through this checkout's engine. */
async function judgeView(width: number, extraSection: boolean): Promise<{ dir: string; files: string[] }> {
  const canvas = await Effect.runPromise(loadCanvas(CANVAS_REPO_ROOT));
  const dir = join(root, `${width}-${extraSection}`);
  const path = join(root, `${width}-${extraSection}.canvas.json`);
  writeFileSync(path, JSON.stringify(pageFrameBoard(width, extraSection)));
  const opened = canvas.toolkit.openCanvasFile(path);
  const files = await Effect.runPromise(writeJudgeView({ canvas, document: opened.persisted, canvasStyle: opened.session.canvasStyle, overview: new Uint8Array(), dir, label: path }));
  return { dir, files };
}

describe("judge view files", () => {
  test.each([
    ["a page frame inside the judge cap keeps its one crop", 1600, false, ["overview.png", "section-page.png"]],
    ["a wide page frame with a section inside, beside loose boxes, keeps its one crop", 3600, true, ["overview.png", "section-page.png"]],
  ])("%s", async (_name, width, extraSection, expected) => {
    expect((await judgeView(width, extraSection)).files).toEqual(expected);
  });

  test("a page frame past the judge cap gets four 1:1 tiles in place of its crop", async () => {
    const { dir, files } = await judgeView(3600, false);
    const tiles = ["tile-1-1.png", "tile-1-2.png", "tile-2-1.png", "tile-2-2.png"];
    expect(files).toEqual(["overview.png", ...tiles]);
    // At 1:1 a tile is half the ~3650 px board camera (frame plus padding) plus
    // 48 px of overlap, about 1870 px, and half its ~450 px height plus 48.
    for (const tile of tiles) {
      const size = pngSize(join(dir, "view", tile));
      expect(size.width).toBeGreaterThan(1800);
      expect(size.width).toBeLessThan(1950);
      expect(size.height).toBeGreaterThan(220);
      expect(size.height).toBeLessThan(320);
    }
  });
});
