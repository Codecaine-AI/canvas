// generated from src/ui/icons/nucleo/bold-icon.tsx@ad72ee073825c1e888bed8216604dbbe177c681414579b733b0619ea75678660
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

export const BoldIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M6.75 2.25H10C11.795 2.25 13.25 3.71 13.25 5.5C13.25 7.29 11.795 8.75 10 8.75H6.75").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"), h.path.attr("d", "M6.75 8.75H10.75C12.683 8.75 14.25 10.3199 14.25 12.25C14.25 14.1801 12.683 15.75 10.75 15.75H6.75").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"), h.path.attr("d", "M6.75 15.75H4.75C4.198 15.75 3.75 15.3 3.75 14.75V3.25C3.75 2.7 4.198 2.25 4.75 2.25H6.75V15.75Z").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"))
  );
}
