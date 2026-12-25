import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen } from "@testing-library/dom";
import type { InteractiveCanvasObject } from "../../../../../state/schema";
import { resolveCanvasStyle } from "../../../../../theme/canvas-style-context";
import { mountOverlay, settle, unmountOverlays, type OverlayView } from "./overlay-host";
// After the overlay host: objects/sticky/def and objects/object-def import each
// other, and the registry must load first.
import { stickyDef } from "../../../../../objects/sticky/def";

function makeObject(
  partial: Partial<InteractiveCanvasObject> & Pick<InteractiveCanvasObject, "id" | "type">,
): InteractiveCanvasObject {
  return {
    text: "Hello text",
    parentId: null,
    geometry: { x: 100, y: 200, width: 240, height: 220 },
    ...partial,
  } as InteractiveCanvasObject;
}

/** The default style the editor resolves with no workspace input. */
const style = resolveCanvasStyle();

/** The overlay on `target` with its own draft, as `TextEditingOverlay` alone rendered it. */
function renderOverlay(target: InteractiveCanvasObject): Promise<OverlayView> {
  return mountOverlay({ target, style });
}

/**
 * A sticky editor whose host keeps the draft (as the editor's text-editing
 * state does) and records the draft at each commit.
 */
function renderHarness(initialValue: string): Promise<OverlayView> {
  return mountOverlay({
    target: makeObject({ id: "sticky-editor", type: "sticky", text: initialValue, style: { shape: "note" } }),
    style,
    value: initialValue,
  });
}

function pastePlainText(element: HTMLElement, text: string): void {
  fireEvent.paste(element, {
    clipboardData: {
      getData: (type: string) => (type === "text/plain" ? text : ""),
    },
  });
}

function dispatchNativeBeforeInput(
  element: HTMLElement,
  init: Pick<InputEventInit, "inputType" | "data">,
): { defaultAllowed: boolean; event: InputEvent } {
  const event = new InputEvent("beforeinput", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  const defaultAllowed = element.dispatchEvent(event);
  return { defaultAllowed, event };
}

function dispatchKeyDown(
  element: HTMLElement,
  init: KeyboardEventInit & { key: string },
): { defaultAllowed: boolean; event: KeyboardEvent } {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  const defaultAllowed = element.dispatchEvent(event);
  return { defaultAllowed, event };
}

function sourceNumber(element: HTMLElement, attribute: string): number {
  return Number.parseInt(element.getAttribute(attribute) ?? "0", 10);
}

function leafForSourceOffset(editor: HTMLElement, sourceOffset: number): HTMLElement {
  const leaves = Array.from(
    editor.querySelectorAll<HTMLElement>("[data-sticky-markdown-leaf-key]"),
  );
  const leaf = leaves.find((candidate) => {
    const start = sourceNumber(candidate, "data-sticky-markdown-source-start");
    const end = sourceNumber(candidate, "data-sticky-markdown-source-end");
    return start <= sourceOffset && sourceOffset <= end && end > start;
  });
  if (!leaf) throw new Error(`No markdown leaf found for source offset ${sourceOffset}`);
  return leaf;
}

function setCollapsedDomSelection(editor: HTMLElement, node: Node, offset: number): void {
  const selection = editor.ownerDocument.getSelection?.() ?? window.getSelection?.();
  if (!selection) throw new Error("DOM selection is not available");
  const range = editor.ownerDocument.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

async function setSourceCaret(editor: HTMLElement, sourceOffset: number): Promise<void> {
  const leaf = leafForSourceOffset(editor, sourceOffset);
  const text = leaf.firstChild;
  if (!text || text.nodeType !== Node.TEXT_NODE) {
    throw new Error(`Markdown leaf for source offset ${sourceOffset} has no text node`);
  }
  const sourceStart = sourceNumber(leaf, "data-sticky-markdown-source-start");
  setCollapsedDomSelection(editor, text, sourceOffset - sourceStart);
  fireEvent.keyUp(editor);
  await settle();
}

const source = (editor: HTMLElement) => editor.getAttribute("data-sticky-markdown-source");
const textbox = () => screen.getByRole("textbox", { name: "Object text" });

afterEach(async () => {
  await unmountOverlays();
});

describe("MarkdownSlotTextEditor", () => {
  it("uses a contentEditable textbox for sticky notes and keeps textarea for non-markdown objects", async () => {
    const sticky = makeObject({
      id: "sticky",
      type: "sticky",
      text: "# Heading",
      style: { shape: "note" },
    });
    const stickyView = await renderOverlay(sticky);
    const markdownEditor = textbox();
    expect(markdownEditor.tagName).toBe("DIV");
    expect(markdownEditor.getAttribute("contenteditable")).toBe("true");
    expect(markdownEditor.getAttribute("aria-multiline")).toBe("true");
    expect(stickyView.container.querySelector("textarea")).toBeNull();
    await unmountOverlays();

    const process = makeObject({
      id: "process",
      type: "process",
      style: { shape: "rounded-rect" },
    });
    const processView = await renderOverlay(process);
    expect(processView.container.querySelector("textarea")).not.toBeNull();
  });

  it("renders sticky markdown structure with prefix markers always hidden", async () => {
    const sticky = makeObject({
      id: "sticky-structure",
      type: "sticky",
      text: "# **Heading**\n  plain\n- **bold** and `code`",
      style: { shape: "note" },
    });
    const { container } = await renderOverlay(sticky);

    const editor = textbox();
    expect(source(editor)).toBe("# **Heading**\n  plain\n- **bold** and `code`");
    const lines = container.querySelectorAll<HTMLElement>("[data-sticky-markdown-line]");
    expect(lines).toHaveLength(3);
    expect(lines[0]!.getAttribute("data-heading")).toBe("1");
    // The default (schematic) style steps headings 30% of the full scale: H1 at 1.15em.
    expect(lines[0]!.style.fontSize).toBe("1.15em");

    const headingMarker = lines[0]!.querySelector<HTMLElement>('[data-sticky-markdown-marker="heading-prefix"]');
    const indentMarker = lines[1]!.querySelector<HTMLElement>('[data-sticky-markdown-marker="indent-prefix"]');
    const bulletMarker = lines[2]!.querySelector<HTMLElement>('[data-sticky-markdown-marker="bullet-prefix"]');
    const boldMarkers = lines[2]!.querySelectorAll<HTMLElement>('[data-sticky-markdown-marker="bold-marker"]');
    const activeBoldMarkers = lines[0]!.querySelectorAll<HTMLElement>('[data-sticky-markdown-marker="bold-marker"]');
    const inactiveCodeMarkers = lines[2]!.querySelectorAll<HTMLElement>('[data-sticky-markdown-marker="code-marker"]');
    const code = lines[2]!.querySelector("code");

    expect(headingMarker).not.toBeNull();
    expect(headingMarker!.getAttribute("data-sticky-markdown-marker-hidden")).toBe("true");
    expect(indentMarker).not.toBeNull();
    expect(indentMarker!.getAttribute("data-sticky-markdown-marker-hidden")).toBe("true");
    expect(bulletMarker).not.toBeNull();
    expect(bulletMarker!.getAttribute("data-sticky-markdown-marker-hidden")).toBe("true");
    expect(activeBoldMarkers).toHaveLength(2);
    expect(
      Array.from(activeBoldMarkers).map((marker) => marker.getAttribute("data-sticky-markdown-marker-hidden")),
    ).toEqual([null, null]);
    expect(boldMarkers).toHaveLength(2);
    expect(
      Array.from(boldMarkers).map((marker) => marker.getAttribute("data-sticky-markdown-marker-hidden")),
    ).toEqual(["true", "true"]);
    expect(
      Array.from(inactiveCodeMarkers).map((marker) => marker.getAttribute("data-sticky-markdown-marker-hidden")),
    ).toEqual(["true", "true"]);
    expect(code?.textContent).toContain("`code`");

    // An indented heading still renders as a heading, one level deep, with its
    // prefix hidden.
    await unmountOverlays();
    const indented = await renderHarness("  # Title");
    const indentedLine = indented.container.querySelector<HTMLElement>("[data-sticky-markdown-line]");
    const indentedPrefix = indentedLine?.querySelector<HTMLElement>('[data-sticky-markdown-marker="heading-prefix"]');
    expect(indentedLine?.getAttribute("data-heading")).toBe("1");
    expect(indentedLine?.getAttribute("data-line-depth")).toBe("1");
    expect(indentedLine?.style.fontSize).toBe("1.15em");
    expect(indentedPrefix).not.toBeNull();
    expect(indentedPrefix!.getAttribute("data-sticky-markdown-marker-hidden")).toBe("true");
  });

  it("replaces the selected source through the native beforeinput insertText path", async () => {
    await renderHarness("Hello");

    const editor = textbox();
    fireEvent.focus(editor);
    await settle();
    const result = dispatchNativeBeforeInput(editor, { inputType: "insertText", data: "x" });
    await settle();

    expect(result.defaultAllowed).toBe(false);
    expect(result.event.defaultPrevented).toBe(true);
    expect(source(editor)).toBe("x");
  });

  it("handles native beforeinput deleteContentBackward at a mid-text caret", async () => {
    await renderHarness("abc");

    const editor = textbox();
    fireEvent.focus(editor);
    await setSourceCaret(editor, 2);
    const result = dispatchNativeBeforeInput(editor, { inputType: "deleteContentBackward" });
    await settle();

    expect(result.defaultAllowed).toBe(false);
    expect(result.event.defaultPrevented).toBe(true);
    expect(source(editor)).toBe("ac");
  });

  it("handles native beforeinput insertParagraph through markdown source edits", async () => {
    await renderHarness("- item");

    const editor = textbox();
    fireEvent.focus(editor);
    await setSourceCaret(editor, "- item".length);
    const result = dispatchNativeBeforeInput(editor, { inputType: "insertParagraph" });
    await settle();

    expect(result.defaultAllowed).toBe(false);
    expect(result.event.defaultPrevented).toBe(true);
    expect(source(editor)).toBe("- item\n- ");
  });

  it("leaves unhandled native beforeinput types for the DOM reconcile fallback", async () => {
    await renderHarness("hello");

    const editor = textbox();
    const result = dispatchNativeBeforeInput(editor, {
      inputType: "insertReplacementText",
      data: "hey",
    });
    await settle();

    expect(result.defaultAllowed).toBe(true);
    expect(result.event.defaultPrevented).toBe(false);
    expect(source(editor)).toBe("hello");
  });

  it("preserves a mappable DOM selection while reconciling browser mutations", async () => {
    await renderHarness("abc **def**");

    const editor = textbox();
    fireEvent.focus(editor);
    await setSourceCaret(editor, 4);

    const leaf = leafForSourceOffset(editor, 4);
    const text = leaf.firstChild;
    if (!text || text.nodeType !== Node.TEXT_NODE) {
      throw new Error("Markdown leaf has no text node");
    }
    (text as Text).data = "abc x";
    setCollapsedDomSelection(editor, text, 5);
    fireEvent.input(editor);
    await settle();

    expect(source(editor)).toBe("abc x**def**");
    dispatchNativeBeforeInput(editor, { inputType: "insertText", data: "y" });
    await settle();
    expect(source(editor)).toBe("abc xy**def**");
  });

  it("keeps active bullet lines on the decorative bullet attribute contract", async () => {
    const { container } = await renderHarness("- item");

    const editor = textbox();
    fireEvent.focus(editor);
    await settle();
    const bulletLine = container.querySelector<HTMLElement>(".interactive-canvas-sticky-line");

    expect(bulletLine?.matches('[data-bullet="true"][data-line-depth="0"][data-bullet-glyph="1"]')).toBe(true);
    expect(bulletLine?.hasAttribute("data-sticky-markdown-line-active")).toBe(false);
  });

  it("defines static depth and glyph CSS without active-line bullet suppression", () => {
    expect(stickyDef.css).not.toContain(
      '.interactive-canvas-sticky-line[data-bullet="true"][data-sticky-markdown-line-active="true"]',
    );
    expect(stickyDef.css).not.toContain("data-bullet-depth");
    for (const depth of [0, 1, 2, 3, 4, 5]) {
      expect(stickyDef.css).toContain(
        `.interactive-canvas-sticky-line[data-line-depth="${depth}"]`,
      );
      expect(stickyDef.css).toContain(
        `.interactive-canvas-sticky-line[data-bullet="true"][data-line-depth="${depth}"]`,
      );
    }
    expect(stickyDef.css).toContain(
      `.interactive-canvas-sticky-line[data-line-depth="5"] {
          padding-left: 5em;
        }`,
    );
    expect(stickyDef.css).toContain(
      `.interactive-canvas-sticky-line[data-bullet="true"][data-line-depth="5"]::before {
          left: 4em;
        }`,
    );
    expect(stickyDef.css).toContain('[data-bullet-glyph="1"]::before');
    expect(stickyDef.css).toContain('[data-bullet-glyph="2"]::before');
    expect(stickyDef.css).toContain('[data-bullet-glyph="3"]::before');
    expect(stickyDef.css).toContain('content: "•"');
    expect(stickyDef.css).toContain('content: "◦"');
    expect(stickyDef.css).toContain('content: "▪"');
    expect(stickyDef.css).toContain(
      `.interactive-canvas-sticky-line[data-bullet="true"]::before {
          position: absolute;
          width: 0.75em;
          text-align: left;
        }`,
    );
  });

  it.each([
    ["Enter", false],
    ["Shift+Enter", true],
  ])("keeps %s as a bullet-continuing line break and Escape as the raw markdown commit", async (_label, shiftKey) => {
    const view = await renderHarness("# Old");

    const editor = textbox();
    fireEvent.focus(editor);
    await settle();
    pastePlainText(editor, "- item");
    await settle();
    expect(source(editor)).toBe("- item");
    await setSourceCaret(editor, "- item".length);

    const enter = dispatchKeyDown(editor, { key: "Enter", shiftKey });
    await settle();
    expect(enter.defaultAllowed).toBe(false);
    expect(enter.event.defaultPrevented).toBe(true);
    expect(source(editor)).toBe("- item\n- ");
    expect(view.commits()).toEqual([]);
    expect(view.cancels()).toBe(0);
    expect(textbox()).toBeTruthy();

    fireEvent.keyDown(editor, { key: "Escape" });
    await settle();
    expect(view.commits()).toEqual(["- item\n- "]);
    expect(view.cancels()).toBe(0);
  });

  it("handles Tab and Shift+Tab without blurring the markdown editor", async () => {
    await renderHarness("- item");

    let editor = textbox();
    await setSourceCaret(editor, 2);
    const indent = dispatchKeyDown(editor, { key: "Tab" });
    await settle();
    expect(indent.defaultAllowed).toBe(false);
    expect(indent.event.defaultPrevented).toBe(true);
    expect(source(editor)).toBe("  - item");

    await setSourceCaret(editor, 4);
    const outdent = dispatchKeyDown(editor, { key: "Tab", shiftKey: true });
    await settle();
    expect(outdent.defaultAllowed).toBe(false);
    expect(outdent.event.defaultPrevented).toBe(true);
    expect(source(editor)).toBe("- item");

    await unmountOverlays();
    await renderHarness("plain");
    editor = textbox();
    await setSourceCaret(editor, 2);
    const plainIndent = dispatchKeyDown(editor, { key: "Tab" });
    await settle();
    expect(plainIndent.defaultAllowed).toBe(false);
    expect(plainIndent.event.defaultPrevented).toBe(true);
    expect(source(editor)).toBe("  plain");

    await unmountOverlays();
    await renderHarness("plain");
    editor = textbox();
    await setSourceCaret(editor, 2);
    const noopOutdent = dispatchKeyDown(editor, { key: "Tab", shiftKey: true });
    await settle();
    expect(noopOutdent.defaultAllowed).toBe(false);
    expect(noopOutdent.event.defaultPrevented).toBe(true);
    expect(source(editor)).toBe("plain");
  });

  it("converts typed bullet prefixes and restores the caret to visible content", async () => {
    await renderHarness("");

    const editor = textbox();
    const result = dispatchNativeBeforeInput(editor, { inputType: "insertText", data: "- " });
    await settle();
    const line = editor.querySelector<HTMLElement>("[data-sticky-markdown-line]");
    const placeholder = line?.querySelector<HTMLElement>('[data-sticky-markdown-leaf-role="placeholder"]');
    const selection = editor.ownerDocument.getSelection?.() ?? window.getSelection?.();

    expect(result.defaultAllowed).toBe(false);
    expect(source(editor)).toBe("- ");
    expect(line?.matches('[data-bullet="true"]')).toBe(true);
    expect(placeholder).not.toBeNull();
    expect(sourceNumber(placeholder!, "data-sticky-markdown-source-start")).toBe(2);
    expect(selection?.anchorNode).toBe(placeholder!.firstChild);
    expect(selection?.anchorOffset).toBe(0);
  });

  it("renders editor line depth and bullet glyph attributes through the shared contract", async () => {
    const { container } = await renderHarness("- a\n  - b\n    - c\n          - deep\n            - deeper");

    const bullets = Array.from(
      container.querySelectorAll<HTMLElement>('[data-sticky-markdown-line][data-bullet="true"]'),
    );

    expect(bullets.map((line) => line.getAttribute("data-line-depth"))).toEqual(["0", "1", "2", "5", "5"]);
    expect(bullets.map((line) => line.getAttribute("data-bullet-glyph"))).toEqual(["1", "2", "3", "3", "3"]);
  });

  it("blur commits the current sticky markdown source", async () => {
    const view = await renderHarness("Old");

    const editor = textbox();
    fireEvent.focus(editor);
    await settle();
    pastePlainText(editor, "Blurred **rename**");
    await settle();
    fireEvent.blur(editor);
    await settle();

    expect(view.commits()).toEqual(["Blurred **rename**"]);
  });

  it.each(["Enter", "Tab", "Escape"])("leaves %s to the input method during a composition and keeps the composed text", async (key) => {
    const view = await renderHarness("abc");
    const editor = textbox();
    await setSourceCaret(editor, 0);
    fireEvent.compositionStart(editor);
    const text = leafForSourceOffset(editor, 0).firstChild as Text;
    text.data = "Xabc";
    setCollapsedDomSelection(editor, text, 1);
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    await settle();

    dispatchKeyDown(editor, { key, isComposing: true });
    await settle();
    fireEvent.compositionEnd(editor);
    await settle();

    expect(source(editor)).toBe("Xabc");
    expect(view.commits()).toEqual([]);
  });

  it("commits the composed text when the blur comes right after the composition", async () => {
    const view = await renderHarness("abc");
    const editor = textbox();
    await setSourceCaret(editor, 0);
    fireEvent.compositionStart(editor);
    await settle();
    const text = leafForSourceOffset(editor, 0).firstChild as Text;
    text.data = "Xabc";
    setCollapsedDomSelection(editor, text, 1);
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    await settle();

    fireEvent.compositionEnd(editor);
    fireEvent.blur(editor);
    await settle(30);

    expect(view.commits()).toEqual(["Xabc"]);
  });
});
