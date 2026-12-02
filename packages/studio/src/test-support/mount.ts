/// <reference types="bun" />

import { Effect, Exit, Scope } from "effect";

const mounted: Array<{ readonly node: HTMLElement; readonly scope: Scope.Closeable }> = [];

/** Lets the runtime finish its scheduled work: Commands, renders, Subscriptions starting. */
export const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Mounts a component on a fresh node in the test's DOM, as main.ts mounts the
 * app. `start` is the BrowserHost.mountEffect call (with `head: false` and
 * the given `onEmit`); the root's events collect in `events`.
 */
export async function mount<Root, Event>(
  start: (node: HTMLElement, onEmit: (event: Event) => void) => Effect.Effect<Root, never, Scope.Scope>,
) {
  const node = document.createElement("div");
  document.body.append(node);
  const scope = Scope.makeUnsafe("sequential");
  const events: Event[] = [];
  const root = await Effect.runPromise(start(node, (event) => events.push(event)).pipe(Scope.provide(scope)));
  const entry = { node, scope };
  mounted.push(entry);
  // Subscriptions and init Commands start on the scheduler after the first render.
  await settle(10);
  return {
    node,
    root,
    events,
    unmount: async () => {
      mounted.splice(mounted.indexOf(entry), 1);
      await Effect.runPromise(Scope.close(scope, Exit.void));
      node.remove();
    },
  };
}

/** Unmounts every component a test mounted. */
export async function unmountAll(): Promise<void> {
  for (const { node, scope } of mounted.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    node.remove();
  }
}
