/**
 * The browser checks' harness: it bundles a page module with Bun, serves it
 * on a free local port and opens it in Chromium with Playwright. A Mount
 * never runs on the test host, so every file that defines one has a check
 * that drives it here, in a real browser.
 *
 * The page module sets `globalThis.__t` when it is ready. A page error fails
 * the check.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";

/** `packages/canvas/src`, for the page module's imports. */
export const CANVAS_SRC = join(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Counts the page's event listeners and timers, so a check can prove an
 * unmount leaves none behind. Imported first by a page that reads
 * `globalThis.__probes`.
 */
const PROBES = `
const live = new Map();
const ids = new WeakMap();
let nextId = 0;
const keyOf = (type, listener, options) => {
  if (listener === null || (typeof listener !== "function" && typeof listener !== "object")) return undefined;
  let id = ids.get(listener);
  if (id === undefined) ids.set(listener, (id = ++nextId));
  const capture = typeof options === "boolean" ? options : !!(options && options.capture);
  return type + "|" + id + "|" + capture;
};
const add = EventTarget.prototype.addEventListener;
const remove = EventTarget.prototype.removeEventListener;
EventTarget.prototype.addEventListener = function (type, listener, options) {
  const key = keyOf(type, listener, options);
  if (key !== undefined && !(typeof AbortSignal !== "undefined" && this instanceof AbortSignal)) {
    let set = live.get(this);
    if (set === undefined) live.set(this, (set = new Set()));
    set.add(key);
    // A listener added with a signal goes when the signal aborts.
    const signal = options && typeof options === "object" ? options.signal : undefined;
    if (signal) add.call(signal, "abort", () => set.delete(key), { once: true });
  }
  return add.call(this, type, listener, options);
};
EventTarget.prototype.removeEventListener = function (type, listener, options) {
  const key = keyOf(type, listener, options);
  if (key !== undefined) live.get(this)?.delete(key);
  return remove.call(this, type, listener, options);
};
const timers = new Set();
const setT = globalThis.setTimeout, clearT = globalThis.clearTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => { const id = setT(() => { timers.delete(id); typeof fn === "function" && fn(...rest); }, ms); timers.add(id); return id; };
globalThis.clearTimeout = (id) => { timers.delete(id); return clearT(id); };
const setI = globalThis.setInterval, clearI = globalThis.clearInterval;
globalThis.setInterval = (...args) => { const id = setI(...args); timers.add(id); return id; };
globalThis.clearInterval = (id) => { timers.delete(id); return clearI(id); };
const frames = new Set();
const raf = globalThis.requestAnimationFrame, caf = globalThis.cancelAnimationFrame;
globalThis.requestAnimationFrame = (fn) => { const id = raf((time) => { frames.delete(id); fn(time); }); frames.add(id); return id; };
globalThis.cancelAnimationFrame = (id) => { frames.delete(id); return caf(id); };
const observers = new Set();
const NativeResizeObserver = globalThis.ResizeObserver;
globalThis.ResizeObserver = class extends NativeResizeObserver {
  observe(...args) { observers.add(this); return super.observe(...args); }
  disconnect() { observers.delete(this); return super.disconnect(); }
};
globalThis.__probes = {
  listeners: () => { let n = 0; for (const set of live.values()) n += set.size; return n; },
  timers: () => timers.size,
  frames: () => frames.size,
  resizeObservers: () => observers.size,
};
`;

export type BrowserCheck = {
  readonly tab: Page;
  /** Stops the browser and the server, and removes the bundle. */
  readonly close: () => Promise<void>;
};

export type BrowserCheckOptions = {
  /** A name for the work folder, one per check file. */
  readonly name: string;
  /** The page module's source. It may import "./probes.js" first. */
  readonly page: string;
  /** `tsx` for a page with JSX (the React mount entry's check). */
  readonly extension?: "ts" | "tsx";
  readonly css?: string;
  /** The body's markup, before the page script. */
  readonly body?: string;
  readonly viewport?: { readonly width: number; readonly height: number };
};

/** Builds and opens the page, and waits for its `globalThis.__t`. */
export async function openBrowserCheck(options: BrowserCheckOptions): Promise<BrowserCheck> {
  // Under node_modules, so the page's bare imports resolve from the workspace.
  const work = join(CANVAS_SRC, `../node_modules/.canvas-browser-check-${options.name}`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  // Its own package.json: the package's "sideEffects": false would drop the probes import.
  writeFileSync(join(work, "package.json"), JSON.stringify({ name: `canvas-browser-check-${options.name}`, private: true, sideEffects: true }));
  writeFileSync(join(work, "probes.js"), PROBES);
  const entry = join(work, `page.${options.extension ?? "ts"}`);
  writeFileSync(entry, options.page);
  const built = await Bun.build({ entrypoints: [entry], outdir: join(work, "dist"), target: "browser" });
  if (!built.success) {
    rmSync(work, { recursive: true, force: true });
    return Promise.reject(new AggregateError(built.logs, "the browser check page did not build"));
  }
  const script = readFileSync(join(work, "dist/page.js"), "utf8");
  const html = `<!doctype html><html><head><style>html, body { margin: 0 } ${options.css ?? ""}</style></head><body>${options.body ?? ""}<script type="module" src="/page.js"></script></body></html>`;
  // node:http, not Bun.serve: the happy-dom preload replaces the global Response.
  const server = createServer((request, response) => {
    const js = request.url === "/page.js";
    response.writeHead(200, { "content-type": js ? "text/javascript" : "text/html" });
    response.end(js ? script : html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const browser = await chromium.launch();
  const close = async () => {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    rmSync(work, { recursive: true, force: true });
  };
  const tab = await browser.newPage({ viewport: options.viewport ?? { width: 1000, height: 700 } });
  const errors: string[] = [];
  tab.on("pageerror", (error) => errors.push(String(error)));
  await tab.goto(`http://127.0.0.1:${port}/`);
  try {
    await tab.waitForFunction(() => (globalThis as { __t?: unknown }).__t !== undefined, undefined, { timeout: 20_000 });
  } catch (error) {
    await close();
    return Promise.reject(new AggregateError([error, ...errors], "the browser check page did not start"));
  }
  if (errors.length > 0) {
    await close();
    return Promise.reject(new AggregateError(errors, "the browser check page failed"));
  }
  return { tab, close };
}
