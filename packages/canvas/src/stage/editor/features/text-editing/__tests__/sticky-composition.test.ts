/**
 * An input-method composition in a sticky, in the whole mounted editor: the
 * composed text reaches the board once, whatever way the user leaves the text
 * and also when the browser sends no `compositionend`.
 */
import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen } from "@testing-library/dom";
import type { InteractiveCanvasDocument } from "../../../../../state/schema";
import { changedDocuments, mountEditor, settle, unmountEditors } from "../../../__tests__/editor-mount";

afterEach(unmountEditors);

const board = (text = "abc"): InteractiveCanvasDocument => ({
  schemaVersion: 1,
  id: "sticky-composition",
  mode: "diagram",
  objects: [{ id: "note", type: "sticky", text, geometry: { x: 80, y: 80, width: 240, height: 220 }, style: { shape: "note" } }],
  connections: [],
});

const openTextbox = () => screen.queryByRole("textbox", { name: "Object text" });

async function openNote(text = "abc") {
  const view = await mountEditor({ document: board(text), documentRevision: "1" });
  const note = view.container.querySelector('[data-canvas-object-id="note"]')!;
  fireEvent.doubleClick(note, { button: 0, clientX: 200, clientY: 190 });
  await settle();
  const editor = openTextbox()!;
  fireEvent.focus(editor);
  await settle();
  /** What the input method does to the text on screen. */
  const compose = (text: string) => {
    (editor.querySelector("[data-sticky-markdown-leaf-key]")!.firstChild as Text).data = text;
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
  };
  const texts = () => changedDocuments(view.events).map((document) => document.objects[0]?.text);
  const pressCanvas = () => {
    const stage = view.container.querySelector('[data-canvas-stage="true"]')!;
    fireEvent.pointerDown(stage, { button: 0, pointerId: 1, clientX: 900, clientY: 700 });
    // The browser moves the focus on the mouse press that follows.
    fireEvent.blur(editor);
    fireEvent.pointerUp(window, { button: 0, pointerId: 1, clientX: 900, clientY: 700 });
  };
  return { ...view, editor, compose, texts, pressCanvas };
}

describe("a composition in a sticky", () => {
  it("is saved once when it ends and the focus leaves", async () => {
    const { editor, compose, texts } = await openNote();
    fireEvent.compositionStart(editor);
    await settle();
    compose("Xabc");
    fireEvent.compositionEnd(editor);
    await settle();
    expect(texts()).toEqual([]);
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual(["Xabc"]);
    expect(openTextbox()).toBeNull();
  });

  it.each([
    ["ends before the blur", ["compositionend", "blur"]],
    ["ends after the blur", ["blur", "compositionend"]],
  ])("is saved once when it %s and nothing settles in between", async (_name, order) => {
    const { editor, compose, texts } = await openNote();
    fireEvent.compositionStart(editor);
    compose("Xabc");
    for (const type of order) editor.dispatchEvent(new Event(type));
    await settle(30);
    expect(texts()).toEqual(["Xabc"]);
    expect(openTextbox()).toBeNull();
  });

  it.each(["blur", "Escape", "a press on the canvas"])("is saved once by %s when no compositionend comes", async (exit) => {
    const { editor, compose, texts, pressCanvas } = await openNote();
    fireEvent.compositionStart(editor);
    await settle();
    compose("Xabc");
    await settle();
    if (exit === "blur") fireEvent.blur(editor);
    else if (exit === "Escape") fireEvent.keyDown(editor, { key: "Escape" });
    else pressCanvas();
    await settle(30);
    expect(texts()).toEqual(["Xabc"]);
    expect(openTextbox()).toBeNull();
    // The keyboard is back with the board.
    fireEvent.keyDown(window, { key: "s" });
    await settle();
    expect(document.querySelector("[data-shapes-panel]")).not.toBeNull();
  });

  it("keeps the text typed before it when it is cancelled", async () => {
    const { editor, compose, texts } = await openNote();
    fireEvent.paste(editor, { clipboardData: { getData: () => "typed" } });
    await settle();
    fireEvent.compositionStart(editor);
    compose("typedX");
    compose("typed");
    fireEvent.compositionEnd(editor);
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual(["typed"]);
  });

  it("changes nothing when it is cancelled in an untouched note and no compositionend comes", async () => {
    const { editor, compose, texts } = await openNote();
    fireEvent.compositionStart(editor);
    compose("Xabc");
    compose("abc");
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual([]);
    expect(openTextbox()).toBeNull();
  });

  it("is saved after the board loaded again under it and no compositionend comes", async () => {
    const { editor, compose, texts, setProps } = await openNote();
    fireEvent.compositionStart(editor);
    await settle();
    compose("Xabc");
    await setProps({ document: board("agent"), documentRevision: "2" });
    await settle();
    expect(openTextbox()).toBe(editor);
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual(["Xabc"]);
  });

  // Chromium replaces a selected bold word with a bare `<strong>`: the spans the view rendered are gone.
  it.each(["**abc**", "# abc", "- abc"])("keeps the text that replaced the whole note %j, outside the spans of the view", async (text) => {
    const { editor, texts } = await openNote(text);
    fireEvent.compositionStart(editor);
    const line = editor.querySelector("[data-sticky-markdown-line]")!;
    const bare = document.createElement("strong");
    bare.textContent = "Xyz";
    line.replaceChildren(bare);
    fireEvent.compositionEnd(editor);
    await settle();
    expect(editor.textContent).toBe("Xyz");
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual(["Xyz"]);
  });

  it("leaves a formatted note as it was when it is cancelled after the browser removed its spans", async () => {
    const { editor, texts } = await openNote("**abc** d");
    const before = editor.innerHTML;
    fireEvent.compositionStart(editor);
    const line = editor.querySelector("[data-sticky-markdown-line]")!;
    line.replaceChildren(document.createTextNode("X"));
    // The input method gives the old text back, not the old spans.
    line.replaceChildren(document.createTextNode("**abc** d"));
    fireEvent.compositionEnd(editor);
    await settle();
    expect(editor.innerHTML).toBe(before);
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual([]);
  });

  it("is saved once when the browser sends one more input after compositionend, as Firefox does", async () => {
    const { editor, compose, texts } = await openNote();
    fireEvent.compositionStart(editor);
    compose("Xabc");
    fireEvent.compositionEnd(editor);
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertCompositionText" }));
    await settle();
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual(["Xabc"]);
  });

  it.each(["Enter", "Tab", "Escape"])("takes no edit from the input method's own %s, before or after compositionend", async (key) => {
    const { editor, compose, texts } = await openNote();
    fireEvent.compositionStart(editor);
    compose("Xabc");
    fireEvent.keyDown(editor, { key, isComposing: true });
    fireEvent.compositionEnd(editor);
    // Safari sends the key that confirmed the text after the end, with the key code 229.
    fireEvent.keyDown(editor, { key, keyCode: 229 });
    await settle();
    expect(texts()).toEqual([]);
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual(["Xabc"]);
  });

  it("is saved when it started right after a typed key, before that key was drawn", async () => {
    const { editor, texts } = await openNote("");
    editor.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: "a" }));
    fireEvent.compositionStart(editor);
    await settle();
    (editor.querySelector("[data-sticky-markdown-leaf-key]")!.firstChild as Text).data = "aX";
    fireEvent.compositionEnd(editor);
    await settle();
    expect(editor.textContent).toBe("aX");
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual(["aX"]);
  });

  it("takes the place of the selected text, and leaves that text when it is cancelled", async () => {
    // happy-dom's own composition events carry no text.
    const report = (editor: HTMLElement, type: string, data: string) =>
      editor.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { data }));
    for (const [data, expected] of [["Xyz", ["Xyz"]], ["", []]] as const) {
      const { editor, texts } = await openNote("**abc**");
      fireEvent.compositionStart(editor);
      report(editor, "compositionupdate", "Xy");
      report(editor, "compositionupdate", data);
      // The browser wrote something else on screen.
      (editor.querySelector("[data-sticky-markdown-leaf-key]")!.firstChild as Text).data = "XyzXyz";
      report(editor, "compositionend", data);
      await settle();
      fireEvent.blur(editor);
      await settle(30);
      expect(texts()).toEqual([...expected]);
      await unmountEditors();
    }
  });

  // Safari sends no update for the text that the user picks: only the end names it.
  it.each(["abc", "one\ntwo"])("saves the text that the end names over the whole note %j, not the letters typed for it", async (text) => {
    const { editor, texts } = await openNote(text);
    const report = (type: string, data: string) => editor.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { data }));
    fireEvent.compositionStart(editor);
    report("compositionupdate", "ni hao");
    report("compositionend", "你好");
    await settle();
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual(["你好"]);
  });

  // Chromium drops an open composition that a draw wiped off the screen, and
  // reports no end. Its text then comes as a typed key or a new composition.
  it.each(["a typed key", "a new composition", "nothing more"])("a draw that wipes it off the screen loses no text when %s follows", async (next) => {
    const { editor, texts } = await openNote("abc");
    const report = (type: string, data: string) => editor.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { data }));
    const caretAtEnd = () => {
      const text = editor.querySelector("[data-sticky-markdown-leaf-key]")!.firstChild as Text;
      document.getSelection()!.collapse(text, text.data.length);
      return text;
    };
    caretAtEnd();
    fireEvent.keyUp(editor, { key: "End" });
    await settle();
    editor.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: "한" }));
    fireEvent.compositionStart(editor);
    report("compositionupdate", "ㄱ");
    // The draw of 한 comes now, and the letter on screen is gone.
    await settle();
    expect(editor.textContent).toBe("abc한");
    if (next === "a typed key") {
      editor.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: "글" }));
      await settle();
    } else if (next === "a new composition") {
      fireEvent.compositionStart(editor);
      report("compositionupdate", "글");
      caretAtEnd().data += "글";
      report("compositionend", "글");
      await settle();
    }
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual([next === "nothing more" ? "abc한" : "abc한글"]);
  });

  it("a cancel that only the end reports leaves a selection across two lines", async () => {
    const { editor, texts } = await openNote("one\ntwo");
    const report = (type: string, data: string) => editor.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { data }));
    fireEvent.compositionStart(editor);
    report("compositionupdate", "ni");
    report("compositionend", "");
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual([]);
  });

  it("stays on screen for the next one when the draw would not change it", async () => {
    const { editor, compose, texts } = await openNote("abc");
    fireEvent.compositionStart(editor);
    compose("abcX");
    fireEvent.compositionEnd(editor);
    // Before the draw: the next composition writes on the text it sees.
    expect(editor.textContent).toBe("abcX");
    fireEvent.compositionStart(editor);
    compose("abcXY");
    fireEvent.compositionEnd(editor);
    await settle();
    expect(editor.textContent).toBe("abcXY");
    fireEvent.blur(editor);
    await settle(30);
    expect(texts()).toEqual(["abcXY"]);
  });
});

it("an end that comes after the blur leaves the focus where the user went", async () => {
  const { editor, texts } = await openNote("**abc**");
  const other = document.createElement("input");
  document.body.append(other);
  const report = (type: string, data: string) => editor.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { data }));
  fireEvent.compositionStart(editor);
  report("compositionupdate", "に");
  other.focus();
  fireEvent.blur(editor);
  const before = document.getSelection()!.anchorNode;
  report("compositionend", "に");
  expect(document.getSelection()!.anchorNode).toBe(before);
  await settle(30);
  expect(document.activeElement).toBe(other);
  expect(texts()).toEqual(["に"]);
});

it("text from outside an open composition comes after it", async () => {
  const { editor, texts } = await openNote("abc");
  const report = (type: string, data: string) => editor.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { data }));
  fireEvent.compositionStart(editor);
  report("compositionupdate", "日本");
  editor.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: "y" }));
  await settle();
  fireEvent.blur(editor);
  await settle(30);
  expect(texts()).toEqual(["日本y"]);
});

/** An edit that the browser makes itself: it asks, writes on screen, and reports. Returns false when it was not allowed. */
function nativeEdit(editor: HTMLElement, inputType: string, text: string): boolean {
  const init = { bubbles: true, cancelable: true, inputType };
  if (!editor.dispatchEvent(new InputEvent("beforeinput", init))) return false;
  (editor.querySelector("[data-sticky-markdown-leaf-key]")!.firstChild as Text).data = text;
  editor.dispatchEvent(new InputEvent("input", init));
  return true;
}

it.each([
  ["two word deletes", ["deleteWordBackward", "one two "], ["deleteWordBackward", "one "], ["one "]],
  ["a word moved", ["deleteByDrag", "one two "], ["insertFromDrop", "threeone two "], ["threeone two "]],
  ["a word put back", ["deleteByDrag", "one two "], ["insertFromDrop", "one two three"], []],
] as const)("%s before a draw both count", async (_name, first, second, expected) => {
  const { editor, texts } = await openNote("one two three");
  expect(nativeEdit(editor, first[0], first[1])).toBe(true);
  expect(nativeEdit(editor, second[0], second[1])).toBe(true);
  await settle();
  fireEvent.blur(editor);
  await settle(30);
  expect(texts()).toEqual([...expected]);
});

it("an edit of the browser waits while the screen does not show the last key yet", async () => {
  const { editor, texts } = await openNote("one");
  editor.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: "x" }));
  expect(nativeEdit(editor, "deleteWordBackward", "")).toBe(false);
  await settle();
  fireEvent.blur(editor);
  await settle(30);
  expect(texts()).toEqual(["x"]);
});

// WebKit can report the confirmed text before either blur or compositionend.
it.each([
  [true, "before blur"],
  [false, "before blur"],
  [true, "after blur"],
  [false, "after blur"],
  [true, "missing"],
  [false, "missing"],
] as const)("insertFromComposition saves the choice once with isComposing=%p and compositionend %s", async (isComposing, end) => {
  for (const [note, expected] of [["abc", "你好"], ["", "你好"]] as const) {
    const { editor, texts } = await openNote(note);
    const report = (type: string, data: string) => editor.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { data }));
    const leaf = () => editor.querySelector("[data-sticky-markdown-leaf-key]")!.firstChild as Text;
    fireEvent.compositionStart(editor);
    report("compositionupdate", "ni hao");
    leaf().data = "ni hao";
    for (const [inputType, text] of [["deleteCompositionText", ""], ["insertFromComposition", "你好"]] as const) {
      expect(editor.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType, data: text, isComposing }))).toBe(true);
      leaf().data = text;
      editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data: text, isComposing }));
    }
    if (end === "before blur") {
      report("compositionend", "你好");
      await settle();
    }
    fireEvent.blur(editor);
    if (end === "after blur") report("compositionend", "你好");
    await settle();
    expect(texts()).toEqual([expected]);
    expect(openTextbox()).toBeNull();
    await unmountEditors();
  }
});

it("reads the confirmed text from the note when insertFromComposition carries no data", async () => {
  const { editor, texts } = await openNote();
  fireEvent.compositionStart(editor);
  editor.dispatchEvent(Object.assign(new Event("compositionupdate"), { data: "ni hao" }));
  (editor.querySelector("[data-sticky-markdown-leaf-key]")!.firstChild as Text).data = "你好";
  // happy-dom converts null InputEvent data to an empty string.
  editor.dispatchEvent(Object.assign(new Event("input"), { inputType: "insertFromComposition", data: null }));
  fireEvent.blur(editor);
  await settle();
  expect(texts()).toEqual(["你好"]);
});

it("saves ordinary typing once when blur comes before the next draw", async () => {
  const { editor, texts } = await openNote();
  for (const data of ["x", "y"]) {
    editor.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data }));
  }
  fireEvent.blur(editor);
  await settle();
  expect(texts()).toEqual(["xy"]);
});

it("a key typed after the same letter replaced a selection goes behind it", async () => {
  const { editor, texts } = await openNote("a");
  for (const data of ["a", "b"]) {
    editor.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data }));
    await settle();
  }
  fireEvent.blur(editor);
  await settle(30);
  expect(texts()).toEqual(["ab"]);
});
