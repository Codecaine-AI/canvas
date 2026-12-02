// generated from src/stage/viewer/InteractiveCanvasViewer.tsx@b37be1cbdc2791c4b5acbdb84256dcd50762c65a860b73b90b487d7d2b8ab8bc
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { cssVar } from "@codecaine-ai/design-system"
import { type CanvasViewportControls } from "../../navigation/use-canvas-viewport"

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

const hairline = (color: string) => `${cssVar("border.width.hairline")} solid ${color}`;

export const ViewerNavigationControls = <M>(h: Html.H<M>, {
  zoom,
  controls,
}: {
  zoom: number;
  controls: CanvasViewportControls;
}) => {
  const buttonStyle = {
    border: 0,
    borderRadius: cssVar("radius.base"),
    background: "transparent",
    color: cssVar("color.text.body"),
    cursor: "pointer",
    height: 26,
    minWidth: 26,
    padding: "0 7px",
    fontSize: cssVar("font.size.ui-xs"),
  } as const;
  return (
    h.div.attr("role", "group").attr("aria-label", "Canvas navigation").attr("data-canvas-viewer-controls", "true").style(viewStyle({
        position: "absolute",
        right: cssVar("space.3"),
        bottom: cssVar("space.3"),
        zIndex: 10,
        display: "inline-flex",
        alignItems: "center",
        gap: cssVar("space.0-5"),
        padding: "3px 5px",
        border: hairline(cssVar("color.border.default")),
        borderRadius: cssVar("radius.base"),
        background: cssVar("color.surface.panel"),
        boxShadow: cssVar("shadow.glass"),
      })).children(h.button.attr("type", "button").attr("aria-label", "Fit canvas").on("click", controls.fit).style(viewStyle(buttonStyle)).children("Fit"), h.button.attr("type", "button").attr("aria-label", "Zoom out").on("click", controls.zoomOut).style(viewStyle(buttonStyle)).children("−"), h.button.attr("type", "button").attr("aria-label", viewAria(`Zoom level ${Math.round(zoom * 100)}%`) as Html.Attributes["aria-label"]).on("click", controls.zoomTo100).style(viewStyle({ ...buttonStyle, minWidth: 46, fontVariantNumeric: "tabular-nums" })).children(viewChild(Math.round(zoom * 100)), "%"), h.button.attr("type", "button").attr("aria-label", "Zoom in").on("click", controls.zoomIn).style(viewStyle(buttonStyle)).children("+"))
  );
}
