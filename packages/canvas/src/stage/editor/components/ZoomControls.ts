import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { cssVar } from "@codecaine-ai/design-system";
import { EDITOR_STYLE } from "./editor-style";
import { Tooltip } from "../../../ui/Tooltip";
import { MinusIcon, PlusIcon } from "../../../ui/icons";

/**
 * ZoomControls — bottom-right zoom pill (matches the dock: light chrome that
 * follows the app theme).
 *
 * Ground truth: figjam-trim-catalog.md section 8 / figjam-bottom-dock-spec
 * both describe a smaller light-gray pill at bottom-right containing ONLY
 * "-"/"+" with NO percentage readout observed in any frame (fj-001,
 * ~x=1330-1410, y=1045-1075). The task brief asks for "-, %, +" — we render
 * the percentage as an optional slot (shown when `zoomPercent` is supplied)
 * since it's genuinely useful trim, but keep it easy to omit for strict
 * frame-parity with the recording.
 *
 * Effect UI component API (`ZoomControls(h, { props, onEmit })`):
 *   - props: `zoomPercent?: number` (the zoom factor, 1 = 100%),
 *     `disabled?: boolean`, `className?: string`.
 *   - events (React callback -> event):
 *       onZoomIn()           -> `RequestedZoomIn {}`
 *       onZoomOut()          -> `RequestedZoomOut {}`
 *       onZoomPercentClick() -> `ZoomPercentClicked {}`
 *   - no slots. The Model holds only the hovered button (tooltip + hover fill).
 *   - The React buttons also listened to mouseenter/mouseleave beside the
 *     pointer events; Effect UI has pointer events only, and every mouse
 *     hover sends pointerenter/pointerleave, so the hover state is the same.
 */

const ZoomButtonIdSchema = Schema.Literals(["out", "in"]);
type ZoomButtonId = typeof ZoomButtonIdSchema.Type;

const ZoomControlsProps = Schema.Struct({
  zoomPercent: Schema.optionalKey(Schema.Number),
  disabled: Schema.optionalKey(Schema.Boolean),
  className: Schema.optionalKey(Schema.String),
});
export type ZoomControlsProps = typeof ZoomControlsProps.Type;

const ZoomControlsModel = Schema.Struct({ hovered: Schema.NullOr(ZoomButtonIdSchema) });

const ZoomControlsMessage = UiSchema.TaggedEnum({
  EnteredZoomButton: { button: ZoomButtonIdSchema },
  LeftZoomButton: { button: ZoomButtonIdSchema },
  CancelledZoomButtonPointer: { button: ZoomButtonIdSchema },
  BlurredZoomButton: { button: ZoomButtonIdSchema },
  ClickedZoomButton: { button: ZoomButtonIdSchema },
  ClickedZoomPercent: {},
});
type ZoomControlsMessage = typeof ZoomControlsMessage.Type;

export const ZoomControlsEvents = UiSchema.TaggedEnum({
  RequestedZoomIn: {},
  RequestedZoomOut: {},
  ZoomPercentClicked: {},
});
export type ZoomControlsEvents = typeof ZoomControlsEvents.Type;

const ZoomControlsDef = Html.component({
  name: "ZoomControls",
  props: ZoomControlsProps,
  model: ZoomControlsModel,
  message: ZoomControlsMessage,
  events: ZoomControlsEvents,
});

const PILL_HEIGHT = cssVar("space.8");
const PILL_RADIUS = EDITOR_STYLE.dockRadius;
const GLYPH_COLOR = EDITOR_STYLE.dockGlyphColor;
const HOVER_BG = EDITOR_STYLE.dockHoverBg;

const clearHover = (hovered: ZoomButtonId | null, button: ZoomButtonId): ZoomButtonId | null =>
  hovered === button ? null : hovered;

const ZoomButton = ZoomControlsDef.fragment((h, button: ZoomButtonId, label: string, hovered: boolean) => {
  const disabled = h.props.disabled ?? false;
  const Icon = button === "out" ? MinusIcon : PlusIcon;
  return h.div.style({ position: "relative", display: "inline-flex" }).children(
    h.button
      .attr("type", "button")
      .attr("aria-label", label)
      .disabled(disabled)
      .on("pointerenter", ZoomControlsMessage.EnteredZoomButton({ button }))
      .on("pointerleave", ZoomControlsMessage.LeftZoomButton({ button }))
      .on("pointercancel", ZoomControlsMessage.CancelledZoomButtonPointer({ button }))
      .on("blur", ZoomControlsMessage.BlurredZoomButton({ button }))
      .on("click", ZoomControlsMessage.ClickedZoomButton({ button }))
      .style({
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: "26px",
        height: "26px",
        borderRadius: cssVar("radius.base"),
        border: "none",
        background: hovered ? HOVER_BG : "transparent",
        color: GLYPH_COLOR,
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? "0.4" : "1",
        padding: "0",
      })
      .children(Icon(h, { class: "h-4 w-4" })),
    Tooltip(h, { label, visible: hovered && !disabled, placement: "top" }),
  );
});

export const ZoomControls = ZoomControlsDef.make({
  init: () => ({ hovered: null }),
  update: {
    EnteredZoomButton: ($, { button }) => $.evolve({ hovered: button }),
    LeftZoomButton: ($, { button }) => $.evolve({ hovered: (hovered) => clearHover(hovered, button) }),
    CancelledZoomButtonPointer: ($, { button }) => $.evolve({ hovered: (hovered) => clearHover(hovered, button) }),
    BlurredZoomButton: ($, { button }) => $.evolve({ hovered: (hovered) => clearHover(hovered, button) }),
    ClickedZoomButton: ($, { button }) => {
      const step = $.evolve({ hovered: (hovered) => clearHover(hovered, button) });
      if ($.props.disabled === true) return step;
      return step.emit(button === "in" ? ZoomControlsEvents.RequestedZoomIn() : ZoomControlsEvents.RequestedZoomOut());
    },
    ClickedZoomPercent: ($) => ($.props.disabled === true ? $.model : $.emit(ZoomControlsEvents.ZoomPercentClicked())),
  },
  view: (h, model) => {
    const disabled = h.props.disabled ?? false;
    const zoomPercent = h.props.zoomPercent;
    return h.div
      .attr("role", "group")
      .attr("aria-label", "Zoom controls")
      .attr("data-zoom-controls", "")
      .class(h.props.className)
      .style({
        display: "inline-flex",
        alignItems: "center",
        gap: cssVar("space.0-5"),
        height: PILL_HEIGHT,
        borderRadius: PILL_RADIUS,
        background: EDITOR_STYLE.bottomToolbarBg,
        boxShadow: EDITOR_STYLE.dockShadow,
        padding: `0 ${cssVar("space.1-5")}`,
        boxSizing: "border-box",
      })
      .children(
        ZoomButton(h, "out", "Zoom out", model.hovered === "out").key("out"),
        zoomPercent != null &&
          h.button
            .key("percent")
            .attr("type", "button")
            .attr("data-zoom-percent", "")
            .attr("aria-label", `Zoom level ${Math.round(zoomPercent * 100)}%`)
            .disabled(disabled)
            .on("click", ZoomControlsMessage.ClickedZoomPercent())
            .style({
              border: "none",
              background: "transparent",
              fontSize: cssVar("font.size.ui-xs"),
              fontVariantNumeric: "tabular-nums",
              color: GLYPH_COLOR,
              padding: `0 ${cssVar("space.1")}`,
              cursor: disabled ? "default" : "pointer",
              minWidth: "36px",
            })
            .children(`${Math.round(zoomPercent * 100)}%`),
        ZoomButton(h, "in", "Zoom in", model.hovered === "in").key("in"),
      );
  },
});
