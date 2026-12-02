/**
 * The editor's keyboard mount: ONE `Mount.makeStream` on the editor root that
 * hears keydown on the window and reports the keys the editor takes
 * (`resolveCanvasHotkey`, ./canvas-hotkeys.ts). It replaces the window
 * listener of the React hook `use-canvas-hotkeys.ts`.
 *
 * Why a mount and not `HtmlSubscription.onDocument`: three things the React
 * listener did need the event itself.
 * - The typing guard reads the key's target: an `<input>` of ANY type (a
 *   range slider, a checkbox, a color well in a host's side panel), a
 *   textarea, a select or a contentEditable element turns every binding off.
 *   The document subscription's `editable` flag leaves the non-text inputs
 *   out, so an arrow key on a slider would nudge the selection instead.
 * - The browser default is cancelled per key: Escape that only clears the
 *   selection is NOT cancelled, so a host that closes a rail on an Escape
 *   nobody cancelled still does. A subscription cancels every key it reports.
 * - The decision is made in the keydown, against the editor state of that
 *   moment, which the view passes as the mount's args.
 *
 * A key some element already cancelled is left alone (`defaultPrevented`):
 * that is how editor chrome keeps a key from the hotkeys, as React chrome did
 * with stopPropagation. A chrome element may also stop the keydown's
 * propagation; then it never arrives here.
 *
 * A key pressed inside a host's side panel is left alone too: the editor
 * does not act on it, cancel it or stop it. A side panel is what a host puts
 * in the editor's `sidePanel` slot with `data-canvas-chrome` on its root (the
 * studio's Style rail): a `[data-canvas-chrome]` child of the editor root
 * that is not one of the editor's own chrome layers there (the context menu
 * and the selection toolbar, whose keys stay hotkeys: Escape closes the
 * menu). The React rail stopped its keydowns for this: an arrow on a slider,
 * or Backspace on a button, must not nudge or delete the selection. Escape is
 * left alone as well, so the panel's own Escape handling decides what it
 * does.
 *
 * The result is the key (`CanvasHotkeyKey`). The editor's `update` resolves
 * it again against its Model and applies the intent, so the mount's args are
 * only the facts that decide "is the key taken" and "is the default
 * cancelled".
 */
import { Mount } from "@effect/ui";
import { Effect, Queue, Schema, Stream } from "effect";

import { CanvasToolSchema } from "../../state/schema/schemas";
import { resolveCanvasHotkey, type CanvasHotkeyContext, type CanvasHotkeyKey } from "./canvas-hotkeys";

const hotkeyInputArgs = {
  /** An inline text or label editor is open: every binding is off. */
  inlineEditorOpen: Schema.Boolean,
  cameraOnly: Schema.Boolean,
  /** The active editor tool. */
  tool: CanvasToolSchema,
  gestureActive: Schema.Boolean,
  contextMenuOpen: Schema.Boolean,
  placementActive: Schema.Boolean,
};

const HotkeyInputArgs = Schema.Struct(hotkeyInputArgs);
type HotkeyInputArgs = typeof HotkeyInputArgs.Type;

/** The key a keydown reported: the fields `resolveCanvasHotkey` reads. */
export const HotkeyKeySchema = Schema.Struct({
  key: Schema.String,
  shift: Schema.Boolean,
  ctrl: Schema.Boolean,
  alt: Schema.Boolean,
  meta: Schema.Boolean,
});

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

const CHROME_ATTRIBUTE = "data-canvas-chrome";

/** The editor's own chrome layers beside the stage: the context menu and the selection toolbar. */
function isEditorChromeLayer(element: Element): boolean {
  return element.getAttribute("role") === "menu" || element.querySelector("[data-selection-toolbar]") !== null;
}

/** The key's target is inside a host's side panel (see the file comment). */
function isSidePanelTarget(root: HTMLElement, target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target === root || !root.contains(target)) return false;
  let child: Element = target;
  while (child.parentElement !== null && child.parentElement !== root) child = child.parentElement;
  return child.hasAttribute(CHROME_ATTRIBUTE) && !isEditorChromeLayer(child);
}

/** The hotkey context of a keydown: the args, and whether its target takes typing. */
function hotkeyInputContext(args: HotkeyInputArgs, typingTarget: boolean): CanvasHotkeyContext {
  return {
    typing: typingTarget || args.inlineEditorOpen,
    cameraOnly: args.cameraOnly,
    tool: args.tool,
    // The selection only picks between two actions that both cancel the default.
    selection: { kind: "none" },
    gestureActive: args.gestureActive,
    contextMenuOpen: args.contextMenuOpen,
    placementActive: args.placementActive,
  };
}

/**
 * The keyboard mount. Issue it on the editor root, mapped to the editor's
 * message:
 *
 * ```ts
 * h.div.onMount(TrackHotkeys(args).pipe(Mount.map((key) => Message.PressedHotkey(key))))
 * ```
 */
export const TrackHotkeys = Mount.makeStream(
  "TrackHotkeys",
  { args: hotkeyInputArgs },
  (root: HTMLElement, initial, changes) =>
    Stream.callback<CanvasHotkeyKey>((queue) =>
      Effect.gen(function* () {
        let args = initial;
        const view = root.ownerDocument.defaultView;
        const onKeyDown = (event: KeyboardEvent) => {
          if (event.defaultPrevented || isSidePanelTarget(root, event.target)) return;
          const key: CanvasHotkeyKey = {
            key: event.key,
            shift: event.shiftKey,
            ctrl: event.ctrlKey,
            alt: event.altKey,
            meta: event.metaKey,
          };
          const hotkey = resolveCanvasHotkey(key, hotkeyInputContext(args, isEditableTarget(event.target)));
          if (!hotkey) return;
          if (hotkey.preventDefault) event.preventDefault();
          Queue.offerUnsafe(queue, key);
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const listeners = new AbortController();
            view?.addEventListener("keydown", onKeyDown, { signal: listeners.signal });
            return listeners;
          }),
          (listeners) => Effect.sync(() => listeners.abort()),
        );
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            args = next;
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);
