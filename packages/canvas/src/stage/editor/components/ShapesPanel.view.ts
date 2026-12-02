// generated from src/stage/editor/components/ShapesPanel.tsx@61ab797c44581cfdf0c6ab3ea13223ef9f80620594c46ac71aacfa6083d33d47
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { cssVar } from "@codecaine-ai/design-system"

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

export const SectionHeader = <M>(h: Html.H<M>, {
  label,
  collapsed,
  onToggle,
}: {
  label: string;
  collapsed: boolean;
  onToggle: () => M;
}) => {
  return (
    h.button.attr("type", "button").attr("data-section-header", viewAria(label)).on("click", onToggle).attr("aria-expanded", viewAria(!collapsed) as Html.Attributes["aria-expanded"]).style(viewStyle({
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        width: "100%",
        background: "transparent",
        border: "none",
        padding: `${cssVar("space.1-5")} ${cssVar("space.1")}`,
        cursor: "pointer",
        fontSize: cssVar("font.size.ui-xs"),
        fontWeight: cssVar("font.weight.semibold"),
        color: cssVar("color.text.ink"),
        textTransform: "none",
      })).children(h.span.children(viewChild(label)), h.svg.attr("viewBox", "0 0 10 6").class("h-2 w-2.5").style(viewStyle({
          transform: collapsed ? "rotate(-90deg)" : "rotate(0deg)",
          transition: `transform ${cssVar("motion.duration.fast")}`,
          color: cssVar("color.text.muted"),
        })).attr("fill", "none").attr("aria-hidden", "true").children(h.path.attr("d", "M1 1 5 5 9 1").attr("stroke", "currentColor").attr("stroke-width", "1.4").attr("stroke-linecap", "round").attr("stroke-linejoin", "round")))
  );
}
