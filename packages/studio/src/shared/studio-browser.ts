/**
 * The page the studio runs in: the URL and its history, localStorage, the
 * native confirm, page unload, and the dev server's custom HMR events. Every
 * member reads `window` when it runs, so a test that swaps the window (or a
 * page that moved) sees the current one.
 */
import { Context, Effect, Layer, Queue, Stream } from "effect";
import type { ViteHotContext } from "vite/types/hot.d.ts";

export type StudioLocation = {
  readonly href: string;
  readonly pathname: string;
  readonly search: string;
};

export type Theme = "light" | "dark";

/** localStorage key of the theme choice. index.html reads it before the first paint. */
export const THEME_STORAGE_KEY = "canvas-studio.theme";

export const readLocation = (): StudioLocation => ({
  href: window.location.href,
  pathname: window.location.pathname,
  search: window.location.search,
});

/** The stored text of `key`, or null when nothing is stored or storage is blocked. */
export function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Blocked or full storage keeps the choice for this page only. */
export function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Blocked or full: the choice lasts until the page reloads.
  }
}

/** The theme on `<html data-theme>`, which index.html set before the first paint. */
export function readTheme(): Theme {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

/**
 * The dev server's HMR channel. Dev server only: the Electron build has none.
 * Cast: @types/bun also declares import.meta.hot (Bun's HMR API), and its
 * callback-less `on` signature wins the merge.
 */
const viteHot = (): ViteHotContext | undefined => import.meta.hot as unknown as ViteHotContext | undefined;

const windowEvents = <A>(type: string, read: () => A): Stream.Stream<A> =>
  Stream.callback<A>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const target = window;
        const listener = () => Queue.offerUnsafe(queue, read());
        target.addEventListener(type, listener);
        return () => target.removeEventListener(type, listener);
      }),
      (remove) => Effect.sync(remove),
    ));

export class StudioBrowser extends Context.Service<StudioBrowser, {
  readonly location: Effect.Effect<StudioLocation>;
  /** Pushes `url` without telling the app: the URL the app already shows. */
  readonly pushState: (url: string) => Effect.Effect<void>;
  /**
   * Studio's navigation primitive: pushState plus a synthetic popstate, so
   * the app parses the route the same way Back and Forward do.
   */
  readonly navigate: (url: string) => Effect.Effect<void>;
  /** The location after each history move (Back, Forward, `navigate`). */
  readonly popstates: Stream.Stream<StudioLocation>;
  readonly readStorage: (key: string) => Effect.Effect<string | null>;
  /** Stores `value` under `key`; null removes the key. */
  readonly writeStorage: (key: string, value: string | null) => Effect.Effect<void>;
  readonly confirm: (message: string) => Effect.Effect<boolean>;
  /** The page is about to unload. */
  readonly beforeUnloads: Stream.Stream<void>;
  /** The payloads of one custom HMR event; empty outside the dev server. */
  readonly hotEvents: (event: string) => Stream.Stream<unknown>;
  /** `<html data-theme>` after each change, the app's own and any from outside. */
  readonly themeChanges: Stream.Stream<Theme>;
}>()("studio/StudioBrowser") {
  static readonly layer = Layer.succeed(this, {
    location: Effect.sync(readLocation),
    pushState: (url) => Effect.sync(() => window.history.pushState({}, "", url)),
    navigate: (url) =>
      Effect.sync(() => {
        window.history.pushState({}, "", url);
        window.dispatchEvent(new PopStateEvent("popstate"));
      }),
    popstates: windowEvents("popstate", readLocation),
    readStorage: (key) => Effect.sync(() => readStorage(key)),
    writeStorage: (key, value) => Effect.sync(() => writeStorage(key, value)),
    confirm: (message) => Effect.sync(() => window.confirm(message)),
    beforeUnloads: windowEvents("beforeunload", () => undefined),
    hotEvents: (event) =>
      Stream.callback<unknown>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const hot = viteHot();
            if (!hot) return () => {};
            const listener = (payload: unknown) => Queue.offerUnsafe(queue, payload);
            hot.on(event, listener);
            return () => hot.off(event, listener);
          }),
          (remove) => Effect.sync(remove),
        )),
    themeChanges: Stream.callback<Theme>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const observer = new MutationObserver(() => Queue.offerUnsafe(queue, readTheme()));
          observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
          return observer;
        }),
        (observer) => Effect.sync(() => observer.disconnect()),
      )),
  });
}
