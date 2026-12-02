// The browser check of SelectionToolbarLayer's MeasureSelectionToolbar mount.
// It bundles a page with Bun, serves it on a free local port and drives it in
// Chromium.
//
// It proves: the measured pill re-centres the toolbar above the selection, and
// the measure reaches the editor as an event; a layer that opens with the size
// the editor kept stands centred at once and reports nothing, and the
// ResizeObserver alone corrects a kept size that is wrong; an open flyout is
// centred on its trigger button and follows a window resize; real hover shows
// a control's tooltip; a flyout pick reaches the editor as an event; and
// unmounting, over many cycles, leaves no DOM nodes, event listeners or
// ResizeObservers behind.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import type { SelectionToolbarLayerProps } from "./SelectionToolbarLayer";

const here = dirname(fileURLToPath(import.meta.url));
// Under node_modules, so the page's bare imports resolve from the workspace.
const work = join(here, "../../../../../node_modules/.selection-toolbar-browser-check");

// Live event listeners and ResizeObservers, so unmount can prove the mount removed its own.
const probes = `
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
  if (key !== undefined && !(this instanceof AbortSignal)) {
    let set = live.get(this);
    if (set === undefined) live.set(this, (set = new Set()));
    set.add(key);
  }
  return add.call(this, type, listener, options);
};
EventTarget.prototype.removeEventListener = function (type, listener, options) {
  const key = keyOf(type, listener, options);
  if (key !== undefined) live.get(this)?.delete(key);
  return remove.call(this, type, listener, options);
};
let observers = 0;
const NativeResizeObserver = globalThis.ResizeObserver;
globalThis.ResizeObserver = class extends NativeResizeObserver {
  #observing = false;
  observe(target, options) { if (!this.#observing) { this.#observing = true; observers++; } return super.observe(target, options); }
  disconnect() { if (this.#observing) { this.#observing = false; observers--; } return super.disconnect(); }
};
globalThis.__probes = {
  listeners: () => { let n = 0; for (const set of live.values()) n += set.size; return n; },
  observers: () => observers,
};
`;

const props: Omit<SelectionToolbarLayerProps, "canvasStyle"> = {
  signature: "section::section-a",
  controls: [
    { action: "color", label: "Color", hasFlyout: true },
    { action: "rename", label: "Rename", dividerAfter: true },
    { action: "fit-children", label: "Fit to content" },
    { action: "section-border-style", label: "Border style", hasFlyout: true, dividerAfter: true },
    { action: "lock", label: "Lock", hasFlyout: true },
  ],
  variantLabel: "section",
  flyoutKind: "section",
  anchor: { x: 400, y: 300, width: 400, height: 240 },
  stageWidth: 1200,
  stageHeight: 800,
  primaryObject: {
    id: "section-a",
    type: "section",
    text: "Section A",
    geometry: { x: 400, y: 300, width: 400, height: 240 },
  },
  primarySectionFitted: false,
};

const page = `
import "./probes.js";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Scope } from "effect";
import { SelectionToolbarLayer } from ${JSON.stringify(join(here, "SelectionToolbarLayer.ts"))};
import { resolveCanvasStyle } from ${JSON.stringify(join(here, "../../../../theme/canvas-style-context.ts"))};

const events = [];
const baseProps = { ...${JSON.stringify(props)}, canvasStyle: resolveCanvasStyle() };
let props = baseProps;
let mounted;
globalThis.__t = {
  mount: async (toolbarSize) => {
    props = toolbarSize ? { ...baseProps, toolbarSize } : baseProps;
    const node = document.createElement("div");
    document.getElementById("stage").append(node);
    const scope = Scope.makeUnsafe("sequential");
    const root = await Effect.runPromise(
      BrowserHost.mountEffect(SelectionToolbarLayer, props, node, { head: false, onEmit: (event) => events.push(event) }).pipe(
        Scope.provide(scope),
      ),
    );
    mounted = { node, scope, root };
  },
  move: (x) => mounted.root.setProps({ ...props, anchor: { ...props.anchor, x } }),
  unmount: async () => {
    await Effect.runPromise(Scope.close(mounted.scope, Exit.void));
    mounted.node.remove();
    mounted = undefined;
  },
  events: () => events.map((event) => JSON.parse(JSON.stringify(event))),
  layer: () => {
    const layer = document.querySelector("[data-canvas-chrome]");
    const toolbar = layer.querySelector("[data-selection-toolbar]");
    const box = layer.getBoundingClientRect();
    return { left: parseFloat(layer.style.left), top: parseFloat(layer.style.top), width: box.width, height: box.height, toolbarWidth: toolbar.getBoundingClientRect().width };
  },
  flyout: (action) => {
    const layer = document.querySelector("[data-canvas-chrome]");
    const trigger = layer.querySelector('[data-toolbar-action="' + action + '"]').getBoundingClientRect();
    const panel = layer.children[2]?.firstElementChild?.getBoundingClientRect();
    return panel === undefined ? null : { trigger: trigger.x + trigger.width / 2, panel: panel.x + panel.width / 2, panelLeft: panel.x, panelWidth: panel.width };
  },
  counts: () => ({
    nodes: document.querySelectorAll("*").length,
    listeners: globalThis.__probes.listeners(),
    observers: globalThis.__probes.observers(),
  }),
};
`;

let browser: Browser;
let server: Server;
let tab: Page;

beforeAll(async () => {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  // Its own package.json: a package's "sideEffects": false would drop the probes import.
  writeFileSync(
    join(work, "package.json"),
    JSON.stringify({ name: "selection-toolbar-browser-check", private: true, sideEffects: true }),
  );
  writeFileSync(join(work, "probes.js"), probes);
  writeFileSync(join(work, "page.ts"), page);
  const built = await Bun.build({ entrypoints: [join(work, "page.ts")], outdir: join(work, "dist"), target: "browser" });
  if (!built.success) throw new AggregateError(built.logs, "the browser check page did not build");
  const script = readFileSync(join(work, "dist/page.js"), "utf8");
  // The Tailwind utilities the layer's classes stand for (the consumer's PostCSS compiles them).
  const tokens = readFileSync(fileURLToPath(import.meta.resolve("@codecaine-ai/design-system/tokens.css")), "utf8");
  const css = `${tokens} body { margin: 0 } #stage { position: relative; width: 1200px; height: 800px }
    .absolute { position: absolute } .bottom-full { bottom: 100% } .mb-2 { margin-bottom: 8px }
    .h-5 { height: 20px } .w-5 { width: 20px }`;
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
  tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: Array<string> = [];
  tab.on("pageerror", (error) => errors.push(String(error)));
  await tab.goto(`http://127.0.0.1:${port}/`);
  await tab.waitForFunction(() => (globalThis as { __t?: unknown }).__t !== undefined);
  expect(errors).toEqual([]);
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await new Promise((resolve) => server?.close(resolve));
  rmSync(work, { recursive: true, force: true });
});

type Counts = { nodes: number; listeners: number; observers: number };
type Harness = {
  /** Mounts the layer, with `toolbarSize` when given (the size the editor kept). */
  mount: (toolbarSize?: { width: number; height: number }) => Promise<void>;
  move: (x: number) => void;
  unmount: () => Promise<void>;
  events: () => unknown[];
  layer: () => { left: number; top: number; width: number; height: number; toolbarWidth: number };
  flyout: (action: string) => { trigger: number; panel: number; panelLeft: number; panelWidth: number } | null;
  counts: () => Counts;
};
const t = <A>(f: (harness: Harness) => A | Promise<A>): Promise<A> =>
  tab.evaluate(`(${f.toString()})(globalThis.__t)`) as Promise<A>;
const settle = (): Promise<void> => tab.waitForTimeout(80);

test("the measured pill re-centres above the selection, and a flyout centres on its trigger", async () => {
  await t((h) => h.mount());
  await settle();
  const layer = await t((h) => h.layer());
  // The real pill is not the 220px default: the layer centres the measured width on the selection.
  expect(layer.width).not.toBe(220);
  expect(layer.toolbarWidth).toBe(layer.width);
  expect(Math.abs(layer.left + layer.width / 2 - (400 + 400 / 2))).toBeLessThan(1);
  // 40px above the selection (the anchor-dot clearance), less the pill's 48px height.
  expect(layer.height).toBe(48);
  expect(layer.top).toBe(300 - 40 - 48);

  // Real hover shows the control's tooltip.
  await tab.hover('[data-toolbar-action="rename"]');
  await tab.getByRole("tooltip").filter({ hasText: "Rename" }).waitFor();

  await tab.click('[data-toolbar-action="lock"]');
  await tab.getByRole("menuitem", { name: "Lock all" }).waitFor();
  await settle();
  const flyout = await t((h) => h.flyout("lock"));
  expect(flyout).not.toBeNull();
  expect(Math.abs((flyout?.trigger ?? 0) - (flyout?.panel ?? Infinity))).toBeLessThan(1);

  // A narrow window clamps the flyout inside it, remeasured on resize.
  await tab.setViewportSize({ width: Math.floor((flyout?.panelLeft ?? 0) + (flyout?.panelWidth ?? 0) - 40), height: 800 });
  await settle();
  const clamped = await t((h) => h.flyout("lock"));
  const width = tab.viewportSize()?.width ?? 0;
  expect((clamped?.panelLeft ?? 0) + (clamped?.panelWidth ?? 0)).toBeLessThanOrEqual(width - 8 + 0.5);
  await tab.setViewportSize({ width: 1280, height: 800 });
  await settle();

  // Moving the selection moves the layer; the flyout stays open and centred.
  await t((h) => h.move(300));
  await settle();
  const moved = await t((h) => h.flyout("lock"));
  expect(Math.abs((moved?.trigger ?? 0) - (moved?.panel ?? Infinity))).toBeLessThan(1);

  await tab.getByRole("menuitem", { name: "Lock all" }).click();
  await settle();
  // The first measure went to the editor, which keeps it for the layer's next mount.
  expect(await t((h) => h.events())).toEqual([
    { _tag: "Resized", width: layer.width, height: layer.height },
    { _tag: "RequestedLock", mode: "all" },
  ]);
  expect(await tab.getByRole("menuitem").count()).toBe(0);
  await t((h) => h.unmount());
}, 60_000);

/** Mounts the layer with a `toolbarSize`: the size the editor kept. */
const mountWith = (size: { width: number; height: number }): Promise<void> =>
  tab.evaluate(`globalThis.__t.mount(${JSON.stringify(size)})`) as Promise<void>;

test("a layer that opens with the kept size stands centred at once; the observer corrects a wrong one", async () => {
  await t((h) => h.mount());
  await settle();
  const measured = await t((h) => h.layer());
  await t((h) => h.unmount());
  const kept = { width: measured.width, height: measured.height };
  const before = (await t((h) => h.events())).length;

  // The toolbar that returns after a drag: its first render places it by the kept size, and it reports nothing.
  await mountWith(kept);
  const first = await t((h) => h.layer());
  expect({ left: first.left, top: first.top }).toEqual({ left: measured.left, top: measured.top });
  await settle();
  expect(await t((h) => h.layer())).toEqual(measured);
  expect((await t((h) => h.events())).length).toBe(before);
  await t((h) => h.unmount());

  // A kept size from another selection: the mount does not measure, and the ResizeObserver reports the real size.
  await mountWith({ width: 100, height: 48 });
  await settle();
  expect(await t((h) => h.layer())).toEqual(measured);
  expect((await t((h) => h.events())).slice(before)).toEqual([{ _tag: "Resized", ...kept }]);
  await t((h) => h.unmount());
}, 60_000);

test("unmount leaves no nodes, listeners or observers, over many cycles", async () => {
  await settle();
  const base = await t((h) => h.counts());
  for (let i = 0; i < 20; i++) {
    await t((h) => h.mount());
    await tab.click('[data-toolbar-action="color"]');
    await tab.locator("[data-canvas-color-picker]").waitFor();
    await t((h) => h.unmount());
  }
  await settle();
  expect(await t((h) => h.counts())).toEqual(base);
}, 60_000);
