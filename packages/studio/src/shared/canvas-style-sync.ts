/**
 * Workspace-wide canvas style settings for the Style rail: the active theme
 * (figjam, schematic light, schematic dark — schematic light when nothing is
 * saved) plus each theme's own token overrides.
 *
 * The server file (canvases/canvas-style.json, via /api/canvas-style) is the
 * source of truth — the static SVG previews and the Canvas MCP read it too.
 * localStorage only caches the last known settings so the first frame
 * renders with them instead of flashing the defaults before the GET lands
 * (the same role docs' `docs-style-rail-settings` blob plays).
 *
 * Edits apply locally at once and PUT the whole settings document after a
 * short debounce. Each edit is kept as a replayable step until it is saved;
 * a server value (the initial load, or an external change pushed over the dev
 * server's HMR channel) becomes the new base with the unsaved edits replayed
 * on top, so the next save carries both sides. Nothing is saved before a load
 * has answered: the cache may be stale or empty, and the PUT replaces the
 * whole file.
 */
import type { CanvasColor } from "@codecaine-ai/canvas";
import {
  DEFAULT_CANVAS_THEME_ID,
  isCanvasThemeId,
  normalizeCanvasStyleSettings,
  type CanvasStyleKey,
  type CanvasStyleOverrides,
  type CanvasStyleSettings,
  type CanvasThemeId,
} from "@codecaine-ai/canvas/style";
import { Context, Duration, Effect, Fiber, FiberSet, Layer, Stream, SubscriptionRef } from "effect";
import { fetchCanvasStyle, putCanvasStyle, type CanvasStyleState } from "./canvas-file-client";
import { readStorage, StudioBrowser, writeStorage } from "./studio-browser";

export const CANVAS_STYLE_STORAGE_KEY = "canvas-studio-style-settings";
/** The pre-theme cache: a flat overrides bag, which reads as figjam's overrides. */
const LEGACY_STORAGE_KEY = "canvas-studio-style-overrides";
const DEFAULT_SAVE_DELAY_MS = 500;
const NO_OVERRIDES: CanvasStyleOverrides = Object.freeze({});

/** Event name mirrors CANVAS_STYLE_CHANGED_EVENT (server/canvas-file-watch.ts). */
const CANVAS_STYLE_CHANGED_EVENT = "canvas:style-changed";

/** A token value as the rail edits it: a number, a color string, an option value, or a boolean. */
export type CanvasStyleTokenValue = string | number | boolean;

function isDefaultSettings(settings: CanvasStyleSettings): boolean {
  return settings.theme === DEFAULT_CANVAS_THEME_ID && Object.keys(settings.themes).length === 0;
}

/** The last known settings, from the cache (or the pre-theme cache). */
export function readCachedSettings(): CanvasStyleSettings {
  const raw = readStorage(CANVAS_STYLE_STORAGE_KEY) ?? readStorage(LEGACY_STORAGE_KEY);
  try {
    return normalizeCanvasStyleSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeCanvasStyleSettings(null);
  }
}

function writeCachedSettings(settings: CanvasStyleSettings): void {
  writeStorage(LEGACY_STORAGE_KEY, null);
  writeStorage(CANVAS_STYLE_STORAGE_KEY, isDefaultSettings(settings) ? null : JSON.stringify(settings));
}

/** One local edit as a step that can run again, on top of a newer server value. */
type StyleEdit = (settings: CanvasStyleSettings) => CanvasStyleSettings;

function sameSettings(a: CanvasStyleSettings, b: CanvasStyleSettings): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * An edit of `theme`'s overrides — the theme on screen when the user made it,
 * whichever theme is active when it replays (normalized: preset-equal tokens
 * and empty themes drop).
 */
function editThemeOverrides(
  theme: CanvasThemeId,
  change: (overrides: CanvasStyleOverrides) => CanvasStyleOverrides,
): StyleEdit {
  return (settings) =>
    normalizeCanvasStyleSettings({
      theme: settings.theme,
      themes: { ...settings.themes, [theme]: change(settings.themes[theme] ?? NO_OVERRIDES) },
    });
}

/** Switch themes; every theme keeps its own overrides. */
const selectTheme = (theme: CanvasThemeId): StyleEdit => (current) =>
  normalizeCanvasStyleSettings({ ...current, theme });

/**
 * Override one token of the theme on screen (`key: "palette"` edits the ink
 * of `paletteColor`). The value is validated like the server does: numbers
 * clamp, an invalid color falls back to the preset, and a value equal to the
 * preset stores no override. Undefined when the edit changes nothing.
 */
function setToken(
  onScreen: CanvasThemeId,
  key: CanvasStyleKey,
  value: CanvasStyleTokenValue,
  paletteColor?: CanvasColor,
): StyleEdit | undefined {
  if (key === "theme") return isCanvasThemeId(value) ? selectTheme(value) : undefined;
  if (key === "palette") {
    if (!paletteColor) return undefined;
    return editThemeOverrides(onScreen, (overrides) => ({
      ...overrides,
      palette: { ...overrides.palette, [paletteColor]: value },
    }));
  }
  return editThemeOverrides(onScreen, (overrides) => ({ ...overrides, [key]: value }));
}

/** Drop one override of the theme on screen (one palette ink with `paletteColor`). */
const resetToken = (onScreen: CanvasThemeId, key: CanvasStyleKey, paletteColor?: CanvasColor): StyleEdit =>
  editThemeOverrides(onScreen, (overrides) => {
    const { [key as keyof CanvasStyleOverrides]: removed, ...rest } = overrides;
    if (key !== "palette" || !paletteColor) return rest;
    const { [paletteColor]: _ink, ...palette } = (removed ?? {}) as CanvasStyleOverrides["palette"] & {};
    return { ...rest, palette };
  });

/** Drop every override of the theme on screen. */
const resetTheme = (onScreen: CanvasThemeId): StyleEdit => editThemeOverrides(onScreen, () => NO_OVERRIDES);

/** What the app shows: the local settings, and the settings the server last answered with. */
export type StyleSettingsState = {
  readonly settings: CanvasStyleSettings;
  /** Null until the server first answers. Its rendered previews show this. */
  readonly serverSettings: CanvasStyleSettings | null;
};

/**
 * The client side of /api/canvas-style: the local settings, the edits not
 * saved yet, and one request at a time (a load waits for a save in flight and
 * a save for a load). Each save names the file revision its settings were
 * built on; when another writer got there first (a second Studio tab, whose
 * saves no change event announces; the Canvas MCP), the server answers 409
 * with the file as it is now, and the unsaved edits replay onto that and save
 * again — neither write is lost.
 */
export class CanvasStyleSync extends Context.Service<CanvasStyleSync, {
  readonly state: Effect.Effect<StyleSettingsState>;
  /** Each change of the state. */
  readonly changes: Stream.Stream<StyleSettingsState>;
  /** Switch themes; every theme keeps its own overrides. */
  readonly setTheme: (theme: CanvasThemeId) => Effect.Effect<void>;
  /**
   * Override one token of the active theme (`key: "palette"` edits the ink of
   * `paletteColor`). The value is validated like the server does: numbers
   * clamp, an invalid color falls back to the preset, and a value equal to
   * the preset stores no override.
   */
  readonly setToken: (key: CanvasStyleKey, value: CanvasStyleTokenValue, paletteColor?: CanvasColor) => Effect.Effect<void>;
  /** Drop one override of the active theme (one palette ink with `paletteColor`). */
  readonly resetToken: (key: CanvasStyleKey, paletteColor?: CanvasColor) => Effect.Effect<void>;
  /** Drop every override of the active theme. */
  readonly resetTheme: Effect.Effect<void>;
  /** Loads the server's settings again (an external change). */
  readonly reload: Effect.Effect<void>;
  /** Page unload or unmount: send what is unsaved now, without waiting for a request in flight. */
  readonly flushNow: Effect.Effect<void>;
}>()("studio/CanvasStyleSync") {
  static readonly make = (options: { readonly saveDelayMs?: number } = {}) =>
    Layer.effect(
      this,
      Effect.gen(function* () {
        const browser = yield* StudioBrowser;
        const runFork = yield* FiberSet.makeRuntime<never>();
        const saveDelay = Duration.millis(options.saveDelayMs ?? DEFAULT_SAVE_DELAY_MS);

        let current = readCachedSettings();
        let serverSettings: CanvasStyleSettings | null = null;
        const state = yield* SubscriptionRef.make<StyleSettingsState>({ settings: current, serverSettings });
        /** A load has answered; until then `current` rests on the cache and is never saved. */
        let loaded = false;
        /** The `hash` of the file revision the server last answered with — the base of the next save. */
        let baseHash: string | null = null;
        /** Local edits the server does not hold yet, oldest first. */
        let unsaved: StyleEdit[] = [];
        let busy = false;
        let reloadWanted = false;
        let saveDue = false;
        let timer: Fiber.Fiber<void> | null = null;

        const publish = Effect.suspend(() => SubscriptionRef.set(state, { settings: current, serverSettings }));

        const show = (next: CanvasStyleSettings) =>
          Effect.suspend(() => {
            if (sameSettings(next, current)) return Effect.void;
            current = next;
            writeCachedSettings(next);
            return publish;
          });

        const observeServer = (settings: CanvasStyleSettings) =>
          Effect.suspend(() => {
            serverSettings = settings;
            return publish;
          });

        const clearTimer = Effect.suspend(() => {
          const running = timer;
          if (running === null) return Effect.void;
          timer = null;
          return Fiber.interrupt(running);
        });

        /** The request in flight settled: run what waited for it. */
        const settle: Effect.Effect<void> = Effect.suspend(() => {
          busy = false;
          if (reloadWanted) {
            reloadWanted = false;
            return load;
          }
          if (saveDue) {
            saveDue = false;
            return save;
          }
          return Effect.void;
        });

        /** A server revision becomes the base: the unsaved edits replay on top of it. */
        const rebase = (answer: CanvasStyleState) =>
          Effect.suspend(() => {
            const fetched = normalizeCanvasStyleSettings(answer.settings);
            loaded = true;
            baseHash = answer.hash ?? null;
            const replayed = unsaved.reduce((settings, edit) => edit(settings), fetched);
            if (sameSettings(replayed, fetched)) unsaved = []; // the server already holds them
            else if (timer === null) saveDue = true; // they already waited out the debounce
            return Effect.andThen(observeServer(fetched), show(replayed));
          });

        const load: Effect.Effect<void> = Effect.suspend(() => {
          busy = true;
          return fetchCanvasStyle.pipe(
            Effect.flatMap(rebase),
            // Keep the local value; the server may be unreachable. The next save retries the load.
            Effect.orElseSucceed(() => undefined),
            Effect.andThen(settle),
          );
        });

        const send = (keepalive: boolean): Effect.Effect<void> =>
          Effect.suspend(() => {
            const sending = unsaved;
            unsaved = [];
            if (!keepalive) busy = true;
            return putCanvasStyle(current, { baseHash, keepalive }).pipe(
              Effect.flatMap((answer) => {
                baseHash = answer.hash ?? null;
                return observeServer(normalizeCanvasStyleSettings(answer.settings));
              }),
              Effect.catch((error) => {
                unsaved = [...sending, ...unsaved];
                // Someone else saved first: replay onto their revision and save again.
                // Any other failure keeps the local value, its cache, and its edits; the next edit retries.
                return error._tag === "CanvasStyleConflictError" ? rebase(error.current) : Effect.void;
              }),
              Effect.andThen(keepalive ? Effect.void : settle),
            );
          });

        const save: Effect.Effect<void> = Effect.suspend(() =>
          Effect.andThen(clearTimer, () => {
            if (unsaved.length === 0) return Effect.void;
            if (busy) {
              saveDue = true; // runs once the request in flight settles
              return Effect.void;
            }
            // The first load failed: retry it; its answer replays the edits and saves them.
            if (!loaded) return load;
            return send(false);
          })
        );

        const reload = Effect.suspend(() => {
          if (busy) {
            reloadWanted = true;
            return Effect.void;
          }
          return load;
        });

        const flushNow = Effect.andThen(clearTimer, () => (loaded && unsaved.length > 0 ? send(true) : Effect.void));

        // The first load, then external writers (the Canvas MCP, a hand edit)
        // over the dev server's file watcher; Studio's own PUTs are filtered
        // server-side. The Electron build has no HMR channel.
        runFork(reload);
        yield* Effect.forkScoped(Stream.runForEach(browser.hotEvents(CANVAS_STYLE_CHANGED_EVENT), () => reload));
        yield* Effect.forkScoped(Stream.runForEach(browser.beforeUnloads, () => flushNow));
        yield* Effect.addFinalizer(() => flushNow);

        /** Applies a local edit at once and saves it after the debounce. */
        const commit = (edit: StyleEdit | undefined) =>
            Effect.suspend(() => {
              if (edit === undefined) return Effect.void;
              const next = edit(current);
              if (sameSettings(next, current)) return Effect.void;
              unsaved.push(edit);
              return show(next).pipe(
                Effect.andThen(clearTimer),
                Effect.andThen(
                  Effect.sync(() => {
                    timer = runFork(Effect.andThen(Effect.sleep(saveDelay), Effect.suspend(() => {
                      timer = null;
                      return save;
                    })));
                  }),
                ),
              );
            });

        return {
          state: SubscriptionRef.get(state),
          changes: SubscriptionRef.changes(state),
          setTheme: (theme) => commit(selectTheme(theme)),
          setToken: (key, value, paletteColor) => Effect.suspend(() => commit(setToken(current.theme, key, value, paletteColor))),
          resetToken: (key, paletteColor) => Effect.suspend(() => commit(resetToken(current.theme, key, paletteColor))),
          resetTheme: Effect.suspend(() => commit(resetTheme(current.theme))),
          reload,
          flushNow,
        };
      }),
    ).pipe(Layer.provide(StudioBrowser.layer));

  static readonly layer = CanvasStyleSync.make();
}
