/**
 * Connector anchor-dot overlay: draws connection ports and exposes their DOM
 * hit targets (`data-canvas-port` + `data-canvas-object-id`) to the stage
 * input mount.
 *
 * Dot colors are stage marks in the board's colors (decision 56,
 * stageMarkColors): the ring and the pressed fill in the accent (the same
 * accent as SelectionBox and the connector trim), the dot body and the
 * pressed dot's arrow in the board surface.
 *
 * Each dot is a small `AnchorDot` component: its hover and press visuals add
 * an arrow element, so CSS `:hover` cannot draw them with the DOM at rest
 * unchanged.
 *
 * React prop to Effect UI mapping (AnchorDots args):
 * | React prop                   | Effect UI                                                       |
 * | ---------------------------- | --------------------------------------------------------------- |
 * | `onHoveredAnchorChange(port)` | `onHoveredAnchorChange: (port) => M` (the dot's `HoveredAnchorChanged { port }` event) |
 * | (canvas style context)       | `style: CanvasStyle`                                            |
 *
 * React reported `null` when the dots unmounted or the selection emptied.
 * Effect UI has no unmount event: a caller that keeps the hovered port drops
 * it when the anchor-dot objects no longer hold its object
 * (InteractionFeedbackScreen already ignores such a stale port).
 */
import { UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import { Schema } from "effect";
import { flat } from "@codecaine-ai/design-system";

import type { Anchor } from "./routing";
import type { InteractiveCanvasDocument } from "../state/schema";
import { connectionBoundsForObject } from "../objects/geometry";
import { worldToScreen, type ViewportState } from "../stage/viewport";
import { stageMarkColors, type CanvasStyle } from "../theme/canvas-style";

/**
 * Zoom threshold below which select-mode anchor dots become hidden and inert
 * (D15, OBJECT-DEF-OVERHAUL.md §2). Connector mode bypasses this gate: its
 * hover-driven dots stay visible and interactive at every zoom. Resize corners
 * are unaffected (SelectionBox shows at any zoom). TUNABLE.
 */
export const ANCHOR_DOTS_MIN_ZOOM = 0.5;

/** Cardinal port names in the DOM attribute vocabulary the drag pipeline resolves. */
export const ANCHOR_NAMES: readonly Anchor[] = ["top", "bottom", "left", "right"];

/** Screen-space distance from the object bounds to the port affordance center. */
export const ANCHOR_DOT_OFFSET_PX = 20;
/** At-rest visible dot diameter. */
const DOT_DIAMETER_PX = 10;
/** Grab-target diameter around each dot. Also matches the hover button size. */
export const HIT_TARGET_PX = 28;

export type ActivePort = {
  objectId: string;
  anchor: Anchor;
};

const AnchorSchema = Schema.Literals(["top", "right", "bottom", "left"]);

/** An object's port: the payload of `HoveredAnchorChanged`. */
const ActivePortSchema = Schema.Struct({ objectId: Schema.String, anchor: AnchorSchema });

/** Screen-space center of `object`'s `anchor` dot; `canvasStyle` sizes below-band captions (default style when omitted). */
export function anchorScreenPoint(
  viewport: ViewportState,
  object: InteractiveCanvasDocument["objects"][number],
  anchor: Anchor,
  canvasStyle?: CanvasStyle,
) {
  const bounds = connectionBoundsForObject(object, canvasStyle);
  const top = worldToScreen(viewport, { x: bounds.x + bounds.width / 2, y: bounds.y });
  const bottom = worldToScreen(viewport, {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height,
  });
  const left = worldToScreen(viewport, { x: bounds.x, y: bounds.y + bounds.height / 2 });
  const right = worldToScreen(viewport, {
    x: bounds.x + bounds.width,
    y: bounds.y + bounds.height / 2,
  });
  if (anchor === "top") return { x: top.x, y: top.y - ANCHOR_DOT_OFFSET_PX };
  if (anchor === "bottom") return { x: bottom.x, y: bottom.y + ANCHOR_DOT_OFFSET_PX };
  if (anchor === "left") return { x: left.x - ANCHOR_DOT_OFFSET_PX, y: left.y };
  return { x: right.x + ANCHOR_DOT_OFFSET_PX, y: right.y };
}

function arrowTransform(anchor: Anchor): string {
  if (anchor === "top") return "rotate(-45deg)";
  if (anchor === "right") return "rotate(45deg)";
  if (anchor === "bottom") return "rotate(135deg)";
  return "rotate(-135deg)";
}

export const AnchorDotProps = Schema.Struct({
  objectId: Schema.String,
  anchor: AnchorSchema,
  /** Screen-space center. */
  x: Schema.Number,
  y: Schema.Number,
  /** False renders the dot inert (visual only). */
  interactive: Schema.Boolean,
  /** False hides the dot (and makes it inert): the zoom gate. */
  visible: Schema.Boolean,
  /** This port is the one being pulled: renders pressed. */
  active: Schema.Boolean,
  accent: Schema.String,
  surface: Schema.String,
});
export type AnchorDotProps = typeof AnchorDotProps.Type;

const AnchorDotModel = Schema.Struct({ hovered: Schema.Boolean, pressed: Schema.Boolean });

const AnchorDotMessage = UiSchema.TaggedEnum({
  EnteredDot: {},
  LeftDot: {},
  PressedDot: {},
  /** A press ended anywhere on the page (React cleared the press on the dot's pointerup or when the pull ended). */
  ReleasedPointer: {},
  CancelledPointer: {},
});

/** `onHoveredAnchorChange(port)` -> `HoveredAnchorChanged { port }`. */
export const AnchorDotEvents = UiSchema.TaggedEnum({
  HoveredAnchorChanged: { port: Schema.NullOr(ActivePortSchema) },
});

const AnchorDotDef = Html.component({
  name: "AnchorDot",
  props: AnchorDotProps,
  model: AnchorDotModel,
  message: AnchorDotMessage,
  events: AnchorDotEvents,
});

const portOf = (props: AnchorDotProps) => ({ objectId: props.objectId, anchor: props.anchor });

/** One FigJam-style port dot. Its hover and press state is its own. */
export const AnchorDot = AnchorDotDef.make({
  init: () => ({ hovered: false, pressed: false }),
  update: {
    EnteredDot: ($) =>
      $.evolve({ hovered: true }).emit(AnchorDotEvents.HoveredAnchorChanged({ port: portOf($.props) })),
    LeftDot: ($) => $.evolve({ hovered: false }).emit(AnchorDotEvents.HoveredAnchorChanged({ port: null })),
    PressedDot: ($) => $.evolve({ pressed: true }).emit(AnchorDotEvents.HoveredAnchorChanged({ port: null })),
    ReleasedPointer: ($) => $.evolve({ pressed: false }),
    CancelledPointer: ($) => $.evolve({ pressed: false }),
  },
  subscriptions: ({ model }) => [
    model.pressed && HtmlSubscription.onDocument("pointerup", AnchorDotMessage.ReleasedPointer()),
    model.pressed && HtmlSubscription.onDocument("pointercancel", AnchorDotMessage.CancelledPointer()),
  ],
  view: (h, model) => {
    const { anchor, x, y, interactive, visible, active, accent, surface } = h.props;
    const isPressed = model.pressed || active;
    const isHovered = model.hovered || isPressed;
    const size = `${isHovered ? HIT_TARGET_PX : DOT_DIAMETER_PX}px`;
    return h.div
      .attr("data-canvas-port", anchor)
      .attr("data-canvas-object-id", h.props.objectId)
      .on("pointerenter", AnchorDotMessage.EnteredDot())
      .on("pointerleave", AnchorDotMessage.LeftDot())
      .on("pointerdown", AnchorDotMessage.PressedDot())
      .style({
        position: "absolute",
        left: `${x}px`,
        top: `${y}px`,
        width: `${HIT_TARGET_PX}px`,
        height: `${HIT_TARGET_PX}px`,
        transform: "translate(-50%, -50%)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "default",
        touchAction: "none",
        pointerEvents: interactive && visible ? "auto" : "none",
        opacity: visible ? "1" : "0",
      })
      .children(
        h.div
          .attr("aria-hidden", "true")
          .style({
            width: size,
            height: size,
            borderRadius: flat.base["radius.pill"],
            background: isPressed ? accent : surface,
            border: isHovered ? `2px solid ${accent}` : `1.5px solid ${accent}`,
            boxSizing: "border-box",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          })
          .children(
            isHovered
              ? h.span.attr("aria-hidden", "true").style({
                  width: "8px",
                  height: "8px",
                  borderTop: `2px solid ${isPressed ? surface : accent}`,
                  borderRight: `2px solid ${isPressed ? surface : accent}`,
                  transform: arrowTransform(anchor),
                })
              : null,
          ),
      );
  },
});

export interface AnchorDotsArgs<M> {
  readonly document: InteractiveCanvasDocument;
  readonly viewport: ViewportState;
  readonly selectedObjectIds: readonly string[];
  /** Port currently being pulled; renders in the pressed/dragging state. */
  readonly activePort?: ActivePort | null | undefined;
  /** False renders the dots inert (visual only). */
  readonly interactive: boolean;
  /** True keeps dots visible regardless of zoom, used by connector-tool hover affordances. */
  readonly bypassZoomGate?: boolean | undefined;
  /** The currently hovered creation port (or null), so preview layers can draw outside this overlay. */
  readonly onHoveredAnchorChange?: ((port: ActivePort | null) => M) | undefined;
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

/**
 * FigJam-style connection anchor dots (D5): drawn in the stage's
 * screen-space overlay at the def-derived getConnectionAnchors positions
 * (objects/geometry.ts) mapped worldToScreen, so the dots you see, the ports
 * you grab, and the points connections snap to are all the same declared
 * anchors. Select mode supplies selected object ids and keeps the 50% zoom
 * visibility/interactivity gate; connector mode supplies hovered/drag-source
 * ids and bypasses that gate so the hover affordance stays usable zoomed out.
 *
 * Interaction: each dot carries data-canvas-port + data-canvas-object-id;
 * pointerdown bubbles to the stage input mount, whose hit walk finds
 * `[data-canvas-port]` and starts a ConnectorCreateGesture from
 * { objectId, anchor }.
 *
 * Returns the dots (one keyed AnchorDot child each), or null with no ids.
 */
export const AnchorDots = <M>(h: Html.H<M>, args: AnchorDotsArgs<M>) => {
  const { document: doc, viewport, selectedObjectIds, activePort, interactive, style } = args;
  if (selectedObjectIds.length === 0) return null;
  const marks = stageMarkColors(style);
  const selected = new Set(selectedObjectIds);
  const visible = (args.bypassZoomGate ?? false) || viewport.zoom >= ANCHOR_DOTS_MIN_ZOOM;
  const onHoveredAnchorChange = args.onHoveredAnchorChange;
  return doc.objects
    .filter((object) => selected.has(object.id))
    .flatMap((object) =>
      ANCHOR_NAMES.map((name) => {
        const screen = anchorScreenPoint(viewport, object, name, style);
        return AnchorDot(h, {
          key: `${object.id}:${name}`,
          props: {
            objectId: object.id,
            anchor: name,
            x: screen.x,
            y: screen.y,
            interactive,
            visible,
            active: activePort?.objectId === object.id && activePort.anchor === name,
            accent: marks.accent,
            surface: marks.surface,
          },
          onEmit: {
            HoveredAnchorChanged: ({ port }) =>
              onHoveredAnchorChange === undefined ? undefined : onHoveredAnchorChange(port),
          },
        });
      }),
    );
};
