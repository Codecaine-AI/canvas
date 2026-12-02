/// <reference types="bun" />

import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import {
  CANVAS_STYLE_CONTROLS,
  CANVAS_STYLE_GROUP_LABELS,
  canvasThemePreset,
  normalizeCanvasStyleSettings,
  resolveCanvasStyle,
  type CanvasStyleSettings,
} from "@codecaine-ai/canvas/style";
import { BrowserHost } from "@effect/ui/html";
import { Context, Effect, Exit, Layer, Scope } from "effect";

import { CanvasStyleSync } from "@/shared/canvas-style-sync";
import { mount, settle, unmountAll } from "@/test-support/mount";
import { StyleRail, StyleRailEvents, type StyleRailProps } from "./index.ts";
import { OPEN_GROUPS_STORAGE_KEY, RETIRED_KEYS } from "./constants";

type StyleRailEvent = typeof StyleRailEvents.Type;

let container: HTMLElement;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(async () => {
  await unmountAll();
  globalThis.fetch = originalFetch;
});

/** Sets an input's value the way typing or a drag does, and sends its input event. */
async function typeInto(input: HTMLInputElement, value: string | number) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, String(value));
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
}

async function click(element: HTMLElement) {
  element.click();
  await settle();
}

const $ = <T extends Element = HTMLInputElement>(selector: string) => container.querySelector<T>(selector);
const byLabel = (label: string) => $(`input[aria-label="${label}"]`);

async function expandGroup(group: string) {
  const header = $<HTMLButtonElement>(`section[data-group="${group}"] > button`)!;
  if (header.getAttribute("aria-expanded") !== "true") await click(header);
}

const propsFor = (settings: CanvasStyleSettings, colorControls?: boolean): StyleRailProps => {
  const normalized = normalizeCanvasStyleSettings(settings);
  const props = {
    settings: normalized,
    style: resolveCanvasStyle(normalized),
    overrides: normalized.themes[normalized.theme] ?? {},
  };
  return colorControls === undefined ? props : { ...props, colorControls };
};

let rail: Awaited<ReturnType<typeof mountRail>> | undefined;

const mountRail = (props: StyleRailProps) =>
  mount<{ readonly setProps: (props: StyleRailProps) => void }, StyleRailEvent>((node, onEmit) =>
    BrowserHost.mountEffect(StyleRail, props, node, { head: false, onEmit })
  );

/**
 * Renders the rail, or gives the mounted one new props. The color controls
 * ship hidden; most tests below exercise their kept code, so they render with
 * `colorControls` unless told otherwise.
 */
async function renderRail(
  settings: CanvasStyleSettings = { theme: "figjam", themes: {} },
  { colorControls = true }: { colorControls?: boolean } = {},
) {
  const props = propsFor(settings, colorControls);
  if (rail) {
    rail.root.setProps(props);
    await settle();
  } else {
    rail = await mountRail(props);
    container = rail.node;
  }
  return rail.events;
}

async function remount() {
  await rail?.unmount();
  rail = undefined;
}

afterEach(() => {
  rail = undefined;
});

/** The last Changed event as the React rail's onChange(key, value, paletteColor) arguments. */
const lastChange = (events: ReadonlyArray<StyleRailEvent>) => {
  const event = events.filter((entry) => entry._tag === "Changed").at(-1);
  return event?._tag === "Changed" ? [event.key, event.value, event.paletteColor] : undefined;
};

describe("StyleRail", () => {
  it("offers the three themes as radio cards and marks the active one", async () => {
    const events = await renderRail({ theme: "schematic-light", themes: {} });
    const radios = [...container.querySelectorAll<HTMLInputElement>('[aria-label="Theme"] input[type="radio"]')];
    expect(radios.map((radio) => radio.value)).toEqual(["figjam", "schematic-light", "schematic-dark"]);
    expect(radios.map((radio) => radio.checked)).toEqual([false, true, false]);
    expect($('[data-board-theme="schematic-light"]')!.getAttribute("data-active")).toBe("true");
    await click(radios[2]!);
    expect(events).toContainEqual(StyleRailEvents.SelectedTheme({ theme: "schematic-dark" }));
  });

  it("paints each card from its own theme, edits included", async () => {
    await renderRail({ theme: "figjam", themes: { "schematic-dark": { boardBackground: "#000000" } } });
    const preview = (theme: string) => $<HTMLElement>(`[data-board-theme="${theme}"] .canvas-style-theme-preview`)!;
    expect(preview("figjam").style.backgroundColor).toBe("#F5F5F5");
    expect(preview("schematic-light").style.backgroundColor).toBe("#FDFDFD");
    expect(preview("schematic-dark").style.backgroundColor).toBe("#000000");
    expect($('[data-board-theme="schematic-dark"] .canvas-style-theme-edited')).not.toBeNull();
    expect($('[data-board-theme="figjam"] .canvas-style-theme-edited')).toBeNull();
  });

  it("lists every token group, collapsed until opened, without a theme row", async () => {
    await renderRail();
    const headers = () => [...container.querySelectorAll<HTMLButtonElement>("section[data-group] > button")];
    expect(headers().map((header) => header.textContent)).toEqual(
      ["board", "text", "shapes", "sections", "icons", "connectors", "stickies", "palette"].map(
        (group) => CANVAS_STYLE_GROUP_LABELS[group as keyof typeof CANVAS_STYLE_GROUP_LABELS],
      ),
    );
    expect(headers().every((header) => header.getAttribute("aria-expanded") === "false")).toBe(true);
    expect(container.querySelector("[data-control]")).toBeNull();
    for (const header of headers()) await click(header);
    // Figjam sections are flat and its icons bare glyphs, so the layer-cake
    // and tile-only rows stay hidden.
    const figjam = canvasThemePreset("figjam");
    const visible = CANVAS_STYLE_CONTROLS.filter(
      (control) =>
        control.key !== "theme" &&
        !RETIRED_KEYS.has(control.key) &&
        (!control.visibleWhen || figjam[control.visibleWhen.key] === control.visibleWhen.equals),
    );
    expect(visible.length).toBeLessThan(CANVAS_STYLE_CONTROLS.length - 1);
    expect(container.querySelectorAll("[data-control]")).toHaveLength(visible.length);
    expect($('[data-control="theme"]')).toBeNull();
  });

  it("hides the detail color, font and size controls, which change nothing, in every theme", async () => {
    for (const theme of ["figjam", "schematic-light", "schematic-dark"] as const) {
      await remount();
      await renderRail({ theme, themes: {} });
      for (const header of container.querySelectorAll<HTMLButtonElement>("section[data-group] > button")) {
        if (header.getAttribute("aria-expanded") !== "true") await click(header);
      }
      expect($('[data-control="textColor"]')).not.toBeNull();
      for (const key of ["detailColor", "detailFont", "detailFontSizePx"]) {
        expect($(`[data-control="${key}"]`)).toBeNull();
      }
      expect(container.textContent).not.toContain("Detail");
      window.localStorage.clear();
    }
  });

  it("keeps a stored detail override loading, though no control shows it", () => {
    const settings = normalizeCanvasStyleSettings({
      theme: "schematic-light",
      themes: { "schematic-light": { detailFont: "sans", detailFontSizePx: 18 } },
    });
    expect(settings.themes["schematic-light"]).toEqual({ detailFont: "sans", detailFontSizePx: 18 });
  });

  // Slider, segmented select, and the save path are covered end to end below
  // ("StyleRail wired to CanvasStyleSync"); these are the other inputs.
  it("reports edits from the exact number input, color text, switch, and palette rows", async () => {
    const events = await renderRail({ theme: "schematic-light", themes: {} });
    for (const group of ["text", "sections", "palette"]) await expandGroup(group);

    // number: the exact input beside the slider
    await typeInto(byLabel("Sections tint value")!, "0.12");
    expect(lastChange(events)).toEqual(["sectionTintBase", 0.12, undefined]);

    // color: text accepts #RRGGBB and rgba(); an invalid entry is flagged, not sent
    const nameColor = byLabel("Text name color")!;
    nameColor.focus();
    await settle();
    const before = events.length;
    await typeInto(nameColor, "#12");
    expect(events.slice(before).filter((event) => event._tag === "Changed")).toEqual([]);
    expect(byLabel("Text name color")!.getAttribute("aria-invalid")).toBe("true");
    await typeInto(nameColor, "rgba(1,2,3,0.5)");
    expect(lastChange(events)).toEqual(["textColor", "rgba(1, 2, 3, 0.5)", undefined]);
    expect(byLabel("Text name color")!.getAttribute("aria-invalid")).toBeNull();

    // boolean: switch
    const uppercase = byLabel("Sections uppercase header")!;
    expect(uppercase.checked).toBe(true);
    await click(uppercase);
    expect(lastChange(events)).toEqual(["headerUppercase", false, undefined]);

    // palette: one ink row per color, keyed "palette" + the color
    await typeInto(byLabel("Palette blue")!, "#123456");
    expect(lastChange(events)).toEqual(["palette", "#123456", "blue"]);
  });

  it("applies a typed name weight snapped to the nearest hundred, keeping the typed text while focused", async () => {
    const events = await renderRail({ theme: "schematic-light", themes: {} });
    await expandGroup("text");
    const weight = byLabel("Text name weight value")!;
    weight.focus();
    await settle();
    // Ties round up: the faces CSS font matching paints for 450, 550 and 650.
    for (const [typed, applied] of [["450", 500], ["550", 600], ["650", 700], ["640", 600]] as const) {
      await typeInto(weight, typed);
      expect(lastChange(events)).toEqual(["textFontWeight", applied, undefined]);
      expect(byLabel("Text name weight value")!.value).toBe(typed);
    }
  });

  it("the native color picker keeps the token's alpha", async () => {
    const events = await renderRail({ theme: "figjam", themes: {} });
    await expandGroup("board");
    // Grid dots are rgba(0, 0, 0, 0.25) in figjam.
    await typeInto(byLabel("Board grid dots picker")!, "#ff0000");
    expect(lastChange(events)).toEqual(["gridDotColor", "rgba(255, 0, 0, 0.25)", undefined]);
  });

  it("shows the tint rows only under layer-cake section fills", async () => {
    await renderRail({ theme: "figjam", themes: {} });
    await expandGroup("sections");
    expect(byLabel("Sections tint")).toBeNull();
    expect(byLabel("Sections header strength")).toBeNull();
    await renderRail({ theme: "figjam", themes: { figjam: { sectionFill: "layer-cake" } } });
    expect(byLabel("Sections tint")).not.toBeNull();
    expect(byLabel("Sections header strength")).not.toBeNull();
    expect(container.querySelector('[data-inactive="true"]')).toBeNull();
  });

  it("keeps an overridden tint row reachable (dimmed) after the fill goes back to flat", async () => {
    const events = await renderRail({ theme: "figjam", themes: { figjam: { sectionTintBase: 0.12 } } });
    await expandGroup("sections");
    const inactive = [...container.querySelectorAll('[data-inactive="true"]')];
    expect(inactive).toHaveLength(1);
    expect(inactive[0]!.querySelector('input[aria-label="Sections tint"]')).not.toBeNull();
    expect(inactive[0]!.textContent).toContain("Applies when Fill is Layer cake");
    // Other layer-cake rows without an override stay hidden.
    expect(byLabel("Sections header strength")).toBeNull();
    await click(inactive[0]!.querySelector<HTMLButtonElement>("button.canvas-style-rail-row-override-dot")!);
    expect(events).toContainEqual(StyleRailEvents.RequestedResetKey({ key: "sectionTintBase" }));
  });

  it("marks overridden tokens with a reset dot and counts them per group", async () => {
    const events = await renderRail({
      theme: "schematic-dark",
      themes: { "schematic-dark": { sectionBorderWidthPx: 3, palette: { red: "#FF0000" } } },
    });
    expect($('section[data-group="sections"] .canvas-style-rail-group-count')!.textContent).toBe("1");
    expect($('section[data-group="palette"] .canvas-style-rail-group-count')!.textContent).toBe("1");
    expect($('section[data-group="shapes"] .canvas-style-rail-group-count')).toBeNull();
    expect(container.textContent).toContain("Schematic dark: 2 overrides");

    await expandGroup("sections");
    await expandGroup("palette");
    const dots = [...container.querySelectorAll<HTMLButtonElement>("button.canvas-style-rail-row-override-dot")];
    expect(dots.map((dot) => dot.getAttribute("aria-label"))).toEqual([
      "Reset Sections border width to the theme default",
      "Reset Palette red to the theme default",
    ]);
    await click(dots[0]!);
    expect(events).toContainEqual(StyleRailEvents.RequestedResetKey({ key: "sectionBorderWidthPx" }));
    await click(dots[1]!);
    expect(events).toContainEqual(StyleRailEvents.RequestedResetKey({ key: "palette", paletteColor: "red" }));
  });

  it("Reset theme is disabled without overrides and resets the active theme with them", async () => {
    await renderRail({ theme: "schematic-dark", themes: { figjam: { shapeBorderWidthPx: 4 } } });
    const findReset = () =>
      [...container.querySelectorAll("button")].find((button) => button.textContent === "Reset theme")!;
    // Only figjam has edits; the active theme has none.
    expect(findReset().disabled).toBe(true);

    const events = await renderRail({ theme: "schematic-dark", themes: { "schematic-dark": { shapeBorderWidthPx: 4 } } });
    await click(findReset());
    expect(events.filter((event) => event._tag === "RequestedResetTheme")).toHaveLength(1);
  });

  it("marks itself as chrome, so the stage under it ignores its pointer and wheel events", async () => {
    await renderRail();
    expect($('aside[aria-label="Style"]')!.getAttribute("data-canvas-chrome")).toBe("true");
  });

  it("remembers which groups are open", async () => {
    await renderRail();
    await expandGroup("icons");
    await settle();
    expect(JSON.parse(window.localStorage.getItem(OPEN_GROUPS_STORAGE_KEY)!)).toEqual(["icons"]);
    await remount();
    await renderRail();
    expect($('section[data-group="icons"] > button')!.getAttribute("aria-expanded")).toBe("true");
    expect($('section[data-group="board"] > button')!.getAttribute("aria-expanded")).toBe("false");
  });

  // regression: b3aa26b
  it("ships without the color controls: renders the kept size, font and style controls only", async () => {
    // No colorControls prop: the shipped default. The expected rows are listed
    // here, not derived from the rail's own predicate. Schematic dark is
    // layer-cake with tile icons, so every conditional row of a kept control applies.
    rail = await mountRail(
      propsFor({ theme: "schematic-dark", themes: { "schematic-dark": { palette: { red: "#FF0000" } } } }),
    );
    container = rail.node;
    const headers = () => [...container.querySelectorAll<HTMLButtonElement>("section[data-group] > button")];
    // Board and Palette hold only color rows, so their groups are gone.
    expect(headers().map((header) => header.closest("section")!.getAttribute("data-group"))).toEqual([
      "text",
      "shapes",
      "sections",
      "icons",
      "connectors",
      "stickies",
    ]);
    for (const header of headers()) await click(header);
    const rows = [...container.querySelectorAll("[data-control]")].map((row) => row.getAttribute("data-control"));
    expect(rows).toEqual([
      "textFontWeight",
      "textFontSizePx",
      "processCornerRadiusPx",
      "shapeCornerRadiusPx",
      "shapeBorderWidthPx",
      "shapeFill",
      "sectionCornerRadiusPx",
      "sectionBorderWidthPx",
      "titleChipCornerRadiusPx",
      "titleChipBorderWidthPx",
      "sectionFill",
      "headerPlacement",
      "headerFont",
      "headerUppercase",
      "headerFontSizePx",
      "boardTitleFontSizePx",
      "iconPack",
      "iconStyle",
      "iconTileMaxPx",
      "iconTileFill",
      "iconTileSolidMaxPx",
      "connectorStrokeWidthPx",
      "connectorCornerRadiusPx",
      "labelChipCornerRadiusPx",
      "connectorLabelFont",
      "connectorLabelFontSizePx",
      "connectorLabelHeightPx",
      "stickyStyle",
      "stickyFontSizePx",
      "stickyLineHeightPx",
      "stickyPaddingXPx",
      "stickyPaddingTopPx",
      "stickyPaddingBottomPx",
      "stickyCornerRadiusPx",
      "stickyHeadingScale",
      "stickyRuleWidthPx",
    ]);
    // All five color-strength sliders are hidden, with every color row.
    for (const hidden of ["sectionTintBase", "sectionTintStep", "sectionTintMax", "sectionBorderOpacity", "headerChipMix"]) {
      expect(rows).not.toContain(hidden);
    }
    expect(container.querySelector('input[type="color"]')).toBeNull();
    // The theme cards and the override total stay.
    expect(container.querySelectorAll('[aria-label="Theme"] input[type="radio"]')).toHaveLength(3);
    expect(container.textContent).toContain("Schematic dark: 1 override");
  });
});

describe("StyleRail wired to CanvasStyleSync", () => {
  type FetchCall = { method: string; body: unknown };
  const scopes: Scope.Closeable[] = [];

  afterEach(async () => {
    for (const scope of scopes.splice(0)) await Effect.runPromise(Scope.close(scope, Exit.void));
  });

  /** The App wiring, against a fake /api/canvas-style that echoes normalized PUTs. */
  async function renderWired(initial: CanvasStyleSettings) {
    const calls: FetchCall[] = [];
    globalThis.fetch = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, body });
      const settings = normalizeCanvasStyleSettings(method === "PUT" ? body.settings : initial);
      return new Response(
        JSON.stringify({ settings, style: resolveCanvasStyle(settings), overrides: settings.themes[settings.theme] ?? {} }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const scope = Scope.makeUnsafe();
    scopes.push(scope);
    const sync = Context.get(
      await Effect.runPromise(Layer.buildWithScope(CanvasStyleSync.make({ saveDelayMs: 5 }), scope)),
      CanvasStyleSync,
    );
    const current = () => propsFor(Effect.runSync(sync.state).settings, true);
    // As App does: each rail event edits the settings, and the rail shows them again.
    const wired = await mount<{ readonly setProps: (props: StyleRailProps) => void }, StyleRailEvent>((node, onEmit) =>
      BrowserHost.mountEffect(StyleRail, current(), node, {
        head: false,
        onEmit: (event) => {
          onEmit(event);
          Effect.runSync(
            event._tag === "SelectedTheme"
              ? sync.setTheme(event.theme)
              : event._tag === "Changed"
              ? sync.setToken(event.key, event.value, event.paletteColor)
              : event._tag === "RequestedResetKey"
              ? sync.resetToken(event.key, event.paletteColor)
              : event._tag === "RequestedResetTheme"
              ? sync.resetTheme
              : Effect.void,
          );
          queueMicrotask(() => wired.root.setProps(current()));
        },
      })
    );
    container = wired.node;
    const refresh = async () => {
      wired.root.setProps(current());
      await settle();
    };
    const lastSaved = () =>
      (calls.filter((call) => call.method === "PUT").at(-1)?.body as { settings: CanvasStyleSettings } | undefined)
        ?.settings;
    return { calls, lastSaved, refresh };
  }

  const wait = (ms = 25) => settle(ms);

  it("switching theme saves the new theme and swaps the rows to that theme", async () => {
    const { lastSaved, refresh } = await renderWired({ theme: "figjam", themes: { figjam: { shapeCornerRadiusPx: 6 } } });
    await wait();
    await refresh();
    await expandGroup("sections");
    expect(byLabel("Sections tint")).toBeNull();
    await click($<HTMLInputElement>('[aria-label="Theme"] input[value="schematic-dark"]')!);
    await wait();
    await refresh();
    expect(lastSaved()).toEqual({ theme: "schematic-dark", themes: { figjam: { shapeCornerRadiusPx: 6 } } });
    // Schematic dark is layer-cake: the tint rows appear, at that theme's values.
    expect(byLabel("Sections tint")!.value).toBe("0.1");
  });

  it("editing a number, a color, and a select token saves overrides; reset clears them", async () => {
    const { lastSaved, refresh } = await renderWired({ theme: "schematic-light", themes: {} });
    await wait();
    await refresh();
    await expandGroup("sections");
    await expandGroup("palette");
    await typeInto(byLabel("Sections tint")!, 0.12);
    await typeInto(byLabel("Palette teal")!, "#0F6A5E");
    await click($('[role="radiogroup"][aria-label="Sections header"] input[value="floating"]')!);
    await wait();
    await refresh();
    expect(lastSaved()).toEqual({
      theme: "schematic-light",
      themes: {
        "schematic-light": { sectionTintBase: 0.12, headerPlacement: "floating", palette: { teal: "#0F6A5E" } },
      },
    });

    await click($<HTMLButtonElement>('button[aria-label="Reset Sections tint to the theme default"]')!);
    await wait();
    await refresh();
    expect(lastSaved()!.themes["schematic-light"]).toEqual({
      headerPlacement: "floating",
      palette: { teal: "#0F6A5E" },
    });

    await click([...container.querySelectorAll("button")].find((button) => button.textContent === "Reset theme")!);
    await wait();
    expect(lastSaved()).toEqual({ theme: "schematic-light", themes: {} });
  });
});
