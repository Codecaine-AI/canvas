// The browser check of the focus mounts (focus-mounts.ts). It bundles a page
// with Bun, serves it on a free local port and drives it in Chromium.
//
// It proves: SeatTextEditor focuses its field as it mounts, selects the whole
// text on each focus when asked (and not when not), and keeps a fitted
// textarea as tall as its content; FocusOnMount focuses a field that appears;
// RefocusOnClose gives the focus back to the toggle when its panel closes;
// StopKeyPropagation keeps keys inside its element from window listeners while
// Effect UI's own key handlers still hear them; and unmounting removes every
// listener the mounts added.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
// Under node_modules, so the page's bare imports resolve from the workspace.
const work = join(here, "../../../../../node_modules/.focus-mounts-browser-check");

// Counts the listeners the page adds to elements (not window or document), so
// unmount can prove the mounts removed their own.
const probes = `
const add = EventTarget.prototype.addEventListener;
const remove = EventTarget.prototype.removeEventListener;
const entries = [];
EventTarget.prototype.addEventListener = function (type, listener, options) {
  if (this instanceof Element) entries.push([this, type, listener]);
  return add.call(this, type, listener, options);
};
EventTarget.prototype.removeEventListener = function (type, listener, options) {
  const index = entries.findIndex(([t, ty, l]) => t === this && ty === type && l === listener);
  if (index >= 0) entries.splice(index, 1);
  return remove.call(this, type, listener, options);
};
globalThis.__elementListeners = () => entries.length;
`;

const page = `
import "./probes.js";
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
import { FocusOnMount, RefocusOnClose, SeatTextEditor, StopKeyPropagation } from ${JSON.stringify(join(here, "focus-mounts.ts"))};

const Message = UiSchema.TaggedEnum({
  ClickedToggle: {},
  PressedSearchEscape: {},
  ClickedOpenEditors: {},
  UpdatedNote: { value: Schema.String },
  PressedInsideKey: { key: Schema.String },
});

const FocusPage = Html.component({
  name: "FocusPage",
  model: Schema.Struct({ open: Schema.Boolean, editors: Schema.Boolean, note: Schema.String, insideKeys: Schema.Number }),
  message: Message,
}).make({
  init: () => ({ open: false, editors: false, note: "one line", insideKeys: 0 }),
  update: {
    ClickedToggle: ($) => $.evolve({ open: (open) => !open }),
    PressedSearchEscape: ($) => $.evolve({ open: false }),
    ClickedOpenEditors: ($) => $.evolve({ editors: true }),
    UpdatedNote: ($, { value }) => $.evolve({ note: value }),
    PressedInsideKey: ($) => $.evolve({ insideKeys: (n) => n + 1 }),
  },
  view: (h, model) =>
    h.div.attr("data-inside-keys", String(model.insideKeys)).children(
      h.button.attr("type", "button").attr("id", "toggle").on("click", Message.ClickedToggle())
        .onMount(RefocusOnClose({ open: model.open })).children("Toggle"),
      model.open
        ? h.input.attr("id", "search").attr("aria-label", "Search")
          .on("keydown", ({ key }) => key === "Escape" ? Message.PressedSearchEscape() : undefined)
          .onMount(FocusOnMount())
        : null,
      h.div.attr("id", "stop").onMount(StopKeyPropagation()).children(
        h.button.attr("type", "button").attr("id", "inside")
          .on("keydown", ({ key }) => Message.PressedInsideKey({ key })).children("Inside"),
      ),
      h.button.attr("type", "button").attr("id", "outside").children("Outside"),
      h.button.attr("type", "button").attr("id", "open-editors").on("click", Message.ClickedOpenEditors()).children("Open editors"),
      model.editors
        ? h.div.style({ width: "160px" }).children(
          h.textarea.attr("id", "fit").attr("rows", "1").value(model.note)
            .style({ display: "block", width: "100%", font: "16px/20px sans-serif", padding: "0", border: "none", overflow: "hidden", resize: "none" })
            .on("input", ({ value }) => Message.UpdatedNote({ value }))
            .onMount(SeatTextEditor({ value: model.note, selectOnFocus: true, fitMinHeightPx: 20 })),
          h.input.attr("id", "label").value("connector label")
            .onMount(SeatTextEditor({ value: "connector label", selectOnFocus: false, fitMinHeightPx: null })),
        )
        : null,
    ),
});

const windowKeys = [];
window.addEventListener("keydown", (event) => windowKeys.push(event.key));
const node = document.getElementById("stage");
const scope = Scope.makeUnsafe("sequential");
await Effect.runPromise(BrowserHost.mountEffect(FocusPage, {}, node, { head: false }).pipe(Scope.provide(scope)));
globalThis.__t = {
  windowKeys: () => [...windowKeys],
  active: () => document.activeElement?.id ?? null,
  selection: (id) => { const el = document.getElementById(id); return [el.selectionStart, el.selectionEnd, el.value.length]; },
  height: (id) => document.getElementById(id).getBoundingClientRect().height,
  insideKeys: () => Number(node.querySelector("[data-inside-keys]").getAttribute("data-inside-keys")),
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
  writeFileSync(join(work, "package.json"), JSON.stringify({ name: "focus-mounts-browser-check", private: true, sideEffects: true }));
  writeFileSync(join(work, "probes.js"), probes);
  writeFileSync(join(work, "page.ts"), page);
  const built = await Bun.build({ entrypoints: [join(work, "page.ts")], outdir: join(work, "dist"), target: "browser" });
  if (!built.success) throw new AggregateError(built.logs, "the browser check page did not build");
  const script = readFileSync(join(work, "dist/page.js"), "utf8");
  const html = `<!doctype html><html><head></head><body><div id="stage"></div><script type="module" src="/page.js"></script></body></html>`;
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
    windowKeys(): Array<string>;
    active(): string | null;
    selection(id: string): [number, number, number];
    height(id: string): number;
    insideKeys(): number;
    unmount(): Promise<void>;
  };
  __elementListeners(): number;
};
/** Reads until `done` holds (or the time runs out), and returns the last reading. */
async function until<A>(read: () => Promise<A>, done: (value: A) => boolean, timeoutMs = 5_000): Promise<A> {
  const end = Date.now() + timeoutMs;
  let value = await read();
  while (!done(value) && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    value = await read();
  }
  return value;
}
const active = () => tab.evaluate(() => (globalThis as unknown as Probe).__t.active());

test("FocusOnMount focuses the field that appears, and RefocusOnClose returns the focus to the toggle", async () => {
  await tab.click("#toggle");
  await tab.waitForSelector("#search");
  expect(await until(active, (value) => value === "search")).toBe("search");
  await tab.keyboard.press("Escape");
  await tab.waitForSelector("#search", { state: "detached" });
  expect(await until(active, (value) => value === "toggle")).toBe("toggle");
}, 30_000);

test("StopKeyPropagation keeps keys inside from window listeners, and Effect UI handlers still hear them", async () => {
  const before = await tab.evaluate(() => (globalThis as unknown as Probe).__t.windowKeys().length);
  await tab.focus("#inside");
  await tab.keyboard.press("Backspace");
  await tab.keyboard.press("ArrowLeft");
  expect(await until(() => tab.evaluate(() => (globalThis as unknown as Probe).__t.insideKeys()), (value) => value === 2)).toBe(2);
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__t.windowKeys().length)).toBe(before);
  await tab.focus("#outside");
  await tab.keyboard.press("Backspace");
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__t.windowKeys().slice(-1))).toEqual(["Backspace"]);
}, 30_000);

test("SeatTextEditor focuses as it mounts, selects on focus only when asked, and fits the textarea to its text", async () => {
  await tab.click("#open-editors");
  await tab.waitForSelector("#fit");
  // Both fields seat; the later one keeps the focus. Its text is not selected.
  expect(await until(active, (value) => value === "label")).toBe("label");
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__t.selection("label"))).not.toEqual([0, 15, 15]);
  // Focusing the textarea selects its whole text.
  await tab.focus("#fit");
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__t.selection("fit"))).toEqual([0, 8, 8]);
  const oneLine = await tab.evaluate(() => (globalThis as unknown as Probe).__t.height("fit"));
  expect(oneLine).toBe(20);
  await tab.keyboard.press("End");
  await tab.keyboard.type(" and a run of words that wraps");
  expect(await until(() => tab.evaluate(() => (globalThis as unknown as Probe).__t.height("fit")), (value) => value > oneLine)).toBeGreaterThan(oneLine);
  expect(await tab.evaluate(() => {
    const fit = document.getElementById("fit") as HTMLTextAreaElement;
    return fit.scrollHeight <= fit.clientHeight;
  })).toBe(true);
}, 30_000);

test("unmounting removes every element listener the mounts added", async () => {
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__elementListeners())).toBeGreaterThan(0);
  await tab.evaluate(() => (globalThis as unknown as Probe).__t.unmount());
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__elementListeners())).toBe(0);
  expect(await tab.evaluate(() => document.querySelectorAll("#stage *").length)).toBe(0);
}, 30_000);
