import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { cssVar } from "@codecaine-ai/design-system";
import { EDITOR_STYLE } from "./editor-style";
import { Tooltip } from "../../../ui/Tooltip";
import { ConnectorIcon, CursorIcon, HandIcon, SectionIcon, ShapesIcon, StickyIcon } from "../../../ui/icons";

/**
 * CanvasDock — the rounded bottom dock (light chrome: follows the app theme).
 *
 * Geometry/behavior source: board-design-reference/analysis/figjam-bottom-dock-spec.md
 *   - Content-fit width, EDITOR_STYLE.dockHeightPx logical height, the
 *     design-system radius.
 *   - Panel surface, glass shadow.
 *   - 6 buttons in 2 groups with faint vertical dividers.
 *   - Rest: body-text glyphs. Hover: the hover fill. Active: a solid accent
 *     tile (EDITOR_STYLE.activeBg) under the on-solid glyph (activeGlyph).
 *   - `activeTool` is nullable — null means no button is highlighted. The
 *     dock does NOT track "last selected tool" internally; the consumer
 *     (the editor) is the single source of truth for which tool (if any) is
 *     active.
 *
 * Positioning: this component renders only the pill itself, sized to its
 * exact logical px. The consumer is responsible for bottom-centering it
 * (e.g. `position: absolute; left: 50%; bottom: 24px; transform:
 * translateX(-50%)`) — no positioning assumptions are baked in here.
 *
 * Effect UI component API (`CanvasDock(h, { props, onEmit })`):
 *   - props: `activeTool?: ToolId | null` (null/absent: no active button),
 *     `disabled?: boolean`, `className?: string`.
 *   - events (React callback -> event):
 *       onSelectTool(tool) -> `SelectedTool { tool }`
 *       onOpenShapes()     -> `RequestedOpenShapes {}` (the shapes button
 *                             emits it first, then `SelectedTool { tool: "shapes" }`)
 *   - no slots. The Model holds only the hovered button (tooltip + hover fill).
 *   - DOM: the React fragment `<style data-dock-icon-styles/>` + toolbar is one
 *     root here (a view has one root): the `<style>` is the toolbar's first
 *     child. It is display:none, so layout and the ARIA tree are unchanged.
 */

const TOOL_IDS = ["select", "hand", "shapes", "connector", "section", "sticky"] as const;
export type ToolId = (typeof TOOL_IDS)[number];
const ToolIdSchema = Schema.Literals(TOOL_IDS);

const CanvasDockProps = Schema.Struct({
  /** Currently active tool, or null when no dock button should show the active state. */
  activeTool: Schema.optionalKey(Schema.NullOr(ToolIdSchema)),
  disabled: Schema.optionalKey(Schema.Boolean),
  className: Schema.optionalKey(Schema.String),
});
export type CanvasDockProps = typeof CanvasDockProps.Type;

const CanvasDockModel = Schema.Struct({ hoveredTool: Schema.NullOr(ToolIdSchema) });

const CanvasDockMessage = UiSchema.TaggedEnum({
  EnteredDockButton: { tool: ToolIdSchema },
  LeftDockButton: { tool: ToolIdSchema },
  CancelledDockButtonPointer: { tool: ToolIdSchema },
  BlurredDockButton: { tool: ToolIdSchema },
  ClickedDockButton: { tool: ToolIdSchema },
});
type CanvasDockMessage = typeof CanvasDockMessage.Type;

export const CanvasDockEvents = UiSchema.TaggedEnum({
  SelectedTool: { tool: ToolIdSchema },
  RequestedOpenShapes: {},
});
export type CanvasDockEvents = typeof CanvasDockEvents.Type;

const CanvasDockDef = Html.component({
  name: "CanvasDock",
  props: CanvasDockProps,
  model: CanvasDockModel,
  message: CanvasDockMessage,
  events: CanvasDockEvents,
});

type DockIcon = typeof StickyIcon;

type DockButtonSpec = {
  tool: ToolId;
  label: string;
  tooltip: string;
  Icon: DockIcon;
};

const GROUP_A: DockButtonSpec[] = [
  { tool: "sticky", label: "Sticky note", tooltip: "Sticky note — ⌘A", Icon: StickyIcon },
  { tool: "section", label: "Section", tooltip: "Section — A", Icon: SectionIcon },
  { tool: "shapes", label: "Shapes", tooltip: "Shapes — S", Icon: ShapesIcon },
];

const GROUP_B: DockButtonSpec[] = [
  { tool: "select", label: "Select", tooltip: "Select — D", Icon: CursorIcon },
  { tool: "hand", label: "Hand", tooltip: "Hand — F", Icon: HandIcon },
  { tool: "connector", label: "Connector", tooltip: "Connector — G", Icon: ConnectorIcon },
];

const HOVER_BG = EDITOR_STYLE.dockHoverBg;
const ACTIVE_BG = EDITOR_STYLE.activeBg;
const GLYPH_COLOR = EDITOR_STYLE.dockGlyphColor;
const ACTIVE_GLYPH_COLOR = EDITOR_STYLE.activeGlyph;
const DOCK_ICON_STYLES = `
.canvas-dock-icon:not(.canvas-dock-icon--section) :is(path, line, polyline, rect, circle) {
  stroke-width: ${EDITOR_STYLE.dockNucleoIconStrokeWidthPx} !important;
}

.canvas-dock-icon.canvas-dock-icon--sticky :is(path, line) {
  stroke-width: ${EDITOR_STYLE.dockStickyIconStrokeWidthPx} !important;
}

.canvas-dock-icon--section :is(path, rect) {
  stroke-width: ${EDITOR_STYLE.dockSectionIconStrokeWidthPx} !important;
}
`;

const clearHover = (hovered: ToolId | null, tool: ToolId): ToolId | null => (hovered === tool ? null : hovered);

const DockButton = CanvasDockDef.fragment((h, spec: DockButtonSpec, isActive: boolean, hovered: boolean) => {
  const { Icon, label, tool, tooltip } = spec;
  const buttonDisabled = h.props.disabled ?? false;
  const iconSize = tool === "sticky" ? `${EDITOR_STYLE.dockStickyIconSizePx}px` : EDITOR_STYLE.dockIconSize;
  const bg = isActive ? ACTIVE_BG : hovered && !buttonDisabled ? HOVER_BG : "transparent";
  const glyphColor = isActive ? ACTIVE_GLYPH_COLOR : GLYPH_COLOR;
  return h.div
    .style({ position: "relative", display: "inline-flex" })
    .on("pointerenter", CanvasDockMessage.EnteredDockButton({ tool }))
    .on("pointerleave", CanvasDockMessage.LeftDockButton({ tool }))
    .on("pointercancel", CanvasDockMessage.CancelledDockButtonPointer({ tool }))
    .children(
      h.button
        .attr("type", "button")
        .attr("data-dock-tool", tool)
        .attr("data-active", isActive ? "true" : "false")
        .attr("aria-label", label)
        .attr("aria-pressed", isActive ? "true" : "false")
        .attr("aria-disabled", buttonDisabled ? "true" : "false")
        .disabled(buttonDisabled)
        .on("blur", CanvasDockMessage.BlurredDockButton({ tool }))
        .on("click", CanvasDockMessage.ClickedDockButton({ tool }))
        .style({
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: EDITOR_STYLE.dockButtonSize,
          height: EDITOR_STYLE.dockButtonSize,
          borderRadius: EDITOR_STYLE.dockButtonRadius,
          border: "none",
          background: bg,
          color: glyphColor,
          cursor: buttonDisabled ? "default" : "pointer",
          opacity: buttonDisabled ? "0.4" : "1",
          padding: "0",
          transition: `background-color 80ms ${cssVar("motion.easing.decelerate")}`,
        })
        .children(
          Icon(h, {
            class: `canvas-dock-icon canvas-dock-icon--${tool}`,
            style: { width: iconSize, height: iconSize },
          }),
        ),
      Tooltip(h, { label: tooltip, visible: hovered, placement: "top" }),
    );
});

const DockGroup = CanvasDockDef.fragment((h, buttons: DockButtonSpec[], hoveredTool: ToolId | null) =>
  h.div
    .style({ display: "flex", alignItems: "center", gap: `${EDITOR_STYLE.dockGroupGapPx}px` })
    .attr("data-dock-group", "")
    .children(
      buttons.map((spec) => DockButton(h, spec, h.props.activeTool === spec.tool, hoveredTool === spec.tool).key(spec.tool)),
    ),
);

const DockDivider = <M>(h: Html.H<M>) =>
  h.div.attr("aria-hidden", "true").attr("data-divider", "").style({
    width: `${EDITOR_STYLE.dockDividerWidthPx}px`,
    height: EDITOR_STYLE.dockDividerHeight,
    margin: `0 ${EDITOR_STYLE.dockDividerMarginXPx}px`,
    background: EDITOR_STYLE.dockDividerColor,
    flex: "0 0 auto",
  });

export const CanvasDock = CanvasDockDef.make({
  init: () => ({ hoveredTool: null }),
  update: {
    EnteredDockButton: ($, { tool }) => $.evolve({ hoveredTool: tool }),
    LeftDockButton: ($, { tool }) => $.evolve({ hoveredTool: (hovered) => clearHover(hovered, tool) }),
    CancelledDockButtonPointer: ($, { tool }) => $.evolve({ hoveredTool: (hovered) => clearHover(hovered, tool) }),
    BlurredDockButton: ($, { tool }) => $.evolve({ hoveredTool: (hovered) => clearHover(hovered, tool) }),
    ClickedDockButton: ($, { tool }) => {
      const step = $.evolve({ hoveredTool: (hovered) => clearHover(hovered, tool) });
      if ($.props.disabled === true) return step;
      return tool === "shapes"
        ? step.emit(CanvasDockEvents.RequestedOpenShapes(), CanvasDockEvents.SelectedTool({ tool }))
        : step.emit(CanvasDockEvents.SelectedTool({ tool }));
    },
  },
  view: (h, model) =>
    h.div
      .attr("role", "toolbar")
      .attr("aria-label", "FigJam tools")
      .attr("data-figjam-dock", "")
      .class(h.props.className)
      .style({
        width: "fit-content",
        height: `${EDITOR_STYLE.dockHeightPx}px`,
        borderRadius: EDITOR_STYLE.dockRadius,
        background: EDITOR_STYLE.bottomToolbarBg,
        boxShadow: EDITOR_STYLE.dockShadow,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: `0 ${EDITOR_STYLE.dockPaddingXPx}px`,
        boxSizing: "border-box",
      })
      .children(
        h.el("style").key("icon-styles").attr("data-dock-icon-styles", "").children(DOCK_ICON_STYLES),
        h.div
          .key("groups")
          .style({ display: "flex", alignItems: "center" })
          .children(
            DockGroup(h, GROUP_A, model.hoveredTool).key("a"),
            DockDivider(h).key("divider"),
            DockGroup(h, GROUP_B, model.hoveredTool).key("b"),
          ),
      ),
});
