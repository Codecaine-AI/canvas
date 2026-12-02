// generated from src/stage/editor/features/annotate/AnnotationPopup.tsx@bf463c23ee92a3ca57c944bdd1a184a808b8905aa042eeba2ae92c9d0a97bf0c
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { cssVar } from "@codecaine-ai/design-system"
import type { CanvasPoint } from "../../../../state/geometry"
import { EDITOR_STYLE } from "../../components/editor-style"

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

export interface AnnotationHintProps {
  anchor: CanvasPoint;
  message?: string;
}

export const AnnotationHint = <M>(h: Html.H<M>, {
  anchor,
  message = "Click an object to pin a note",
}: AnnotationHintProps) => {
  return (
    h.div.attr("role", "status").attr("data-theme", "dark").class("pointer-events-none absolute z-overlay").style(viewStyle({
        left: anchor.x + 12,
        top: anchor.y + 12,
        borderRadius: cssVar("radius.base"),
        background: cssVar("color.annotation.surface"),
        color: cssVar("color.annotation.text"),
        padding: `${cssVar("space.1-5")} 9px`,
        boxShadow: EDITOR_STYLE.selectionToolbarShadow,
        fontFamily: cssVar("font.family.sans"),
        fontSize: cssVar("font.size.ui-xs"),
        fontWeight: cssVar("font.weight.medium"),
        lineHeight: 1.25,
        whiteSpace: "nowrap",
      })).children(viewChild(message))
  );
}
