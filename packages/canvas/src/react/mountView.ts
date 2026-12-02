/**
 * The mount entry's Effect side, with no React: it mounts one Effect UI view
 * of the canvas package into a host element, for a React host (./CanvasMount.tsx).
 * Props arrive Schema-encoded and are decoded at this boundary. The view's
 * events go to `onEmit`. `dispose` closes the mount's Scope: that unmounts the
 * tree, interrupts its Commands, Subscriptions and mounts, and removes its
 * listeners.
 *
 * Decoded props keep their identity: a field whose encoded value is the same
 * object as last time decodes to the same object as last time. The stage
 * draws its layers again only when an argument changes identity, so a host
 * that changes its selection must not hand the stage a new document.
 *
 * This module goes with src/react when the last React host flips.
 */
import type { Component, Renderer } from "@effect/ui";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Fiber, Layer, Metric, Schema, Scope } from "effect";

/** One view a React host can mount: the component and the Schema of its props as host data. */
export interface MountableView<Props, Encoded, Events, R> {
  readonly component: Component.Members<string, Props, any, any, Events, R, any, any>;
  readonly props: Schema.Codec<Props, Encoded>;
}

export interface MountViewOptions<Events, R> {
  readonly onEmit: (event: Events) => void;
  /** Host data that does not decode: the props stay as they were. */
  readonly onInvalidProps: (message: string) => void;
  /** The services the view needs from its host. */
  readonly layer: Layer.Layer<R>;
  /** A distinct key for each mount of one view in a document. */
  readonly key?: string | undefined;
  /** A test's fiber counter. */
  readonly fiberMetrics?: Metric.FiberRuntimeMetricsService | undefined;
}

export interface MountedView<Encoded> {
  /** New host props. They replace the old ones without a remount. */
  readonly update: (props: Encoded) => void;
  /** Unmounts the view. Resolves when every finalizer has run. */
  readonly dispose: () => Promise<void>;
}

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null;

export const mountView = <Props, Encoded, Events, R>(
  container: Element,
  view: MountableView<Props, Encoded, Events, R>,
  initial: Encoded,
  options: MountViewOptions<Events, R>,
): MountedView<Encoded> => {
  const decode = Schema.decodeUnknownExit(view.props);
  let lastEncoded: Encoded | undefined;
  let lastDecoded: Props | undefined;

  /** The decoded props, with the fields the host left alone kept as the objects they were. */
  const decoded = (encoded: Encoded): Props | undefined => {
    const exit = decode(encoded);
    if (!Exit.isSuccess(exit)) {
      options.onInvalidProps(String(exit.cause));
      return undefined;
    }
    let next = exit.value;
    if (isFields(encoded) && isFields(lastEncoded) && isFields(next) && isFields(lastDecoded)) {
      const kept: Record<string, unknown> = { ...next };
      for (const name of Object.keys(kept)) {
        if (name in lastDecoded && encoded[name] === lastEncoded[name]) kept[name] = lastDecoded[name];
      }
      next = kept as Props;
    }
    lastEncoded = encoded;
    lastDecoded = next;
    return next;
  };

  let latest = decoded(initial);
  let setProps: ((props: Props) => void) | undefined;
  let disposed = false;
  const scope = Scope.makeUnsafe("sequential");

  // The view's requirements are R. The host's Layer provides them: it is built once, in the mount's Scope.
  const mountEffect = BrowserHost.mountEffect as unknown as (
    component: unknown,
    props: Props,
    container: Element,
    options: { readonly head: boolean; readonly key: string | undefined; readonly onEmit: (event: Events) => void },
  ) => Effect.Effect<Renderer.Root<unknown, unknown, Props>, never, R | Scope.Scope>;

  const start = Effect.gen(function* () {
    const first = latest;
    if (first === undefined) return;
    const services = yield* Layer.buildWithScope(options.layer, scope);
    const root = yield* mountEffect(view.component, first, container, {
      head: false,
      key: options.key,
      onEmit: options.onEmit,
    }).pipe(Effect.provideContext(services));
    setProps = (props) => root.setProps(props);
    // Props that changed while the mount was starting.
    if (latest !== undefined && latest !== first) root.setProps(latest);
  }).pipe(Scope.provide(scope));

  const fiber = Effect.runFork(
    options.fiberMetrics === undefined
      ? start
      : Effect.provideService(start, Metric.FiberRuntimeMetrics, options.fiberMetrics),
  );

  return {
    update: (encoded) => {
      if (disposed || encoded === lastEncoded) return;
      const next = decoded(encoded);
      if (next === undefined) return;
      latest = next;
      setProps?.(next);
    },
    dispose: () => {
      if (disposed) return Promise.resolve();
      disposed = true;
      setProps = undefined;
      return new Promise<void>((resolve) => {
        Effect.runFork(Effect.andThen(Fiber.interrupt(fiber), Scope.close(scope, Exit.void))).addObserver(() =>
          resolve(),
        );
      });
    },
  };
};
