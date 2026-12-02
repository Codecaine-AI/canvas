import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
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
});
type EditorHostProps = typeof EditorHostProps.Type;

/** An editor event, passed through as is. */
const EditorEventSchema = Schema.declare(
  (value: unknown): value is CanvasEditorEvents => isRecord(value) && typeof value["_tag"] === "string",
  { identifier: "CanvasEditorEvents" },
);

export const EditorHostMessage = UiSchema.TaggedEnum({ EmittedEditor: { event: EditorEventSchema } });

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

export async function mountEditor(
  editor: CanvasEditorProps,
  host: Omit<EditorHostProps, "editor"> = {},
): Promise<MountedEditor> {
  const node = document.createElement("div");
  document.body.append(node);
  const scope = Scope.makeUnsafe("sequential");
  const events: Array<CanvasEditorEvents> = [];
  const root = await Effect.runPromise(
    BrowserHost.mountEffect(EditorHost, { editor, ...host }, node, {
      head: false,
      onEmit: (event) => void events.push(event),
    }).pipe(Scope.provide(scope)),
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
