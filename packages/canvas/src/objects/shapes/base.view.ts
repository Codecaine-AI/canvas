// generated from src/objects/shapes/base.tsx@7e42fd6aac080b63ca69abe9566b51af1d8b61132db152bcdeb19ce3941746f5
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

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

export const StrokedBorder = <M>(h: Html.H<M>, {
  width,
  height,
  strokeWidth,
  cornerRadiusPx,
  color,
}: {
  width: number;
  height: number;
  strokeWidth: number;
  cornerRadiusPx: number;
  color: string;
}) => {
  const inset = strokeWidth / 2;
  return (
    h.svg.attr("aria-hidden", "true").class("interactive-canvas-true-outline-silhouette").attr("data-canvas-shape-silhouette", "border").attr("viewBox", viewAttr(`0 0 ${width} ${height}`)).attr("preserveAspectRatio", "none").style(viewStyle({ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible" })).children(h.rect.attr("x", viewAttr(inset)).attr("y", viewAttr(inset)).attr("width", viewAttr(Math.max(0, width - strokeWidth))).attr("height", viewAttr(Math.max(0, height - strokeWidth))).attr("rx", viewAttr(Math.max(0, cornerRadiusPx - inset))).attr("fill", "none").attr("stroke", viewAttr(color)).attr("stroke-width", viewAttr(strokeWidth)))
  );
}
