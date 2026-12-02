import { Effect, Exit, Scope } from "effect";

const mounted: Array<{ node: HTMLElement; scope: Scope.Closeable }> = [];

/** Waits for the render flush (a microtask) and the scheduler's follow-ups. */
export const settle = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface Mounted<Props, Event> {
  readonly node: HTMLElement;
  /** Every event the root emitted, in order. */
  readonly events: Event[];
  /** New props for the root, as a parent re-render gives them. */
  readonly setProps: (props: Props) => Promise<void>;
}

let mounts = 0;

/** The mount options the test host passes: no document head, a distinct key, events recorded. */
export const mountOptions = <Event>(events: Event[]) => ({
  head: false,
  key: `test-${++mounts}`,
  onEmit: (event: Event) => {
    events.push(event);
  },
});

/**
 * Mounts an Effect UI root on the test DOM (happy-dom) through `mount`,
 * which calls `BrowserHost.mountEffect` with `mountOptions(events)`, and
 * records its events. `unmountAll` closes every mount.
 */
export async function mountComponent<Props, Event>(
  mount: (
    node: HTMLElement,
    events: Event[],
    // The mounted root (Renderer.Root): only its props are driven here.
  ) => Effect.Effect<{ readonly setProps: (props: Props) => void }, never, Scope.Scope>,
): Promise<Mounted<Props, Event>> {
  const node = document.createElement("div");
  document.body.append(node);
  const scope = Scope.makeUnsafe("sequential");
  const events: Event[] = [];
  const root = await Effect.runPromise(mount(node, events).pipe(Scope.provide(scope)));
  mounted.push({ node, scope });
  await settle();
  return {
    node,
    events,
    setProps: async (next) => {
      root.setProps(next);
      await settle();
    },
  };
}

/** Closes every mount and clears the DOM. */
export async function unmountAll(): Promise<void> {
  for (const { node, scope } of mounted.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    node.remove();
  }
  document.body.innerHTML = "";
}
