// generated from src/ui/icons/custom-icons.tsx@351c5d27a5de4f30da4c753884ffb13514177ef7f7acdeb00dcbb47b862976bb
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { IconProps } from "./icon-props"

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

export const ColorSwatchIcon = <M>(h: Html.H<M>, { color = "currentColor", className, style }: IconProps & { color?: string }) => {
  return (
    h.svg.attr("viewBox", "0 0 16 16").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.circle.attr("cx", "8").attr("cy", "8").attr("r", "5.5").attr("fill", viewAttr(color)))
  );
}

export const SectionIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 112 112").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.rect.attr("x", "4").attr("y", "4").attr("width", "56").attr("height", "24").attr("rx", "4").attr("stroke", "currentColor").attr("stroke-width", "8"), h.path.attr("d", "M76 4H97C103.075 4 108 8.925 108 15V97C108 103.075 103.075 108 97 108H15C8.925 108 4 103.075 4 97V44").attr("stroke", "currentColor").attr("stroke-width", "8").attr("stroke-linecap", "butt").attr("stroke-linejoin", "round"))
  );
}

export const StickyIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M2.81,7.94 L2.81,15.25 L15.19,15.25 L15.19,2.75 L8.69,2.75").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"), h.path.attr("d", "M2.81,7.94 C3.68,5.98 6.76,2.75 8.69,2.75").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"), h.path.attr("d", "M2.81,7.94 C3.7,6.8 6.1,6.3 8.1,7.7").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"), h.path.attr("d", "M8.1,7.7 C7.5,5.55 7.75,3.75 8.69,2.75").attr("fill", "none").attr("stroke", "currentColor").attr("stroke-linecap", "round").attr("stroke-linejoin", "round").attr("stroke-width", "1.25"))
  );
}

export const ConnectorSolidLineIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M3 9H15").attr("stroke", "currentColor").attr("stroke-width", "1.6").attr("stroke-linecap", "round"))
  );
}

export const ConnectorDashedLineIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M3 9H15").attr("stroke", "currentColor").attr("stroke-width", "1.6").attr("stroke-linecap", "round").attr("stroke-dasharray", "3 2"))
  );
}

export const ConnectorNoArrowheadsIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M3 9H15").attr("stroke", "currentColor").attr("stroke-width", "1.6").attr("stroke-linecap", "round"))
  );
}

export const ConnectorArrowRightIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M3 9H12.5").attr("stroke", "currentColor").attr("stroke-width", "1.6").attr("stroke-linecap", "round"), h.path.attr("d", "M15 9L11 6.5V11.5Z").attr("fill", "currentColor"))
  );
}

export const ConnectorArrowLeftIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M5.5 9H15").attr("stroke", "currentColor").attr("stroke-width", "1.6").attr("stroke-linecap", "round"), h.path.attr("d", "M3 9L7 6.5V11.5Z").attr("fill", "currentColor"))
  );
}

export const ConnectorArrowsBothIcon = <M>(h: Html.H<M>, { className, style }: IconProps) => {
  return (
    h.svg.attr("viewBox", "0 0 18 18").class(viewAttr(className)).style(viewStyle(style)).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M5.5 9H12.5").attr("stroke", "currentColor").attr("stroke-width", "1.6").attr("stroke-linecap", "round"), h.path.attr("d", "M3 9L7 6.5V11.5Z").attr("fill", "currentColor"), h.path.attr("d", "M15 9L11 6.5V11.5Z").attr("fill", "currentColor"))
  );
}
