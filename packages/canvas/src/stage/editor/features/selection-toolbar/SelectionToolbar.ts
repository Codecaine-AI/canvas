import { UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { cssVar } from "@codecaine-ai/design-system";
import { EDITOR_STYLE } from "../../components/editor-style";
import { Tooltip } from "../../../../ui/Tooltip";
import {
  ColorSwatchIcon,
  ConnectorArrowLeftIcon,
  ConnectorArrowRightIcon,
  ConnectorArrowsBothIcon,
  ConnectorDashedLineIcon,
  ConnectorNoArrowheadsIcon,
  ConnectorSolidLineIcon,
  FitToContentIcon,
  LockIcon,
  NoStrokeIcon,
  ShapesIcon,
  TypeIcon,
} from "../../../../ui/icons";

/**
 * SelectionToolbar — the dark floating pill shown above a selection.
 *
 * Ground truth: board-design-reference/analysis/figjam-trim-catalog.md
 * section 2 (selection-specific control sets). The host is FigJam-scale
 * trim: a 48px dark rounded rectangle with 36px controls and
 * action-specific presentation supplied by the layer. It stays dark in both
 * app themes: the root sets `data-theme="dark"` and takes the unpinned
 * design-system tokens (panel surface, glass shadow).
 *
 * A DUMB HOST: callers pass the icon-free `controls` spec list resolved from
 * the object registry (objects/ defs are the source of truth for which
 * controls each selection kind gets), and this component resolves each action
 * id to its icon via ACTION_ICONS.
 *
 * API (Effect UI component):
 * - props: `controls` (ToolbarControlSpec[]), `variantLabel?` (feeds
 *   `data-variant` and the aria label), `controlState?` (per-action
 *   ToolbarControlState), `activeFlyout?` (string | null: the open flyout's
 *   action when the host owns it; leave it out and each flyout control keeps
 *   its own open state), `className?`.
 * - events (React prop -> event): `onAction(action)` -> `RequestedAction { action }`.
 *   The React toolbar never passed the optional `value`, so the event has none.
 * - slots: none.
 * - Its own state: the hovered control (tooltip + hover fill) and, without
 *   `activeFlyout`, the open flyout controls.
 * - The React `style` prop is gone (no consumer passed it). The entrance
 *   keyframes (`SELECTION_TOOLBAR_ANIMATION_STYLES`) are drawn by the host
 *   (SelectionToolbarLayer) in a `<style>` sibling, where the React pill drew
 *   them: a component draws one root.
 */

export type SelectionToolbarActionId =
  | "shape-swap"
  | "color"
  | "text"
  | "section-border-style"
  | "rename"
  | "fit-children"
  | "lock"
  | "dash"
  | "arrowhead";

const ToolbarControlStateSchema = Schema.Struct({
  /** Highlighted control state (for example, locked). */
  active: Schema.optionalKey(Schema.Boolean),
  /** Disabled control state (rendered muted and does not invoke actions). */
  disabled: Schema.optionalKey(Schema.Boolean),
  /** "color" action swatch color; other actions use it as icon color. */
  color: Schema.optionalKey(Schema.String),
  /** Per-action icon variant key resolved through ACTION_ICON_VARIANTS. */
  variant: Schema.optionalKey(Schema.String),
  /** Tooltip and aria-label override. */
  label: Schema.optionalKey(Schema.String),
});
export type ToolbarControlState = typeof ToolbarControlStateSchema.Type;

/** The Schema of objects/object-def.ts `ToolbarControlSpec`. */
export const ToolbarControlSpecSchema = Schema.Struct({
  action: Schema.String,
  label: Schema.String,
  hasFlyout: Schema.optionalKey(Schema.Boolean),
  text: Schema.optionalKey(Schema.String),
  dividerAfter: Schema.optionalKey(Schema.Boolean),
});

const ToolbarControlStateMapSchema = Schema.Record(Schema.String, ToolbarControlStateSchema);

export const SelectionToolbarProps = Schema.Struct({
  controls: Schema.Array(ToolbarControlSpecSchema),
  variantLabel: Schema.optionalKey(Schema.String),
  controlState: Schema.optionalKey(ToolbarControlStateMapSchema),
  activeFlyout: Schema.optionalKey(Schema.NullOr(Schema.String)),
  className: Schema.optionalKey(Schema.String),
});
export type SelectionToolbarProps = typeof SelectionToolbarProps.Type;

const SelectionToolbarModel = Schema.Struct({
  /** The control under the pointer: it shows its tooltip and hover fill. */
  hovered: Schema.NullOr(Schema.String),
  /** Flyout controls opened by their own clicks (only without `activeFlyout`). */
  open: Schema.Array(Schema.String),
});
type SelectionToolbarModel = typeof SelectionToolbarModel.Type;

const SelectionToolbarMessage = UiSchema.TaggedEnum({
  EnteredControl: { action: Schema.String },
  LeftControl: { action: Schema.String },
  CancelledControlPointer: { action: Schema.String },
  BlurredControl: { action: Schema.String },
  ClickedControl: { action: Schema.String },
});

export const SelectionToolbarEvents = UiSchema.TaggedEnum({
  RequestedAction: { action: Schema.String },
});
export type SelectionToolbarEvents = typeof SelectionToolbarEvents.Type;

type ToolbarIcon = <M>(h: Html.H<M>, args: { readonly class?: string }) => View.Content<M>;

/**
 * Icon resolution for registry-driven (icon-free) control specs: each action
 * id maps 1:1 onto the icon measured for it in figjam-trim-catalog.md
 * section 2. "color" additionally keeps its special current-color swatch
 * rendering inside the control.
 */
const ACTION_ICONS: Readonly<Record<string, ToolbarIcon>> = {
  "shape-swap": ShapesIcon,
  color: ColorSwatchIcon,
  text: TypeIcon,
  "section-border-style": ConnectorSolidLineIcon,
  rename: TypeIcon,
  "fit-children": FitToContentIcon,
  lock: LockIcon,
  dash: ConnectorSolidLineIcon,
  arrowhead: ConnectorArrowRightIcon,
};

const ACTION_ICON_VARIANTS: Readonly<Record<string, Readonly<Record<string, ToolbarIcon>>>> = {
  "section-border-style": {
    solid: ConnectorSolidLineIcon,
    dashed: ConnectorDashedLineIcon,
    none: NoStrokeIcon,
  },
  dash: { solid: ConnectorSolidLineIcon, dashed: ConnectorDashedLineIcon },
  arrowhead: {
    none: ConnectorNoArrowheadsIcon,
    forward: ConnectorArrowRightIcon,
    back: ConnectorArrowLeftIcon,
    both: ConnectorArrowsBothIcon,
  },
};

/** Fallback for out-of-vocabulary action ids in a registry-supplied spec. */
const BlankIcon: ToolbarIcon = (h, { class: className }) => h.span.class(className);

const TOOLBAR_HEIGHT = EDITOR_STYLE.selectionToolbarHeight;
const TOOLBAR_BG = EDITOR_STYLE.selectionToolbarBg;
const TOOLBAR_ENTER_ANIMATION_NAME = "canvas-selection-toolbar-enter";
const TOOLBAR_ENTER_ANIMATION = `${TOOLBAR_ENTER_ANIMATION_NAME} 140ms cubic-bezier(0.22, 1, 0.36, 1) both`;

/** The pill's entrance keyframes; the host draws them in a `<style>` beside the pill. */
export const SELECTION_TOOLBAR_ANIMATION_STYLES = `
@keyframes ${TOOLBAR_ENTER_ANIMATION_NAME} {
  from {
    opacity: 0;
    transform: translate3d(0, 6px, 0);
  }

  to {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  [data-selection-toolbar] {
    animation-duration: 1ms !important;
  }
}
`;

const SelectionToolbarDef = Html.component({
  name: "SelectionToolbar",
  props: SelectionToolbarProps,
  model: SelectionToolbarModel,
  message: SelectionToolbarMessage,
  events: SelectionToolbarEvents,
});

type SpecOf = SelectionToolbarProps["controls"][number];

const hasFlyout = (controls: SelectionToolbarProps["controls"], action: string): boolean =>
  controls.some((control) => control.action === action && control.hasFlyout === true);

const clearHover = (hovered: string | null, action: string): string | null =>
  hovered === action ? null : hovered;

const controlView = SelectionToolbarDef.fragment(
  (h, model: SelectionToolbarModel, control: SpecOf, last: boolean) => {
    const props = h.props;
    const { action, text } = control;
    const state = props.controlState?.[action];
    const label = state?.label ?? control.label;
    const disabled = state?.disabled === true;
    const flyout = control.hasFlyout === true;
    const hovered = model.hovered === action;
    const Icon =
      (state?.variant !== undefined ? ACTION_ICON_VARIANTS[action]?.[state.variant] : undefined) ??
      ACTION_ICONS[action] ??
      BlankIcon;
    const expanded =
      props.activeFlyout !== undefined ? props.activeFlyout === action : model.open.includes(action);
    const background = state?.active
      ? EDITOR_STYLE.activeBg
      : flyout && expanded
        ? cssVar("color.fill.active")
        : hovered && !disabled
          ? cssVar("color.fill.hover")
          : "transparent";
    return h.span
      .key(action)
      .style({ display: "inline-flex", alignItems: "center" })
      .children(
        h.div
          .style({ position: "relative", display: "inline-flex" })
          .on("pointerenter", SelectionToolbarMessage.EnteredControl({ action }))
          .on("pointerleave", SelectionToolbarMessage.LeftControl({ action }))
          .on("pointercancel", SelectionToolbarMessage.CancelledControlPointer({ action }))
          .children(
            h.button
              .attr("type", "button")
              .attr("data-toolbar-action", action)
              .attr("aria-label", label)
              .attr("aria-disabled", disabled ? "true" : "false")
              .attr("aria-expanded", flyout ? (expanded ? "true" : "false") : undefined)
              .disabled(disabled)
              .on("blur", SelectionToolbarMessage.BlurredControl({ action }))
              .on("click", SelectionToolbarMessage.ClickedControl({ action }))
              .style({
                display: "inline-flex",
                alignItems: "center",
                gap: EDITOR_STYLE.selectionToolbarGap,
                height: `${EDITOR_STYLE.selectionToolbarButtonHeightPx}px`,
                padding: `0 ${cssVar("space.2")}`,
                borderRadius: EDITOR_STYLE.selectionToolbarButtonRadius,
                border: "none",
                background,
                color: state?.active ? EDITOR_STYLE.activeGlyph : cssVar("color.text.ink"),
                cursor: disabled ? "default" : "pointer",
              })
              .children(
                h.span
                  .style({
                    display: "inline-flex",
                    alignItems: "center",
                    gap: EDITOR_STYLE.selectionToolbarGap,
                    opacity: disabled ? "0.4" : "1",
                  })
                  .children(
                    action === "color"
                      ? h.span
                          .style({
                            display: "inline-flex",
                            width: EDITOR_STYLE.selectionToolbarSwatch,
                            height: EDITOR_STYLE.selectionToolbarSwatch,
                          })
                          .children(
                            ColorSwatchIcon(h, {
                              ...(state?.color !== undefined ? { color: state.color } : {}),
                              style: { width: "100%", height: "100%" },
                            }),
                          )
                      : h.span.style({ color: state?.color }).children(Icon(h, { class: "h-5 w-5" })),
                    text
                      ? h.span
                          .style({ fontSize: cssVar("font.size.ui-sm"), whiteSpace: "nowrap" })
                          .children(text)
                      : null,
                  ),
              ),
            Tooltip(h, { label, visible: hovered, placement: "top" }),
          ),
        control.dividerAfter && !last
          ? h.span.attr("data-divider", "").style({
              width: cssVar("border.width.hairline"),
              height: cssVar("space.6"),
              background: cssVar("color.border.default"),
              margin: `0 ${cssVar("space.1-5")}`,
            })
          : null,
      );
  },
);

export const SelectionToolbar = SelectionToolbarDef.make({
  init: () => ({ hovered: null, open: [] }),
  update: {
    EnteredControl: ($, { action }) => $.evolve({ hovered: action }),
    LeftControl: ($, { action }) => $.evolve({ hovered: (hovered) => clearHover(hovered, action) }),
    CancelledControlPointer: ($, { action }) => $.evolve({ hovered: (hovered) => clearHover(hovered, action) }),
    BlurredControl: ($, { action }) => $.evolve({ hovered: (hovered) => clearHover(hovered, action) }),
    ClickedControl: ($, { action }) => {
      const cleared = $.evolve({ hovered: (hovered) => clearHover(hovered, action) });
      if ($.props.controlState?.[action]?.disabled === true) return cleared;
      const toggled = hasFlyout($.props.controls, action)
        ? cleared.evolve({
            open: (open) => (open.includes(action) ? open.filter((item) => item !== action) : [...open, action]),
          })
        : cleared;
      return toggled.emit(SelectionToolbarEvents.RequestedAction({ action }));
    },
  },
  view: (h, model) => {
    const props = h.props;
    const label = props.variantLabel;
    return h.div
      .attr("role", "toolbar")
      .attr("aria-label", label ? `${label} selection toolbar` : "selection toolbar")
      .attr("data-selection-toolbar", "")
      .attr("data-variant", label)
      .attr("data-theme", "dark")
      .class(props.className)
      .style({
        display: "inline-flex",
        alignItems: "center",
        height: TOOLBAR_HEIGHT,
        borderRadius: EDITOR_STYLE.selectionToolbarRadius,
        background: TOOLBAR_BG,
        padding: `0 ${EDITOR_STYLE.selectionToolbarPaddingXPx}px`,
        gap: EDITOR_STYLE.selectionToolbarGap,
        boxSizing: "border-box",
        boxShadow: EDITOR_STYLE.selectionToolbarShadow,
        animation: TOOLBAR_ENTER_ANIMATION,
        willChange: "transform, opacity",
      })
      .children(
        props.controls.map((control, index) => controlView(h, model, control, index === props.controls.length - 1)),
      );
  },
});
