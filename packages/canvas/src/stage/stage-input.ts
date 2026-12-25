/**
 * The stage input mount: ONE `Mount.makeStream` on the stage root
 * (`[data-canvas-stage="true"]`) that hears every board input and reports it
 * as typed results. CanvasStage (./CanvasStage.ts) issues it when its caller
 * passes `input`.
 *
 * It replaces the React wiring: the `useCanvasViewport` hook (wheel pan and
 * zoom, space / middle / plain-drag pan, fit on mount), the stage's
 * `onPointerDown` / `onPointerMove` / `onPointerLeave` / `onDoubleClick`
 * props with the editor's window-level move and up listeners, and the
 * `onClick` / `onContextMenu` / `onDoubleClick` handlers every object,
 * section title chip and connector carried. Those views now carry only their
 * `data-canvas-*` attributes, and `resolveDomHit` reads them.
 *
 * What it reports (`StageInputResult`):
 *
 * | Result            | When                                                                                   |
 * |-------------------|----------------------------------------------------------------------------------------|
 * | `Measured`        | The stage's layout size, once it can be measured and when it changes.                  |
 * | `ViewportChanged` | Navigation moved the camera: a fit, a frame of wheel input, a frame of a drag pan.     |
 * | `PanStarted`      | A drag pan claimed a pointer (the stage shows the `grabbing` cursor).                  |
 * | `PanEnded`        | The pan's pointer went up or was cancelled, or `navigation` went off during a pan.     |
 * | `Pointer`         | With `pointer`: a press, gesture moves, the release, hover moves and the leave.        |
 * | `Clicked`         | With `clicks`: a click on an object, a section title chip or the object layer itself.  |
 * | `EntityToggleClicked` | A click on an entity card's collapse toggle (`data-canvas-entity-toggle`). Always reported. |
 * | `DoubleClicked`   | With `pointer`: a double click on the stage.                                           |
 * | `ContextMenu`     | With a context menu flag: a right click on an object or title chip, or the object layer. |
 *
 * The viewport: the component that draws the stage keeps the viewport in its
 * Model, passes it as the `viewport` arg, and stores the viewport of every
 * `ViewportChanged`. The mount works on its own live copy, so a frame never
 * waits for a render. A `viewport` arg that is not one the mount reported is
 * the component moving the camera itself (zoom controls, edge pan, reveal),
 * and the mount takes it over.
 *
 * `Pointer` phases: `down` is a press on the stage that no pan claimed. A
 * primary-button `down` starts a gesture: until its `up` or `cancel`, moves
 * come from the window (so a fast drag that leaves the stage keeps working),
 * at most one per animation frame, as `move`. The `up` or `cancel` follows a
 * flush of the last pending move, so the final position is never lost. With
 * no gesture, a pointer move over the stage is `hover`, and the pointer
 * leaving the stage is `leave`. A component that ends a gesture itself
 * (Escape) ignores `move` and `up` until the next `down`. `world` is `screen`
 * through the live viewport.
 *
 * The hit: `hit` is the DOM half of hit resolution (`resolveDomHit`). The
 * document half (the anchor-dot proximity pass, the outline veto and the
 * world-space fallback) needs the document and stays with the editor.
 *
 * The entity toggle: a press that starts on an entity card's collapse toggle
 * and ends as a click within `TOGGLE_CLICK_SLOP_PX` of where it started is
 * `EntityToggleClicked`, and it is not also `Clicked`. The mount reads the
 * toggle from the press, not from the click's target: a pan that captured the
 * pointer moves the click to the stage. The mount only reports it. The editor
 * stores `collapsed` on the object, and the read-only viewer keeps it in its
 * own state (stage/viewer/CanvasViewer.ts).
 *
 * Chrome: an event whose target is inside `[data-canvas-chrome]` (toolbars,
 * panels, menus, popups, in-place editors) is ignored, so chrome keeps its
 * own clicks, drags and wheel.
 *
 * What it does to the events, as the React handlers did:
 * - a wheel over the stage is cancelled while `navigation` is on;
 * - a press that starts a pan is cancelled and stopped, and the stage
 *   captures its pointer;
 * - a click on an object, a section title chip or an entity toggle is stopped;
 * - a double click on a connector is stopped, and with `pointer` one on a
 *   section or its title chip is cancelled and stopped;
 * - a reported right click is cancelled and stopped;
 * - with `claimPrimaryPress` (annotate mode), a primary press is cancelled and
 *   stopped.
 */
import { Mount, UiSchema } from "@effect/ui";
import { Effect, Queue, Schema, Stream } from "effect";

import { createFrameCoalescer } from "../interaction/frame-coalescer";
import type { ResizeHandle } from "../interaction/types";
import type { CanvasPoint } from "../state/geometry";
import { CanvasBoundsSchema, CanvasPointSchema, CanvasViewportSchema } from "../state/schema/schemas";
import type { Anchor } from "../state/schema/connections";
import { fitBounds, panBy, screenToWorld, type ScreenSize, type ViewportState } from "./viewport";
import { accumulateWheel, applyWheelFrame, emptyWheelFrame, sameViewport } from "./viewport-input";

// ---------------------------------------------------------------------------
// The DOM hit
// ---------------------------------------------------------------------------

/**
 * What the DOM says a pointer event's target is, from the `data-canvas-*`
 * attributes the board's views carry. First match wins, in this order:
 *
 * - `handle`: a resize handle (`data-canvas-handle` + `data-canvas-object-id`);
 * - `endpoint`: a connector endpoint ring (`data-canvas-endpoint` + `data-canvas-connection-id`);
 * - `port`: an anchor dot (`data-canvas-port` + `data-canvas-object-id`);
 * - `bend-segment`: a bend pill (`data-canvas-bend-segment` + `data-canvas-connection-id`);
 * - `connection`: a connector's hit path or label chip (`data-canvas-connection-id`);
 * - `section-title-chip`: a section's title chip (`data-canvas-section-title-chip`;
 *   `objectId` is the chip's own `data-canvas-object-id`);
 * - `object`: an object's button (`data-canvas-object-id`; `objectType` is
 *   its `data-canvas-object-type`);
 * - `object-layer`: the object layer element itself, not something in it;
 * - `none`: anything else (the stage's own surface, an overlay, or an element
 *   outside the stage during a gesture).
 */
export const StageDomHitSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("handle"),
    objectId: Schema.String,
    handle: Schema.Literals(["n", "ne", "e", "se", "s", "sw", "w", "nw"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("endpoint"),
    connectionId: Schema.String,
    end: Schema.Literals(["from", "to"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("port"),
    objectId: Schema.String,
    anchor: Schema.Literals(["top", "right", "bottom", "left"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("bend-segment"),
    connectionId: Schema.String,
    segmentIndex: Schema.Number,
  }),
  Schema.Struct({ kind: Schema.Literal("connection"), connectionId: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("section-title-chip"),
    sectionId: Schema.String,
    objectId: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("object"),
    objectId: Schema.String,
    objectType: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("object-layer") }),
  Schema.Struct({ kind: Schema.Literal("none") }),
]);
export type StageDomHit = typeof StageDomHitSchema.Type;

const NO_HIT: StageDomHit = { kind: "none" };
const OBJECT_LAYER_HIT: StageDomHit = { kind: "object-layer" };

/**
 * The DOM half of hit resolution: walks up from `target` and reads the
 * `data-canvas-*` attributes (see `StageDomHit` for the order).
 *
 * Endpoint rings, bend pills and connector hit paths are SVG elements, so
 * those branches take any Element. The others take HTML elements only, as the
 * React `resolveHit` did.
 */
export function resolveDomHit(target: Element): StageDomHit {
  const handleElement = target.closest("[data-canvas-handle]");
  if (handleElement instanceof HTMLElement) {
    const objectId = handleElement.getAttribute("data-canvas-object-id");
    const handle = handleElement.getAttribute("data-canvas-handle") as ResizeHandle | null;
    if (objectId && handle) return { kind: "handle", objectId, handle };
  }
  const endpointElement = target.closest("[data-canvas-endpoint]");
  if (endpointElement instanceof Element) {
    const connectionId = endpointElement.getAttribute("data-canvas-connection-id");
    const end = endpointElement.getAttribute("data-canvas-endpoint") as "from" | "to" | null;
    if (connectionId && end) return { kind: "endpoint", connectionId, end };
  }
  const portElement = target.closest("[data-canvas-port]");
  if (portElement instanceof HTMLElement) {
    const objectId = portElement.getAttribute("data-canvas-object-id");
    const anchor = portElement.getAttribute("data-canvas-port") as Anchor | null;
    if (objectId && anchor) return { kind: "port", objectId, anchor };
  }
  const bendSegmentElement = target.closest("[data-canvas-bend-segment]");
  if (bendSegmentElement instanceof Element) {
    const connectionId = bendSegmentElement.getAttribute("data-canvas-connection-id");
    const rawSegmentIndex = bendSegmentElement.getAttribute("data-canvas-bend-segment");
    const segmentIndex = rawSegmentIndex === null ? NaN : Number(rawSegmentIndex);
    if (connectionId && Number.isInteger(segmentIndex) && segmentIndex >= 0) {
      return { kind: "bend-segment", connectionId, segmentIndex };
    }
  }
  const connectionElement = target.closest("[data-canvas-connection-id]");
  if (connectionElement instanceof Element) {
    const connectionId = connectionElement.getAttribute("data-canvas-connection-id");
    if (connectionId) return { kind: "connection", connectionId };
  }
  const sectionChipElement = target.closest("[data-canvas-section-title-chip]");
  if (sectionChipElement instanceof HTMLElement) {
    const sectionId = sectionChipElement.getAttribute("data-canvas-section-title-chip");
    if (sectionId) {
      return {
        kind: "section-title-chip",
        sectionId,
        objectId: sectionChipElement.getAttribute("data-canvas-object-id"),
      };
    }
  }
  const objectElement = target.closest("[data-canvas-object-id]");
  if (objectElement instanceof HTMLElement) {
    const objectId = objectElement.getAttribute("data-canvas-object-id");
    if (objectId) {
      return {
        kind: "object",
        objectId,
        objectType: objectElement.getAttribute("data-canvas-object-type"),
      };
    }
  }
  if (target.hasAttribute("data-canvas-object-layer")) return OBJECT_LAYER_HIT;
  return NO_HIT;
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

const ModifiersSchema = Schema.Struct({
  shift: Schema.Boolean,
  alt: Schema.Boolean,
  meta: Schema.Boolean,
  ctrl: Schema.Boolean,
});

const StagePointerPhaseSchema = Schema.Literals(["down", "move", "up", "cancel", "hover", "leave"]);
type StagePointerPhase = typeof StagePointerPhaseSchema.Type;

/** A mouse event on the stage: where it was, in the page, on the stage and in the world. */
const pointFields = {
  /** Viewport (client) coordinates, as `MouseEvent.clientX` / `clientY`. */
  client: CanvasPointSchema,
  /** Stage-relative screen coordinates. */
  screen: CanvasPointSchema,
  /** World coordinates: `screen` through the live viewport. */
  world: CanvasPointSchema,
  button: Schema.Number,
  buttons: Schema.Number,
  modifiers: ModifiersSchema,
  hit: StageDomHitSchema,
};

export const StageInputResult = UiSchema.TaggedEnum({
  /** The stage's layout size (`clientWidth` / `clientHeight`): fit and zoom controls center on it. */
  Measured: { width: Schema.Number, height: Schema.Number },
  /** Navigation moved the camera. The component stores `viewport` in its Model. */
  ViewportChanged: { viewport: CanvasViewportSchema },
  PanStarted: {},
  PanEnded: {},
  Pointer: { phase: StagePointerPhaseSchema, pointerId: Schema.Number, ...pointFields },
  Clicked: pointFields,
  /** A click on the collapse toggle of the entity card `objectId`. */
  EntityToggleClicked: { objectId: Schema.String },
  /**
   * `sectionObjectId` is the section whose button holds the target (its
   * `data-canvas-object-type="section"` ancestor), or null: a double click
   * on a section's body fits the section to its children.
   */
  DoubleClicked: { ...pointFields, sectionObjectId: Schema.NullOr(Schema.String) },
  ContextMenu: pointFields,
});
export type StageInputResult = typeof StageInputResult.Type;

// ---------------------------------------------------------------------------
// Args
// ---------------------------------------------------------------------------

const stageInputArgs = {
  /** The component's viewport (its Model). See the module comment. */
  viewport: CanvasViewportSchema,
  /** Wheel pan and zoom, drag pan and fit: `useCanvasViewport`'s `enabled`. */
  navigation: Schema.Boolean,
  /** Pan on a plain primary-button drag (the hand tool, the read-only viewer). Space and middle-button drags always pan. */
  panOnPlainDrag: Schema.Boolean,
  /** A plain wheel zooms toward the cursor instead of panning. Shift+wheel still pans. */
  wheelZoom: Schema.Boolean,
  /** Report `Pointer` and `DoubleClicked` (the editor). */
  pointer: Schema.Boolean,
  /** Report `Clicked` (the read-only viewer's select callbacks). */
  clicks: Schema.Boolean,
  /** Report `ContextMenu` for an object or a section title chip, and cancel the browser's menu there. */
  objectContextMenu: Schema.Boolean,
  /** Report `ContextMenu` for the object layer itself, and cancel the browser's menu there. */
  canvasContextMenu: Schema.Boolean,
  /** Cancel and stop a primary press before reporting it (annotate mode). */
  claimPrimaryPress: Schema.Boolean,
  /** The fit runs on mount and again when this key changes (the document id, the named view). */
  fitKey: Schema.String,
  /** What a fit shows, unpadded: the named view's bounds, or `documentFitBounds(document)`. */
  fitBounds: CanvasBoundsSchema,
};

const StageInputArgs = Schema.Struct(stageInputArgs);
type StageInputArgs = typeof StageInputArgs.Type;

// ---------------------------------------------------------------------------
// The tracker
// ---------------------------------------------------------------------------

const CHROME_SELECTOR = "[data-canvas-chrome]";
const ENTITY_TOGGLE_ATTRIBUTE = "data-canvas-entity-toggle";

/** A press that ends farther than this from where it started was a drag, not a click on the toggle. */
const TOGGLE_CLICK_SLOP_PX = 4;

/**
 * The entity card whose collapse toggle holds `target`, or null. The toggle
 * is an SVG rect inside the card's button (objects/entity/def.ts).
 */
function entityToggleObjectId(target: Element): string | null {
  return target.closest(`[${ENTITY_TOGGLE_ATTRIBUTE}]`)?.getAttribute(ENTITY_TOGGLE_ATTRIBUTE) || null;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

// Layout size, not getBoundingClientRect: a host's open animation can mount
// the stage under a scale transform, and fitting to the scaled rect strands
// the content at a tiny zoom in the top-left corner.
function stageScreenSize(stage: HTMLElement): ScreenSize | null {
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function stagePointFromClient(stage: HTMLElement, clientX: number, clientY: number): CanvasPoint {
  const rect = stage.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

type StageInputTracker = {
  /** New args from a render. */
  readonly update: (next: StageInputArgs) => void;
  /** Removes every listener and frame, and releases a captured pointer. */
  readonly dispose: () => void;
};

/**
 * Attaches the stage's listeners and returns the handle the mount body
 * drives. It runs only inside the mount body: it needs the stage's node, and
 * it reaches the window through that node's document.
 */
function trackStageInput(
  stage: HTMLElement,
  initial: StageInputArgs,
  emit: (result: StageInputResult) => void,
): StageInputTracker {
  const view = stage.ownerDocument.defaultView;
  let args = initial;
  let disposed = false;

  // --- viewport -----------------------------------------------------------
  let live: ViewportState = initial.viewport;
  /** Viewports reported and not yet seen back in `args.viewport`, oldest first. */
  let unseen: ViewportState[] = [];

  const commitViewport = (next: ViewportState) => {
    if (sameViewport(next, live)) return;
    live = next;
    unseen.push(next);
    emit(StageInputResult.ViewportChanged({ viewport: next }));
  };

  const takeViewportArg = (incoming: ViewportState) => {
    if (sameViewport(incoming, live)) {
      unseen = [];
      return;
    }
    // One of this mount's own reports coming back while newer ones are in flight.
    const index = unseen.findIndex((viewport) => sameViewport(viewport, incoming));
    if (index >= 0) {
      unseen.splice(0, index + 1);
      return;
    }
    // The component moved the camera itself.
    live = incoming;
    unseen = [];
  };

  // --- measure and fit ----------------------------------------------------
  let measured: ScreenSize | null = null;
  let hasFit = false;

  const measure = () => {
    const screen = stageScreenSize(stage);
    if (!screen) return;
    if (measured && measured.width === screen.width && measured.height === screen.height) return;
    measured = screen;
    emit(StageInputResult.Measured(screen));
  };

  // Fit on mount, and again when the fit key changes. The ResizeObserver
  // only catches a stage that could not be measured at first: after the
  // first fit, a resize must not erase the user's pan and zoom.
  const fitOnce = () => {
    if (hasFit || !args.navigation) return;
    const screen = stageScreenSize(stage);
    if (!screen) return;
    hasFit = true;
    commitViewport(fitBounds(args.fitBounds, screen));
  };

  // --- wheel --------------------------------------------------------------
  // Wheel events only add to the pending frame. The coalescer commits it at
  // most once per animation frame, with the latest cursor point, so the point
  // under the cursor stays fixed although several deltas were merged.
  let wheelFrame = emptyWheelFrame();
  const wheelCoalescer = createFrameCoalescer<typeof wheelFrame>((frame) => {
    wheelFrame = emptyWheelFrame();
    commitViewport(applyWheelFrame(live, frame));
  });

  const onWheel = (event: WheelEvent) => {
    if (inChrome(event.target)) return;
    event.preventDefault();
    accumulateWheel(wheelFrame, event, stagePointFromClient(stage, event.clientX, event.clientY), args.wheelZoom);
    wheelCoalescer.push(wheelFrame);
  };

  // --- drag pan -----------------------------------------------------------
  let spaceHeld = false;
  let panState: { pointerId: number; lastX: number; lastY: number } | null = null;
  let pendingPan = { dx: 0, dy: 0 };
  const panCoalescer = createFrameCoalescer<typeof pendingPan>((frame) => {
    pendingPan = { dx: 0, dy: 0 };
    if (frame.dx === 0 && frame.dy === 0) return;
    commitViewport(panBy(live, frame.dx, frame.dy));
  });
  /** The press a pan claimed: the report listener, on the same element, skips it. */
  let claimedPress: Event | null = null;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.code !== "Space" || isEditableTarget(event.target)) return;
    spaceHeld = true;
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.code !== "Space") return;
    spaceHeld = false;
  };
  // A lost keyup leaves space-pan stuck on (macOS screenshot mode, app
  // switches: the keydown arrives, the keyup never does), after which every
  // plain left-drag pans in select mode. Any focus loss resets it.
  const onFocusLost = () => {
    spaceHeld = false;
  };
  const onVisibilityChange = () => {
    if (stage.ownerDocument.visibilityState === "hidden") spaceHeld = false;
  };

  const releasePanCapture = () => {
    if (panState && stage.hasPointerCapture?.(panState.pointerId)) {
      stage.releasePointerCapture(panState.pointerId);
    }
  };

  const onPanPress = (event: PointerEvent) => {
    if (!args.navigation || inChrome(event.target)) return;
    const shouldPan =
      event.button === 1 || (event.button === 0 && (spaceHeld || args.panOnPlainDrag));
    if (!shouldPan) return;
    event.preventDefault();
    // Claim the pointer in the capture phase, so an object drag cannot start
    // beside the pan. setPointerCapture throws for a pointer the browser does
    // not consider active (fast release races, synthetic events), and the pan
    // must survive that, so capture is best effort.
    event.stopPropagation();
    claimedPress = event;
    // The latest pointer drives the pan. Release its predecessor first.
    releasePanCapture();
    try {
      stage.setPointerCapture?.(event.pointerId);
    } catch {
      // best-effort capture only
    }
    const wasPanning = panState !== null;
    panState = { pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY };
    if (!wasPanning) emit(StageInputResult.PanStarted());
  };

  const onPanMove = (event: PointerEvent) => {
    if (!panState || panState.pointerId !== event.pointerId) return;
    pendingPan.dx += panState.lastX - event.clientX;
    pendingPan.dy += panState.lastY - event.clientY;
    panState.lastX = event.clientX;
    panState.lastY = event.clientY;
    panCoalescer.push(pendingPan);
  };

  const onPanEnd = (event: PointerEvent) => {
    if (!panState || panState.pointerId !== event.pointerId) return;
    panCoalescer.flush();
    panState = null;
    emit(StageInputResult.PanEnded());
  };

  const stopPan = () => {
    panCoalescer.cancel();
    pendingPan = { dx: 0, dy: 0 };
    if (!panState) return;
    releasePanCapture();
    panState = null;
    if (!disposed) emit(StageInputResult.PanEnded());
  };

  // --- pointer reports ----------------------------------------------------
  function inChrome(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(CHROME_SELECTOR) !== null;
  }

  const targetOf = (event: Event): Element => (event.target instanceof Element ? event.target : stage);

  const pointOf = (event: MouseEvent, target: Element) => {
    const screen = stagePointFromClient(stage, event.clientX, event.clientY);
    return {
      client: { x: event.clientX, y: event.clientY },
      screen,
      world: screenToWorld(live, screen),
      button: event.button,
      buttons: event.buttons,
      modifiers: { shift: event.shiftKey, alt: event.altKey, meta: event.metaKey, ctrl: event.ctrlKey },
      hit: resolveDomHit(target),
    };
  };

  const reportPointer = (phase: StagePointerPhase, event: PointerEvent) => {
    emit(StageInputResult.Pointer({ phase, pointerId: event.pointerId, ...pointOf(event, targetOf(event)) }));
  };

  /** The gesture a primary press started: its pointer, and the window listeners it holds. */
  let gesture: { pointerId: number; listeners: AbortController } | null = null;
  // Gesture moves only record the latest event and schedule one commit per
  // frame. The hit and the world point are read at commit time, against the
  // viewport of that frame.
  const moveCoalescer = createFrameCoalescer<PointerEvent>((event) => reportPointer("move", event));

  const endGesture = () => {
    gesture?.listeners.abort();
    gesture = null;
  };

  const onGestureMove = (event: PointerEvent) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    moveCoalescer.push(event);
  };

  const onGestureEnd = (event: PointerEvent) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    // The pending move first, so the final drag position is never dropped
    // behind a frame that will not fire.
    moveCoalescer.flush();
    endGesture();
    reportPointer(event.type === "pointercancel" ? "cancel" : "up", event);
  };

  const onPress = (event: PointerEvent) => {
    if (claimedPress === event) {
      claimedPress = null;
      return;
    }
    if (!args.pointer || inChrome(event.target)) return;
    if (event.button === 0) {
      if (args.claimPrimaryPress) {
        event.preventDefault();
        event.stopPropagation();
      }
      // A second primary press replaces a gesture whose release was lost.
      moveCoalescer.cancel();
      endGesture();
      if (view) {
        const listeners = new AbortController();
        const { signal } = listeners;
        view.addEventListener("pointermove", onGestureMove, { signal });
        view.addEventListener("pointerup", onGestureEnd, { signal });
        view.addEventListener("pointercancel", onGestureEnd, { signal });
        gesture = { pointerId: event.pointerId, listeners };
      }
    }
    reportPointer("down", event);
  };

  const onHover = (event: PointerEvent) => {
    if (!args.pointer || gesture || panState || inChrome(event.target)) return;
    reportPointer("hover", event);
  };

  const onLeave = (event: PointerEvent) => {
    if (!args.pointer) return;
    reportPointer("leave", event);
  };

  // --- click, double click, context menu ----------------------------------
  /** The entity toggle the last primary press started on, and where. */
  let togglePress: { objectId: string; x: number; y: number } | null = null;

  // Capture phase, and attached before the pan's own capture listener, so the
  // press is read although a pan claims and stops it.
  const onTogglePress = (event: PointerEvent) => {
    togglePress = null;
    if (event.button !== 0 || inChrome(event.target)) return;
    const objectId = entityToggleObjectId(targetOf(event));
    if (objectId !== null) togglePress = { objectId, x: event.clientX, y: event.clientY };
  };

  const onClick = (event: MouseEvent) => {
    const pressed = togglePress;
    togglePress = null;
    if (inChrome(event.target)) return;
    if (
      pressed &&
      Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) <= TOGGLE_CLICK_SLOP_PX
    ) {
      // The toggle's click never reaches a host's own click handler, and it
      // selects nothing.
      event.stopPropagation();
      emit(StageInputResult.EntityToggleClicked({ objectId: pressed.objectId }));
      return;
    }
    const target = targetOf(event);
    const hit = resolveDomHit(target);
    // An object's click never reached a host's own click handler.
    if (hit.kind === "object" || hit.kind === "section-title-chip") event.stopPropagation();
    else if (hit.kind !== "object-layer") return;
    if (args.clicks) emit(StageInputResult.Clicked(pointOf(event, target)));
  };

  const onDoubleClick = (event: MouseEvent) => {
    if (inChrome(event.target)) return;
    const target = targetOf(event);
    const hit = resolveDomHit(target);
    if (hit.kind === "connection") event.stopPropagation();
    if (!args.pointer) return;
    const section = target.closest('[data-canvas-object-type="section"]');
    const sectionObjectId = section ? section.getAttribute("data-canvas-object-id") : null;
    if (hit.kind === "section-title-chip" || (hit.kind !== "connection" && section)) {
      event.preventDefault();
      event.stopPropagation();
    }
    emit(StageInputResult.DoubleClicked({ ...pointOf(event, target), sectionObjectId }));
  };

  const onContextMenu = (event: MouseEvent) => {
    if ((!args.objectContextMenu && !args.canvasContextMenu) || inChrome(event.target)) return;
    const target = targetOf(event);
    const hit = resolveDomHit(target);
    // Only an object, a title chip or the object layer itself opened a menu:
    // anywhere else keeps the browser's.
    const wanted =
      hit.kind === "object" || hit.kind === "section-title-chip"
        ? args.objectContextMenu
        : hit.kind === "object-layer" && args.canvasContextMenu;
    if (!wanted) return;
    event.preventDefault();
    event.stopPropagation();
    emit(StageInputResult.ContextMenu(pointOf(event, target)));
  };

  // --- listener groups ----------------------------------------------------
  // A group is attached only while its flag is on: a read-only embed with no
  // navigation holds no wheel listener, so the page scrolls over it freely.
  const groups = new Map<string, AbortController>();
  const group = (name: string, wanted: boolean, attach: (signal: AbortSignal) => void) => {
    const current = groups.get(name);
    if (wanted === (current !== undefined)) return;
    if (current) {
      current.abort();
      groups.delete(name);
      return;
    }
    const listeners = new AbortController();
    groups.set(name, listeners);
    attach(listeners.signal);
  };

  const syncListeners = () => {
    group("navigation", args.navigation, (signal) => {
      stage.addEventListener("wheel", onWheel, { passive: false, signal });
      stage.addEventListener("pointerdown", onPanPress, { capture: true, signal });
      stage.addEventListener("pointermove", onPanMove, { signal });
      stage.addEventListener("pointerup", onPanEnd, { signal });
      stage.addEventListener("pointercancel", onPanEnd, { signal });
      view?.addEventListener("keydown", onKeyDown, { signal });
      view?.addEventListener("keyup", onKeyUp, { signal });
      view?.addEventListener("blur", onFocusLost, { signal });
      stage.ownerDocument.addEventListener("visibilitychange", onVisibilityChange, { signal });
    });
    group("pointer", args.pointer, (signal) => {
      stage.addEventListener("pointerdown", onPress, { signal });
      stage.addEventListener("pointermove", onHover, { signal });
      stage.addEventListener("pointerleave", onLeave, { signal });
    });
  };

  const always = new AbortController();
  stage.addEventListener("pointerdown", onTogglePress, { capture: true, signal: always.signal });
  stage.addEventListener("click", onClick, { signal: always.signal });
  stage.addEventListener("dblclick", onDoubleClick, { signal: always.signal });
  stage.addEventListener("contextmenu", onContextMenu, { signal: always.signal });

  const observer =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          measure();
          fitOnce();
        });
  observer?.observe(stage);

  syncListeners();
  measure();
  fitOnce();

  return {
    update: (next) => {
      const previous = args;
      if (next === previous) return;
      args = next;
      takeViewportArg(next.viewport);
      if (!next.navigation && previous.navigation) {
        wheelCoalescer.cancel();
        wheelFrame = emptyWheelFrame();
        spaceHeld = false;
        stopPan();
      }
      if (!next.pointer && previous.pointer) {
        moveCoalescer.cancel();
        endGesture();
      }
      syncListeners();
      if (next.navigation && (!previous.navigation || next.fitKey !== previous.fitKey)) {
        hasFit = false;
        fitOnce();
      }
    },
    dispose: () => {
      disposed = true;
      always.abort();
      for (const listeners of groups.values()) listeners.abort();
      groups.clear();
      observer?.disconnect();
      wheelCoalescer.cancel();
      moveCoalescer.cancel();
      endGesture();
      stopPan();
    },
  };
}

/**
 * The stage input mount. Issue it on the stage root, mapped to the
 * component's messages:
 *
 * ```ts
 * h.div.onMount(TrackStageInput(args).pipe(Mount.map(toMessage)))
 * ```
 *
 * CanvasStage does this for its caller (`input` in its args).
 */
export const TrackStageInput = Mount.makeStream(
  "TrackStageInput",
  { args: stageInputArgs },
  (stage: HTMLElement, initial, changes) =>
    Stream.callback<StageInputResult>((queue) =>
      Effect.gen(function* () {
        const tracker = yield* Effect.acquireRelease(
          Effect.sync(() => trackStageInput(stage, initial, (result) => Queue.offerUnsafe(queue, result))),
          (running) => Effect.sync(running.dispose),
        );
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => tracker.update(next))).pipe(
          Effect.forkScoped,
        );
      }),
    ),
);
