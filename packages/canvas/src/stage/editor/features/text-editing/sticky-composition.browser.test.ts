// The browser check of an input-method composition in a sticky. It bundles the
// whole canvas editor with Bun, serves it on a free local port and composes in
// Chromium with the browser's own composition commands.
//
// It proves: composed text in a plain, bold, heading, list or empty note is
// saved exactly once and with nothing lost, whether the user confirms it or
// leaves it open, by a press on the canvas, a click outside the board or
// Escape, also when the editor never receives `compositionend`. The screen
// shows the same text, and undo brings the old text back.
// Composed text also replaces any selection, also one across lines, as the same
// typed key does.
// It cannot prove what a system keyboard (macOS, Windows, a phone) sends.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
// Under node_modules, so the page's bare imports resolve from the workspace.
const work = join(here, "../../../../../node_modules/.sticky-composition-browser-check");

const page = `
import { BrowserHost } from "@effect/ui/html";
import { Effect, Scope } from "effect";
import { EditorHost } from ${JSON.stringify(join(here, "../../__tests__/editor-mount.ts"))};

const document_ = {
  schemaVersion: 1,
  id: "sticky-composition",
  mode: "diagram",
  viewport: { x: 0, y: 0, zoom: 1 },
  objects: [{ id: "note", type: "sticky", text: new URLSearchParams(location.search).get("text"), geometry: { x: 200, y: 160, width: 240, height: 220 }, style: { shape: "note" } }],
  connections: [],
};
const saved = [];
if (location.hash === "#no-end") window.addEventListener("compositionend", (event) => event.stopImmediatePropagation(), { capture: true });
await Effect.runPromise(
  BrowserHost.mountEffect(EditorHost, { editor: { document: document_ } }, document.getElementById("app"), {
    onEmit: (event) => {
      if (event._tag === "DocumentChanged") saved.push(event.document.objects[0].text);
    },
  }).pipe(Scope.provide(Scope.makeUnsafe("sequential"))),
);
globalThis.__t = { saved: () => [...saved] };
`;

let browser: Browser;
let server: Server;
let address: string;

beforeAll(async () => {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, "page.ts"), page);
  const built = await Bun.build({ entrypoints: [join(work, "page.ts")], outdir: join(work, "dist"), target: "browser" });
  if (!built.success) throw new AggregateError(built.logs, "the browser check page did not build");
  const script = readFileSync(join(work, "dist/page.js"), "utf8");
  // The few utility classes that place the editor's chrome over the stage.
  const css = `#app, [data-testid=editor-host] { position: relative; width: 1000px; height: 650px }
    /* the editor fills #app, not the window */ .absolute, .fixed { position: absolute } .relative { position: relative } .inset-0 { inset: 0 } .flex { display: flex } .flex-col { flex-direction: column } .flex-1 { flex: 1 } .min-h-0 { min-height: 0 } .min-w-0 { min-width: 0 } .h-full { height: 100% } .w-full { width: 100% }
    .overflow-hidden { overflow: hidden } .pointer-events-none { pointer-events: none } .bottom-4 { bottom: 16px }`;
  const html = `<!doctype html><html><head><style>${css}</style></head><body><div id="app"></div><button id="outside">Outside</button><script type="module" src="/page.js"></script></body></html>`;
  // node:http, not Bun.serve: the happy-dom preload replaces the global Response.
  server = createServer((request, response) => {
    const js = request.url === "/page.js";
    response.writeHead(200, { "content-type": js ? "text/javascript" : "text/html" });
    response.end(js ? script : html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await new Promise((resolve) => server?.close(resolve));
  rmSync(work, { recursive: true, force: true });
});

// The same act has another key on macOS: there Control+A goes to the start of
// the paragraph, and Home and End scroll.
const KEY = process.platform === "darwin"
  ? { all: "Meta+a", lineEnd: "Meta+ArrowRight", start: "Meta+ArrowUp", end: "Meta+ArrowDown", undo: "Meta+z", copyDrag: "Alt" }
  : { all: "Control+a", lineEnd: "End", start: "Control+Home", end: "Control+End", undo: "Control+z", copyDrag: "Control" };

type Probe = { __t: { saved(): Array<string> } };
const saved = (tab: Page) => tab.evaluate(() => (globalThis as unknown as Probe).__t.saved());

const NOTES = [
  // The note, then its text after "にほ" at the end, and after "にほ" over all of it.
  ["abc", "abcにほ", "にほ"],
  ["**abc**", "**abc**にほ", "にほ"],
  ["# abc", "# abcにほ", "にほ"],
  ["one **two** `three`", "one **two** `three`にほ", "にほ"],
  ["- one\n- two", "- one\n- twoにほ", "にほ"],
  ["", "にほ", "にほ"],
] as const;

test.each(NOTES)("composed text in the note %j is saved once, whatever way the user leaves", async (text, atEnd, overAll) => {
  const ways = (["end", "all"] as const).flatMap((caret) =>
    (["confirmed", "open"] as const).flatMap((state) =>
      (["the canvas", "outside", "Escape"] as const).flatMap((exit) =>
        [true, false].map((ends) => ({ caret, state, exit, ends })))));
  const check = async ({ caret, state, exit, ends }: (typeof ways)[number]) => {
    const way = JSON.stringify({ caret, state, exit, ends });
    const expected = caret === "end" ? atEnd : overAll;
    const tab = await browser.newPage();
    tab.setDefaultTimeout(5_000);
    const errors: Array<string> = [];
    tab.on("pageerror", (error) => errors.push(String(error)));
    try {
      await tab.goto(`${address}?text=${encodeURIComponent(text)}${ends ? "" : "#no-end"}`);
      await tab.waitForFunction(() => "__t" in globalThis);
      await tab.dblclick('[data-canvas-object-id="note"]');
      await tab.click("[role=textbox]");
      await tab.keyboard.press(KEY.end);
      if (caret === "all") await tab.keyboard.press(KEY.all);
      const input = await tab.context().newCDPSession(tab);
      await input.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
      await input.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 });
      if (state === "confirmed") {
        await input.send("Input.insertText", { text: "にほ" });
        if (ends) {
          await tab.waitForFunction(
            (source) => document.querySelector("[role=textbox]")?.getAttribute("data-sticky-markdown-source") === source,
            expected,
          );
          // The view and the screen agree: the browser left nothing behind.
          expect((await tab.textContent("[role=textbox]"))?.replaceAll("\u00a0", ""), way).toBe(expected.replaceAll("\n", ""));
        }
      }
      expect(await saved(tab), way).toEqual([]);

      if (exit === "Escape") {
        await tab.keyboard.press("Escape");
        // An open composition owns the key, so the note stays open with its text.
        if (state === "open") await tab.click("#outside");
      } else if (exit === "outside") await tab.click("#outside");
      else await tab.locator('[data-canvas-stage="true"]').click({ position: { x: 700, y: 520 } });
      await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null);
      // Time for a second save to show.
      await tab.waitForTimeout(80);
      expect(await saved(tab), way).toEqual([expected]);
      await tab.keyboard.press(KEY.undo);
      await tab.waitForFunction(() => (globalThis as unknown as Probe).__t.saved().length > 1);
      expect(await saved(tab), way).toEqual([expected, text]);
      expect(errors, way).toEqual([]);
    } finally {
      await tab.close();
    }
  };
  // Four pages at a time.
  await Promise.all([0, 1, 2, 3].map(async (lane) => {
    for (const way of ways.filter((_, index) => index % 4 === lane)) await check(way);
  }));
}, 60_000);

test("typing and a second composition after a confirmed one land where the caret is", async () => {
  const tab = await browser.newPage();
  tab.setDefaultTimeout(5_000);
  try {
    await tab.goto(`${address}?text=${encodeURIComponent("**abc**")}`);
    await tab.waitForFunction(() => "__t" in globalThis);
    await tab.dblclick('[data-canvas-object-id="note"]');
    await tab.click("[role=textbox]");
    await tab.keyboard.press(KEY.all);
    const input = await tab.context().newCDPSession(tab);
    const compose = async (text: string, source: string) => {
      await input.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
      await input.send("Input.insertText", { text });
      await tab.waitForFunction((wanted) => document.querySelector("[role=textbox]")?.getAttribute("data-sticky-markdown-source") === wanted, source);
    };
    await compose("に", "に");
    await tab.keyboard.type("x");
    await tab.waitForFunction(() => document.querySelector("[role=textbox]")?.textContent === "にx");
    await tab.keyboard.press("ArrowLeft");
    await compose("ほ", "にほx");
    await tab.click("#outside");
    await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null);
    expect(await saved(tab)).toEqual(["にほx"]);
  } finally {
    await tab.close();
  }
}, 30_000);

test.each([["end", "abc한글이"], ["all", "한글이"]] as const)("compositions that follow each other before the page can draw all land in order (%s)", async (caret, expected) => {
  const tab = await browser.newPage();
  tab.setDefaultTimeout(5_000);
  try {
    await tab.goto(`${address}?text=abc`);
    await tab.waitForFunction(() => "__t" in globalThis);
    await tab.dblclick('[data-canvas-object-id="note"]');
    await tab.click("[role=textbox]");
    await tab.keyboard.press(KEY[caret]);
    const input = await tab.context().newCDPSession(tab);
    // The page is busy while the keys arrive.
    const busy = tab.evaluate(() => {
      const end = performance.now() + 250;
      while (performance.now() < end);
    });
    const keys: Array<Promise<unknown>> = [];
    for (const text of ["한", "글", "이"]) {
      keys.push(input.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 }));
      keys.push(input.send("Input.insertText", { text }));
    }
    await Promise.all([busy, ...keys]);
    await tab.click("#outside");
    await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null);
    expect(await saved(tab)).toEqual([expected]);
  } finally {
    await tab.close();
  }
}, 30_000);

test("Korean typed at speed keeps every syllable when the page draws in the middle of one", async () => {
  // One entry for each key. A syllable is confirmed by the key that starts the next one.
  const keys = [["ㅎ"], ["하"], ["한"], ["한!", "ㄱ"], ["그"], ["글"], ["글!", "ㅇ"], ["이"], ["이!"]];
  const type = async (stall: number, at: number, before: "" | "Enter") => {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(5_000);
    try {
      await tab.goto(`${address}?text=abc`);
      await tab.waitForFunction(() => "__t" in globalThis);
      await tab.dblclick('[data-canvas-object-id="note"]');
      await tab.click("[role=textbox]");
      await tab.keyboard.press(KEY.lineEnd);
      const input = await tab.context().newCDPSession(tab);
      const sent: Array<Promise<unknown>> = [];
      for (const [index, key] of keys.entries()) {
        if (index === at) {
          sent.push(tab.evaluate((ms) => {
            setTimeout(() => {
              const end = performance.now() + ms;
              while (performance.now() < end);
            }, 0);
          }, stall));
          if (before) sent.push(tab.keyboard.press(before));
        }
        for (const text of key) {
          sent.push(text.endsWith("!")
            ? input.send("Input.insertText", { text: text.slice(0, -1) })
            : input.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 }));
        }
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      await Promise.all(sent);
      await tab.waitForTimeout(100);
      await tab.click("#outside");
      await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null);
      expect(await saved(tab), JSON.stringify({ stall, at, before })).toEqual([before ? "abc\n한글이" : "abc한글이"]);
    } finally {
      await tab.close();
    }
  };
  const runs = [150, 200, 300].flatMap((stall) => [3, 5].map((at) => () => type(stall, at, "")));
  runs.push(() => type(150, 0, "Enter"), () => type(250, 0, "Enter"));
  await Promise.all([0, 1].map(async (lane) => {
    for (const run of runs.filter((_, index) => index % 2 === lane)) await run();
  }));
}, 60_000);

test("a composition right after a key replaced formatted text does not break the note", async () => {
  const tab = await browser.newPage();
  tab.setDefaultTimeout(5_000);
  try {
    await tab.goto(`${address}?text=${encodeURIComponent("# head")}`);
    await tab.waitForFunction(() => "__t" in globalThis);
    await tab.dblclick('[data-canvas-object-id="note"]');
    await tab.click("[role=textbox]");
    await tab.keyboard.press(KEY.lineEnd);
    for (let i = 0; i < 3; i += 1) await tab.keyboard.press("ArrowLeft");
    for (let i = 0; i < 3; i += 1) await tab.keyboard.press("Shift+ArrowLeft");
    const input = await tab.context().newCDPSession(tab);
    // The page draws the typed key only while the composition is open.
    const sent: Array<Promise<unknown>> = [tab.evaluate(() => {
      const end = performance.now() + 150;
      while (performance.now() < end);
    })];
    sent.push(tab.keyboard.type("x"), input.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 }));
    await Promise.all(sent);
    await tab.waitForTimeout(80);
    await input.send("Input.imeSetComposition", { text: "日本", selectionStart: 2, selectionEnd: 2 });
    await input.send("Input.insertText", { text: "日本" });
    await tab.click("#outside");
    await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null);
    expect(await saved(tab)).toEqual(["x日本ead"]);
  } finally {
    await tab.close();
  }
}, 30_000);

// What macOS makes of its own editing keys: Chromium takes the command on every system.
const MAC_KEYS = [
  ["Control+A", { key: "a", code: "KeyA", modifiers: 2 }, "moveToBeginningOfParagraph", "yabc日本"],
  ["Control+E", { key: "e", code: "KeyE", modifiers: 2 }, "moveToEndOfParagraph", "abc日本y"],
  ["Control+K", { key: "k", code: "KeyK", modifiers: 2 }, "deleteToEndOfParagraph", "abc日本y"],
  ["Command+A", { key: "a", code: "KeyA", modifiers: 4 }, "selectAll", "y"],
  ["Command+Left", { key: "ArrowLeft", code: "ArrowLeft", modifiers: 4 }, "moveToLeftEndOfLine", "yabc日本"],
  ["Option+Right", { key: "ArrowRight", code: "ArrowRight", modifiers: 1 }, "moveWordRight", "abc日本y"],
] as const;

test.each(MAC_KEYS)("the macOS key %s during or after a composition saves the text once", async (_name, key, command, expected) => {
  // Over a whole note, a key before the draw has no effect: the page does not show the text yet.
  const cases = [
    { text: "abc", all: false, when: "open", expected },
    { text: "abc", all: false, when: "drawn", expected },
    { text: "# head\nbody", all: true, when: "before the draw", expected: "日本y" },
  ] as const;
  for (const { text, all, when, expected: saves } of cases) {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(5_000);
    try {
      await tab.goto(`${address}?text=${encodeURIComponent(text)}`);
      await tab.waitForFunction(() => "__t" in globalThis);
      await tab.dblclick('[data-canvas-object-id="note"]');
      await tab.click("[role=textbox]");
      await tab.keyboard.press(KEY.end);
      if (all) await tab.keyboard.press(KEY.all);
      await tab.waitForTimeout(40);
      const input = await tab.context().newCDPSession(tab);
      const press = async () => {
        await input.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key, commands: [command] });
        await input.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
      };
      await input.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
      await input.send("Input.imeSetComposition", { text: "日本", selectionStart: 2, selectionEnd: 2 });
      if (when === "before the draw") {
        const busy = tab.evaluate(() => {
          const end = performance.now() + 120;
          while (performance.now() < end);
        });
        await Promise.all([busy, input.send("Input.insertText", { text: "日本" }), press()]);
      } else {
        if (when === "drawn") await input.send("Input.insertText", { text: "日本" });
        await tab.waitForTimeout(60);
        await press();
      }
      await tab.waitForTimeout(60);
      await tab.keyboard.type("y");
      await tab.waitForTimeout(40);
      await tab.click("#outside");
      await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null);
      await tab.waitForTimeout(80);
      expect(await saved(tab), when).toEqual([saves]);
    } finally {
      await tab.close();
    }
  }
}, 30_000);

test.each([
  ["two", "one ****"],
  ["the closing marker", "one **two"],
] as const)("two quick word deletions starting after %s keep both edits and undo together", async (after, first) => {
  const text = "one **two**";
  const tab = await browser.newPage();
  tab.setDefaultTimeout(5_000);
  try {
    await tab.goto(`${address}?text=${encodeURIComponent(text)}`);
    await tab.waitForFunction(() => "__t" in globalThis);
    await tab.dblclick('[data-canvas-object-id="note"]');
    await tab.click("[role=textbox]");
    await tab.keyboard.press(KEY.end);
    const edits = await tab.evaluateHandle((after) => {
      const editor = document.querySelector("[role=textbox]")!;
      if (after === "two") {
        const word = Array.from(editor.querySelectorAll("[data-sticky-markdown-leaf-key]")).find((leaf) => leaf.textContent === "two")!;
        document.getSelection()!.collapse(word.firstChild, 3);
      }
      // Read at the end of each input, before a draw can mask restored text.
      const edits: Array<string | null> = [];
      document.addEventListener("input", () => edits.push(editor.textContent));
      return edits;
    }, after);
    const deleteWord = process.platform === "darwin" ? "Alt+Backspace" : "Control+Backspace";
    await tab.keyboard.press(deleteWord);
    await tab.keyboard.press(deleteWord);
    expect(await edits.jsonValue()).toEqual([first, "one **"]);
    await tab.click("#outside");
    await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null);
    expect(await saved(tab)).toEqual(["one **"]);
    await tab.keyboard.press(KEY.undo);
    await tab.waitForFunction(() => (globalThis as unknown as Probe).__t.saved().length > 1);
    expect(await saved(tab)).toEqual(["one **", text]);
  } finally {
    await tab.close();
  }
}, 30_000);

// macOS sets the spaces around a dropped word itself, so the words count.
test.each([
  ["three", "start", "move", "threeonetwo"],
  ["one", "end", "move", "twothreeone"],
  ["one", "inside", "move", "twotonehree"],
  ["two", "itself", "move", "onetwothree"],
  ["one", "end", "copy", "onetwothreeone"],
  ["one", "inside", "copy", "onetwotonehree"],
] as const)("a word dragged with the mouse keeps its text (%s to %s, %s)", async (word, to, kind, expected) => {
  const tab = await browser.newPage();
  tab.setDefaultTimeout(5_000);
  try {
    await tab.goto(`${address}?text=${encodeURIComponent("one two three")}`);
    await tab.waitForFunction(() => "__t" in globalThis);
    await tab.dblclick('[data-canvas-object-id="note"]');
    await tab.click("[role=textbox]");
    await tab.keyboard.press(KEY.start);
    const points = await tab.evaluate((word) => {
      // Dropping a word onto itself would also pass if the drag never started.
      document.addEventListener("dragstart", () => document.body.setAttribute("data-drag-started", "true"), { once: true });
      const text = document.querySelector("[role=textbox] [data-sticky-markdown-leaf-key]")!.firstChild as Text;
      const box = (start: number, end: number) => {
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, end);
        return range.getBoundingClientRect();
      };
      const at = text.data.indexOf(word);
      const [grip, first, last] = [box(at, at + word.length), box(0, 1), box(text.data.length - 1, text.data.length)];
      return {
        from: { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 },
        start: { x: first.left + 0.5, y: first.y + first.height / 2 },
        end: { x: last.right - 0.5, y: last.y + last.height / 2 },
        // After the t of three.
        inside: { x: box(text.data.length - 4, text.data.length).x + 0.5, y: last.y + last.height / 2 },
        itself: { x: grip.x + 1, y: grip.y + grip.height / 2 },
      };
    }, word);
    await tab.mouse.dblclick(points.from.x, points.from.y);
    await tab.waitForTimeout(100);
    await tab.mouse.down();
    // On macOS, moving immediately starts a new selection instead of dragging the selected text.
    if (process.platform === "darwin") await tab.waitForTimeout(300);
    await tab.mouse.move(points.from.x + 6, points.from.y, { steps: 3 });
    if (kind === "copy") await tab.keyboard.down(KEY.copyDrag);
    await tab.mouse.move(points[to].x, points[to].y, { steps: 8 });
    await tab.waitForTimeout(60);
    await tab.mouse.up();
    if (kind === "copy") await tab.keyboard.up(KEY.copyDrag);
    expect(await tab.getAttribute("body", "data-drag-started")).toBe("true");
    await tab.waitForTimeout(150);
    await tab.click("#outside");
    await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null);
    await tab.waitForTimeout(80);
    const saves = await saved(tab);
    // A note that is as before is not saved.
    expect(saves.length).toBeLessThanOrEqual(1);
    expect((saves[0] ?? "one two three").replaceAll(/[ \u00a0]/g, "")).toBe(expected);
  } finally {
    await tab.close();
  }
}, 30_000);

test("composed text replaces a selection inside and across formatting and lines as a typed key does", async () => {
  const cases = ["one **two** three", "one\ntwo\nthree", "- a1\n- b2\n\nend"].flatMap((text) =>
    ([[0, 3], [1, 3], [2, 1], [2, 9], [5, 1], [5, 6]] as const).map(([start, length]) => ({ text, start, length })));
  const leave = async (text: string, start: number, length: number, way: "typed" | "confirmed" | "open") => {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(5_000);
    try {
      await tab.goto(`${address}?text=${encodeURIComponent(text)}`);
      await tab.waitForFunction(() => "__t" in globalThis);
      await tab.dblclick('[data-canvas-object-id="note"]');
      await tab.click("[role=textbox]");
      await tab.keyboard.press(KEY.start);
      for (let i = 0; i < start; i += 1) await tab.keyboard.press("ArrowRight");
      for (let i = 0; i < length; i += 1) await tab.keyboard.press("Shift+ArrowRight");
      if (way === "typed") await tab.keyboard.type("Z");
      else {
        const input = await tab.context().newCDPSession(tab);
        await input.send("Input.imeSetComposition", { text: "Z", selectionStart: 1, selectionEnd: 1 });
        if (way === "confirmed") await input.send("Input.insertText", { text: "Z" });
      }
      await tab.click("#outside");
      await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null);
      return await saved(tab);
    } finally {
      await tab.close();
    }
  };
  await Promise.all([0, 1, 2, 3].map(async (lane) => {
    for (const { text, start, length } of cases.filter((_, index) => index % 4 === lane)) {
      const typed = await leave(text, start, length, "typed");
      expect(typed).toHaveLength(1);
      for (const way of ["confirmed", "open"] as const) {
        expect(await leave(text, start, length, way), JSON.stringify({ text, start, length, way })).toEqual(typed);
      }
    }
  }));
}, 60_000);
