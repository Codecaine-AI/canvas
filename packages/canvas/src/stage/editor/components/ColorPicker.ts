import type { Html } from "@effect/ui/html";
import { cssVar } from "@codecaine-ai/design-system";
import { resolveSwatchPreview, type CanvasColor } from "../../../theme/palette";
import { CANVAS_COLORS } from "../../../state/schema";
import { EDITOR_STYLE } from "./editor-style";

/**
 * ColorPicker — THE one color picker (P1, OBJECT-DEF-OVERHAUL.md D12/D17):
 * a single row of 10 hue picks, identical for every kind (shapes, stickies,
 * sections, connectors). Every swatch renders its `swatch` preview hex
 * regardless of the kind it will color; the kind's role table decides how the
 * pick maps to ink/fill/wash. The current pick wears a floating 2px
 * accent rounded-square outline, FigJam-style, and there is no custom
 * color, ever.
 *
 * Replaces ColorPalettePopover + the section-tint flyout + the connector
 * swatch flyout. Panel styling (dark popover, swatch metrics) comes from
 * editor-style.ts; the popover is dark in both app themes (its root sets
 * `data-theme="dark"`). The swatch fills are board colors, not chrome.
 *
 * API (Effect UI view function, it has no state):
 *   `ColorPicker(h, { current?, onPick?, className?, style? })`
 *   - current: the current pick (CanvasColor), drawn with the accent ring.
 *   - onPick: `(color: CanvasColor) => M`, the caller's message for a click on
 *     a swatch (React `onPick(color)`).
 *   - className / style: extra classes and inline styles on the root.
 */

export type ColorPickerArgs<M> = {
  /** The current pick — rendered with a floating 2px accent outline. */
  readonly current?: CanvasColor | undefined;
  readonly onPick?: ((color: CanvasColor) => M) | undefined;
  readonly className?: string | undefined;
  readonly style?: Html.Style | undefined;
};

const SWATCH_DIAMETER_PX = `${EDITOR_STYLE.colorPopoverSwatchPx}px`;
const SWATCH_GAP = EDITOR_STYLE.colorPopoverGap;
const POPOVER_BG = EDITOR_STYLE.selectionToolbarBg;
const SWATCH_RING = `inset 0 0 0 ${cssVar("border.width.hairline")} ${cssVar("color.border.default")}`;
const SWATCH_CONTRAST_RING = `inset 0 0 0 ${cssVar("border.width.hairline")} ${cssVar("color.border.strong")}`;

/** Near-white swatches get a stronger ring so they read against the dark panel. */
function needsContrastRing(hex: string): boolean {
  return /^#F/i.test(hex);
}

const Swatch = <M>(
  h: Html.H<M>,
  { color, isCurrent, onPick }: { color: CanvasColor; isCurrent: boolean; onPick?: ((color: CanvasColor) => M) | undefined },
) => {
  const hex = resolveSwatchPreview(color);
  const button = h.button
    .attr("type", "button")
    .attr("data-swatch", "")
    .attr("data-canvas-color", color)
    .attr("data-current", isCurrent ? "true" : undefined)
    .attr("aria-label", isCurrent ? `Current color ${color}` : `Color ${color}`)
    .attr("aria-pressed", isCurrent ? "true" : "false")
    .style({
      width: SWATCH_DIAMETER_PX,
      height: SWATCH_DIAMETER_PX,
      borderRadius: cssVar("radius.pill"),
      border: "none",
      background: hex,
      padding: "0",
      cursor: "pointer",
      boxShadow: needsContrastRing(hex) ? SWATCH_CONTRAST_RING : SWATCH_RING,
      boxSizing: "border-box",
      position: "relative",
    });
  return (onPick === undefined ? button : button.on("click", onPick(color))).children(
    isCurrent &&
      h.span.attr("data-current-ring", "").style({
        position: "absolute",
        inset: "-5px",
        borderWidth: "2px",
        borderStyle: "solid",
        borderColor: EDITOR_STYLE.selectedOutline,
        borderRadius: cssVar("radius.base"),
        pointerEvents: "none",
      }),
  );
};

export const ColorPicker = <M>(h: Html.H<M>, { current, onPick, className, style }: ColorPickerArgs<M>) =>
  h.div
    .attr("role", "dialog")
    .attr("aria-label", "Color picker")
    .attr("data-canvas-color-picker", "")
    .attr("data-theme", "dark")
    .class(className)
    .style({
      display: "inline-flex",
      flexDirection: "column",
      gap: SWATCH_GAP,
      background: POPOVER_BG,
      borderRadius: EDITOR_STYLE.colorPopoverRadius,
      padding: `${EDITOR_STYLE.colorPopoverPaddingPx}px`,
      boxSizing: "border-box",
      ...style,
    })
    .children(
      h.div
        .style({ display: "flex", gap: SWATCH_GAP })
        .attr("data-swatch-row", "1")
        .children(CANVAS_COLORS.map((color) => Swatch(h, { color, isCurrent: color === current, onPick }).key(color))),
    );
