import { MessageLog, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { fireEvent } from "@testing-library/dom";
import { Effect, Exit, Schema, Scope } from "effect";
import { invariant } from "../../../lib/invariant";
import type { InteractiveCanvasDocument } from "../../../state/schema";
import { CanvasEditor, type CanvasEditorEvents, type CanvasEditorProps } from "../CanvasEditor";

/**
 * Test mount of the editor in the happy-dom document. A component with slots
 * cannot be a root, so the editor mounts as the one child of a host that
 * passes its props through, fills the slots a test asks for, and re-emits the
 * editor's events (`onEvent`).
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The editor's props, passed through as is (the editor's own Schema checks them). */
const EditorPropsSchema = Schema.declare(
  (value: unknown): value is CanvasEditorProps => isRecord(value) && isRecord(value["document"]),
  { identifier: "CanvasEditorProps" },
);

const EditorHostProps = Schema.Struct({
  editor: EditorPropsSchema,
  /** Text for the host's `screenOverlay` slot content, when a test wants one. */
  screenOverlay: Schema.optional(Schema.String),
  /** Text of a button in the host's `topBarActions` slot content. */
  topBarActions: Schema.optional(Schema.String),
  /** Fills the host's `worldOverlay` slot with an empty marker (`data-testid="host-world-overlay"`). */
  worldOverlay: Schema.optional(Schema.Boolean),
  /**
   * The accessible name of a side panel in the host's `sidePanel` slot: an
   * `<aside data-canvas-chrome="true">` with a button and a range slider, as
   * the studio's Style rail is.
   */
  sidePanel: Schema.optional(Schema.String),
});
type EditorHostProps = typeof EditorHostProps.Type;

/** An editor event, passed through as is. */
const EditorEventSchema = Schema.declare(
  (value: unknown): value is CanvasEditorEvents => isRecord(value) && typeof value["_tag"] === "string",
  { identifier: "CanvasEditorEvents" },
);

const EditorHostMessage = UiSchema.TaggedEnum({ EmittedEditor: { event: EditorEventSchema } });

/** The host of one editor: its props pass through, and the editor's events are its own. */
export const EditorHost = Html.component({
  name: "EditorHost",
  props: EditorHostProps,
  model: Schema.Null,
  message: EditorHostMessage,
  events: EditorEventSchema,
}).make({
  init: () => null,
  update: { EmittedEditor: ($, { event }) => $.emit(event) },
  view: (h) =>
    h.div.attr("data-testid", "editor-host").children(
      CanvasEditor(h, {
        props: h.props.editor,
        onEmit: (event) => EditorHostMessage.EmittedEditor({ event }),
        slots: {
          screenOverlay:
            h.props.screenOverlay === undefined
              ? null
              : h.p.attr("role", "status").attr("data-testid", "host-overlay").children(h.props.screenOverlay),
          topBarActions:
            h.props.topBarActions === undefined
              ? null
              : h.button.attr("type", "button").children(h.props.topBarActions),
          worldOverlay: h.props.worldOverlay ? h.span.attr("data-testid", "host-world-overlay") : null,
          sidePanel:
            h.props.sidePanel === undefined
              ? null
              : h.aside
                  .attr("aria-label", h.props.sidePanel)
                  .attr("data-canvas-chrome", "true")
                  .children(
                    h.button.attr("type", "button").children(`${h.props.sidePanel} button`),
                    h.input.attr("type", "range").attr("aria-label", `${h.props.sidePanel} slider`),
                  ),
        },
      }),
    ),
});

export type MountedEditor = {
  readonly container: HTMLElement;
  /** Every event the editor sent, oldest first. */
  readonly events: Array<CanvasEditorEvents>;
  /** New editor props, as a host render would pass them. */
  readonly setProps: (editor: CanvasEditorProps, host?: Omit<EditorHostProps, "editor">) => Promise<void>;
};

const mounted: Array<{ node: HTMLElement; scope: Scope.Closeable }> = [];

/** Waits for the runtime to apply what the last DOM event sent. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

/**
 * Waits for one animation frame and what it sent: the stage coalesces wheel
 * and pan input to a frame, and the section fit animates on frames.
 */
export function settleFrame(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => {
      requestAnimationFrame(() => setTimeout(resolve, 10));
    }, 0);
  });
}

/**
 * happy-dom performs no layout. This gives the stage (`[data-canvas-stage]`)
 * a layout size and a client rect at the page's origin, so the editor
 * measures it, fits the board and places the selection toolbar. Call the
 * returned function to restore the prototype.
 */
export function stubStageSize(width: number, height: number): () => void {
  const isStage = (element: HTMLElement) => element.dataset["canvasStage"] === "true";
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  const originalWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    if (!isStage(this)) return originalRect.call(this);
    return { x: 0, y: 0, left: 0, top: 0, width, height, right: width, bottom: height, toJSON: () => ({}) } as DOMRect;
  };
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return isStage(this) ? width : (originalWidth?.get?.call(this) ?? 0);
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return isStage(this) ? height : (originalHeight?.get?.call(this) ?? 0);
    },
  });
  return () => {
    HTMLElement.prototype.getBoundingClientRect = originalRect;
    if (originalWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", originalWidth);
    if (originalHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", originalHeight);
  };
}

type EditorState = Extract<CanvasEditorEvents, { readonly _tag: "EditorStateChanged" }>;

/** The editor state the editor last reported (React: the last `onEditorStateChange` call). */
export function lastEditorState(events: ReadonlyArray<CanvasEditorEvents>): EditorState {
  const state = events.filter((event): event is EditorState => event._tag === "EditorStateChanged").at(-1);
  invariant(state, "Expected the editor to report its state");
  return state;
}

/** Every document the editor reported as changed, oldest first (React: the `onDocumentChange` calls). */
export function changedDocuments(events: ReadonlyArray<CanvasEditorEvents>): Array<InteractiveCanvasDocument> {
  return events.flatMap((event) => (event._tag === "DocumentChanged" ? [event.document] : []));
}

/** A keydown on the window, as a key pressed with nothing focused. Returns false when the editor cancelled it. */
export async function keyDown(init: KeyboardEventInit): Promise<boolean> {
  const notCancelled = fireEvent.keyDown(window, init);
  await settle();
  return notCancelled;
}

/** A primary press and release on `target`, at one point. */
export async function pointerClick(target: Element, init: PointerEventInit = {}): Promise<void> {
  fireEvent.pointerDown(target, { button: 0, pointerId: 1, ...init });
  await settle();
  fireEvent.pointerUp(target, { button: 0, pointerId: 1, ...init });
  await settle();
}

export async function mountEditor(
  editor: CanvasEditorProps,
  host: Omit<EditorHostProps, "editor"> = {},
  /** A MessageLog the tree records to, as the DevTools layer gives a dev build one. */
  log?: MessageLog.MessageLog,
): Promise<MountedEditor> {
  const node = document.createElement("div");
  document.body.append(node);
  const scope = Scope.makeUnsafe("sequential");
  const events: Array<CanvasEditorEvents> = [];
  const root = await Effect.runPromise(
    BrowserHost.mountEffect(EditorHost, { editor, ...host }, node, {
      head: false,
      onEmit: (event) => void events.push(event),
    }).pipe(
      (mount) => (log === undefined ? mount : Effect.provideService(mount, MessageLog.MessageLog, log)),
      Scope.provide(scope),
    ),
  );
  mounted.push({ node, scope });
  await settle();
  return {
    container: node,
    events,
    setProps: async (next, nextHost = host) => {
      root.setProps({ editor: next, ...nextHost });
      await settle();
    },
  };
}

/** Closes every mounted editor and removes its node. Call it in `afterEach`. */
export async function unmountEditors(): Promise<void> {
  for (const { node, scope } of mounted.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    node.remove();
  }
  document.body.innerHTML = "";
}
