// generated from src/ui/icons/nucleo/copy-icon.tsx@04eb929f8792ff0f01fd2cbd981f42b22b338a9a717f15be7aaa4b57f8527182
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

export const CopyIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M2.25 6.75V13.25C2.25 14.355 3.145 15.25 4.25 15.25H11.75").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"), h.path.attr("d", "M7.25 12.25H13.75C14.8546 12.25 15.75 11.355 15.75 10.25V4.75C15.75 3.645 14.8546 2.75 13.75 2.75H7.25C6.1454 2.75 5.25 3.645 5.25 4.75V10.25C5.25 11.355 6.1454 12.25 7.25 12.25Z").attr("stroke", "currentColor").attr("stroke-width", "1.25").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("fill", "none"))
  );
}
