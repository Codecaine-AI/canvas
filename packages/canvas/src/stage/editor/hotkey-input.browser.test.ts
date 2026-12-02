// The browser check of the editor's keyboard mount (TrackHotkeys). It bundles
// a page with Bun, serves it on a free local port and drives it in Chromium
// with real key presses.
//
// It proves: a key the editor takes is reported and its default cancelled;
// Escape that only clears the selection is reported and NOT cancelled; a key
// typed into a text field, or pressed on a range slider or a checkbox, is
// left alone (the slider still moves); a key an element already cancelled is
// left alone; a key pressed on a button of a host's side panel is left alone,
// while the editor's own context menu keeps the hotkeys; new args reach the
// running listener; and unmounting removes the window listener.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
// Under node_modules, so the page's bare imports resolve from the workspace.
const work = join(here, "../../../node_modules/.hotkey-input-browser-check");

// Counts the keydown listeners on the window, so unmount can prove the mount
// removed its own. The page adds one of its own (it reads each key's default).
const probes = `
let keydownListeners = 0;
const add = EventTarget.prototype.addEventListener;
EventTarget.prototype.addEventListener = function (type, listener, options) {
  if (type === "keydown" && this === window) {
    keydownListeners++;
    const signal = options && typeof options === "object" ? options.signal : undefined;
    signal?.addEventListener("abort", () => { keydownListeners--; });
  }
  return add.call(this, type, listener, options);
};
globalThis.__keydownListeners = () => keydownListeners;
`;

const page = `
import "./probes.js";
import { Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
import { HotkeyKeySchema, TrackHotkeys } from ${JSON.stringify(join(here, "hotkey-input.ts"))};

const Message = UiSchema.TaggedEnum({ PressedHotkey: HotkeyKeySchema.fields });
const Events = UiSchema.TaggedEnum({ Pressed: { key: Schema.String } });

// The mount's args, as the probe's props.
const ProbeProps = Schema.Struct({
  inlineEditorOpen: Schema.Boolean,
  cameraOnly: Schema.Boolean,
  tool: Schema.String,
  gestureActive: Schema.Boolean,
  contextMenuOpen: Schema.Boolean,
  placementActive: Schema.Boolean,
});

// A stand-in for the editor root: the mount, and the kinds of elements a key can land on.
const Probe = Html.component({
  name: "HotkeyProbe",
  props: ProbeProps,
  model: Schema.Null,
  message: Message,
  events: Events,
}).make({
  init: () => null,
  update: { PressedHotkey: ($, { key }) => $.emit(Events.Pressed({ key })) },
  view: (h) =>
    h.div
      .onMount(TrackHotkeys(h.props).pipe(Mount.map((key) => Message.PressedHotkey(key))))
      .children(
        h.input.id("text").attr("type", "text"),
        h.input.id("range").attr("type", "range").attr("min", "0").attr("max", "10").attr("value", "5"),
        h.input.id("checkbox").attr("type", "checkbox"),
        h.button.id("plain").attr("type", "button").children("Plain"),
        // A host's side panel (the studio's Style rail), and the editor's own context menu beside it.
        h.aside
          .attr("data-canvas-chrome", "true")
          .children(h.button.id("rail-button").attr("type", "button").children("Rail")),
        h.div
          .attr("role", "menu")
          .attr("data-canvas-chrome", "true")
          .children(h.button.id("menu-item").attr("type", "button").children("Item")),
      ),
});

const pressed = [];
// Added after the mount's listener, so it reads what the mount did to each key.
const defaults = [];
const node = document.getElementById("stage");
const scope = Scope.makeUnsafe("sequential");
const args = {
  inlineEditorOpen: false,
  cameraOnly: false,
  tool: "select",
  gestureActive: false,
  contextMenuOpen: false,
  placementActive: false,
};
const root = await Effect.runPromise(
  BrowserHost.mountEffect(Probe, args, node, { head: false, onEmit: (event) => pressed.push(event.key) }).pipe(
    Scope.provide(scope),
  ),
);
window.addEventListener("keydown", (event) => defaults.push(event.key + ":" + (event.defaultPrevented ? "cancelled" : "kept")));
// A chrome element that takes ArrowDown itself (a menu), before the window hears it.
document.getElementById("menu").addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown") event.preventDefault();
});
globalThis.__t = {
  pressed: () => pressed.splice(0),
  defaults: () => defaults.splice(0),
  setArgs: (patch) => root.setProps({ ...args, ...patch }),
  range: () => document.getElementById("range").value,
  unmount: () => Effect.runPromise(Scope.close(scope, Exit.void)),
};
`;

let browser: Browser;
let server: Server;
let tab: Page;

beforeAll(async () => {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  // Its own package.json: a package's "sideEffects": false would drop the probes import.
  writeFileSync(join(work, "package.json"), JSON.stringify({ name: "hotkey-input-browser-check", private: true, sideEffects: true }));
  writeFileSync(join(work, "probes.js"), probes);
  writeFileSync(join(work, "page.ts"), page);
  const built = await Bun.build({ entrypoints: [join(work, "page.ts")], outdir: join(work, "dist"), target: "browser" });
  if (!built.success) throw new AggregateError(built.logs, "the browser check page did not build");
  const script = readFileSync(join(work, "dist/page.js"), "utf8");
  const html = `<!doctype html><html><body><div id="stage"></div><button id="menu" type="button">Menu</button><script type="module" src="/page.js"></script></body></html>`;
  // node:http, not Bun.serve: the happy-dom preload replaces the global Response.
  server = createServer((request, response) => {
    const js = request.url === "/page.js";
    response.writeHead(200, { "content-type": js ? "text/javascript" : "text/html" });
    response.end(js ? script : html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  browser = await chromium.launch();
  tab = await browser.newPage();
  const errors: Array<string> = [];
  tab.on("pageerror", (error) => errors.push(String(error)));
  await tab.goto(`http://127.0.0.1:${port}/`);
  await tab.waitForFunction(() => "__t" in globalThis);
  expect(errors).toEqual([]);
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await new Promise((resolve) => server?.close(resolve));
  rmSync(work, { recursive: true, force: true });
});

/** What the page puts on globalThis for the test to drive. */
type Probe = {
  __t: {
    pressed(): Array<string>;
    defaults(): Array<string>;
    setArgs(patch: Record<string, unknown>): void;
    range(): string;
    unmount(): Promise<void>;
  };
  __keydownListeners(): number;
};

/** The keys the mount reported and what it did to each key's default, since the last read. */
async function read(): Promise<{ pressed: Array<string>; defaults: Array<string> }> {
  // The mount's results reach the component on the runtime's next turn.
  await tab.waitForTimeout(30);
  return tab.evaluate(() => {
    const t = (globalThis as unknown as Probe).__t;
    return { pressed: t.pressed(), defaults: t.defaults() };
  });
}

test("TrackHotkeys reports the editor's keys and cancels only the defaults the editor owns", async () => {
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__keydownListeners())).toBe(2);

  // A plain tool key and a modified one: reported and cancelled. The
  // modifier's own keydown is no hotkey.
  await tab.focus("#plain");
  await tab.keyboard.press("d");
  await tab.keyboard.press("Control+d");
  expect(await read()).toEqual({ pressed: ["d", "d"], defaults: ["d:cancelled", "Control:kept", "d:cancelled"] });

  // Escape that only clears the selection is reported, and its default is kept.
  await tab.keyboard.press("Escape");
  expect(await read()).toEqual({ pressed: ["Escape"], defaults: ["Escape:kept"] });

  // A key the editor does not bind is left alone.
  await tab.keyboard.press("q");
  expect(await read()).toEqual({ pressed: [], defaults: ["q:kept"] });
}, 30_000);

test("TrackHotkeys leaves typing alone: text fields, sliders and checkboxes keep their keys", async () => {
  await tab.focus("#text");
  await tab.keyboard.press("d");
  await tab.keyboard.press("Backspace");
  expect(await read()).toEqual({ pressed: [], defaults: ["d:kept", "Backspace:kept"] });

  // An arrow on a range slider moves the slider, not the selection.
  await tab.focus("#range");
  await tab.keyboard.press("ArrowRight");
  expect(await read()).toEqual({ pressed: [], defaults: ["ArrowRight:kept"] });
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__t.range())).toBe("6");

  await tab.focus("#checkbox");
  await tab.keyboard.press("a");
  expect(await read()).toEqual({ pressed: [], defaults: ["a:kept"] });

  // A key a chrome element cancelled first never becomes a hotkey.
  await tab.focus("#menu");
  await tab.keyboard.press("ArrowDown");
  expect(await read()).toEqual({ pressed: [], defaults: ["ArrowDown:cancelled"] });
  await tab.keyboard.press("ArrowUp");
  expect(await read()).toEqual({ pressed: ["ArrowUp"], defaults: ["ArrowUp:cancelled"] });
}, 30_000);

test("TrackHotkeys leaves a host's side panel alone, and keeps the keys of the editor's own chrome", async () => {
  // Backspace, an arrow, a tool key and Escape on a side panel's button: not
  // reported, not cancelled.
  await tab.focus("#rail-button");
  await tab.keyboard.press("Backspace");
  await tab.keyboard.press("ArrowLeft");
  await tab.keyboard.press("d");
  await tab.keyboard.press("Escape");
  expect(await read()).toEqual({
    pressed: [],
    defaults: ["Backspace:kept", "ArrowLeft:kept", "d:kept", "Escape:kept"],
  });

  // The context menu is the editor's own chrome: its keys stay hotkeys.
  await tab.focus("#menu-item");
  await tab.keyboard.press("Escape");
  await tab.keyboard.press("Backspace");
  expect(await read()).toEqual({ pressed: ["Escape", "Backspace"], defaults: ["Escape:kept", "Backspace:cancelled"] });
}, 30_000);

test("TrackHotkeys follows new args, and unmounting removes its window listener", async () => {
  await tab.focus("#plain");

  // The camera lock drops the editing keys and keeps the zoom keys.
  await tab.evaluate(() => (globalThis as unknown as Probe).__t.setArgs({ cameraOnly: true, tool: "hand" }));
  await tab.waitForTimeout(30);
  await tab.keyboard.press("d");
  await tab.keyboard.press("Control+0");
  expect(await read()).toEqual({ pressed: ["0"], defaults: ["d:kept", "Control:kept", "0:cancelled"] });

  // An open inline editor owns the keyboard.
  await tab.evaluate(() => (globalThis as unknown as Probe).__t.setArgs({ inlineEditorOpen: true }));
  await tab.waitForTimeout(30);
  await tab.keyboard.press("Delete");
  expect(await read()).toEqual({ pressed: [], defaults: ["Delete:kept"] });

  // A gesture in flight makes Escape the editor's: reported and cancelled.
  await tab.evaluate(() => (globalThis as unknown as Probe).__t.setArgs({ gestureActive: true }));
  await tab.waitForTimeout(30);
  await tab.keyboard.press("Escape");
  expect(await read()).toEqual({ pressed: ["Escape"], defaults: ["Escape:cancelled"] });

  await tab.evaluate(() => (globalThis as unknown as Probe).__t.unmount());
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__keydownListeners())).toBe(1);
  await tab.keyboard.press("d");
  expect(await read()).toEqual({ pressed: [], defaults: ["d:kept"] });
}, 30_000);
