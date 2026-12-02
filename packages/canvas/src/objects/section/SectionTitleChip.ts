import type { Html } from "@effect/ui/html";
import { resolveSectionPaint, type SectionPaint } from "../../theme/palette";
import { FIRST_USE_COLORS } from "../../state/schema/object-defaults";
import type { InteractiveCanvasObject } from "../../state/schema";
import { CANVAS_MONO_FONT_STACK } from "../../theme/fonts";
import type { CanvasStyle } from "../../theme/canvas-style";
import { iconGlyphTransform } from "../shapes/icon/icon-glyphs";
import { IconGlyphElementView } from "../shapes/icon/IconShapeBody";
import {
  TITLE_CHIP,
  TITLE_CHIP_ICON,
  titleChipIconDrawing,
  titleChipLayout,
  titleChipMaxWidthPx,
  type TitleChipIconDrawing,
  type TitleChipLayout,
} from "./title-chip-layout";

/**
 * Args of {@link SectionTitleChip}. The React `bounds`, `onObjectSelect` and
 * `onObjectContextMenu` props are gone: the stage input mount resolves a
 * click or context menu on the chip from `data-canvas-section-title-chip`.
 */
export interface SectionTitleChipArgs {
  readonly section: InteractiveCanvasObject;
  readonly zoom: number;
  /** Nesting depth (1 = top-level; state/section-depth.ts) — a layer-cake chip deepens with its section. */
  readonly depth?: number | undefined;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

/**
 * Inline overrides of the chip's static CSS (objects/section/def.ts, written
 * with the figjam chip): only what the theme or the chip's content changes —
 * the pinned geometry, an icon's tighter lead padding, the header font —
 * so a figjam chip keeps exactly its original markup.
 */
function chipThemeStyle(layout: TitleChipLayout, headerText: string): Html.Style {
  const style: { -readonly [K in keyof Html.Style]: Html.Style[K] } = {};
  if (layout.placement === "pinned") {
    const { border, radius } = layout;
    style.height = `${layout.box.height}px`;
    style.borderWidth = `${border.top}px ${border.right}px ${border.bottom}px ${border.left}px`;
    style.borderRadius = `${radius.topLeft}px ${radius.topRight}px ${radius.bottomRight}px ${radius.bottomLeft}px`;
  }
  if (layout.placement === "pinned" || layout.paddingLeftPx !== TITLE_CHIP.paddingXPx) {
    style.padding = `0 ${layout.paddingRightPx}px 0 ${layout.paddingLeftPx}px`;
  }
  const font = layout.title.font;
  if (font.font === "mono") style.fontFamily = CANVAS_MONO_FONT_STACK;
  if (layout.boardTitle) style.borderWidth = "0";
  if (font.fontSizePx !== TITLE_CHIP.fontSizePx) style.fontSize = `${font.fontSizePx}px`;
  if (font.fontWeight !== TITLE_CHIP.fontWeight) style.fontWeight = String(font.fontWeight);
  if (headerText !== TITLE_CHIP.textColor) style.color = headerText;
  if (font.letterSpacingEm !== 0) style.letterSpacing = `${font.letterSpacingEm}em`;
  if (font.uppercase) style.textTransform = "uppercase";
  return style;
}

/** The header icon: a 16px bare glyph leading the chip — same primitives the static renderer draws. */
const TitleChipIcon = <M>(h: Html.H<M>, { id, drawing }: { id: string; drawing: TitleChipIconDrawing }) => {
  const { glyph } = drawing;
  const stroked = glyph.paint === "stroke";
  return h.svg
    .attr("aria-hidden", "true")
    .attr("data-canvas-section-icon", id)
    .attr("width", String(drawing.sizePx))
    .attr("height", String(drawing.sizePx))
    .attr("viewBox", `0 0 ${drawing.sizePx} ${drawing.sizePx}`)
    .style({ display: "block", flexShrink: "0", marginRight: `${TITLE_CHIP_ICON.gapPx}px`, overflow: "visible" })
    .children(
      h.g
        .attr("transform", iconGlyphTransform(glyph, glyph.offsetPx, glyph.offsetPx, glyph.sizePx))
        .attr("fill", stroked ? "none" : glyph.color)
        .attr("stroke", stroked ? glyph.color : "none")
        .attr("stroke-width", stroked ? String(glyph.strokeWidth) : undefined)
        .attr("stroke-linecap", "round")
        .attr("stroke-linejoin", "round")
        .children(glyph.elements.map((element, index) => IconGlyphElementView(h, element).key(String(index)))),
    );
};

/**
 * A section's title chip — `[icon] TITLE` (objects/section/
 * title-chip-layout.ts): floating inset in the corner, or pinned flush into
 * it (the frame is its top and left edge); counter-scaled when zoomed out,
 * ellipsized at the section's inner width. Colors come from the section
 * paint at the section's depth. Returns the chip's `<span>` builder; a caller
 * that lists chips keys it.
 */
export const SectionTitleChip = <M>(h: Html.H<M>, { section, zoom, depth = 1, style }: SectionTitleChipArgs) => {
  const canvasStyle = style;
  const paint: SectionPaint = resolveSectionPaint(
    section.color ?? FIRST_USE_COLORS.section,
    depth,
    canvasStyle,
  );
  const layout = titleChipLayout(section, canvasStyle, zoom);
  const { box, scale } = layout;
  const icon = layout.icon ? titleChipIconDrawing(layout.icon.id, paint, canvasStyle) : null;

  return h.span
    .class("interactive-canvas-section-title-chip")
    .attr("data-canvas-object-id", section.id)
    .attr("data-canvas-section-title-chip", section.id)
    .style({
      left: `${section.geometry.x + box.x}px`,
      top: `${section.geometry.y + box.y}px`,
      // The board title is a heading on the page, not a tab.
      background: layout.boardTitle ? "transparent" : paint.chipFill,
      borderColor: paint.chipBorder,
      maxWidth: `${titleChipMaxWidthPx(section.geometry.width, scale)}px`,
      pointerEvents: "auto",
      ...(scale !== 1
        ? {
            transform: `scale(${scale})`,
          }
        : {}),
      ...chipThemeStyle(layout, paint.headerText),
    })
    .children(icon && layout.icon ? TitleChipIcon(h, { id: layout.icon.id, drawing: icon }) : null, h.span(section.text));
};
