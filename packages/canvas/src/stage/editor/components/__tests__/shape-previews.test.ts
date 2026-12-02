import { afterEach, describe, expect, it } from "bun:test";
import { BrowserHost, Html } from "@effect/ui/html";
import { Schema } from "effect";
import { SHAPE_CATALOG_ENTRIES } from "../../../../objects/catalog";
import {
  ICON_GLYPH_IDS,
  iconGlyphStrokeWidthForViewBox,
  resolveIconGlyph,
  type IconGlyphId,
} from "../../../../objects/shapes/icon/icon-glyphs";
import { iconTileGlyphStrokeWidth } from "../../../../objects/shapes/icon/icon-tile";
import { CanvasStyleSchema } from "../../../../state/schema/schemas";
import { canvasThemePreset, type CanvasStyle, type CanvasThemeId } from "../../../../theme/canvas-style";
import { resolveCanvasStyle } from "../../../../theme/canvas-style-context";
import { shapeCatalogPreview } from "../shape-previews";
import { mountChrome, unmountChrome } from "./chrome-mount";

afterEach(unmountChrome);

/** Draws the previews of the named catalog entries, in order, under one canvas style. */
const PreviewHost = Html.component({
  name: "PreviewHost",
  props: Schema.Struct({
    entryIds: Schema.Array(Schema.String),
    canvasStyle: CanvasStyleSchema,
    className: Schema.optionalKey(Schema.String),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div.children(
      h.props.entryIds.map((id) => {
        const entry = SHAPE_CATALOG_ENTRIES.find((candidate) => candidate.id === id)!;
        const Preview = shapeCatalogPreview(entry);
        return h.span.key(id).children(Preview(h, { class: h.props.className, canvasStyle: h.props.canvasStyle }));
      }),
    ),
});

/** Mounts the previews of `entryIds` and returns their container. */
export async function renderPreviews(
  entryIds: ReadonlyArray<string>,
  canvasStyle: CanvasStyle,
  className?: string,
): Promise<HTMLElement> {
  const { container } = await mountChrome((node) =>
    BrowserHost.mountEffect(
      PreviewHost,
      { entryIds: [...entryIds], canvasStyle, ...(className === undefined ? {} : { className }) },
      node,
      { head: false },
    ),
  );
  return container;
}

// Companion to objects/__tests__/catalog.test.ts (which asserts the entries
// are pure data): the editor-side preview map must cover the WHOLE catalog —
// a missing mapping would silently render the EmptyPreview placeholder.
describe("shape-previews catalog coverage", () => {
  it("resolves a preview for every catalog entry that renders non-empty SVG content", async () => {
    for (const entry of SHAPE_CATALOG_ENTRIES) {
      expect(typeof shapeCatalogPreview(entry)).toBe("function");
    }
    const container = await renderPreviews(
      SHAPE_CATALOG_ENTRIES.map((entry) => entry.id),
      resolveCanvasStyle(),
    );
    const svgs = Array.from(container.querySelectorAll("span > svg"));
    expect(svgs.length).toBe(SHAPE_CATALOG_ENTRIES.length);
    for (const svg of svgs) {
      // Every real preview draws at least one child element; only the
      // out-of-vocabulary EmptyPreview fallback is an empty <svg/>.
      expect(svg.childNodes.length).toBeGreaterThan(0);
    }
  });

  it("icon entries resolve by glyph id to the shared on-canvas glyph data", async () => {
    const iconEntries = SHAPE_CATALOG_ENTRIES.filter((entry) => entry.objectType === "icon");
    const iconIdEntries = SHAPE_CATALOG_ENTRIES.filter((entry) => entry.id.startsWith("icon-"));
    // Icon glyphs live ONLY in the Icons category — no shape-row duplicates.
    expect(iconEntries.length).toBe(ICON_GLYPH_IDS.length);
    expect(iconIdEntries.length).toBe(ICON_GLYPH_IDS.length);
    const container = await renderPreviews(
      iconEntries.map((entry) => entry.id),
      resolveCanvasStyle(),
    );
    const spans = Array.from(container.querySelectorAll(":scope > div > span"));
    expect(spans.length).toBe(iconEntries.length);
    for (const span of spans) {
      // Glyph previews render a stroked <g> wrapper around the glyph elements.
      expect(span.querySelector("svg > g")).toBeTruthy();
    }
  });
});

/**
 * The picker previews draw what a click will place under the active canvas
 * style: the style's icon pack, fill-paint brand logos filled, outline glyphs
 * at the default icon's viewBox-normalized stroke, and — in the `tile` icon
 * style — a solid tile with the glyph knocked out.
 */

const entryId = (glyphId: IconGlyphId) => SHAPE_CATALOG_ENTRIES.find((candidate) => candidate.icon === glyphId)!.id;

/** The canvas style a provider with `{ ...preset(theme), ...overrides }` resolved to (the default style without a theme). */
const styleFor = (theme?: CanvasThemeId, overrides: Partial<CanvasStyle> = {}): CanvasStyle =>
  theme ? resolveCanvasStyle({ ...canvasThemePreset(theme), ...overrides }) : resolveCanvasStyle();

async function preview(glyphId: IconGlyphId, theme?: CanvasThemeId, overrides: Partial<CanvasStyle> = {}): Promise<HTMLElement> {
  return renderPreviews([entryId(glyphId)], styleFor(theme, overrides), "h-5 w-5");
}

/** Solid tiles whatever the size (the default 120px icon is solid under the presets' 152px cap anyway). */
const SOLID = { iconTileFill: "solid" } as const;

describe("icon picker previews follow the canvas style", () => {
  it("figjam style: the bare Nucleo glyph stroked like the default placed icon", async () => {
    const container = await preview("model", "figjam");
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 18 18");
    const group = container.querySelector("svg > g")!;
    expect(group.getAttribute("stroke")).toBe("currentColor");
    expect(Number(group.getAttribute("stroke-width"))).toBe(iconGlyphStrokeWidthForViewBox(120, 18));
    expect(container.querySelector("mask")).toBeNull();
  });

  it("previews a brand logo as itself in every style: its brand color in its optical box, no tile", async () => {
    for (const theme of ["figjam", "schematic-dark"] as const) {
      const container = await preview("brand-docker", theme, SOLID);
      const svg = container.querySelector("svg")!;
      expect(svg.getAttribute("viewBox")).toBe(resolveIconGlyph("brand-docker", "tabler").viewBox.join(" "));
      expect(container.querySelector("svg > g")!.getAttribute("fill")).toBe("#2496ED");
      expect(container.querySelector("rect")).toBeNull();
      await unmountChrome();
    }
    // A full-color mark keeps each shape's own color.
    const bun = await preview("brand-bun", "schematic-light");
    expect(bun.querySelector('path[fill="#FBF0DF"]')).not.toBeNull();
  });

  it("schematic style, auto tile fill: the default 120px icon previews solid; past the solid cap, a tinted tile with the glyph in currentColor", async () => {
    // 120px is within the presets' 152px solid cap.
    expect((await preview("agent", "schematic-light")).querySelector("mask")).not.toBeNull();
    await unmountChrome();
    const container = await preview("agent", "schematic-light", { iconTileSolidMaxPx: 96 });
    expect(container.querySelector("mask")).toBeNull();
    const tile = container.querySelector("svg > g > rect")!;
    expect(tile.getAttribute("fill")).toBe("currentColor");
    expect(tile.getAttribute("fill-opacity")).toBe("0.16");
    expect(tile.getAttribute("stroke")).toBe("currentColor");
    const glyph = container.querySelector("svg > g > g")!;
    expect(glyph.getAttribute("stroke")).toBe("currentColor");
    // The glyph is capped at 56px of the 120px tile, centered: (120 − 56) / 2 = 32px in.
    expect(glyph.getAttribute("transform")).toBe(`translate(${32 * 0.2} ${32 * 0.2}) scale(${56 / 120})`);
  });

  it("schematic style, solid tiles: Tabler geometry on a solid tile with the glyph knocked out", async () => {
    const container = await preview("agent", "schematic-light", SOLID);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    const tile = container.querySelector("svg > g > rect")!;
    expect(tile.getAttribute("fill")).toBe("currentColor");
    const maskId = container.querySelector("mask")!.getAttribute("id")!;
    expect(tile.getAttribute("mask")).toBe(`url(#${maskId})`);
    const knockout = container.querySelector("mask > g")!;
    expect(knockout.getAttribute("stroke")).toBe("black");
    expect(Number(knockout.getAttribute("stroke-width"))).toBe(iconTileGlyphStrokeWidth(24));
    expect(knockout.getAttribute("transform")).toContain("scale(");
    const tabler = resolveIconGlyph("agent", "tabler");
    expect(knockout.querySelectorAll("path").length).toBe(tabler.elements.filter((element) => element.kind === "path").length);
  });

  it("gives every preview its own mask id", async () => {
    const both = await renderPreviews(
      ["agent", "database"].map((glyphId) => entryId(glyphId as IconGlyphId)),
      styleFor("schematic-light", SOLID),
    );
    const ids = [...both.querySelectorAll("mask")].map((mask) => mask.getAttribute("id"));
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
});
