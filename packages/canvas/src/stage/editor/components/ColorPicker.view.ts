// generated from src/stage/editor/components/ColorPicker.tsx@dd767f22455495d0f8d0ae5b96174adedcf108c62e870c7db88d1ab620abd732
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { cssVar } from "@codecaine-ai/design-system"
import { resolveSwatchPreview, type CanvasColor } from "../../../theme/palette"
import { CANVAS_COLORS } from "../../../state/schema"
import { EDITOR_STYLE } from "./editor-style"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

// React's style rule: a number gets px, except on a unitless property, and an empty value is left out.
const unitless = new Set(["animationIterationCount","aspectRatio","borderImageOutset","borderImageSlice","borderImageWidth","boxFlex","boxFlexGroup","boxOrdinalGroup","columnCount","columns","flex","flexGrow","flexPositive","flexShrink","flexNegative","flexOrder","gridArea","gridRow","gridRowEnd","gridRowSpan","gridRowStart","gridColumn","gridColumnEnd","gridColumnSpan","gridColumnStart","fontWeight","lineClamp","lineHeight","opacity","order","orphans","scale","tabSize","widows","zIndex","zoom","fillOpacity","floodOpacity","stopOpacity","strokeDasharray","strokeDashoffset","strokeMiterlimit","strokeOpacity","strokeWidth"])
const viewStyle = (style: object | null | undefined): Html.Style => {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(style ?? {})) {
    if (value === null || value === undefined || typeof value === "boolean" || value === "") continue
    out[name] = typeof value === "number" && value !== 0 && !unitless.has(name) && !name.startsWith("--")
      ? `${value}px`
      : String(value).trim()
  }
  return out as Html.Style
}

export type ColorPickerProps<M> = {
  /** The current pick — rendered with a floating 2px accent outline. */
  current?: CanvasColor;
  onPick?: (color: CanvasColor) => M;
  className?: string;
  style?: Readonly<Record<string, string | number | null | undefined>>;
};

const SWATCH_DIAMETER_PX = EDITOR_STYLE.colorPopoverSwatchPx;

const SWATCH_GAP = EDITOR_STYLE.colorPopoverGap;

const POPOVER_BG = EDITOR_STYLE.selectionToolbarBg;

const SWATCH_RING = `inset 0 0 0 ${cssVar("border.width.hairline")} ${cssVar("color.border.default")}`;

const SWATCH_CONTRAST_RING = `inset 0 0 0 ${cssVar("border.width.hairline")} ${cssVar("color.border.strong")}`;

function needsContrastRing(hex: string): boolean {
  return /^#F/i.test(hex);
}

export const Swatch = <M>(h: Html.H<M>, {
  color,
  isCurrent,
  onPick,
}: {
  color: CanvasColor;
  isCurrent: boolean;
  onPick?: (color: CanvasColor) => M;
}) => {
  const hex = resolveSwatchPreview(color);
  return (
    h.button.attr("type", "button").attr("data-swatch", "").attr("data-canvas-color", viewAria(color)).attr("data-current", viewAria(isCurrent ? "true" : undefined)).attr("aria-label", viewAria(isCurrent ? `Current color ${color}` : `Color ${color}`) as Html.Attributes["aria-label"]).attr("aria-pressed", viewAria(isCurrent) as Html.Attributes["aria-pressed"]).on("click", () => onPick?.(color)).style(viewStyle({
        width: SWATCH_DIAMETER_PX,
        height: SWATCH_DIAMETER_PX,
        borderRadius: cssVar("radius.pill"),
        border: "none",
        background: hex,
        padding: 0,
        cursor: "pointer",
        boxShadow: needsContrastRing(hex) ? SWATCH_CONTRAST_RING : SWATCH_RING,
        boxSizing: "border-box",
        position: "relative",
      })).children(viewChild(isCurrent ? (
        h.span.attr("data-current-ring", "").style(viewStyle({
            position: "absolute",
            inset: -5,
            borderWidth: "2px",
            borderStyle: "solid",
            borderColor: EDITOR_STYLE.selectedOutline,
            borderRadius: cssVar("radius.base"),
            pointerEvents: "none",
          }))
      ) : null))
  );
}

export const ColorPicker = <M>(h: Html.H<M>, { current, onPick, className, style }: ColorPickerProps<M>) => {
  return (
    h.div.attr("role", "dialog").attr("aria-label", "Color picker").attr("data-canvas-color-picker", "").attr("data-theme", "dark").class(viewAttr(className)).style(viewStyle({
        display: "inline-flex",
        flexDirection: "column",
        gap: SWATCH_GAP,
        background: POPOVER_BG,
        borderRadius: EDITOR_STYLE.colorPopoverRadius,
        padding: EDITOR_STYLE.colorPopoverPaddingPx,
        boxSizing: "border-box",
        ...style,
      })).children(h.div.style(viewStyle({ display: "flex", gap: SWATCH_GAP })).attr("data-swatch-row", "1").children(viewChild(CANVAS_COLORS.map((color) => (
          Swatch(h, { color: color, isCurrent: color === current, onPick: onPick })
        )))))
  );
}
