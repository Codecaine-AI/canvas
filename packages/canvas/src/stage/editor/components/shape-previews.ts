/**
 * shape-previews.ts — the picker preview SVGs for the shape catalog
 * (co-location alignment: moved out of objects/catalog/shape-catalog.tsx,
 * which is now pure data at objects/catalog.ts). ShapesPanel and
 * ShapeSearchPopover resolve each catalog entry's 20x20 monochrome preview
 * through `shapeCatalogPreview(entry)`.
 *
 * API: `shapeCatalogPreview(entry)` returns a `ShapePreviewIcon`, an Effect UI
 * view function `(h, { class?, canvasStyle, idKey? }) => svg`. `canvasStyle` is the
 * RESOLVED canvas style (it replaces the React `useCanvasStyle()` context
 * read); only icon previews read it. `idKey` tells two previews of the SAME
 * glyph in one component apart (the tile mask id is `h.id("shape-preview-mask",
 * glyph id + idKey)`, so different glyphs never share a mask id).
 *
 * Preview strategy (re-audited at P4 — derive where the def's geometry makes
 * it trivial, keep documented explicit minis where a literal outline reads
 * worse at 20x20):
 *   - Shape entries whose outline is one of objects/geometry.ts's
 *     true-outline polygon generators (ellipse/triangle/octagon) reuse that
 *     EXACT generator function — the SAME vertex math the def's `outline`
 *     spec, the on-canvas silhouette, anchors, and hit-testing all share
 *     since P3 — against a small local `PREVIEW_BOUNDS` box, so the picker
 *     glyph derives from the def's geometry — see `polygonIcon()`.
 *   - Bbox-outline entries whose silhouette is custom def SVG
 *     (predefined-process/arrow-shape/square/rounded-rect/diamond) keep
 *     small hand-drawn inline SVG minis using the same visual motif the def
 *     renders — deliberately NOT derived: their real outlines are plain
 *     bboxes (or read better as motif minis at 20x20).
 *   - Icon entries (every glyph in the roster — the 30 operational-map ids,
 *     the generic additions, and the `brand-*` logos) draw the glyph the
 *     on-canvas IconShapeBody would draw under the active canvas style:
 *     `resolveIconGlyph(id, style.iconPack)` geometry, outline glyphs at the
 *     default placed icon's viewBox-normalized stroke, fill-paint (brand)
 *     logos filled, and — in the `tile` icon style — set into the tile the
 *     default placed icon gets (solid with the glyph knocked out, or tinted)
 *     — see `IconGlyphPreview`.
 */

import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { CanvasBounds } from "../../../state/geometry";
import { defaultGeometryFor } from "../../../state/schema/object-defaults";
import type { ShapeCatalogEntry } from "../../../objects/catalog";
import {
  ICON_GLYPHS,
  iconGlyphStrokeWidthForViewBox,
  iconGlyphViewBox,
  resolveIconGlyph,
  type IconGlyphDefinition,
  type IconGlyphElement,
  type IconGlyphId,
} from "../../../objects/shapes/icon/icon-glyphs";
import { ICON_TILE, iconTileGlyphStrokeWidth, iconTileLayout } from "../../../objects/shapes/icon/icon-tile";
import { iconTileModeFor } from "../../../theme/palette";
import type { CanvasStyle } from "../../../theme/canvas-style";
import { ellipsePoints, octagonPoints, trianglePoints } from "../../../objects/geometry";

type ShapePreviewArgs = {
  readonly class?: string | undefined;
  /** The resolved canvas style (icon previews draw in its icon pack and icon style). */
  readonly canvasStyle: CanvasStyle;
  /** Extra key for the tile mask id when one component draws the same glyph twice. */
  readonly idKey?: string | undefined;
};

/** Inline SVG preview, 20x20 viewBox, monochrome (currentColor). */
export type ShapePreviewIcon = <M>(h: Html.H<M>, args: ShapePreviewArgs) => View.Input<M>;

// ---------------------------------------------------------------------------
// Preview helpers
// ---------------------------------------------------------------------------

const S = String(1.1); // stroke width for the 20x20 preview grid (lightened to match FigJam's icon weight)

/** Shared local bounds every true-outline polygon preview is generated against — a 16x16 box inset 2px inside the 20x20 viewBox. */
const PREVIEW_BOUNDS: CanvasBounds = { x: 2, y: 2, width: 16, height: 16 };

function pointsToAttr(points: { x: number; y: number }[]): string {
  return points.map((p) => `${p.x},${p.y}`).join(" ");
}

const PreviewSvg = <M>(h: Html.H<M>, className: string | undefined) =>
  h.svg.attr("viewBox", "0 0 20 20").attr("class", className).attr("fill", "none").attr("aria-hidden", "true");

/** Builds a preview from one of objects/geometry.ts's true-outline polygon generators (the def outline's own vertex math), so the tiny picker glyph is geometrically identical to the real on-canvas outline. */
function polygonIcon(points: { x: number; y: number }[]): ShapePreviewIcon {
  const attr = pointsToAttr(points);
  return (h, args) =>
    PreviewSvg(h, args.class).children(
      h.polygon.attr("points", attr).attr("stroke", "currentColor").attr("stroke-width", S).attr("stroke-linejoin", "round"),
    );
}

/** A hand-drawn mini: the static preview elements inside the 20x20 svg. */
function svgIcon(draw: <M>(h: Html.H<M>) => ReadonlyArray<View.Input<M>>): ShapePreviewIcon {
  return (h, args) => PreviewSvg(h, args.class).children(...draw(h));
}

/**
 * The side of the default placed icon (the box its glyph is drawn into). The
 * previews stroke with the EXACT stroke the on-canvas renderer
 * (IconShapeBody) computes for an icon at that size, via the same
 * viewBox-normalized `iconGlyphStrokeWidthForViewBox` step-down (tile
 * glyphs: `iconTileGlyphStrokeWidth`). Stroke in viewBox units is
 * scale-invariant, so the picker glyph is a faithful miniature of the icon a
 * click will draw — same line weight relative to the glyph, no separate
 * hand-tuned preview constant.
 */
const iconDefaultGeometry = defaultGeometryFor("icon");
const ICON_PREVIEW_SIZE_PX = Math.min(iconDefaultGeometry.width, iconDefaultGeometry.height);

/** A tinted tile's body in a monochrome preview: currentColor at this opacity (the canvas mixes 16% ink into the card fill). */
const ICON_PREVIEW_TINT_OPACITY = 0.16;

const GlyphElementNode = <M>(h: Html.H<M>, element: IconGlyphElement) => {
  if (element.kind === "path") return h.path.attr("d", element.d).attr("fill", element.fill);
  if (element.kind === "circle") {
    return h.circle.attr("cx", String(element.cx)).attr("cy", String(element.cy)).attr("r", String(element.r)).attr("fill", element.fill);
  }
  return h.line.attr("x1", String(element.x1)).attr("y1", String(element.y1)).attr("x2", String(element.x2)).attr("y2", String(element.y2));
};

const GlyphNodes = <M>(h: Html.H<M>, glyph: IconGlyphDefinition): Array<View.Input<M>> =>
  glyph.elements.map((element, index) => GlyphElementNode(h, element).key(String(index)));

/** The glyph's elements in `color`: outline glyphs stroke at `strokeWidth`, fill-paint (brand) glyphs fill. */
const GlyphElements = <M>(
  h: Html.H<M>,
  args: { glyph: IconGlyphDefinition; color: string; strokeWidth: number; transform?: string | undefined },
) => {
  const elements = GlyphNodes(h, args.glyph);
  if (args.glyph.paint === "fill") {
    return h.g.attr("fill", args.color).attr("stroke", "none").attr("transform", args.transform).children(...elements);
  }
  return h.g
    .attr("fill", "none")
    .attr("stroke", args.color)
    .attr("stroke-width", String(args.strokeWidth))
    .attr("stroke-linecap", "round")
    .attr("stroke-linejoin", "round")
    .attr("transform", args.transform)
    .children(...elements);
};

/**
 * Icon preview in the active canvas style: the glyph `resolveIconGlyph(id,
 * iconPack)` resolves, in currentColor. Glyph style draws it bare, as before.
 * Tile style draws the tile the default placed icon gets, scaled down: a
 * solid currentColor tile with the glyph KNOCKED OUT of it (a mask) — so it
 * reads on the light Shapes panel and the dark search popover alike — or,
 * when that size gets a tinted tile (`iconTileFill`), a faint tile with a
 * currentColor border and glyph.
 */
const IconGlyphPreview = <M>(h: Html.H<M>, glyphId: IconGlyphId, args: ShapePreviewArgs): View.Input<M> => {
  const canvasStyle = args.canvasStyle;
  const className = args.class;
  const glyph = resolveIconGlyph(glyphId, canvasStyle.iconPack);
  const box = glyph.viewBoxSize;
  if (glyph.brandColor) {
    // A brand logo previews as itself: its own colors in its optical box, no tile.
    return h.svg
      .attr("viewBox", iconGlyphViewBox(glyph))
      .attr("class", className)
      .attr("aria-hidden", "true")
      .children(h.g.attr("fill", glyph.brandColor).children(...GlyphNodes(h, glyph)));
  }
  const viewBox = `0 0 ${box} ${box}`;
  if (canvasStyle.iconStyle !== "tile") {
    return h.svg
      .attr("viewBox", viewBox)
      .attr("class", className)
      .attr("fill", "none")
      .attr("aria-hidden", "true")
      .children(
        GlyphElements(h, {
          glyph,
          color: "currentColor",
          strokeWidth: iconGlyphStrokeWidthForViewBox(ICON_PREVIEW_SIZE_PX, box),
        }),
      );
  }
  // The default placed icon's tile, scaled into the preview: its glyph box
  // (capped, centered — icon-tile.ts) and its body (iconTileFill at that size).
  const unit = box / ICON_PREVIEW_SIZE_PX;
  const layout = iconTileLayout(ICON_PREVIEW_SIZE_PX, ICON_PREVIEW_SIZE_PX);
  const glyphTransform = `translate(${layout.glyph.x * unit} ${layout.glyph.y * unit}) scale(${layout.glyph.width / ICON_PREVIEW_SIZE_PX})`;
  const radius = ICON_TILE.cornerRadiusPx * unit;
  if (iconTileModeFor(canvasStyle, ICON_PREVIEW_SIZE_PX) === "tint") {
    // Tinted tile: a faint currentColor body, a currentColor border at the
    // shape border width, and the glyph in currentColor.
    const border = canvasStyle.shapeBorderWidthPx * unit;
    return h.svg
      .attr("viewBox", viewBox)
      .attr("class", className)
      .attr("fill", "none")
      .attr("aria-hidden", "true")
      .children(
        h.g.children(
          h.rect
            .attr("x", String(border / 2))
            .attr("y", String(border / 2))
            .attr("width", String(box - border))
            .attr("height", String(box - border))
            .attr("rx", String(Math.max(0, radius - border / 2)))
            .attr("fill", "currentColor")
            .attr("fill-opacity", String(ICON_PREVIEW_TINT_OPACITY))
            .attr("stroke", "currentColor")
            .attr("stroke-width", String(border)),
          GlyphElements(h, {
            glyph,
            color: "currentColor",
            strokeWidth: iconTileGlyphStrokeWidth(box),
            transform: glyphTransform,
          }),
        ),
      );
  }
  const maskId = h.id("shape-preview-mask", args.idKey === undefined ? glyphId : `${glyphId}-${args.idKey}`);
  return h.svg
    .attr("viewBox", viewBox)
    .attr("class", className)
    .attr("fill", "none")
    .attr("aria-hidden", "true")
    .children(
      h.defs.children(
        h.mask
          .attr("id", maskId)
          .attr("maskUnits", "userSpaceOnUse")
          .attr("x", "0")
          .attr("y", "0")
          .attr("width", String(box))
          .attr("height", String(box))
          .children(
            h.rect.attr("width", String(box)).attr("height", String(box)).attr("fill", "white"),
            GlyphElements(h, {
              glyph,
              color: "black",
              strokeWidth: iconTileGlyphStrokeWidth(box),
              transform: glyphTransform,
            }),
          ),
      ),
      h.g.children(
        h.rect
          .attr("width", String(box))
          .attr("height", String(box))
          .attr("rx", String(radius))
          .attr("fill", "currentColor")
          .attr("mask", `url(#${maskId})`),
      ),
    );
};

/** One preview per glyph id; it reads the canvas style from its args when it renders. */
function iconGlyphPreview(glyphId: IconGlyphId): ShapePreviewIcon {
  return (h, args) => IconGlyphPreview(h, glyphId, args);
}

// ---------------------------------------------------------------------------
// True-outline polygon previews — geometrically identical to the object
// defs' real silhouettes, generated from the same functions.
// ---------------------------------------------------------------------------

const EllipseIcon = polygonIcon(ellipsePoints(PREVIEW_BOUNDS));
const TriangleUpIcon = polygonIcon(trianglePoints(PREVIEW_BOUNDS, "up"));
const TriangleDownIcon = polygonIcon(trianglePoints(PREVIEW_BOUNDS, "down"));
const OctagonIcon = polygonIcon(octagonPoints(PREVIEW_BOUNDS));

// ---------------------------------------------------------------------------
// Hand-drawn bbox-tier previews (types whose on-canvas silhouette is custom
// inline SVG rather than a shared point-generator) — simplified minis
// matching each type's real on-canvas motif (predefined-process's double
// bars, the fat arrow silhouette).
// ---------------------------------------------------------------------------

const SquareIcon = svgIcon((h) => [
  h.rect.attr("x", "4").attr("y", "4").attr("width", "12").attr("height", "12").attr("rx", "1.5").attr("stroke", "currentColor").attr("stroke-width", S),
]);
const RoundedRectIcon = svgIcon((h) => [
  h.rect.attr("x", "3.5").attr("y", "5.5").attr("width", "13").attr("height", "9").attr("rx", "1").attr("stroke", "currentColor").attr("stroke-width", S),
]);
const DiamondIcon = svgIcon((h) => [
  h.path.attr("d", "M10 3.5 16.5 10 10 16.5 3.5 10Z").attr("stroke", "currentColor").attr("stroke-width", S).attr("stroke-linejoin", "round"),
]);
const PredefinedProcessIcon = svgIcon((h) => [
  h.rect.key("box").attr("x", "3.5").attr("y", "5.5").attr("width", "13").attr("height", "9").attr("stroke", "currentColor").attr("stroke-width", S),
  h.path.key("bars").attr("d", "M6.5 5.5v9M13.5 5.5v9").attr("stroke", "currentColor").attr("stroke-width", S),
]);
const ArrowShapeRightIcon = svgIcon((h) => [
  h.path.attr("d", "M3 7.5h8v-2l6 4.5-6 4.5v-2H3Z").attr("stroke", "currentColor").attr("stroke-width", S).attr("stroke-linejoin", "round"),
]);
const ArrowShapeLeftIcon = svgIcon((h) => [
  h.path.attr("d", "M17 12.5H9v2l-6-4.5 6-4.5v2h8Z").attr("stroke", "currentColor").attr("stroke-width", S).attr("stroke-linejoin", "round"),
]);

// ---------------------------------------------------------------------------
// Entry -> preview resolution
// ---------------------------------------------------------------------------

/** Shape previews keyed by catalog entry id (icon entries resolve via glyph id below). */
const PREVIEWS_BY_ENTRY_ID: Readonly<Record<string, ShapePreviewIcon>> = {
  "shape-square": SquareIcon,
  "shape-rounded-rect": RoundedRectIcon,
  "shape-predefined-process": PredefinedProcessIcon,
  "shape-decision-diamond": DiamondIcon,
  "shape-triangle-up": TriangleUpIcon,
  "shape-triangle-down": TriangleDownIcon,
  "shape-ellipse": EllipseIcon,
  "shape-arrow-left": ArrowShapeLeftIcon,
  "shape-arrow-right": ArrowShapeRightIcon,
  "shape-octagon": OctagonIcon,
};

/** Icon previews built once per glyph. */
const GLYPH_PREVIEWS: Readonly<Record<string, ShapePreviewIcon>> = Object.fromEntries(
  (Object.keys(ICON_GLYPHS) as IconGlyphId[]).map((glyphId) => [glyphId, iconGlyphPreview(glyphId)]),
);

/** Renders nothing — only reachable for an out-of-vocabulary entry (the coverage test proves every real entry resolves). */
const EmptyPreview: ShapePreviewIcon = (h) => h.svg.attr("viewBox", "0 0 20 20").attr("fill", "none").attr("aria-hidden", "true");

/**
 * The preview view function for a catalog entry: icon entries (`objectType:
 * "icon"`) resolve by glyph id, everything else by entry id.
 */
export function shapeCatalogPreview(entry: Pick<ShapeCatalogEntry, "id" | "objectType" | "icon">): ShapePreviewIcon {
  if (entry.objectType === "icon" && entry.icon) {
    return GLYPH_PREVIEWS[entry.icon] ?? EmptyPreview;
  }
  return PREVIEWS_BY_ENTRY_ID[entry.id] ?? EmptyPreview;
}
