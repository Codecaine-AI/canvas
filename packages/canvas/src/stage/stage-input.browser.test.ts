// The browser check of the stage input mount (TrackStageInput). It draws a
// board through the stage test harness in Chromium and drives it with a real
// mouse and keyboard.
//
// It proves: a press, a drag and a release on an object arrive as `Pointer`
// results with the DOM hit and the world point, moves are coalesced to one
// per frame and keep coming outside the stage, the release flushes the last
// move; hover and leave; wheel pan, ctrl-wheel zoom around the cursor and
// plain-wheel zoom; plain, space and middle-button drag pans; the fit on
// mount and on a new fit key; double clicks, clicks and context menus with
// their hits; events inside `[data-canvas-chrome]` are ignored; and unmount
// leaves no listener, timer, frame or observer behind.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { CANVAS_SRC, openBrowserCheck, type BrowserCheck } from "./__tests__/browser-check";
import type { StageInputResult } from "./stage-input.ts";

const page = `
import "./probes.js";
import { mountView, StageHarness } from ${JSON.stringify(join(CANVAS_SRC, "stage/__tests__/canvas-stage-test-utils.ts"))};

const board = {
  schemaVersion: 1,
  id: "stage-input-check",
  mode: "diagram",
  objects: [
    { id: "sec", type: "section", text: "Section", geometry: { x: 0, y: 0, width: 400, height: 300 }, color: "blue" },
    { id: "a", type: "process", text: "A", parentId: "sec", geometry: { x: 40, y: 80, width: 160, height: 80 } },
    { id: "b", type: "process", text: "B", geometry: { x: 500, y: 80, width: 160, height: 80 } },
  ],
  connections: [{ id: "wire", from: { objectId: "a" }, to: { objectId: "b" }, label: "wire" }],
};

const results = [];
const hostClicks = [];
const menus = [];
window.addEventListener("click", (event) => hostClicks.push(event.target.getAttribute?.("data-canvas-object-id") ?? "other"));
window.addEventListener("contextmenu", (event) => menus.push(event), true);

// A piece of chrome inside the stage's overlay: its events are its own.
const chrome = (h) => [
  h.div.key("chrome").attr("data-canvas-chrome", "true").attr("id", "chrome")
    .style({ position: "absolute", right: "10px", bottom: "10px", width: "120px", height: "80px", pointerEvents: "auto", background: "#ccc" })
    .children(h.button.attr("type", "button").attr("id", "chrome-button").children("chrome")),
];

const args = (input, extra = {}) => ({
  document: board,
  viewport: { x: 0, y: 0, zoom: 1 },
  input,
  onInput: (result) => results.push(result),
  overlay: chrome,
  ...extra,
});

let view;
globalThis.__t = {
  mount: async (input, extra) => { view = await mountView(StageHarness, { args: args(input, extra) }); },
  rerender: (input, extra) => view.setProps({ args: args(input, extra) }),
  unmount: async () => { await view?.unmount(); view = undefined; },
  results: () => results,
  clear: () => { results.length = 0; hostClicks.length = 0; menus.length = 0; },
  hostClicks: () => hostClicks,
  menusPrevented: () => menus.map((event) => event.defaultPrevented),
  transform: () => document.querySelector(".interactive-canvas-world-layer").style.transform,
  resize: (width, height) => { view.container.style.width = width + "px"; view.container.style.height = height + "px"; },
  counts: () => ({
    listeners: globalThis.__probes.listeners(),
    timers: globalThis.__probes.timers(),
    frames: globalThis.__probes.frames(),
    resizeObservers: globalThis.__probes.resizeObservers(),
    nodes: document.querySelectorAll("*").length,
  }),
  burst: (count, x, y) => {
    for (let i = 0; i < count; i++) {
      window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: x + i, clientY: y, bubbles: true }));
    }
  },
  moveThenRelease: (x, y) => {
    window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: x, clientY: y, bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, clientX: x, clientY: y, bubbles: true }));
  },
};
`;

type Flags = {
  navigation?: boolean;
  panOnPlainDrag?: boolean;
  wheelZoom?: boolean;
  pointer?: boolean;
  clicks?: boolean;
  contextMenu?: boolean;
  fitKey?: string;
};
type PageApi = {
  mount: (input: Flags) => Promise<void>;
  rerender: (input: Flags) => Promise<void>;
  unmount: () => Promise<void>;
  results: () => StageInputResult[];
  clear: () => void;
  hostClicks: () => string[];
  menusPrevented: () => boolean[];
  transform: () => string;
  resize: (width: number, height: number) => void;
  counts: () => Record<string, number>;
  burst: (count: number, x: number, y: number) => void;
  moveThenRelease: (x: number, y: number) => void;
};
declare const __t: PageApi;

let check: BrowserCheck;

beforeAll(async () => {
  check = await openBrowserCheck({
    name: "stage-input",
    page,
    // The harness mounts into a new element at the end of the body: the stage fills it.
    css: "body > div { width: 800px; height: 600px; }",
  });
}, 60_000);

afterAll(async () => {
  await check?.close();
});

afterEach(async () => {
  await check.tab.keyboard.up("Space");
  await check.tab.keyboard.up("Control");
  await check.tab.mouse.up();
  await check.tab.evaluate(() => __t.unmount());
  await check.tab.evaluate(() => __t.clear());
});

const mount = (flags: Flags) => check.tab.evaluate((input) => __t.mount(input), flags);
const rerender = (flags: Flags) => check.tab.evaluate((input) => __t.rerender(input), flags);
const results = () => check.tab.evaluate(() => __t.results());
const clear = () => check.tab.evaluate(() => __t.clear());
/** Two animation frames and the tasks after them: a coalesced commit and its render. */
const frames = () =>
  check.tab.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => resolve(), 20))),
      ),
  );
const centerOf = async (selector: string) => {
  const box = await check.tab.locator(selector).first().boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const tagged = <Tag extends StageInputResult["_tag"]>(all: StageInputResult[], tag: Tag) =>
  all.filter((result): result is Extract<StageInputResult, { _tag: Tag }> => result._tag === tag);
const lastViewport = (all: StageInputResult[]) => {
  const viewport = tagged(all, "ViewportChanged").at(-1)?.viewport;
  if (!viewport) throw new Error("no ViewportChanged result");
  return viewport;
};
const close = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThan(0.01);

test("fits on mount, reports the stage size, and fits again for a new fit key", async () => {
  await mount({ navigation: true });
  const first = await results();
  // 800x600 stage, 660x300 of content with 48px padding: zoom 1, centered.
  expect(first[0]).toEqual({ _tag: "Measured", width: 800, height: 600 });
  expect(first[1]).toEqual({ _tag: "ViewportChanged", viewport: { x: -70, y: -150, zoom: 1 } });
  expect(await check.tab.evaluate(() => __t.transform())).toBe("translate(70px, 150px) scale(1)");

  // A resize reports the size, and does not fit again: the user's pan and zoom stay.
  await check.tab.evaluate(() => __t.resize(600, 400));
  await frames();
  const resized = await results();
  expect(resized.at(-1)).toEqual({ _tag: "Measured", width: 600, height: 400 });
  expect(tagged(resized, "ViewportChanged").length).toBe(1);

  // A new fit key fits to the stage as it is now.
  await rerender({ navigation: true, fitKey: "another-view" });
  await frames();
  const refit = lastViewport(await results());
  close(refit.zoom, 600 / 756);
  await check.tab.evaluate(() => __t.resize(800, 600));
}, 30_000);

test("a press, a drag and a release on an object report the hit and the world point", async () => {
  await mount({ navigation: true, pointer: true });
  const viewport = lastViewport(await results());
  const a = await centerOf('[data-canvas-object-id="a"]');
  await clear();

  await check.tab.mouse.move(a.x, a.y);
  await check.tab.mouse.down();
  await check.tab.mouse.move(a.x + 60, a.y + 30, { steps: 4 });
  // Outside the 800px stage: the window keeps the gesture.
  await check.tab.mouse.move(900, a.y + 30, { steps: 2 });
  await frames();
  await check.tab.mouse.up();
  await frames();

  const pointers = tagged(await results(), "Pointer");
  const down = pointers.find((result) => result.phase === "down");
  expect(down?.hit).toEqual({ kind: "object", objectId: "a", objectType: "process" });
  expect(down?.button).toBe(0);
  expect(down?.pointerId).toBe(1);
  close(down!.screen.x, a.x);
  close(down!.world.x, a.x / viewport.zoom + viewport.x);
  close(down!.world.y, a.y / viewport.zoom + viewport.y);
  // The press sits on object A: (40..200, 80..160) in the world.
  expect(down!.world.x).toBeGreaterThan(40);
  expect(down!.world.x).toBeLessThan(200);

  const moves = pointers.filter((result) => result.phase === "move");
  expect(moves.length).toBeGreaterThan(0);
  expect(moves.at(-1)!.screen.x).toBe(900);
  expect(moves.at(-1)!.hit).toEqual({ kind: "none" });
  // Before the press the pointer hovered. During the gesture it does not.
  expect(pointers[0]!.phase).toBe("hover");
  const afterDown = pointers.slice(pointers.indexOf(down!) + 1).map((result) => result.phase);
  expect(afterDown.includes("hover")).toBe(false);
  expect(afterDown.at(-1)).toBe("up");
  // No pan claimed the press.
  expect(tagged(await results(), "PanStarted").length).toBe(0);
}, 30_000);

test("gesture moves are one per frame, and a release flushes the pending move first", async () => {
  await mount({ navigation: true, pointer: true });
  const a = await centerOf('[data-canvas-object-id="a"]');
  await check.tab.mouse.move(a.x, a.y);
  await check.tab.mouse.down();
  await frames();
  await clear();

  await check.tab.evaluate(() => __t.burst(10, 300, 200));
  await frames();
  const burst = tagged(await results(), "Pointer");
  expect(burst.map((result) => result.phase)).toEqual(["move"]);
  expect(burst[0]!.client).toEqual({ x: 309, y: 200 });
  await clear();

  await check.tab.evaluate(() => __t.moveThenRelease(420, 260));
  await frames();
  const released = tagged(await results(), "Pointer");
  expect(released.map((result) => [result.phase, result.client.x])).toEqual([
    ["move", 420],
    ["up", 420],
  ]);
  // The gesture is over: later window moves are hover moves over the stage only.
  await clear();
  await check.tab.evaluate(() => __t.burst(3, 300, 200));
  await frames();
  expect(tagged(await results(), "Pointer").filter((result) => result.phase === "move")).toEqual([]);
}, 30_000);

test("hover moves and the leave are reported while no gesture runs", async () => {
  await mount({ navigation: true, pointer: true });
  const b = await centerOf('[data-canvas-object-id="b"]');
  await clear();
  await check.tab.mouse.move(b.x, b.y);
  await check.tab.mouse.move(b.x + 5, b.y + 5);
  await check.tab.mouse.move(900, 650);
  await frames();
  const pointers = tagged(await results(), "Pointer");
  expect(pointers.filter((result) => result.phase === "hover").at(-1)?.hit).toEqual({
    kind: "object",
    objectId: "b",
    objectType: "process",
  });
  expect(pointers.at(-1)?.phase).toBe("leave");
}, 30_000);

test("the wheel pans, ctrl-wheel zooms around the cursor, and wheelZoom zooms on a plain wheel", async () => {
  await mount({ navigation: true });
  const before = lastViewport(await results());
  await check.tab.mouse.move(400, 300);
  await clear();

  await check.tab.mouse.wheel(40, 120);
  await frames();
  const panned = lastViewport(await results());
  expect(panned).toEqual({ x: before.x + 40, y: before.y + 120, zoom: 1 });
  expect(await check.tab.evaluate(() => __t.transform())).toBe(
    `translate(${-panned.x}px, ${-panned.y}px) scale(1)`,
  );

  await check.tab.keyboard.down("Control");
  await check.tab.mouse.wheel(0, 50);
  await frames();
  await check.tab.keyboard.up("Control");
  const zoomed = lastViewport(await results());
  close(zoomed.zoom, Math.exp(-0.5));
  // The world point under the cursor (400, 300) did not move.
  close(400 / zoomed.zoom + zoomed.x, 400 / panned.zoom + panned.x);
  close(300 / zoomed.zoom + zoomed.y, 300 / panned.zoom + panned.y);

  await rerender({ navigation: true, wheelZoom: true });
  await clear();
  await check.tab.mouse.wheel(0, -100);
  await frames();
  // A mouse notch is capped to a gentle step.
  close(lastViewport(await results()).zoom, zoomed.zoom * Math.exp(0.3));
  await clear();
  await check.tab.keyboard.down("Shift");
  await check.tab.mouse.wheel(0, 30);
  await frames();
  await check.tab.keyboard.up("Shift");
  // Shift+wheel still pans.
  const shifted = tagged(await results(), "ViewportChanged").at(-1)?.viewport;
  expect(shifted && Math.abs(shifted.zoom - zoomed.zoom * Math.exp(0.3)) < 0.001).toBe(true);
}, 30_000);

test("a plain drag pans when asked, and a space or middle-button drag always does", async () => {
  await mount({ navigation: true, pointer: true, panOnPlainDrag: true });
  const start = lastViewport(await results());
  const a = await centerOf('[data-canvas-object-id="a"]');
  await clear();

  await check.tab.mouse.move(a.x, a.y);
  await check.tab.mouse.down();
  await check.tab.mouse.move(a.x + 50, a.y + 20, { steps: 3 });
  await frames();
  await check.tab.mouse.up();
  await frames();
  const plain = await results();
  expect(tagged(plain, "PanStarted").length).toBe(1);
  expect(tagged(plain, "PanEnded").length).toBe(1);
  expect(lastViewport(plain)).toEqual({ x: start.x - 50, y: start.y - 20, zoom: 1 });
  // The pan claimed the press: no gesture started beside it.
  expect(tagged(plain, "Pointer").filter((result) => result.phase !== "hover" && result.phase !== "leave")).toEqual([]);

  // Without panOnPlainDrag the same drag is a gesture, and space turns it into a pan.
  await rerender({ navigation: true, pointer: true });
  await clear();
  await check.tab.keyboard.down("Space");
  await check.tab.mouse.down();
  await check.tab.mouse.move(a.x + 10, a.y + 20, { steps: 2 });
  await frames();
  await check.tab.mouse.up();
  await check.tab.keyboard.up("Space");
  await frames();
  const space = await results();
  expect(tagged(space, "PanStarted").length).toBe(1);
  expect(lastViewport(space)).toEqual({ x: start.x - 10, y: start.y - 20, zoom: 1 });

  await clear();
  await check.tab.mouse.down({ button: "middle" });
  await check.tab.mouse.move(a.x + 40, a.y + 20, { steps: 2 });
  await frames();
  await check.tab.mouse.up({ button: "middle" });
  await frames();
  const middle = await results();
  expect(tagged(middle, "PanStarted").length).toBe(1);
  expect(tagged(middle, "PanEnded").length).toBe(1);
  expect(lastViewport(middle)).toEqual({ x: start.x - 40, y: start.y - 20, zoom: 1 });
}, 30_000);

test("double clicks report their hit: an object, a connector, a title chip, a section", async () => {
  await mount({ navigation: true, pointer: true });
  const doubleClick = async (selector: string, offset = { x: 0, y: 0 }) => {
    await clear();
    const point = await centerOf(selector);
    await check.tab.mouse.dblclick(point.x + offset.x, point.y + offset.y);
    await frames();
    return tagged(await results(), "DoubleClicked").at(-1);
  };

  const onObject = await doubleClick('[data-canvas-object-id="b"]');
  expect(onObject?.hit).toEqual({ kind: "object", objectId: "b", objectType: "process" });
  expect(onObject?.sectionObjectId).toBeNull();

  const onWire = await doubleClick('[data-canvas-connection-label="wire"]');
  expect(onWire?.hit).toEqual({ kind: "connection", connectionId: "wire" });

  const onChip = await doubleClick('[data-canvas-section-title-chip="sec"]');
  expect(onChip?.hit).toEqual({ kind: "section-title-chip", sectionId: "sec", objectId: "sec" });

  // The section's body, away from its child and its chip.
  const onSection = await doubleClick('[data-canvas-object-id="sec"][data-canvas-object-type="section"]', { x: 120, y: 100 });
  expect(onSection?.hit).toEqual({ kind: "object", objectId: "sec", objectType: "section" });
  expect(onSection?.sectionObjectId).toBe("sec");
}, 30_000);

test("clicks and context menus report objects, and an object's click stops at the stage", async () => {
  await mount({ navigation: false, clicks: true, contextMenu: true });
  const b = await centerOf('[data-canvas-object-id="b"]');
  await clear();

  await check.tab.mouse.click(b.x, b.y);
  await check.tab.mouse.click(700, 500);
  await frames();
  const clicked = tagged(await results(), "Clicked");
  expect(clicked.map((result) => result.hit)).toEqual([{ kind: "object", objectId: "b", objectType: "process" }]);
  // The host heard the click on the empty stage, and not the one on the object.
  expect(await check.tab.evaluate(() => __t.hostClicks())).toEqual(["other"]);

  await clear();
  await check.tab.mouse.click(b.x, b.y, { button: "right" });
  await check.tab.mouse.click(700, 500, { button: "right" });
  await frames();
  const menus = tagged(await results(), "ContextMenu");
  expect(menus.map((result) => [result.hit.kind, result.client])).toEqual([["object", { x: b.x, y: b.y }]]);
  // The browser's menu was cancelled on the object only.
  expect(await check.tab.evaluate(() => __t.menusPrevented())).toEqual([true, false]);

  // Without the flags nothing is reported and the browser keeps its menu.
  await rerender({ navigation: false });
  await clear();
  await check.tab.mouse.click(b.x, b.y);
  await check.tab.mouse.click(b.x, b.y, { button: "right" });
  await frames();
  expect(await results()).toEqual([]);
  expect(await check.tab.evaluate(() => __t.menusPrevented())).toEqual([false]);
}, 30_000);

test("events inside chrome are ignored", async () => {
  await mount({ navigation: true, pointer: true, clicks: true, contextMenu: true, panOnPlainDrag: true });
  const chrome = await centerOf("#chrome");
  const transform = await check.tab.evaluate(() => __t.transform());
  await check.tab.mouse.move(chrome.x, chrome.y);
  await frames();
  await clear();

  await check.tab.mouse.down();
  await check.tab.mouse.move(chrome.x - 5, chrome.y - 5, { steps: 2 });
  await check.tab.mouse.up();
  await check.tab.mouse.wheel(0, 100);
  await check.tab.mouse.dblclick(chrome.x, chrome.y);
  await check.tab.mouse.click(chrome.x, chrome.y, { button: "right" });
  await frames();

  expect(await results()).toEqual([]);
  expect(await check.tab.evaluate(() => __t.transform())).toBe(transform);
  // Chrome keeps its own clicks: they reach the host.
  expect((await check.tab.evaluate(() => __t.hostClicks())).length).toBeGreaterThan(0);
  expect(await check.tab.evaluate(() => __t.menusPrevented())).toEqual([false]);
}, 30_000);

test("unmount leaves no listener, timer, frame or observer behind, over many cycles", async () => {
  await frames();
  const base = await check.tab.evaluate(() => __t.counts());
  await mount({ navigation: true, pointer: true, clicks: true, contextMenu: true });
  const mounted = await check.tab.evaluate(() => __t.counts());
  expect(mounted.listeners).toBeGreaterThan(base.listeners!);
  expect(mounted.resizeObservers).toBe(base.resizeObservers! + 1);
  await check.tab.evaluate(() => __t.unmount());
  await frames();
  expect(await check.tab.evaluate(() => __t.counts())).toEqual(base);

  for (let cycle = 0; cycle < 20; cycle++) {
    await mount({ navigation: cycle % 2 === 0, pointer: true, panOnPlainDrag: cycle % 3 === 0 });
    // Leave a gesture, a pan or a wheel frame in flight at unmount.
    await check.tab.mouse.move(300, 300);
    await check.tab.mouse.down();
    await check.tab.mouse.move(320, 310);
    await check.tab.mouse.wheel(0, 10);
    await check.tab.evaluate(() => __t.unmount());
    await check.tab.mouse.up();
  }
  await frames();
  expect(await check.tab.evaluate(() => __t.counts())).toEqual(base);
}, 60_000);
