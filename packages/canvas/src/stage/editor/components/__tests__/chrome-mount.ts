import { Effect, Exit, Scope } from "effect";

/**
 * Test mounts for the editor chrome tests: each test mounts an Effect UI tree
 * (usually `BrowserHost.mountEffect(Component, props, node, { head: false })`)
 * on a fresh node in the happy-dom document, and `unmountChrome` (afterEach)
 * closes every Scope and removes the nodes.
 */

const mounted: Array<{ node: HTMLElement; scope: Scope.Closeable }> = [];

export async function mountChrome<A>(
  build: (node: HTMLElement) => Effect.Effect<A, never, Scope.Scope>,
): Promise<{ container: HTMLElement; root: A }> {
  const node = document.createElement("div");
  document.body.append(node);
  const scope = Scope.makeUnsafe("sequential");
  const root = await Effect.runPromise(build(node).pipe(Scope.provide(scope)));
  mounted.push({ node, scope });
  await settle();
  return { container: node, root };
}

/** Waits for the runtime to apply what the last DOM event sent. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

export async function unmountChrome(): Promise<void> {
  for (const { node, scope } of mounted.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    node.remove();
  }
  document.body.innerHTML = "";
}
