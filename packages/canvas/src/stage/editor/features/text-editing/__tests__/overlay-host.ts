/**
 * Test host for the in-place text editors: mounts `TextEditingOverlay` (and,
 * on request, the at-rest object or stage it stands in for) with the real
 * Effect UI browser host on the test DOM. The host keeps the draft in its
 * Model as the editor does, and records each commit (with the draft it
 * committed) and each cancel on a hidden element the test reads.
 */
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
import { CanvasStage } from "../../../../CanvasStage";
import { ObjectShape } from "../../../../ObjectShape";
import type { InteractiveCanvasObject } from "../../../../../state/schema";
import { CanvasObjectSchema, CanvasStyleSchema } from "../../../../../state/schema/schemas";
import type { CanvasStyle } from "../../../../../theme/canvas-style";
import { TextEditingOverlay } from "../TextEditingOverlay";

const OverlayHostMessage = UiSchema.TaggedEnum({
  ChangedText: { value: Schema.String },
  ChangedComposition: { composing: Schema.Boolean },
  CommittedText: {},
  CancelledText: {},
});

const AtRest = Schema.Literals(["none", "shape", "stage"]);

export const OverlayHost = Html.component({
  name: "OverlayHost",
  props: Schema.Struct({
    target: CanvasObjectSchema,
    initialValue: Schema.String,
    style: CanvasStyleSchema,
    zoom: Schema.Number,
    atRest: AtRest,
  }),
  model: Schema.Struct({
    value: Schema.String,
    commits: Schema.Array(Schema.String),
    cancels: Schema.Number,
  }),
  message: OverlayHostMessage,
}).make({
  init: ($) => ({ value: $.props.initialValue, commits: [], cancels: 0 }),
  update: {
    ChangedText: ($, { value }) => $.evolve({ value }),
    ChangedComposition: ($) => $,
    CommittedText: ($) => $.evolve({ commits: (commits) => [...commits, $.model.value] }),
    CancelledText: ($) => $.evolve({ cancels: (count) => count + 1 }),
  },
  view: (h, model) => {
    const { target, style, zoom, atRest } = h.props;
    const document = {
      schemaVersion: 1 as const,
      id: "overlay-host",
      mode: "diagram" as const,
      objects: [target],
      connections: [],
    };
    const noDepths = new Map<string, number>();
    return h.div.children(
      atRest === "shape"
        ? h.div.attr("data-at-rest", "").children(
          ObjectShape(h, {
            object: target,
            selected: false,
            changed: false,
            style,
            sectionDepths: noDepths,
            containerColors: new Map(),
          }),
        )
        : atRest === "stage"
          ? h.div.attr("data-at-rest", "").children(CanvasStage(h, { document, viewport: { x: 0, y: 0, zoom: 1 }, style }))
          : null,
      h.div
        .attr("data-host-commits", JSON.stringify(model.commits))
        .attr("data-host-cancels", String(model.cancels)),
      h.div.attr("data-overlay", "").children(
        TextEditingOverlay(h, {
          state: {
            objectTextEditId: target.id,
            objectTextEditValue: model.value,
            objectTextUntouched: false,
            objectTextComposing: false,
            labelEditConnectionId: null,
            labelEditValue: "",
          },
          document,
          zoom,
          style,
          onChangeObjectText: (value) => OverlayHostMessage.ChangedText({ value }),
          onChangeObjectTextComposition: (composing) => OverlayHostMessage.ChangedComposition({ composing }),
          onCommitObjectText: () => OverlayHostMessage.CommittedText(),
          onCancelObjectText: () => OverlayHostMessage.CancelledText(),
          onChangeLabel: (value) => OverlayHostMessage.ChangedText({ value }),
          onCommitLabel: () => OverlayHostMessage.CommittedText(),
          onCancelLabel: () => OverlayHostMessage.CancelledText(),
        }),
      ),
    );
  },
});

const mounted: Array<{ node: HTMLElement; scope: Scope.Closeable }> = [];
let mounts = 0;

/** Lets the host's queued messages and renders run. */
export const settle = (ms = 5) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface OverlayView {
  readonly container: HTMLElement;
  /** The overlay's own subtree (the editors). */
  readonly overlay: HTMLElement;
  /** The at-rest object or stage, when one was asked for. */
  readonly atRest: HTMLElement | null;
  /** The draft at each commit, oldest first. */
  readonly commits: () => ReadonlyArray<string>;
  readonly cancels: () => number;
}

export async function mountOverlay(options: {
  readonly target: InteractiveCanvasObject;
  readonly style: CanvasStyle;
  readonly value?: string | undefined;
  readonly zoom?: number | undefined;
  readonly atRest?: typeof AtRest.Type | undefined;
}): Promise<OverlayView> {
  const container = document.createElement("div");
  document.body.append(container);
  const scope = Scope.makeUnsafe("sequential");
  await Effect.runPromise(
    BrowserHost.mountEffect(
      OverlayHost,
      {
        target: options.target,
        initialValue: options.value ?? options.target.text,
        style: options.style,
        zoom: options.zoom ?? 1,
        atRest: options.atRest ?? "none",
      },
      container,
      // Two hosts in one document need their own keys (generated ids).
      { head: false, key: `overlay-${++mounts}` },
    ).pipe(Scope.provide(scope)),
  );
  mounted.push({ node: container, scope });
  await settle();
  const record = () => container.querySelector<HTMLElement>("[data-host-commits]")!;
  return {
    container,
    overlay: container.querySelector<HTMLElement>("[data-overlay]")!,
    atRest: container.querySelector<HTMLElement>("[data-at-rest]"),
    commits: () => JSON.parse(record().getAttribute("data-host-commits") ?? "[]") as ReadonlyArray<string>,
    cancels: () => Number(record().getAttribute("data-host-cancels")),
  };
}

/** Unmounts every host a test mounted. */
export async function unmountOverlays(): Promise<void> {
  for (const { node, scope } of mounted.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    node.remove();
  }
  document.body.innerHTML = "";
}
