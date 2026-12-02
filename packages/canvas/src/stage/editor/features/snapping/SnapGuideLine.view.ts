// generated from src/stage/editor/features/snapping/SnapGuideLine.tsx@1c243caa2daba858b506de895c657be6783328d6149742ad136964b4f571c807
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { SnapGuide } from "./snapping"
import { worldToScreen, type ViewportState } from "../../../viewport"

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

export const SnapGuideLine = <M>(h: Html.H<M>, { viewport, guide }: { viewport: ViewportState; guide: SnapGuide }) => {
  if (guide.axis === "x") {
    const top = worldToScreen(viewport, { x: guide.position, y: guide.span.start });
    const bottom = worldToScreen(viewport, { x: guide.position, y: guide.span.end });
    return (
      h.div.attr("data-canvas-snap-guide", "x").style(viewStyle({
          position: "absolute",
          left: `${top.x}px`,
          top: `${Math.min(top.y, bottom.y)}px`,
          width: "1px",
          height: `${Math.abs(bottom.y - top.y)}px`,
          background: "var(--interactive-canvas-guide)",
          pointerEvents: "none",
        }))
    );
  }
  const left = worldToScreen(viewport, { x: guide.span.start, y: guide.position });
  const right = worldToScreen(viewport, { x: guide.span.end, y: guide.position });
  return (
    h.div.attr("data-canvas-snap-guide", "y").style(viewStyle({
        position: "absolute",
        left: `${Math.min(left.x, right.x)}px`,
        top: `${left.y}px`,
        width: `${Math.abs(right.x - left.x)}px`,
        height: "1px",
        background: "var(--interactive-canvas-guide)",
        pointerEvents: "none",
      }))
  );
}
