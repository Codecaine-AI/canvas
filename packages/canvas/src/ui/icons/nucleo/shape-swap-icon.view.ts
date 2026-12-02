// generated from src/ui/icons/nucleo/shape-swap-icon.tsx@b75f2b536c21b848eeb7f65c6a0267a29a88e707d18d3de64629684b987e5c24
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { IconProps } from "../icon-props"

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

export const ShapeSwapIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M4.25 16.25C5.2165 16.25 6 15.4683 6 14.5C6 13.5317 5.2165 12.75 4.25 12.75C3.2835 12.75 2.5 13.5317 2.5 14.5C2.5 15.4683 3.2835 16.25 4.25 16.25Z").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"), h.path.attr("d", "M13.75 5.25C14.7165 5.25 15.5 4.4683 15.5 3.5C15.5 2.5317 14.7165 1.75 13.75 1.75C12.7835 1.75 12 2.5317 12 3.5C12 4.4683 12.7835 5.25 13.75 5.25Z").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"), h.path.attr("d", "M1.76501 7.26001L4.25801 9.75L6.75002 7.26001").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"), h.path.attr("d", "M16.235 10.74L13.742 8.25L11.25 10.74").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"), h.path.attr("d", "M4.25 9.75V5.25C4.25 4.14 5.145 3.25 6.25 3.25H9").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"), h.path.attr("d", "M13.75 8.25V12.75C13.75 13.86 12.855 14.75 11.75 14.75H9").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"))
  );
}
