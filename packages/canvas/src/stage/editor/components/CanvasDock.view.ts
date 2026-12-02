// generated from src/stage/editor/components/CanvasDock.tsx@a010e396c673b88086793341540dd9aa3b79380570618f1fe27d8534c3ccdc18
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { EDITOR_STYLE } from "./editor-style"

// TODO(port:V-CHILD) DockGroup: the child <DockButton> is not an E1 view of this file
// TODO(port:V-CHILD) CanvasDockComponent: the child <DockGroup> is not an E1 view of this file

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

export const DockDivider = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return (
    h.div.attr("aria-hidden", "true").attr("data-divider", "").style(viewStyle({
        width: EDITOR_STYLE.dockDividerWidthPx,
        height: EDITOR_STYLE.dockDividerHeight,
        margin: `0 ${EDITOR_STYLE.dockDividerMarginXPx}px`,
        background: EDITOR_STYLE.dockDividerColor,
        flex: "0 0 auto",
      }))
  );
}
