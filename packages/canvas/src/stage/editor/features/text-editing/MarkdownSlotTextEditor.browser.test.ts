// The browser check of MarkdownSlotTextEditor's TrackMarkdownEditing mount. It
// bundles a page with Bun, serves it on a free local port and drives it in
// Chromium with real key presses.
//
// It proves: a click focuses the editor and selects the whole source, so the
// first key replaces it; fast typing loses no key while each edit waits for
// its render; Enter continues a bullet, Tab and Shift+Tab indent and outdent,
// Backspace deletes before the caret, and the caret lands where the edit
// left it; Escape and blur commit the current source and leave the editor
// open; and unmounting removes the mount's listeners.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
// Under node_modules, so the page's bare imports resolve from the workspace.
const work = join(here, "../../../../../node_modules/.markdown-editor-browser-check");

// Counts the listeners added to elements, so unmount can prove the mount removed its own.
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
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { MarkdownSlotTextEditor } from ${JSON.stringify(join(here, "MarkdownSlotTextEditor.ts"))};
import { resolveCanvasStyle } from ${JSON.stringify(join(here, "../../../../theme/canvas-style-context.ts"))};

const target = {
  id: "s1",
  type: "sticky",
  text: "Old text",
  geometry: { x: 0, y: 0, width: 320, height: 240 },
  style: { shape: "note" },
};
const node = document.getElementById("stage");
const commits = [];
let props = { target, value: "Old text", style: resolveCanvasStyle() };
let root;
let scope;
const mount = async (value) => {
  if (scope) await Effect.runPromise(Scope.close(scope, Exit.void));
  props = { ...props, value };
  scope = Scope.makeUnsafe("sequential");
  root = await Effect.runPromise(
    BrowserHost.mountEffect(MarkdownSlotTextEditor, props, node, {
      head: false,
      // The editor's text-editing state takes every change, as the canvas editor does.
      onEmit: (event) => {
        if (event._tag === "Changed") {
          props = { ...props, value: event.value };
          root.setProps(props);
        } else {
          commits.push(props.value);
        }
      },
    }).pipe(Scope.provide(scope)),
  );
};
await mount("Old text");
globalThis.__t = {
  mount,
  source: () => node.querySelector("[role=textbox]")?.getAttribute("data-sticky-markdown-source") ?? null,
  focused: () => document.activeElement?.getAttribute("role") === "textbox",
  commits: () => [...commits],
  unmount: () => Effect.runPromise(Scope.close(scope, Exit.void)).then(() => { scope = undefined; }),
};
`;

let browser: Browser;
let server: Server;
let tab: Page;

beforeAll(async () => {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  // Its own package.json: a package's "sideEffects": false would drop the probes import.
  writeFileSync(join(work, "package.json"), JSON.stringify({ name: "markdown-editor-browser-check", private: true, sideEffects: true }));
  writeFileSync(join(work, "probes.js"), probes);
  writeFileSync(join(work, "page.ts"), page);
  const built = await Bun.build({ entrypoints: [join(work, "page.ts")], outdir: join(work, "dist"), target: "browser" });
  if (!built.success) throw new AggregateError(built.logs, "the browser check page did not build");
  const script = readFileSync(join(work, "dist/page.js"), "utf8");
  const html = `<!doctype html><html><head><style>#stage { position: relative; width: 400px; height: 300px }</style></head><body><div id="stage"></div><button id="outside">Outside</button><script type="module" src="/page.js"></script></body></html>`;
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
    mount(value: string): Promise<void>;
    source(): string | null;
    focused(): boolean;
    commits(): Array<string>;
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
const source = () => tab.evaluate(() => (globalThis as unknown as Probe).__t.source());
const sourceBecomes = async (expected: string) => expect(await until(source, (value) => value === expected)).toBe(expected);
const commits = () => tab.evaluate(() => (globalThis as unknown as Probe).__t.commits());
const remount = (value: string) => tab.evaluate((next) => (globalThis as unknown as Probe).__t.mount(next), value);

test("a click focuses the editor and selects the source, and fast typing replaces it with every key", async () => {
  await tab.click("[role=textbox]");
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__t.focused())).toBe(true);
  await tab.keyboard.type("The quick brown fox jumps over the lazy dog");
  await sourceBecomes("The quick brown fox jumps over the lazy dog");
}, 30_000);

test("Enter continues a bullet and the caret follows the edit", async () => {
  await remount("- item");
  await tab.click("[role=textbox]");
  await tab.keyboard.press("End");
  await tab.keyboard.press("Enter");
  await sourceBecomes("- item\n- ");
  await tab.keyboard.type("next");
  await sourceBecomes("- item\n- next");
}, 30_000);

test("Tab and Shift+Tab indent and outdent the caret's line, and Backspace deletes before the caret", async () => {
  await remount("- item");
  await tab.click("[role=textbox]");
  await tab.keyboard.press("End");
  await tab.keyboard.press("Tab");
  await sourceBecomes("  - item");
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__t.focused())).toBe(true);
  await tab.keyboard.press("Shift+Tab");
  await sourceBecomes("- item");
  await tab.keyboard.press("Backspace");
  await sourceBecomes("- ite");
  await tab.keyboard.type("ms");
  await sourceBecomes("- items");
}, 30_000);

test("Escape and blur commit the current source and leave the editor open", async () => {
  await remount("Draft");
  const before = (await commits()).length;
  await tab.click("[role=textbox]");
  await tab.keyboard.type("Plan");
  await sourceBecomes("Plan");
  await tab.keyboard.press("Escape");
  expect((await until(commits, (all) => all.length > before)).slice(before)).toEqual(["Plan"]);
  expect(await source()).toBe("Plan");
  // Still focused: a click places the caret, it does not select again.
  await tab.click("[role=textbox]");
  await tab.keyboard.press("End");
  await tab.keyboard.type(" done");
  await sourceBecomes("Plan done");
  await tab.click("#outside");
  expect((await until(commits, (all) => all.length > before + 1)).slice(before)).toEqual(["Plan", "Plan done"]);
}, 30_000);

test("unmounting removes the mount's listeners", async () => {
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__elementListeners())).toBeGreaterThan(0);
  await tab.evaluate(() => (globalThis as unknown as Probe).__t.unmount());
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__elementListeners())).toBe(0);
  expect(await tab.evaluate(() => document.querySelectorAll("#stage *").length)).toBe(0);
}, 30_000);
