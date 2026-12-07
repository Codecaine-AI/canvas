import { placeAttrs } from "@codecaine-ai/design-system/place";
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { resolveSectionColors, resolveShapePaint, resolveStickyPaint } from "../theme/palette";
import { resolveObjectStrokeWidth } from "../theme/tokens";
import { DEFAULT_CANVAS_STYLE, type CanvasStyle } from "../theme/canvas-style";
import { FIRST_USE_COLORS } from "../state/schema/object-defaults";
import type { CanvasColor, InteractiveCanvasObject } from "../state/schema";
import type {
  ObjectButtonBorderPolicy,
  ObjectColorRole,
  ObjectNode,
  RenderObjectShape,
} from "./object-def";
import {
  OBJECT_TEXT_COLOR,
  resolveTextSlot,
  slotLineHeightPx,
  textPlacementName,
  textSlotClampLineCount,
  type TextSlot,
} from "./text-slots";

export { textSlotClampLineCount };

/**
 * Shared shell for registry-driven object views: the outer `<button>`, style
 * resolvers, and slot text helpers every object kind renders through.
 * Includes positioning style and docs-targeting/data attributes. Per-kind
 * defs compose it; ObjectShape's own generic fallback (for render shapes with
 * no registered def) composes this same shared code too.
 *
 * The views carry no pointer handlers: the stage input mount resolves a hit
 * from `data-canvas-object-id` (CONTRACT 4).
 */

/**
 * A number style value in px, written the way React wrote one (`0` stays
 * bare). A value React got as a template string keeps its template instead.
 */
export const px = (value: number): string => (value === 0 ? "0" : `${value}px`);

/**
 * An object's color pick resolved through its def's palette role table (P1,
 * OBJECT-DEF-OVERHAUL.md §3.2/§3.5): one fill, an optional role border
 * (stickies suppress the button border with null), and the text color —
 * the style's name color (D8: one text color, never derived per pick).
 * Shape-role colors always carry an ink border.
 */
export type ResolvedObjectColors = {
  fill: string;
  border: string | null;
  text: string;
};

export type ResolvedShapeObjectColors = ResolvedObjectColors & { border: string };

/**
 * Resolves `object.color` through the given role's palette cells (P1) under
 * the workspace canvas style. Absent color = the kind's first-use default
 * (D17) — visually identical to a freshly stamped default pick. Shapes take
 * theme/palette.ts resolveShapePaint (`tint`: the pastel fill + ink border;
 * `card`: the card fill + ink border) and stickies the sticky paint's fill.
 * Sections resolve the flat role table: fill = tint and border = chip fill
 * (per §3.2, the section border IS the title chip's fill color) — the
 * section def paints its own themed frame. Under the default style every
 * value is the figjam table's.
 */
export function resolveObjectRoleColors(
  object: Pick<InteractiveCanvasObject, "color">,
  role: ObjectColorRole,
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
  /** The color of the section the object sits in (state/section-depth.ts sectionContainerColorMap). */
  container: CanvasColor | null = null,
): ResolvedObjectColors {
  if (role === "sticky") {
    return {
      fill: resolveStickyPaint(object.color ?? FIRST_USE_COLORS.sticky, canvasStyle, container).fill,
      border: null,
      text: canvasStyle.textColor,
    };
  }
  if (role === "section") {
    const section = resolveSectionColors(object.color ?? FIRST_USE_COLORS.section);
    return { fill: section.tint, border: section.chip.fill, text: OBJECT_TEXT_COLOR };
  }
  const shape = resolveShapePaint(object.color ?? FIRST_USE_COLORS.shape, canvasStyle, container);
  return { fill: shape.fill, border: shape.border, text: shape.text };
}

/**
 * The CSS border width an object's button paints (logical px): 0 when the
 * def suppresses the button border, the section frame width (per-object
 * `style.strokeWidth`, else `canvasStyle.sectionBorderWidthPx`; dashed/none
 * frames paint via SVG or not at all) for sections, and the shape stroke
 * (resolveObjectStrokeWidth) for bordered shape roles.
 */
export function resolveObjectBorderWidth(
  object: InteractiveCanvasObject,
  colorRole: ObjectColorRole = "shape",
  buttonBorder: ObjectButtonBorderPolicy = "painted",
  options?: { defaultSectionBorderWidthPx?: number },
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
): number {
  if (buttonBorder === "suppressed") return 0;
  if (colorRole === "section") {
    const borderStyle = object.style?.strokeStyle ?? "solid";
    if (borderStyle === "none" || borderStyle === "dashed") return 0;
    return (
      object.style?.strokeWidth ??
      options?.defaultSectionBorderWidthPx ??
      canvasStyle.sectionBorderWidthPx
    );
  }
  const colors = resolveObjectRoleColors(object, colorRole, canvasStyle);
  return colors.border === null ? 0 : resolveObjectStrokeWidth(object.style, canvasStyle);
}

function objectStyle(
  object: InteractiveCanvasObject,
  colorRole: ObjectColorRole = "shape",
  buttonBorder: ObjectButtonBorderPolicy = "painted",
  canvasStyle: CanvasStyle = DEFAULT_CANVAS_STYLE,
  container: CanvasColor | null = null,
): Html.Style {
  const colors = resolveObjectRoleColors(object, colorRole, canvasStyle, container);
  const borderWidth = resolveObjectBorderWidth(object, colorRole, buttonBorder, undefined, canvasStyle);
  return {
    left: `${object.geometry.x}px`,
    top: `${object.geometry.y}px`,
    width: `${object.geometry.width}px`,
    height: `${object.geometry.height}px`,
    background: colors.fill,
    borderColor: colors.border ?? "transparent",
    // Bordered picks carry the canvas style's shape border (or the object's
    // own strokeWidth); suppressed button borders render width 0.
    borderWidth: px(borderWidth),
    color: colors.text,
    // W4 z-layering (see the connector <svg> comment in CanvasStage): non-
    // section shapes paint above the connector layer (z 1); sections render
    // via their own def (explicit z 0) below it.
    zIndex: "2",
  };
}

/** Args of {@link ObjectShell}. */
export interface ObjectShellArgs {
  readonly object: InteractiveCanvasObject;
  /** The effective render shape stamped on `data-canvas-object-shape`. */
  readonly renderShape: RenderObjectShape;
  readonly className: string;
  readonly selected: boolean;
  readonly changed: boolean;
  readonly dropTarget?: boolean | undefined;
  readonly editable?: boolean | undefined;
  /** The resolved canvas style the fill/border resolve under. */
  readonly canvasStyle: CanvasStyle;
  /** The color of the section the object sits in (null outside every section). */
  readonly container: CanvasColor | null;
  /** Palette role table the shell's fill/border resolve through (defaults to "shape"). */
  readonly colorRole?: ObjectColorRole | undefined;
  /** Whether the outer button itself contributes a CSS border/padding-box inset. */
  readonly buttonBorder?: ObjectButtonBorderPolicy | undefined;
  /** A kind's own inline trim merged over the resolved object style (the card sticky's edges). */
  readonly style?: Html.Style | undefined;
}

/**
 * The generic object button: identical attribute set (and order) to the one
 * the original pre-registry ObjectShape rendered, so every kind keeps
 * byte-identical DOM. Returns the builder: the caller adds the children.
 */
export const ObjectShell = <M>(h: Html.H<M>, args: ObjectShellArgs): ObjectNode<M> => {
  const { object, colorRole = "shape", buttonBorder = "painted" } = args;
  const base = objectStyle(object, colorRole, buttonBorder, args.canvasStyle, args.container);
  return h.button
    .attr("type", "button")
    .attrs(placeAttrs("canvas-object", object.id))
    .class(args.className)
    .attr("data-docs-target", "true")
    .attr("data-docs-target-type", `canvas-${object.type}`)
    .attr("data-source-id", object.id)
    .attr("data-docs-target-label", `canvas: ${object.text || object.type}`)
    .attr("data-canvas-object-id", object.id)
    .attr("data-canvas-object-type", object.type)
    .attr("data-canvas-object-shape", args.renderShape)
    .attr("data-selected", args.selected ? "true" : undefined)
    .attr("data-changed", args.changed ? "true" : undefined)
    .attr("data-drop-target", args.dropTarget ? "true" : undefined)
    .attr("data-editable", args.editable ? "true" : undefined)
    .attr("aria-label", object.text || object.type)
    .style(args.style ? { ...base, ...args.style } : base);
};

/** Maps a slot's vertical anchoring to the flex-column justification of the block. */
const SLOT_JUSTIFY: Record<TextSlot["verticalAlign"], string> = {
  top: "flex-start",
  center: "center",
  bottom: "flex-end",
};

/** Args of {@link ObjectSlotText}. */
export interface ObjectSlotTextArgs<M> {
  readonly object: InteractiveCanvasObject;
  readonly slot: TextSlot;
  /** The resolved canvas style the slot typography resolves under. */
  readonly canvasStyle: CanvasStyle;
  /** Extra class(es) for the inner text span (legacy hooks kept for tests/CSS). */
  readonly className?: string | undefined;
  /** Palette role table the containing button resolves through (defaults to "shape"). */
  readonly colorRole?: ObjectColorRole | undefined;
  /** Whether the containing button contributes a CSS border/padding-box inset. */
  readonly buttonBorder?: ObjectButtonBorderPolicy | undefined;
  /** Opt-in clamp for child-rendered content such as sticky markdown. */
  readonly clampChildrenToSlot?: boolean | undefined;
  /** Overrides the default plain-text rendering (sticky passes its markdown lines). */
  readonly children?: View.Children<M, never> | undefined;
}

/**
 * At-rest slot text (D3/D6): renders `object.text` absolutely positioned at
 * the def's resolved text-slot rect with the slot's typography. The in-place
 * editor (stage/editor/features/text-editing) positions and styles itself from the
 * SAME resolved slot, so editing is WYSIWYG for every kind that renders
 * through this view (D14).
 *
 * A node shows its name only: a stored `detail` (older boards) never paints.
 *
 * `children` overrides the default plain-text rendering (sticky passes its
 * markdown lines) while keeping the shared rect/typography plumbing.
 */
export const ObjectSlotText = <M>(h: Html.H<M>, args: ObjectSlotTextArgs<M>) => {
  const { object, slot, canvasStyle, className, children } = args;
  const colorRole = args.colorRole ?? "shape";
  const buttonBorder = args.buttonBorder ?? "painted";
  const resolved = resolveTextSlot(slot, object, 1, { canvasStyle });
  const { rect, typography } = resolved;
  // Absolute children position from the button's padding edge, so the
  // border-box slot rect shifts back by the painted border width.
  const borderInset = resolveObjectBorderWidth(object, colorRole, buttonBorder, undefined, canvasStyle);
  const placementName = textPlacementName(slot.placement);
  const isBelowPlacement = placementName === "below";
  const hasName = children !== undefined || object.text !== "";
  if (resolved.hidden) return null;
  if (!hasName) return null;
  const clampLineHeightPx = slotLineHeightPx(typography);
  const clampLines = textSlotClampLineCount(rect.height, clampLineHeightPx);
  const shouldClampContent = !isBelowPlacement && (children === undefined || args.clampChildrenToSlot === true);
  const clampMaxHeightPx = clampLines * clampLineHeightPx;
  return h.span
    .class("interactive-canvas-object-text-slot")
    .attr("data-canvas-text-slot", placementName)
    .style({
      position: "absolute",
      left: `${rect.x - borderInset}px`,
      top: `${rect.y - borderInset}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      display: "flex",
      flexDirection: "column",
      justifyContent: SLOT_JUSTIFY[resolved.verticalAlign],
      overflow: isBelowPlacement ? "visible" : "hidden",
      pointerEvents: isBelowPlacement ? "auto" : "none",
      zIndex: "1",
    })
    .children(
      h.span
        .class(className ? `interactive-canvas-object-label ${className}` : "interactive-canvas-object-label")
        .style({
          display: shouldClampContent ? "-webkit-box" : "block",
          width: "100%",
          whiteSpace: "pre-wrap",
          overflowWrap: "break-word",
          overflow: isBelowPlacement ? "visible" : "hidden",
          ...(shouldClampContent
            ? {
                webkitBoxOrient: "vertical",
                webkitLineClamp: String(clampLines),
                maxHeight: `${clampMaxHeightPx}px`,
                textOverflow: "ellipsis",
              }
            : null),
          fontSize: `${typography.fontSizePx}px`,
          fontWeight: String(typography.fontWeight),
          lineHeight: typography.lineHeight,
          textAlign: typography.textAlign,
          color: typography.color,
          ...(typography.fontFamily ? { fontFamily: typography.fontFamily } : null),
        })
        .children(children ?? object.text),
    );
};

// (EdgePorts died in P3: connection affordances render as the screen-space
// AnchorDots overlay at the def-derived anchor positions, D5/D15.)
