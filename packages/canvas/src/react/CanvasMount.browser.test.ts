// The browser check of the React mount entry (CanvasMount) and the React
// `InteractiveCanvasViewer` wrapper, in a React 19 host under StrictMode. It
// bundles a page with Bun, serves it on a free local port and drives it in
// Chromium.
//
// It proves: the viewer's root is where the host put it, right after the
// anchor, with no wrapper element, the root attributes the React viewer set
// and the host's CSS applied; new props update the same nodes in place; the
// viewer's events reach the host's callbacks; unmount leaves no DOM nodes,
// event listeners, timers, frames, observers or text-measure listeners
// behind, over many cycles; and every fiber of the Effect UI tree ends when
// its Scope closes.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { CANVAS_SRC, openBrowserCheck, type BrowserCheck } from "../stage/__tests__/browser-check";
import "./CanvasMount.tsx";

const page = `
import "./probes.js";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { BrowserHost } from "@effect/ui/html";
import { Effect, Exit, Metric, Scope } from "effect";
import { InteractiveCanvasViewer } from ${JSON.stringify(join(CANVAS_SRC, "react/InteractiveCanvasViewer.tsx"))};
import { CanvasViewer } from ${JSON.stringify(join(CANVAS_SRC, "stage/viewer/CanvasViewer.ts"))};

const board = {
  schemaVersion: 1,
  id: "mount-check",
  title: "Mount check",
  mode: "diagram",
  objects: [
    { id: "frame", type: "section", text: "Checkout", color: "blue", parentId: null, geometry: { x: 0, y: 0, width: 900, height: 500 } },
    { id: "start", type: "process", text: "Start", parentId: "frame", geometry: { x: 80, y: 120, width: 200, height: 100 } },
    { id: "done", type: "ellipse", text: "Done", parentId: "frame", geometry: { x: 600, y: 120, width: 200, height: 100 } },
  ],
  connections: [{ id: "c1", from: { objectId: "start" }, to: { objectId: "done" }, label: "pay" }],
};
const other = { ...board, id: "mount-check-2", objects: [...board.objects, { id: "extra", type: "process", text: "Extra", parentId: null, geometry: { x: 80, y: 600, width: 200, height: 100 } }] };

const calls = [];
let show = () => {};

function Host() {
  const [shown, setShown] = useState(null);
  show = setShown;
  if (shown === null) return null;
  // The host's own element, with siblings around the viewer, as docs-workbench's preview has.
  return (
    <div id="embed" className="embed">
      <span data-host="before">before</span>
      {shown.viewers.map((viewer) => (
        <InteractiveCanvasViewer
          key={viewer.key}
          document={viewer.second ? other : board}
          bare
          interactive={viewer.interactive}
          className="host-viewer"
          selectedObjectIds={viewer.selected}
          onObjectSelect={viewer.silent ? undefined : (id) => calls.push(["select", id])}
          onObjectContextMenu={viewer.silent ? undefined : (event, object, bounds) => {
            event.preventDefault();
            calls.push(["menu", object.id, object.text, bounds.width]);
          }}
        />
      ))}
      <span data-host="after">after</span>
    </div>
  );
}

const root = createRoot(document.getElementById("stage"));
flushSync(() => root.render(<StrictMode><Host /></StrictMode>));

const textMeasure = () => globalThis[Symbol.for("@codecaine-ai/text-measure/registry@1")]?.listeners.size ?? 0;
let started = 0, ended = 0;
const fiberMetrics = { recordFiberStart: () => void started++, recordFiberEnd: () => void ended++ };

globalThis.__t = {
  show: (viewers) => flushSync(() => show(viewers === null ? null : { viewers })),
  calls: () => calls,
  shape: () => [...document.getElementById("embed").childNodes].map((node) =>
    node.nodeType === 1 ? node.tagName.toLowerCase() + (node.className ? "." + node.className : "") : "#" + node.nodeName),
  root: (index = 0) => {
    const section = document.querySelectorAll("#embed > section.host-viewer")[index];
    if (!section) return null;
    const style = getComputedStyle(section);
    return {
      attributes: Object.fromEntries([...section.attributes].filter((attribute) => attribute.name !== "style").map((attribute) => [attribute.name, attribute.value])),
      style: Object.fromEntries(["position", "width", "height", "overflow"].map((name) => [name, section.style.getPropertyValue(name)])),
      styleProperties: section.style.length,
      afterAnchor: section.previousElementSibling?.matches("template[data-canvas-mount]") === true,
      hostRule: style.outlineStyle,
      box: [Math.round(section.getBoundingClientRect().width), Math.round(section.getBoundingClientRect().height)],
      objects: section.querySelectorAll("[data-canvas-object-id][data-canvas-object-type]").length,
      selected: [...section.querySelectorAll('[data-selected="true"]')].map((node) => node.getAttribute("data-canvas-object-id")),
      controls: section.querySelectorAll("[data-canvas-viewer-controls]").length,
      markers: section.querySelector("marker")?.id ?? "",
    };
  },
  mark: () => {
    document.querySelector("#embed > section.host-viewer").__mark = "same";
    document.querySelector('#embed [data-canvas-object-id="start"][data-canvas-object-type]').__mark = "same";
  },
  marks: () => [
    document.querySelector("#embed > section.host-viewer").__mark,
    document.querySelector('#embed [data-canvas-object-id="start"][data-canvas-object-type]').__mark,
  ],
  counts: () => ({
    nodes: document.querySelectorAll("*").length,
    listeners: globalThis.__probes.listeners(),
    timers: globalThis.__probes.timers(),
    frames: globalThis.__probes.frames(),
    resizeObservers: globalThis.__probes.resizeObservers(),
    textMeasure: textMeasure(),
  }),
  // The Effect UI tree on its own, with a fiber probe: every fiber it starts must end with its Scope.
  directCycle: async () => {
    const node = document.createElement("div");
    node.style.cssText = "width: 600px; height: 400px";
    document.body.append(node);
    const scope = Scope.makeUnsafe("sequential");
    await Effect.runPromise(
      BrowserHost.mountEffect(CanvasViewer, { document: board, bare: true, interactive: true }, node, { head: false, key: "direct" }).pipe(
        Scope.provide(scope),
        Effect.provideService(Metric.FiberRuntimeMetrics, fiberMetrics),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 80));
    const drawn = node.querySelectorAll("[data-canvas-object-id][data-canvas-object-type]").length;
    const whileMounted = started - ended;
    await Effect.runPromise(Scope.close(scope, Exit.void));
    await new Promise((resolve) => setTimeout(resolve, 80));
    const after = { drawn, whileMounted, started, live: started - ended, nodes: node.childNodes.length };
    node.remove();
    return after;
  },
};
`;

type Viewer = { key: string; interactive?: boolean; selected?: string[]; second?: boolean; silent?: boolean };
type RootShape = {
  attributes: Record<string, string>;
  style: Record<string, string>;
  styleProperties: number;
  afterAnchor: boolean;
  hostRule: string;
  box: [number, number];
  objects: number;
  selected: string[];
  controls: number;
  markers: string;
};
declare const __t: {
  show: (viewers: Viewer[] | null) => void;
  calls: () => unknown[][];
  shape: () => string[];
  root: (index?: number) => RootShape | null;
  mark: () => void;
  marks: () => unknown[];
  counts: () => Record<string, number>;
  directCycle: () => Promise<{ drawn: number; whileMounted: number; started: number; live: number; nodes: number }>;
};

let check: BrowserCheck;

beforeAll(async () => {
  check = await openBrowserCheck({
    name: "canvas-mount",
    extension: "tsx",
    page,
    body: '<div id="stage"></div>',
    // The host's own rules: they size the viewer and select its root as a child.
    css: ".embed { width: 800px; height: 500px; position: relative } .embed > section.host-viewer { outline: 1px dashed red }",
  });
}, 60_000);

afterAll(async () => {
  await check?.close();
});

const show = (viewers: Viewer[] | null) => check.tab.evaluate((next) => __t.show(next), viewers);
const rootShape = (index = 0) => check.tab.evaluate((at) => __t.root(at), index);
const counts = () => check.tab.evaluate(() => __t.counts());
const settle = () =>
  check.tab.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(), 30))),
      ),
  );

test("the viewer's root is the host's own child, with no wrapper and the React viewer's attributes", async () => {
  await show([{ key: "a" }]);
  await check.tab.locator("#embed > section.host-viewer [data-canvas-object-id]").first().waitFor();
  await settle();
  // The host's children: its own, the empty anchor, and the viewer's root right after it.
  expect(await check.tab.evaluate(() => __t.shape())).toEqual([
    "span",
    "template",
    "section.host-viewer",
    "span",
  ]);
  const root = (await rootShape())!;
  expect(root.afterAnchor).toBe(true);
  // What the React viewer rendered on its bare root.
  expect(root.attributes).toEqual({
    class: "host-viewer",
    "data-mdx-block": "Canvas",
    "data-docs-block-type": "canvas",
    "data-source-id": "mount-check",
  });
  expect(root.style).toEqual({ position: "relative", width: "100%", height: "100%", overflow: "hidden" });
  // Those four and no other (overflow counts as its two axes).
  expect(root.styleProperties).toBe(5);
  // The host's child rule matches it, and it fills the host's box.
  expect(root.hostRule).toBe("dashed");
  expect(root.box).toEqual([800, 500]);
  expect(root.objects).toBe(3);
  await show(null);
  await settle();
}, 60_000);

test("new props update the same nodes in place, and events reach the host's callbacks", async () => {
  await show([{ key: "a" }]);
  await check.tab.locator("#embed > section.host-viewer [data-canvas-object-id]").first().waitFor();
  await settle();
  await check.tab.evaluate(() => __t.mark());

  // A new selection: the same root and the same object nodes.
  await show([{ key: "a", selected: ["start"] }]);
  await settle();
  expect((await rootShape())!.selected).toEqual(["start"]);
  expect(await check.tab.evaluate(() => __t.marks())).toEqual(["same", "same"]);

  // Interactive on: the navigation controls appear, in the same root.
  await show([{ key: "a", selected: ["start"], interactive: true }]);
  await settle();
  const interactive = (await rootShape())!;
  expect(interactive.controls).toBe(1);
  expect(interactive.attributes["data-canvas-viewer-interactive"]).toBe("true");
  expect(await check.tab.evaluate(() => __t.marks())).toEqual(["same", "same"]);

  // Another document: still the same root.
  await show([{ key: "a", second: true }]);
  await settle();
  const second = (await rootShape())!;
  expect(second.objects).toBe(4);
  expect(second.attributes["data-source-id"]).toBe("mount-check-2");
  expect((await check.tab.evaluate(() => __t.marks()))[0]).toBe("same");

  // The host's callbacks: a click selects, a right click opens the host's menu with the object.
  await show([{ key: "a" }]);
  await settle();
  const box = (await check.tab.locator('#embed [data-canvas-object-id="start"][data-canvas-object-type]').boundingBox())!;
  await check.tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await check.tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await settle();
  expect(await check.tab.evaluate(() => __t.calls())).toEqual([
    ["select", "start"],
    ["menu", "start", "Start", 1060],
  ]);
  await show(null);
  await settle();
}, 60_000);

test("two viewers in one host keep their own roots and marker ids", async () => {
  await show([{ key: "a" }, { key: "b", interactive: true }]);
  await check.tab.waitForFunction(() => document.querySelectorAll("#embed > section.host-viewer marker").length === 4);
  await settle();
  expect(await check.tab.evaluate(() => __t.shape())).toEqual([
    "span",
    "template",
    "section.host-viewer",
    "template",
    "section.host-viewer",
    "span",
  ]);
  const first = (await rootShape(0))!;
  const second = (await rootShape(1))!;
  expect(first.afterAnchor && second.afterAnchor).toBe(true);
  expect(first.markers.length).toBeGreaterThan(0);
  expect(first.markers).not.toBe(second.markers);
  expect([first.controls, second.controls]).toEqual([0, 1]);
  await show(null);
  await settle();
}, 60_000);

test("unmount leaves nothing behind, over many cycles", async () => {
  await settle();
  const base = await counts();

  await show([{ key: "a", interactive: true }]);
  await check.tab.locator("#embed > section.host-viewer [data-canvas-object-id]").first().waitFor();
  await settle();
  const mounted = await counts();
  expect(mounted.listeners).toBeGreaterThan(base.listeners!);
  expect(mounted.textMeasure).toBe(base.textMeasure! + 1);
  await show(null);
  await settle();
  expect(await counts()).toEqual(base);

  for (let cycle = 0; cycle < 30; cycle++) {
    await show([{ key: "a", interactive: cycle % 2 === 0 }, { key: "b", second: true }]);
    await check.tab.locator("#embed > section.host-viewer [data-canvas-object-id]").first().waitFor();
    if (cycle % 3 === 0) await show([{ key: "a", selected: ["start"] }]);
    await show(null);
  }
  await settle();
  expect(await counts()).toEqual(base);
}, 120_000);

test("the Effect UI viewer's fibers end when its Scope closes", async () => {
  const result = await check.tab.evaluate(() => __t.directCycle());
  expect(result.drawn).toBe(3);
  expect(result.whileMounted).toBeGreaterThan(0);
  expect(result.live).toBe(0);
  expect(result.nodes).toBe(0);
}, 30_000);
