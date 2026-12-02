// generated from src/ui/icons/nucleo/hand-icon.tsx@2c175753049e24f071d8dd7d5665015379f0a453e74fb3a4dd7272de741f3089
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

export const HandIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M10.75,8.25V2.5c0-.69-.564-1.25-1.25-1.25s-1.25,.56-1.25,1.25v5.75").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"), h.path.attr("d", "M13.25,8.25V3.25c0-.69-.564-1.25-1.25-1.25s-1.25,.56-1.25,1.25v5").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"), h.path.attr("d", "M8.25,8.25V3.25c0-.69-.564-1.25-1.25-1.25s-1.25,.56-1.25,1.25V12.053").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"), h.path.attr("d", "M5.75,11.215l-1.768-2.252c-.426-.543-1.215-.635-1.755-.211s-.604,1.131-.211,1.755l2.551,3.924c.738,1.135,2,1.82,3.354,1.82h3.83c2.209,0,4-1.791,4-4V4c0-.69-.564-1.25-1.25-1.25s-1.25,.56-1.25,1.25v4.25").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"))
  );
}
