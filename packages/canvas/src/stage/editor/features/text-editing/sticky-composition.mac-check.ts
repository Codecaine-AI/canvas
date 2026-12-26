// One command for a Mac, headless, no network. It holds three checks:
//   1. the 7 composition tests that failed on macOS, with the keys of the tests and with the macOS keys
//   2. the browser test file of the pull request
//   3. words dragged with the mouse and edits that the browser makes itself, on main, on the old head and on the new head
//   bun packages/canvas/src/stage/editor/features/text-editing/sticky-composition.mac-check.ts [old sha] [new sha] [main sha]
// `--as-mac` sends the macOS editing commands on another system. `--only=3` runs one check.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const editor = "packages/canvas/src/stage/editor/features/text-editing/MarkdownSlotTextEditor.ts";
const refs = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const versions = { old: refs[0] ?? "e93cf0f6442d6380f72e8759b347bdd805a5268e", new: refs[1] ?? "730db2f3f8481334a460c55a5b48fb8fed2002d7", main: refs[2] ?? "ef0f45cec062cda23266e0ef0c9b253b919a31ae" };
const asMac = process.argv.includes("--as-mac");
const work = join(here, "../../../../../node_modules/.sticky-mac-check");
const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7);
const mac = process.platform === "darwin" || asMac;
const stop = setTimeout(() => { console.log("STOPPED after 280 s: the lines above are complete, the rest did not run"); process.exit(2); }, 280_000);

const git = (...args: string[]) => {
  const run = Bun.spawnSync(["git", "-C", here, ...args]);
  if (run.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr.toString()}`);
  return run.stdout.toString();
};
const page = `
import { BrowserHost } from "@effect/ui/html";
import { Effect, Scope } from "effect";
import { EditorHost } from ${JSON.stringify(join(here, "../../__tests__/editor-mount.ts"))};
const saved = [];
const text = decodeURIComponent(location.hash.slice(1));
await Effect.runPromise(BrowserHost.mountEffect(EditorHost, { editor: { document: {
  schemaVersion: 1, id: "check", mode: "diagram", viewport: { x: 0, y: 0, zoom: 1 }, connections: [],
  objects: [{ id: "note", type: "sticky", text, geometry: { x: 200, y: 160, width: 240, height: 220 }, style: { shape: "note" } }],
} } }, document.getElementById("app"), {
  onEmit: (event) => { if (event._tag === "DocumentChanged") saved.push(event.document.objects[0].text); },
}).pipe(Scope.provide(Scope.makeUnsafe("sequential"))));
globalThis.__saved = saved;
`;
const css = `#app, [data-testid=editor-host] { position: relative; width: 1000px; height: 650px } .absolute, .fixed { position: absolute } .relative { position: relative }
  .inset-0 { inset: 0 } .flex { display: flex } .flex-1 { flex: 1 } .h-full { height: 100% } .w-full { width: 100% } .overflow-hidden { overflow: hidden } .pointer-events-none { pointer-events: none } .bottom-4 { bottom: 16px }`;

rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
writeFileSync(join(work, "page.ts"), page);
const scripts: Record<string, string> = {};
for (const [name, ref] of Object.entries(versions)) {
  const source = git("show", `${ref}:${editor}`);
  const built = await Bun.build({
    entrypoints: [join(work, "page.ts")], outdir: join(work, name), target: "browser",
    plugins: [{ name: "editor", setup: (build) => { build.onLoad({ filter: /MarkdownSlotTextEditor\.ts$/ }, () => ({ contents: source, loader: "ts" })); } }],
  });
  if (!built.success) throw new AggregateError(built.logs, `the ${name} editor did not build`);
  scripts[name] = readFileSync(join(work, name, "page.js"), "utf8");
}

const browser = await chromium.launch();
const version = browser.version();
let platform = "";

/** What is selected in the note, as the user sees it. */
const selection = (tab: Page) => tab.evaluate(() => {
  const box = document.querySelector("[role=textbox]");
  const chosen = getSelection();
  if (!box || !chosen || chosen.rangeCount === 0) return "none";
  const range = chosen.getRangeAt(0);
  const before = document.createRange();
  before.selectNodeContents(box);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return range.collapsed ? `caret at ${start} of ${box.textContent!.length}` : `${start}..${start + range.toString().length} ${JSON.stringify(range.toString())}`;
});

type Row = { test: string; note: string; keys: string[]; expected: string; run: "confirm" | "open" | "three" | "twice" };
const NOTES: Array<[string, string]> = [["abc", "abcにほ"], ["**abc**", "**abc**にほ"], ["# abc", "# abcにほ"], ["one **two** `three`", "one **two** `three`にほ"], ["- one\n- two", "- one\n- twoにほ"]];
const TEST_KEYS = { all: ["Control+End", "Control+a"], end: ["Control+End", "End"] };
const MAC_KEYS = { all: ["Meta+ArrowDown", "Meta+a"], end: ["Meta+ArrowDown", "Meta+ArrowRight"] };
const rows: Row[] = [];
for (const [index, [note, atEnd]] of NOTES.entries()) {
  for (const set of [TEST_KEYS, MAC_KEYS]) {
    for (const run of ["confirm", "open"] as const) rows.push({ test: `${index + 1}. composed text in the note ${JSON.stringify(note)}`, note, keys: set.all, expected: "にほ", run });
    rows.push({ test: `${index + 1}. composed text in the note ${JSON.stringify(note)}`, note, keys: set.end, expected: atEnd, run: "confirm" });
  }
}
for (const set of [TEST_KEYS, MAC_KEYS]) {
  rows.push({ test: "6. compositions that follow each other before the page can draw", note: "abc", keys: set.all.slice(1), expected: "한글이", run: "three" });
  rows.push({ test: "7. typing and a second composition after a confirmed one", note: "**abc**", keys: set.all.slice(1), expected: "にほx", run: "twice" });
}

const check = async (row: Row, name: string): Promise<string> => {
  const tab = await browser.newPage();
  tab.setDefaultTimeout(5_000);
  let error = "";
  tab.on("pageerror", (cause) => (error = ` PAGE ERROR ${String(cause).slice(0, 80)}`));
  if (asMac) {
    // Playwright holds the switch in its own page object.
    const { _connection: link } = tab as unknown as { _connection: { toImpl(page: Page): { keyboard: { _raw: { _isMac: boolean } } } } };
    const inside = link.toImpl(tab);
    inside.keyboard._raw._isMac = true;
  }
  try {
    await tab.route("http://check.test/**", (route) => route.request().url().endsWith("/page.js")
      ? route.fulfill({ contentType: "text/javascript", body: scripts[name]! })
      : route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><meta charset="utf-8"><style>${css}</style><div id="app"></div><button id="outside">Outside</button><script type="module" src="/page.js"></script>` }));
    await tab.goto(`http://check.test/#${encodeURIComponent(row.note)}`);
    await tab.waitForFunction(() => "__saved" in globalThis);
    platform ||= await tab.evaluate(() => navigator.platform);
    await tab.dblclick('[data-canvas-object-id="note"]');
    await tab.click("[role=textbox]");
    const after: string[] = [`click: ${await selection(tab)}`];
    for (const key of row.keys) {
      await tab.keyboard.press(key);
      after.push(`${key}: ${await selection(tab)}`);
    }
    const input = await tab.context().newCDPSession(tab);
    const compose = (text: string) => input.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    const confirm = (text: string) => input.send("Input.insertText", { text });
    let composed = "にほ";
    if (row.run === "three") {
      composed = "한, 글, 이";
      const busy = tab.evaluate(() => {
        const end = performance.now() + 250;
        while (performance.now() < end);
      });
      await Promise.all([busy, ...["한", "글", "이"].flatMap((text) => [compose(text), confirm(text)])]);
    } else if (row.run === "twice") {
      composed = "に, x, ArrowLeft, ほ";
      await compose("に");
      await confirm("に");
      await tab.waitForTimeout(80);
      await tab.keyboard.type("x");
      await tab.waitForTimeout(80);
      await tab.keyboard.press("ArrowLeft");
      await tab.waitForTimeout(40);
      await compose("ほ");
      await confirm("ほ");
      await tab.waitForTimeout(80);
    } else {
      await compose("に");
      await compose("にほ");
      if (row.run === "confirm") await confirm("にほ");
      else composed += " (left open)";
    }
    await tab.click("#outside");
    await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null).catch(() => (error += " EDITOR STILL OPEN"));
    await tab.waitForTimeout(100);
    const saved = await tab.evaluate(() => (globalThis as unknown as { __saved: string[] }).__saved);
    const right = saved.length === 1 && saved[0] === row.expected;
    return `   ${name}  ${right ? "AS THE TEST EXPECTS" : "NOT AS EXPECTED    "}  composed ${composed}  saved ${JSON.stringify(saved)}  expected ${JSON.stringify([row.expected])}${error}\n        ${after.join("  |  ")}`;
  } catch (cause) {
    return `   ${name}  FAILED ${String(cause).split("\n")[0]}${error}`;
  } finally {
    await tab.close();
  }
};

const openNote = async (note: string, name: string) => {
  const tab = await browser.newPage();
  tab.setDefaultTimeout(5_000);
  const errors: string[] = [];
  tab.on("pageerror", (cause) => errors.push(String(cause).slice(0, 80)));
  if (asMac) {
    const { _connection: link } = tab as unknown as { _connection: { toImpl(page: Page): { keyboard: { _raw: { _isMac: boolean } } } } };
    link.toImpl(tab).keyboard._raw._isMac = true;
  }
  await tab.route("http://check.test/**", (route) => route.request().url().endsWith("/page.js")
    ? route.fulfill({ contentType: "text/javascript", body: scripts[name]! })
    : route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><meta charset="utf-8"><style>${css}</style><div id="app"></div><button id="outside">Outside</button><script type="module" src="/page.js"></script>` }));
  await tab.goto(`http://check.test/#${encodeURIComponent(note)}`);
  await tab.waitForFunction(() => "__saved" in globalThis);
  await tab.dblclick('[data-canvas-object-id="note"]');
  await tab.click("[role=textbox]");
  await tab.waitForTimeout(40);
  return { tab, errors };
};

/** One case of check 3. `words` is the right note without its spaces: macOS sets the spaces around a dropped word itself. */
type Case = { name: string; note: string; words: string; act: (tab: Page) => Promise<void> };
const drag = (word: string, to: { word: string; at: "start" | "inside" | "end" }, copy = false) => async (tab: Page) => {
  const points = await tab.evaluate(({ word, to }) => {
    const box = document.querySelector("[role=textbox]")!;
    const find = (what: string, start: number, end: number) => {
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode() as Text | null; text; text = walker.nextNode() as Text | null) {
        const at = text.data.indexOf(what);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(text, at + start);
        range.setEnd(text, at + end);
        return range.getBoundingClientRect();
      }
      throw new Error(`no ${what}`);
    };
    const grip = find(word, 0, word.length);
    const size = to.word.length;
    const target = to.at === "start" ? find(to.word, 0, 1) : to.at === "end" ? find(to.word, size - 1, size) : find(to.word, 1, 2);
    return {
      from: { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 },
      to: { x: to.at === "end" ? target.right - 0.5 : target.left + 0.5, y: target.y + target.height / 2 },
    };
  }, { word, to });
  await tab.mouse.dblclick(points.from.x, points.from.y);
  await tab.waitForTimeout(100);
  const selected = await tab.evaluate(() => getSelection()!.toString().trim());
  if (selected !== word) throw new Error(`the double-click selected ${JSON.stringify(selected)}`);
  await tab.mouse.down();
  await tab.mouse.move(points.from.x + 6, points.from.y, { steps: 3 });
  const key = mac ? "Alt" : "Control";
  if (copy) await tab.keyboard.down(key);
  await tab.mouse.move(points.to.x, points.to.y, { steps: 8 });
  await tab.waitForTimeout(60);
  await tab.mouse.up();
  if (copy) await tab.keyboard.up(key);
  await tab.waitForTimeout(150);
};
/** Editing commands, as macOS names them. Chromium takes them on every system. `busy`: all of them come before the page can draw. */
const commands = (names: string[], busy: boolean, gap = 0) => async (tab: Page) => {
  const input = await tab.context().newCDPSession(tab);
  await input.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "F13", code: "F13", commands: ["moveToEndOfDocument"] });
  await input.send("Input.dispatchKeyEvent", { type: "keyUp", key: "F13", code: "F13" });
  await tab.waitForTimeout(40);
  const work = busy ? tab.evaluate(() => {
    const end = performance.now() + 200;
    while (performance.now() < end);
  }) : Promise.resolve();
  const sent: Promise<unknown>[] = [work];
  for (const name of names) {
    if (name.startsWith("type ")) sent.push(input.send("Input.insertText", { text: name.slice(5) }));
    else {
      sent.push(input.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "F13", code: "F13", commands: [name] }));
      sent.push(input.send("Input.dispatchKeyEvent", { type: "keyUp", key: "F13", code: "F13" }));
    }
    if (gap) await tab.waitForTimeout(gap);
  }
  await Promise.all(sent);
  await tab.waitForTimeout(150);
};
const three = "one two three";
const CASES: Case[] = [
  { name: "drag a word to the start", note: three, words: "threeonetwo", act: drag("three", { word: "one", at: "start" }) },
  { name: "drag a word to the end", note: three, words: "twothreeone", act: drag("one", { word: "three", at: "end" }) },
  { name: "drag a word into another word", note: three, words: "twotonehree", act: drag("one", { word: "three", at: "inside" }) },
  { name: "drag a word onto itself", note: three, words: "onetwothree", act: drag("two", { word: "two", at: "inside" }) },
  { name: "copy-drag a word to the end", note: three, words: "onetwothreeone", act: drag("one", { word: "three", at: "end" }, true) },
  { name: "copy-drag a word into another word", note: three, words: "onetwotonehree", act: drag("one", { word: "three", at: "inside" }, true) },
  { name: "drag a word in a heading", note: "# one two three", words: "#threeonetwo", act: drag("three", { word: "one", at: "start" }) },
  { name: "drag a word past a bold one", note: "one **two** three", words: "**two**threeone", act: drag("one", { word: "three", at: "end" }) },
  { name: "drag a word to another line", note: "one two\nthree four", words: "two\nthreefourone", act: drag("one", { word: "four", at: "end" }) },
  { name: "delete a word twice, slowly", note: three, words: "one", act: commands(["deleteWordBackward", "deleteWordBackward"], false, 120) },
  { name: "delete a word twice before a draw", note: three, words: "one", act: commands(["deleteWordBackward", "deleteWordBackward"], true) },
  { name: "delete a word 4 times, key held down", note: "a1 b2 c3 d4 e5 f6", words: "a1b2", act: commands(Array.from({ length: 4 }, () => "deleteWordBackward"), false, 33) },
  { name: "delete to the line start", note: "one two\nthree four", words: "one two\n".replaceAll(" ", ""), act: commands(["deleteToBeginningOfLine"], false) },
  { name: "type a word, delete it before a draw", note: "one two", words: "onetwo OR onetwox", act: commands(["type  x", "deleteWordBackward"], true) },
  { name: "delete a line of a list", note: "- a1\n- b2", words: "-a1\n OR -a1\n-", act: commands(["deleteToBeginningOfLine"], false) },
  { name: "drag a word out of a list line", note: "- a1 x\n- b2", words: "-x\n-b2a1", act: drag("a1", { word: "b2", at: "end" }) },
  { name: "cut line end and put it back, slowly", note: three, words: "onetwothree", act: commands(["moveWordLeft", "deleteToEndOfParagraph", "yank"], false, 120) },
  { name: "cut line end and put it back before a draw", note: three, words: "onetwothree", act: commands(["moveWordLeft", "deleteToEndOfParagraph", "yank"], true) },
];
const native = async (item: Case, name: string): Promise<{ right: boolean; saved: string }> => {
  let tab: Page | undefined;
  try {
    const opened = await openNote(item.note, name);
    tab = opened.tab;
    await item.act(tab);
    const closed = await tab.evaluate(() => document.querySelector("[role=textbox]") === null);
    if (!closed) await tab.click("#outside");
    await tab.waitForFunction(() => document.querySelector("[role=textbox]") === null);
    await tab.waitForTimeout(80);
    const saved = await tab.evaluate(() => (globalThis as unknown as { __saved: string[] }).__saved);
    const last = saved.at(-1) ?? item.note;
    const words = last.replaceAll(/[ \u00a0]/g, "");
    const right = saved.length <= 1 && !closed && opened.errors.length === 0 && item.words.split(" OR ").includes(words);
    return { right, saved: `${JSON.stringify(last)}${saved.length === 0 ? " (nothing new saved)" : ""}${closed ? " EDITOR BROKE" : ""}` };
  } catch (cause) {
    return { right: false, saved: `FAILED ${String(cause).split("\n")[0]!.slice(0, 90)}` };
  } finally {
    await tab?.close();
  }
};

const lines: string[] = [];
console.log(`system ${process.platform}${asMac ? " with macOS editing commands" : ""}, Chromium ${version}`);
for (const name of ["main", "old", "new"] as const) console.log(`${name} ${git("rev-parse", versions[name]).trim()}`);
const results: string[] = [];

if (!only || only === "1") {
  await Promise.all([0, 1, 2].map(async (lane) => {
    for (const [index, row] of rows.entries()) {
      if (index % 3 !== lane) continue;
      const kind = row.keys.some((key) => key.startsWith("Meta")) ? "macOS keys" : "keys of the test";
      lines[index] = `${row.test}\n   ${kind}: ${row.keys.join(", ")}\n${await check(row, "old")}\n${await check(row, "new")}`;
    }
  }));
  const withMac = lines.filter((line) => line.includes("   macOS keys"));
  const good = withMac.filter((line) => /new {2}AS THE TEST/.test(line)).length;
  console.log(`\n== CHECK 1: the keys\nPASS when: with macOS keys, new is right in ${withMac.length} of ${withMac.length}. "NOT AS EXPECTED" with Control+a is normal on macOS.`);
  if (process.argv.includes("--all")) console.log(lines.join("\n\n"));
  for (const line of withMac.filter((line) => !/new {2}AS THE TEST/.test(line))) console.log(line);
  results.push(`check 1 ${good === withMac.length ? "PASS" : "FAIL"}: new ${good} of ${withMac.length} right`);
}

if (!only || only === "3") {
  console.log(`\n== CHECK 3: drags and edits that the browser makes itself\nPASS when: new is right in ${CASES.length} of ${CASES.length}, or is never worse than main. The words count, not the spaces.`);
  const table: string[] = [];
  let right = 0;
  let worse = 0;
  await Promise.all([0, 1, 2].map(async (lane) => {
    for (const [index, item] of CASES.entries()) {
      if (index % 3 !== lane) continue;
      const [onMain, onOld, onNew] = [await native(item, "main"), await native(item, "old"), await native(item, "new")];
      if (onNew.right) right += 1;
      else if (onMain.right) worse += 1;
      const against = onNew.right === onMain.right ? (onNew.right ? "equal, right" : "equal, wrong") : onNew.right ? "BETTER" : "WORSE";
      table[index] = `${item.name}, note ${JSON.stringify(item.note)}, right words ${JSON.stringify(item.words)}\n   new against main: ${against}\n   main ${onMain.right ? "right" : "WRONG"} ${onMain.saved}\n   old  ${onOld.right ? "right" : "WRONG"} ${onOld.saved}\n   new  ${onNew.right ? "right" : "WRONG"} ${onNew.saved}`;
    }
  }));
  console.log(table.join("\n"));
  results.push(`check 3 ${worse === 0 ? "PASS" : "FAIL"}: new ${right} of ${CASES.length} right, worse than main in ${worse}`);
}
await browser.close();
rmSync(work, { recursive: true, force: true });

if (!only || only === "2") {
  const file = `./${editor.replace("MarkdownSlotTextEditor.ts", "sticky-composition.browser.test.ts")}`;
  console.log("\n== CHECK 2: the browser tests of the pull request\nPASS when: 0 fail.");
  const run = Bun.spawnSync(["bun", "test", file], { cwd: git("rev-parse", "--show-toplevel").trim() });
  const output = (run.stdout.toString() + run.stderr.toString()).split("\n");
  console.log(output.filter((line) => /^\(fail\)| pass$| fail$/.test(line)).join("\n"));
  results.push(`check 2 ${run.exitCode === 0 ? "PASS" : "FAIL"}`);
}
console.log(`\n${results.join("\n")}`);
clearTimeout(stop);
