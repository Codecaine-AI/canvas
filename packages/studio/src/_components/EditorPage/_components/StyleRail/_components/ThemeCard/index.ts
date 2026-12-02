import { resolveSectionPaint, resolveShapePaint } from "@codecaine-ai/canvas";
import { CheckIcon } from "@codecaine-ai/canvas/ui/icons";
import { CANVAS_THEME_LABELS, type CanvasStyle, type CanvasThemeId } from "@codecaine-ai/canvas/style";
import type { Html } from "@effect/ui/html";
import "./styles.css";
import { PREVIEW_INKS } from "./constants";

export type ThemeCardProps<M> = {
  theme: CanvasThemeId;
  name: string;
  active: boolean;
  edited: boolean;
  style: CanvasStyle;
  onSelect: M;
};

/**
 * One theme as a radio card: a miniature board in that theme — board color
 * and grid, a top-level section with its header chip (pinned or floating), a
 * card inside it with a name and a detail line, and four palette inks — drawn
 * with the canvas package's own paint resolvers, so it shows what the theme
 * (with its edits) actually renders.
 */
export const ThemeCard = <M>(h: Html.H<M>, { theme, name, active, edited, style, onSelect }: ThemeCardProps<M>) => {
  const section = resolveSectionPaint("blue", 1, style);
  const card = resolveShapePaint("violet", style);
  const pinned = style.headerPlacement === "pinned";
  return h.label
    .class("canvas-style-theme-card")
    .attr("data-active", active ? "true" : "false")
    .attr("data-board-theme", theme)
    .children(
      h.input
        .attr("type", "radio")
        .class("canvas-style-visually-hidden")
        .attr("name", name)
        .value(theme)
        .checked(active)
        .on("change", onSelect),
      h.span
        .attr("aria-hidden", "true")
        .class("canvas-style-theme-preview")
        .style({
          backgroundColor: style.boardBackground,
          backgroundImage: `radial-gradient(circle, ${style.gridDotColor} 0.75px, transparent 0.9px)`,
        })
        .children(
          h.span
            .class("canvas-style-theme-preview-section")
            .style({ background: section.fill, borderColor: section.border })
            .children(
              h.span
                .class("canvas-style-theme-preview-chip")
                .attr("data-placement", pinned ? "pinned" : "floating")
                .style({ background: section.chipFill, borderColor: section.chipBorder })
                .children(h.span.style({ background: section.headerText })),
              h.span
                .class("canvas-style-theme-preview-card")
                .style({ background: card.fill, borderColor: card.border })
                .children(
                  h.span.key("text").style({ background: card.text }),
                  h.span.key("detail").style({ background: style.detailColor }),
                ),
            ),
          h.span.class("canvas-style-theme-preview-inks").children(
            PREVIEW_INKS.map((color) => h.span.key(color).style({ background: style.palette[color] })),
          ),
          active && h.span.class("canvas-style-theme-check").children(CheckIcon(h, { class: "h-2.5 w-2.5" })),
        ),
      h.span.class("canvas-style-theme-label").children(
        CANVAS_THEME_LABELS[theme],
        edited && h.span.class("canvas-style-theme-edited").attr("title", "This theme has overrides"),
      ),
    );
};
