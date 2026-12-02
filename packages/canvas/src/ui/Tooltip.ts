import type { Html } from "@effect/ui/html";
import { cssVar } from "@codecaine-ai/design-system";

/**
 * Tooltip — shared dark hover-label used by all FigJam trim
 * components (dock buttons, selection-toolbar controls, etc.). Dark in both
 * app themes: the root sets `data-theme="dark"` and takes the unpinned
 * design-system tokens, so the caret matches the label body.
 *
 * Ground truth: the shape picker uses a small caret to visually connect the
 * hover label to the active icon, matching FigJam's anchored tooltip feel.
 *
 * Standalone (W2-trim): no floating-ui anchoring here — callers position
 * this relative to their own trigger via a wrapping `position: relative`
 * element (see CanvasDock for the pattern).
 *
 * API: `Tooltip(h, { label, visible, placement?, align?, caretOffset?, id? })`
 * is a view function. It returns the `span[role=tooltip]` when `visible`, and
 * `null` (nothing) otherwise. The caller owns `visible` (its own hover state).
 * `caretOffset` is a CSS length; a number is px. `id` is set for
 * `aria-describedby` wiring when given.
 *
 * The React version also kept a module-level "one active tooltip" store, so a
 * newly shown tooltip hid any other still marked visible. That store was
 * window-event state outside any component; every caller drives `visible`
 * from hover on its own trigger, and one pointer hovers one trigger, so the
 * view function renders exactly what the store allowed.
 */

type TooltipPlacement = "top" | "bottom";
export type TooltipAlign = "start" | "center" | "end";

export type TooltipProps = {
  readonly label: string;
  readonly visible: boolean;
  readonly placement?: TooltipPlacement | undefined;
  readonly align?: TooltipAlign | undefined;
  readonly caretOffset?: number | string | undefined;
  /** Optional id for aria-describedby wiring by the caller. */
  readonly id?: string | undefined;
};

const TOOLTIP_BG = cssVar("color.surface.panel");
const TOOLTIP_TEXT = cssVar("color.text.ink");

/** A CSS length: React's rule, a number is px. */
function cssLength(value: number | string): string {
  return typeof value === "number" ? (value === 0 ? "0" : `${value}px`) : value;
}

function tooltipHorizontalStyle(align: TooltipAlign): Html.Style {
  if (align === "start") return { left: "0", right: "auto", transform: "none" };
  if (align === "end") return { left: "auto", right: "0", transform: "none" };
  return { left: "50%", right: "auto", transform: "translateX(-50%)" };
}

function tooltipCaretStyle(placement: TooltipPlacement, caretOffset: number | string): Html.Style {
  const base: Html.Style = {
    position: "absolute",
    left: cssLength(caretOffset),
    width: "0",
    height: "0",
    transform: "translateX(-50%)",
    pointerEvents: "none",
  };
  if (placement === "bottom") {
    return {
      ...base,
      top: "-6px",
      borderLeft: "6px solid transparent",
      borderRight: "6px solid transparent",
      borderBottom: `6px solid ${TOOLTIP_BG}`,
    };
  }
  return {
    ...base,
    bottom: "-6px",
    borderLeft: "6px solid transparent",
    borderRight: "6px solid transparent",
    borderTop: `6px solid ${TOOLTIP_BG}`,
  };
}

export const Tooltip = <M>(
  h: Html.H<M>,
  { label, visible, placement = "top", align = "center", caretOffset = "50%", id }: TooltipProps,
) => {
  if (!visible) return null;
  const root = h.span.attr("id", id);
  return root
    .attr("role", "tooltip")
    .attr("data-trim-tooltip", "")
    .attr("data-placement", placement)
    .attr("data-align", align)
    .attr("data-theme", "dark")
    .style({
      position: "absolute",
      ...tooltipHorizontalStyle(align),
      width: "max-content",
      maxWidth: "none",
      top: placement === "top" ? "auto" : "calc(100% + 8px)",
      bottom: placement === "top" ? "calc(100% + 8px)" : "auto",
      whiteSpace: "nowrap",
      overflow: "visible",
      background: TOOLTIP_BG,
      color: TOOLTIP_TEXT,
      fontSize: cssVar("font.size.ui-xs"),
      lineHeight: "16px",
      fontWeight: cssVar("font.weight.medium"),
      padding: `${cssVar("space.1")} ${cssVar("space.2")}`,
      borderRadius: cssVar("radius.base"),
      pointerEvents: "none",
      zIndex: "60",
    })
    .children(
      h.span
        .attr("aria-hidden", "true")
        .attr("data-trim-tooltip-caret", "")
        .style(tooltipCaretStyle(placement, caretOffset)),
      label,
    );
};
