import type { Html } from "@effect/ui/html";
import { resolveObjectStrokeWidth, resolveShapeCornerRadius } from "../../theme/tokens";
import { objectTypeDefaults } from "../../state/schema/object-defaults";
import { BBOX_OUTLINE } from "../geometry";
import { containerColorOf, type ObjectDef, type ObjectNode, type ObjectRenderArgs } from "../object-def";
import { ObjectShell, ObjectSlotText, resolveObjectRoleColors, type ResolvedShapeObjectColors } from "../object-shell";
import {
  CENTER_TEXT_SLOT,
  textPlacementName,
  type TextSlot,
} from "../text-slots";
import type { ShapeDef } from "./shape-def";
import { SHAPE_TOOLBAR } from "./toolbar";

/** The absolutely-positioned full-box layer every shape silhouette SVG sits in. */
export const SILHOUETTE_LAYER_STYLE: Html.Style = {
  position: "absolute",
  inset: "0",
  width: "100%",
  height: "100%",
  overflow: "visible",
};

/**
 * A rect-family shape's border as an SVG stroke (fractional widths outside
 * figjam — see shapeObjectDef): centered on a rect inset by half the stroke,
 * corner radius reduced by the same half, so its outer edge is exactly the
 * CSS border-box trim the button would paint — the static renderer's
 * bboxRoundedRect. The button keeps its fill; this layer paints only the line.
 */
const StrokedBorder = <M>(
  h: Html.H<M>,
  {
    width,
    height,
    strokeWidth,
    cornerRadiusPx,
    color,
  }: {
    width: number;
    height: number;
    strokeWidth: number;
    cornerRadiusPx: number;
    color: string;
  },
) => {
  const inset = strokeWidth / 2;
  return h.svg
    .attr("aria-hidden", "true")
    .class("interactive-canvas-true-outline-silhouette")
    .attr("data-canvas-shape-silhouette", "border")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("preserveAspectRatio", "none")
    .style(SILHOUETTE_LAYER_STYLE)
    .children(
      h.rect
        .attr("x", String(inset))
        .attr("y", String(inset))
        .attr("width", String(Math.max(0, width - strokeWidth)))
        .attr("height", String(Math.max(0, height - strokeWidth)))
        .attr("rx", String(Math.max(0, cornerRadiusPx - inset)))
        .attr("fill", "none")
        .attr("stroke", color)
        .attr("stroke-width", String(strokeWidth)),
    );
};

/**
 * Adapts any ShapeDef (tier-2 variant data) into an ObjectDef (tier-1
 * behavior contract) carrying the ONE shared shape behavior: standard shape
 * toolbar, full 8-handle set, in-place text editing, and
 * slot-driven text rendering (D3/D6: `object.text` renders at the def's
 * text-slot preset — objects/text-slots.ts — the same descriptor the in-place
 * editor consumes, D14). Per-shape files never mention toolbars or handles.
 */
export function shapeObjectDef(shape: ShapeDef): ObjectDef {
  const className = shape.silhouette.className
    ? `interactive-canvas-object ${shape.silhouette.className}`
    : "interactive-canvas-object";
  const buttonBorder = shape.buttonBorder ?? "painted";
  // Omitted = the "center" preset (the shape-family default); "none" = a pure
  // glyph with no visible text (also not text-editable).
  const textSlot: TextSlot | undefined =
    shape.text === "none" ? undefined : (shape.text ?? CENTER_TEXT_SLOT);

  const ShapeObjectView = <M>(h: Html.H<M>, args: ObjectRenderArgs): ObjectNode<M> => {
    const { object, hideText } = args;
    // P1/D13 — every shape (silhouettes included) takes its resolved palette
    // fill plus ink border, in the canvas style's shape fill mode (tint/card).
    const canvasStyle = args.style;
    const container = containerColorOf(args, object.id);
    const colors = resolveObjectRoleColors(object, "shape", canvasStyle, container) as ResolvedShapeObjectColors;
    const strokeWidth = resolveObjectStrokeWidth(object.style, canvasStyle);
    // A per-style trim swaps the button's border policy / paint (the slot
    // text offsets by the same border, so both read the effective policy).
    const trim = shape.silhouette.trim?.(canvasStyle);
    // Browsers snap a CSS border to whole px (Chromium paints a 1.5px border
    // 1px wide), which would thin the schematic themes' 1.5px trim next to
    // the SVG-stroked shapes and shift the slot text by the lost fraction.
    // Outside figjam (whose borders stay as they always painted), a
    // fractional border on a CSS-trimmed shape paints as an SVG stroke
    // instead — exact, and the same inset rect the static renderer draws.
    const strokedBorder =
      !trim && buttonBorder === "painted" && canvasStyle.theme !== "figjam" && !Number.isInteger(strokeWidth);
    const effectiveButtonBorder = trim?.buttonBorder ?? (strokedBorder ? "suppressed" : buttonBorder);
    // The base trim's CSS radius is `shapeCornerRadiusPx`; the rounded rect
    // (process / rectangle) takes `processCornerRadiusPx` as an inline trim —
    // only where the two differ, so the figjam DOM is untouched.
    const cornerRadiusPx = resolveShapeCornerRadius(shape.shape, canvasStyle);
    const radiusStyle: Html.Style | null =
      cornerRadiusPx !== canvasStyle.shapeCornerRadiusPx ? { borderRadius: `${cornerRadiusPx}px` } : null;
    const shellStyle = trim?.style || radiusStyle ? { ...radiusStyle, ...trim?.style } : undefined;
    const silhouette = shape.silhouette.silhouette?.(h, {
      object,
      colors,
      strokeWidth,
      canvasStyle,
      strokedBorderPx: strokedBorder ? strokeWidth : 0,
    });
    return ObjectShell(h, {
      object,
      renderShape: shape.shape,
      className,
      selected: args.selected,
      changed: args.changed,
      dropTarget: args.dropTarget,
      editable: args.editable,
      canvasStyle,
      container,
      buttonBorder: effectiveButtonBorder,
      style: shellStyle,
    }).children(
      strokedBorder &&
        StrokedBorder(h, {
          width: object.geometry.width,
          height: object.geometry.height,
          strokeWidth,
          cornerRadiusPx,
          color: colors.border,
        }),
      silhouette,
      textSlot &&
        !hideText &&
        ObjectSlotText(h, {
          object,
          slot: textSlot,
          canvasStyle,
          buttonBorder: effectiveButtonBorder,
          className:
            textPlacementName(textSlot.placement) === "below"
              ? "interactive-canvas-label-below-icon"
              : undefined,
        }),
    );
  };

  return {
    kind: shape.type,
    render: ShapeObjectView,
    css: shape.css ?? "",
    // Stamped from the schema-vocabulary defaults leaf (P4): the SAME row the
    // reducer's creation/swap paths read, so def-derived and reducer-derived
    // defaults can never drift (identity-locked by type-defaults.test.ts).
    defaults: objectTypeDefaults(shape.type),
    catalog: shape.catalog,
    colorRole: "shape",
    buttonBorder,
    // Geometric outline (D4): bbox unless the shape declares a true-outline
    // spec (which must be the same object the geometry dispatch tables use).
    outline: shape.outline ?? BBOX_OUTLINE,
    handles: "all",
    dragCapture: "none",
    textSlot,
    textEditing: { editable: Boolean(textSlot) },
    toolbar: SHAPE_TOOLBAR,
  };
}
