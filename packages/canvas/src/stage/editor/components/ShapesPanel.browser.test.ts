// The browser check of ShapesPanel's WatchAnimationEnd mount. It bundles a
// page with Bun, serves it on a free local port and drives it in Chromium.
//
// It proves: the real CSS enter animation ending reports nothing; once the
// editor sets `exiting`, the real exit animation plays and its end emits
// ExitCompleted exactly once; and unmounting removes the panel and the
// mount's animationend listener.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
// Under node_modules, so the page's bare imports resolve from the workspace.
const work = join(here, "../../../../node_modules/.shapes-panel-browser-check");

// Counts the animationend listeners on live elements, so unmount can prove the mount removed its own.
const probes = `
let animationListeners = 0;
const add = EventTarget.prototype.addEventListener;
const remove = EventTarget.prototype.removeEventListener;
EventTarget.prototype.addEventListener = function (type, listener, options) {
  if (type === "animationend") animationListeners++;
  return add.call(this, type, listener, options);
};
EventTarget.prototype.removeEventListener = function (type, listener, options) {
  if (type === "animationend") animationListeners--;
  return remove.call(this, type, listener, options);
};
globalThis.__animationListeners = () => animationListeners;
`;

const page = `
import "./probes.js";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { ShapesPanel } from ${JSON.stringify(join(here, "ShapesPanel.ts"))};
import { resolveCanvasStyle } from ${JSON.stringify(join(here, "../../../theme/canvas-style-context.ts"))};

const events = [];
const node = document.getElementById("stage");
const scope = Scope.makeUnsafe("sequential");
const props = { canvasStyle: resolveCanvasStyle(), className: "h-full" };
const root = await Effect.runPromise(
  BrowserHost.mountEffect(ShapesPanel, props, node, { head: false, onEmit: (event) => events.push(event._tag) }).pipe(
    Scope.provide(scope),
  ),
);
globalThis.__t = {
  events: () => [...events],
  exit: () => root.setProps({ ...props, exiting: true }),
  unmount: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  panel: () => {
    const panel = document.querySelector("[data-shapes-panel]");
    return panel === null ? null : { state: panel.getAttribute("data-state"), animations: panel.getAnimations().filter((a) => a.playState === "running").map((a) => a.animationName) };
  },
};
`;

let browser: Browser;
let server: Server;
let tab: Page;

beforeAll(async () => {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  // Its own package.json: a package's "sideEffects": false would drop the probes import.
  writeFileSync(join(work, "package.json"), JSON.stringify({ name: "shapes-panel-browser-check", private: true, sideEffects: true }));
  writeFileSync(join(work, "probes.js"), probes);
  writeFileSync(join(work, "page.ts"), page);
  const built = await Bun.build({ entrypoints: [join(work, "page.ts")], outdir: join(work, "dist"), target: "browser" });
  if (!built.success) throw new AggregateError(built.logs, "the browser check page did not build");
  const script = readFileSync(join(work, "dist/page.js"), "utf8");
  // The design-system duration the exit animation reads, short so the check runs fast.
  const css = `:root { --ds-motion-duration-base: 120ms } #stage { height: 400px }`;
  const html = `<!doctype html><html><head><style>${css}</style></head><body><div id="stage"></div><script type="module" src="/page.js"></script></body></html>`;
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

/** The panel's state attribute and its running CSS animations. */
type Panel = { state: string | null; animations: Array<string> } | null;
/** What the page puts on globalThis for the test to drive. */
type Probe = {
  __t: { events(): Array<string>; exit(): void; unmount(): Promise<void>; panel(): Panel };
  __animationListeners(): number;
};
const panel = (): Promise<Panel> => tab.evaluate(() => (globalThis as unknown as Probe).__t.panel());
const events = (): Promise<Array<string>> => tab.evaluate(() => (globalThis as unknown as Probe).__t.events());

test("ShapesPanel reports ExitCompleted when the real exit animation ends, and only then", async () => {
  // The 180ms enter animation plays and ends: no event.
  await tab.waitForFunction(() => (globalThis as unknown as Probe).__t.panel()?.animations.length === 0, undefined, { timeout: 5_000 });
  expect(await panel()).toEqual({ state: "open", animations: [] });
  expect(await events()).toEqual([]);
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__animationListeners())).toBe(1);

  await tab.evaluate(() => (globalThis as unknown as Probe).__t.exit());
  await tab.waitForFunction(() => (globalThis as unknown as Probe).__t.panel()?.state === "closing");
  expect((await panel())?.animations).toEqual(["canvas-shapes-panel-exit"]);
  await tab.waitForFunction(() => (globalThis as unknown as Probe).__t.events().length > 0, undefined, { timeout: 5_000 });
  await tab.waitForTimeout(100);
  expect(await events()).toEqual(["ExitCompleted"]);

  await tab.evaluate(() => (globalThis as unknown as Probe).__t.unmount());
  expect(await panel()).toBeNull();
  expect(await tab.evaluate(() => (globalThis as unknown as Probe).__animationListeners())).toBe(0);
}, 30_000);
