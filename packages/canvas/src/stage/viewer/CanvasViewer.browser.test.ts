// The browser check of the Effect UI viewer (CanvasViewer) and its two
// mounts: the stage input mount on the stage and MeasureShell on the shell.
// It mounts the viewer in Chromium and drives it with a real mouse.
//
// It proves: an interactive viewer fits its board on open, its controls and
// the wheel move the camera, a drag pans with the grabbing cursor; a static
// viewer fits to its shell and follows a resize, crops to a named view and
// says when the view is missing; clicks and context menus come out as events;
// the card trim draws its header; and unmount leaves nothing behind.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { CANVAS_SRC, openBrowserCheck, type BrowserCheck } from "../__tests__/browser-check";
import type { CanvasViewerEvents, CanvasViewerProps } from "./CanvasViewer.ts";

const page = `
import "./probes.js";
import { mountView } from ${JSON.stringify(join(CANVAS_SRC, "stage/__tests__/canvas-stage-test-utils.ts"))};
import { CanvasViewer } from ${JSON.stringify(join(CANVAS_SRC, "stage/viewer/CanvasViewer.ts"))};

const board = {
  schemaVersion: 1,
  id: "viewer-check",
  title: "Viewer check",
  mode: "diagram",
  objects: [
    { id: "frame", type: "section", text: "Checkout", color: "blue", parentId: null, geometry: { x: 0, y: 0, width: 900, height: 500 } },
    { id: "start", type: "process", text: "Start", parentId: "frame", geometry: { x: 80, y: 120, width: 200, height: 100 } },
    { id: "done", type: "ellipse", text: "Done", parentId: "frame", geometry: { x: 600, y: 120, width: 200, height: 100 } },
    { id: "far", type: "process", text: "Far", parentId: null, geometry: { x: 1500, y: 900, width: 200, height: 100 } },
  ],
  connections: [{ id: "c1", from: { objectId: "start" }, to: { objectId: "done" }, label: "pay" }],
  annotations: [
    { id: "a1", target: { kind: "object", objectId: "done" }, intent: "note", body: "Check this", status: "open", createdBy: "human", replies: [] },
  ],
};

const events = [];
let view;
globalThis.__t = {
  mount: async (props) => { view = await mountView(CanvasViewer, { document: board, ...props }, { onEmit: (event) => events.push(event) }); },
  setProps: (props) => view.setProps({ document: board, ...props }),
  unmount: async () => { await view?.unmount(); view = undefined; },
  events: () => events,
  clear: () => { events.length = 0; },
  transform: () => document.querySelector(".interactive-canvas-world-layer").style.transform,
  cursor: () => document.querySelector("[data-canvas-stage]").style.cursor,
  resize: (width, height) => { view.container.style.width = width + "px"; view.container.style.height = height + "px"; },
  counts: () => ({
    listeners: globalThis.__probes.listeners(),
    timers: globalThis.__probes.timers(),
    frames: globalThis.__probes.frames(),
    resizeObservers: globalThis.__probes.resizeObservers(),
    nodes: document.querySelectorAll("*").length,
  }),
};
`;

type Props = Omit<CanvasViewerProps, "document">;
declare const __t: {
  mount: (props: Props) => Promise<void>;
  setProps: (props: Props) => Promise<void>;
  unmount: () => Promise<void>;
  events: () => CanvasViewerEvents[];
  clear: () => void;
  transform: () => string;
  cursor: () => string;
  resize: (width: number, height: number) => void;
  counts: () => Record<string, number>;
};

let check: BrowserCheck;

beforeAll(async () => {
  check = await openBrowserCheck({
    name: "canvas-viewer",
    page,
    css: "body > div { width: 900px; height: 600px; }",
  });
}, 60_000);

afterAll(async () => {
  await check?.close();
});

afterEach(async () => {
  await check.tab.mouse.up();
  await check.tab.evaluate(() => __t.unmount());
  await check.tab.evaluate(() => __t.clear());
});

const mount = (props: Props) => check.tab.evaluate((next) => __t.mount(next), props);
const transform = () => check.tab.evaluate(() => __t.transform());
const frames = () =>
  check.tab.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(), 20))),
      ),
  );
const zoomLabel = () => check.tab.getByRole("button", { name: /^Zoom level/ }).getAttribute("aria-label");
const scaleOf = (value: string) => Number(/scale\(([^)]+)\)/.exec(value)?.[1]);
const centerOf = async (selector: string) => {
  const box = await check.tab.locator(selector).first().boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test("an interactive viewer fits on open, and its controls, the wheel and a drag move the camera", async () => {
  await mount({ interactive: true, bare: true });
  // 1700x1000 of content with 48px padding in 900x600: the width decides.
  const fitted = await transform();
  expect(Math.abs(scaleOf(fitted) - 900 / 1796)).toBeLessThan(0.001);
  expect(await zoomLabel()).toBe("Zoom level 50%");
  expect(await check.tab.getByRole("group", { name: "Canvas navigation" }).count()).toBe(1);
  // The whole board is on screen.
  const far = await check.tab.locator('[data-canvas-object-id="far"]').boundingBox();
  expect(far!.x + far!.width).toBeLessThan(900);
  expect(far!.y + far!.height).toBeLessThan(600);

  await check.tab.getByRole("button", { name: "Zoom in", exact: true }).click();
  await frames();
  expect(Math.abs(scaleOf(await transform()) - (900 / 1796) * 1.2)).toBeLessThan(0.001);
  expect(await zoomLabel()).toBe("Zoom level 60%");
  await check.tab.getByRole("button", { name: "Zoom out", exact: true }).click();
  await check.tab.getByRole("button", { name: "Zoom out", exact: true }).click();
  await frames();
  expect(await zoomLabel()).toBe("Zoom level 42%");
  await check.tab.getByRole("button", { name: /^Zoom level/ }).click();
  await frames();
  expect(await zoomLabel()).toBe("Zoom level 100%");
  await check.tab.getByRole("button", { name: "Fit canvas", exact: true }).click();
  await frames();
  expect(await transform()).toBe(fitted);

  // A plain wheel pans.
  await check.tab.mouse.move(450, 300);
  await check.tab.mouse.wheel(0, 60);
  await frames();
  const wheeled = await transform();
  expect(wheeled).not.toBe(fitted);
  expect(scaleOf(wheeled)).toBe(scaleOf(fitted));

  // A plain drag pans, with the grabbing cursor while it lasts.
  expect(await check.tab.evaluate(() => __t.cursor())).toBe("grab");
  await check.tab.mouse.down();
  await check.tab.mouse.move(500, 340, { steps: 3 });
  await frames();
  expect(await check.tab.evaluate(() => __t.cursor())).toBe("grabbing");
  await check.tab.mouse.up();
  await frames();
  expect(await check.tab.evaluate(() => __t.cursor())).toBe("grab");
  expect(await transform()).not.toBe(wheeled);

  // With wheelZoom, the plain wheel zooms instead.
  await check.tab.evaluate(() => __t.setProps({ interactive: true, bare: true, wheelZoom: true }));
  const before = scaleOf(await transform());
  await check.tab.mouse.wheel(0, -100);
  await frames();
  expect(scaleOf(await transform())).toBeGreaterThan(before);
}, 60_000);

test("a static viewer fits to its shell, follows a resize, and crops to a named view", async () => {
  await mount({ bare: true });
  await frames();
  expect(await check.tab.getByRole("group", { name: "Canvas navigation" }).count()).toBe(0);
  const fitted = await transform();
  expect(Math.abs(scaleOf(fitted) - 900 / 1796)).toBeLessThan(0.001);
  // No navigation: the wheel and a drag leave the camera alone.
  await check.tab.mouse.move(450, 300);
  await check.tab.mouse.wheel(0, 60);
  await check.tab.mouse.down();
  await check.tab.mouse.move(480, 320, { steps: 2 });
  await check.tab.mouse.up();
  await frames();
  expect(await transform()).toBe(fitted);

  // The shell's size decides the fit, again after every resize.
  await check.tab.evaluate(() => __t.resize(450, 300));
  await frames();
  expect(Math.abs(scaleOf(await transform()) - 450 / 1796)).toBeLessThan(0.001);
  await check.tab.evaluate(() => __t.resize(900, 600));
  await frames();
  expect(await transform()).toBe(fitted);

  // A named view shows the section and what is in it: 900x500 with 32px of view padding.
  await check.tab.evaluate(() => __t.setProps({ bare: true, view: "frame" }));
  await frames();
  expect(Math.abs(scaleOf(await transform()) - 900 / (964 + 96))).toBeLessThan(0.001);
  expect(await check.tab.getByRole("status").count()).toBe(0);

  await check.tab.evaluate(() => __t.setProps({ bare: true, view: "missing" }));
  expect(await check.tab.getByRole("status").textContent()).toBe("View not found: missing");
}, 60_000);

test("clicks and context menus come out as the viewer's events", async () => {
  await mount({ bare: true, selectable: true, objectContextMenu: true });
  await frames();
  expect(await check.tab.locator('[data-canvas-object-id="start"]').getAttribute("data-editable")).toBe("true");
  const start = await centerOf('[data-canvas-object-id="start"]');
  const chip = await centerOf('[data-canvas-section-title-chip="frame"]');

  await check.tab.mouse.click(start.x, start.y);
  await check.tab.mouse.click(chip.x, chip.y);
  await check.tab.mouse.click(start.x, start.y, { button: "right" });
  await frames();
  const events = await check.tab.evaluate(() => __t.events());
  expect(events.map((event) => event._tag)).toEqual(["ObjectSelected", "ObjectSelected", "ObjectContextMenuOpened"]);
  expect(events[0]).toEqual({ _tag: "ObjectSelected", objectId: "start" });
  expect(events[1]).toEqual({ _tag: "ObjectSelected", objectId: "frame" });
  const menu = events[2] as Extract<CanvasViewerEvents, { _tag: "ObjectContextMenuOpened" }>;
  expect(menu.objectId).toBe("start");
  // The mouse sits on whole pixels.
  expect({ x: menu.clientX, y: menu.clientY }).toEqual({ x: Math.floor(start.x), y: Math.floor(start.y) });
  // The document's world bounds, with the 80px padding hosts have always got.
  expect(menu.bounds).toEqual({ x: -80, y: -80, width: 1860, height: 1160 });

  // A host that opens no menu gets no event, and objects lose the select affordance.
  await check.tab.evaluate(() => __t.setProps({ bare: true }));
  await check.tab.evaluate(() => __t.clear());
  expect(await check.tab.locator('[data-canvas-object-id="start"]').getAttribute("data-editable")).toBeNull();
  await check.tab.mouse.click(start.x, start.y, { button: "right" });
  await frames();
  expect(await check.tab.evaluate(() => __t.events())).toEqual([]);
}, 60_000);

test("the card trim draws the board's header, its counts and its annotations", async () => {
  await mount({});
  await frames();
  const section = check.tab.locator('section[data-mdx-block="Canvas"]');
  expect(await section.getAttribute("data-source-id")).toBe("viewer-check");
  expect(await section.getAttribute("data-canvas-viewer-interactive")).toBeNull();
  const text = await section.textContent();
  for (const part of ["Interactive Canvas", "Viewer check", "4 objects", "1 connectors", "1 annotations", "Note on done: Check this"]) {
    expect(text).toContain(part);
  }
  // The shell keeps the document's aspect ratio (16 / 9 with no size) above its minimum height.
  const shell = await check.tab.locator(".interactive-canvas-shell").boundingBox();
  expect(Math.abs(shell!.width / shell!.height - 16 / 9)).toBeLessThan(0.01);
}, 60_000);

test("unmount leaves no listener, timer, frame, observer or node behind, over many cycles", async () => {
  await frames();
  const base = await check.tab.evaluate(() => __t.counts());
  for (let cycle = 0; cycle < 20; cycle++) {
    await mount({ interactive: cycle % 2 === 0, bare: cycle % 3 !== 0 });
    await check.tab.mouse.move(300, 300);
    await check.tab.mouse.down();
    await check.tab.mouse.move(330, 310);
    await check.tab.mouse.wheel(0, 10);
    await check.tab.evaluate(() => __t.unmount());
    await check.tab.mouse.up();
  }
  await frames();
  expect(await check.tab.evaluate(() => __t.counts())).toEqual(base);
}, 60_000);
