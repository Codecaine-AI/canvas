// generated from src/ui/icons/nucleo/shapes-icon.tsx@d6df6028b2d05dadba4d6e83548fdd3bb031773e23d4d5b0ce9d527d4103ba41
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

export const ShapesIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.circle.attr("cx", "13.5").attr("cy", "6").attr("r", "3.25").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"), h.rect.attr("x", "4.75").attr("y", "10.75").attr("width", "5.5").attr("height", "5.5").attr("rx", "1").attr("ry", "1").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"), h.path.attr("d", "M3.818,1.99L1.189,6.498c-.194,.333,.046,.752,.432,.752H6.879c.386,0,.626-.419,.432-.752L4.682,1.99c-.193-.331-.671-.331-.864,0Z").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"))
  );
}
