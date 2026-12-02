import type { Html } from "@effect/ui/html";
import {
  iconGlyphViewBox,
  resolveIconGlyph,
  type IconGlyphDefinition,
  type IconGlyphElement,
  type IconPackId,
} from "./icon-glyphs";
import {
  ICON_TILE,
  glyphHasClosedInterior,
  iconBareGlyphStrokeWidth,
  iconTileGlyphStrokeWidth,
  iconTileLayout,
} from "./icon-tile";
import type { InteractiveCanvasObject } from "../../../state/schema";
import { DEFAULT_CANVAS_STYLE } from "../../../theme/canvas-style";

/**
 * Minimal structural shape this view needs from an interactive canvas
 * object. Originally a hand-rolled structural type (the `icon` object type /
 * `icon` field hadn't landed in state/schema.ts yet when this file was
 * written, owned by a different in-flight wave); now that the real schema
 * has both, this is just a `Pick` of the fields actually used so the type
 * stays in lockstep with schema.ts without pulling in the full object shape.
 */
export type IconShapeBodyObject = Pick<InteractiveCanvasObject, "icon"> & {
  geometry: Pick<InteractiveCanvasObject["geometry"], "width" | "height">;
};

export type IconShapeBodyColors = {
  /** Glyph color: the stroke of outline glyphs, the fill of fill-paint (brand) glyphs (falls back to the default style's text color if omitted). */
  stroke?: string | undefined;
  /** Optional fill painted into an outline glyph's own interiors (glyph style only). */
  fill?: string | undefined;
  /** Tile style: the tile body. Setting it draws the glyph inset on a rounded tile. */
  tileFill?: string | undefined;
  /** Tile style: the tile outline (tinted tiles, and the outlined `white` tile on light boards). */
  tileBorder?: string | undefined;
  /** Tile style: the outline's width, px, painted inside the tile edge (1 when omitted). */
  tileBorderWidthPx?: number | undefined;
  /** A full-color brand mark: the paint for a shape's own `fill` (theme/palette.ts resolveBrandMarkFill); the raw fill when omitted. */
  markFill?: ((fill: string) => string) | undefined;
};

/**
 * One glyph primitive (path, circle or line). `markFill` repaints a
 * full-color brand mark's own fill (theme/palette.ts resolveBrandMarkFill).
 */
export const IconGlyphElementView = <M>(
  h: Html.H<M>,
  element: IconGlyphElement,
  markFill?: (fill: string) => string,
) => {
  const fill = element.kind !== "line" && element.fill ? (markFill?.(element.fill) ?? element.fill) : undefined;
  if (element.kind === "path") {
    return h.path.attr("d", element.d).attr("fill", fill);
  }
  if (element.kind === "circle") {
    return h.circle
      .attr("cx", String(element.cx))
      .attr("cy", String(element.cy))
      .attr("r", String(element.r))
      .attr("fill", fill);
  }
  return h.line
    .attr("x1", String(element.x1))
    .attr("y1", String(element.y1))
    .attr("x2", String(element.x2))
    .attr("y2", String(element.y2));
};

function isFillGlyphElement(element: IconGlyphElement) {
  return element.kind === "path" || element.kind === "circle";
}

/**
 * Pure presentational body for the `icon` shape family: renders the glyph
 * for `object.icon` from the `iconPack` corpus (objects/shapes/icon/
 * icon-glyphs.ts resolveIconGlyph), centered. The object's text renders
 * separately through the shared "below" text slot (objects/text-slots.ts),
 * so this view is glyph-only since the P2 text unification.
 *
 *  - Glyph style (no `tileFill`): the bare glyph fills the object box,
 *    stroked in `stroke` with optional `fill` inside its own closed
 *    interiors; a fill-paint (brand) glyph is filled with `stroke` instead.
 *  - Tile style (`tileFill` set): a rounded square tile — the glyph box's
 *    square, capped at `tileMaxPx` and centered — with the glyph inset on
 *    it (icon-tile.ts), absolutely positioned over
 *    the whole object box so it lands where the static renderer draws it.
 *
 * The caller (`objects/shapes/icon/def.ts`) is responsible for the outer
 * button/positioning trim, matching how other shape bodies are composed.
 */
export const IconShapeBody = <M>(
  h: Html.H<M>,
  {
    object,
    colors,
    iconPack = "nucleo",
    tileMaxPx,
  }: {
    object: IconShapeBodyObject;
    colors?: IconShapeBodyColors | undefined;
    /** The glyph corpus (the canvas style's `iconPack`); nucleo by default. */
    iconPack?: IconPackId | undefined;
    /** Tile style: the largest tile side (the canvas style's `iconTileMaxPx`); uncapped when omitted. */
    tileMaxPx?: number | undefined;
  },
) => {
  const glyph = resolveIconGlyph(object.icon, iconPack);
  // The icon def always passes the resolved glyph color; only a bare render
  // (no `colors`) falls back, to the default style's text color.
  const stroke = colors?.stroke ?? DEFAULT_CANVAS_STYLE.textColor;
  if (colors?.tileFill) {
    return IconTileBody(h, {
      object,
      glyph,
      glyphColor: stroke,
      tileFill: colors.tileFill,
      tileBorder: colors.tileBorder,
      tileBorderWidthPx: colors.tileBorderWidthPx ?? 1,
      markFill: colors.markFill,
      tileMaxPx,
    });
  }
  const fill = colors?.fill;
  const sizePx = Math.min(object.geometry.width, object.geometry.height);
  const filledGlyph = glyph?.paint === "fill";
  // SVG fills open paths by chord-closing them. For mixed glyphs those chords
  // are either overpainted by a later same-color container fill in this layer,
  // hidden under the element's own ink stroke, or are the intended interior
  // (archive/database/coin/package). All-open line-art glyphs would expose
  // naked chord-fill triangles, so gate fills on at least one closed element.
  const shouldRenderFillLayer = Boolean(fill && !filledGlyph && glyph && glyphHasClosedInterior(glyph));
  const svg = h.svg
    .attr("viewBox", glyph ? iconGlyphViewBox(glyph) : "0 0 18 18")
    .style({ width: "100%", height: "100%" });
  const painted = filledGlyph
    ? svg.attr("fill", stroke).attr("stroke", "none")
    : svg
        .attr("fill", "none")
        .attr("stroke", stroke)
        .attr("stroke-width", String(iconBareGlyphStrokeWidth(sizePx, glyph)))
        .attr("stroke-linecap", "round")
        .attr("stroke-linejoin", "round");

  return h.div
    .attr("data-canvas-icon-shape-body", "")
    .attr("data-canvas-icon-id", glyph?.id)
    .style({
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      width: "100%",
      height: "100%",
      pointerEvents: "none",
    })
    .children(
      painted
        .attr("aria-hidden", "true")
        .attr("data-canvas-icon-glyph", glyph?.id ?? "unknown")
        .children(
          shouldRenderFillLayer &&
            h.g
              .attr("data-canvas-icon-fill-layer", "")
              .attr("fill", fill)
              .attr("stroke", "none")
              .children(
                (glyph?.elements ?? []).map((element, index) =>
                  isFillGlyphElement(element) ? IconGlyphElementView(h, element).key(String(index)) : null,
                ),
              ),
          h.g
            .attr("data-canvas-icon-ink-layer", "")
            .children(
              (glyph?.elements ?? []).map((element, index) =>
                IconGlyphElementView(h, element, colors?.markFill).key(String(index)),
              ),
            ),
        ),
    );
};

/**
 * Tile style: one SVG in object-local px over the whole object box — the
 * rounded tile, then the glyph in a nested viewport inset on it.
 */
const IconTileBody = <M>(
  h: Html.H<M>,
  {
    object,
    glyph,
    glyphColor,
    tileFill,
    tileBorder,
    tileBorderWidthPx,
    markFill,
    tileMaxPx,
  }: {
    object: IconShapeBodyObject;
    glyph: IconGlyphDefinition | undefined;
    glyphColor: string;
    tileFill: string;
    tileBorder: string | undefined;
    tileBorderWidthPx: number;
    markFill: ((fill: string) => string) | undefined;
    tileMaxPx: number | undefined;
  },
) => {
  const { width, height } = object.geometry;
  const layout = iconTileLayout(width, height, tileMaxPx, glyph);
  const border = tileBorder ? tileBorderWidthPx : 0;
  const filledGlyph = glyph?.paint === "fill";
  const tile = h.rect
    .attr("data-canvas-icon-tile", "")
    .attr("x", String(layout.tile.x + border / 2))
    .attr("y", String(layout.tile.y + border / 2))
    .attr("width", String(Math.max(0, layout.tile.width - border)))
    .attr("height", String(Math.max(0, layout.tile.height - border)))
    .attr("rx", String(Math.max(0, ICON_TILE.cornerRadiusPx - border / 2)))
    .attr("fill", tileFill);
  const glyphSvg = (definition: IconGlyphDefinition) => {
    const svg = h.svg
      .attr("x", String(layout.glyph.x))
      .attr("y", String(layout.glyph.y))
      .attr("width", String(layout.glyph.width))
      .attr("height", String(layout.glyph.height))
      .attr("viewBox", iconGlyphViewBox(definition));
    const painted = filledGlyph
      ? svg.attr("fill", glyphColor).attr("stroke", "none")
      : svg
          .attr("fill", "none")
          .attr("stroke", glyphColor)
          .attr("stroke-width", String(iconTileGlyphStrokeWidth(definition.viewBoxSize)))
          .attr("stroke-linecap", "round")
          .attr("stroke-linejoin", "round");
    return painted
      .attr("data-canvas-icon-glyph", definition.id)
      .children(
        h.g
          .attr("data-canvas-icon-ink-layer", "")
          .children(
            definition.elements.map((element, index) => IconGlyphElementView(h, element, markFill).key(String(index))),
          ),
      );
  };
  return h.div
    .attr("data-canvas-icon-shape-body", "")
    .attr("data-canvas-icon-id", glyph?.id)
    .attr("data-canvas-icon-style", "tile")
    .style({ position: "absolute", inset: "0", pointerEvents: "none" })
    .children(
      h.svg
        .attr("viewBox", `0 0 ${width} ${height}`)
        .style({ display: "block", width: "100%", height: "100%", overflow: "visible" })
        .attr("aria-hidden", "true")
        .children(
          tileBorder ? tile.attr("stroke", tileBorder).attr("stroke-width", String(border)) : tile,
          glyph ? glyphSvg(glyph) : null,
        ),
    );
};
