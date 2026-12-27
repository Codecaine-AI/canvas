/**
 * Live markdown editor for sticky slots (D14 + D18). The editor is fully
 * controlled by the raw markdown source: the browser never owns the DOM
 * shape of the contentEditable. The `TrackMarkdownEditing` mount translates
 * `beforeinput` (and Enter, Tab, paste, composition) into a source edit, the
 * view renders a fresh decorated tree, and the mount restores the selection
 * through the pure source-offset leaf map. That is why hidden markers can be
 * zero-width on inactive lines without losing caret correctness.
 *
 * API (component `MarkdownSlotTextEditor`):
 * - props: `target` (the edited object; its def's text slot places the
 *   editor), `value` (the raw markdown draft, owned by the editor's
 *   text-editing state), `style` (the resolved canvas style).
 * - events (React prop -> event):
 *   | `setValue(value)` | `Changed { value }` |
 *   | `commit()`        | `RequestedCommit {}` (blur, and Escape) |
 *   | `cancel()`        | none: the markdown editor has no revert path; undo after commit is the revert |
 * - The React `slot` prop is derived from `target` (objectDefFor(target).textSlot).
 *
 * The editor is not focused when it opens (React rendered `autoFocus` on a
 * div, which React never focuses); a focus selects the whole source.
 */
import { Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { objectDefFor } from "../../../../objects/object-def";
import { resolveTextSlot, textPlacementName, type ResolvedTextSlot } from "../../../../objects/text-slots";
import {
  STICKY_CODE_CHIP_BACKGROUND,
  STICKY_CODE_CHIP_RADIUS,
  stickyMarkdownLineAttrs,
} from "../../../../objects/sticky/markdown";
import {
  activeStickyMarkdownLineIndexes,
  applyStickyMarkdownEdit,
  applyStickyMarkdownIndent,
  normalizeStickyMarkdownCaret,
  parseStickyMarkdown,
  sourceOffsetToStickyMarkdownDomPosition,
  stickyHeadingEm,
  STICKY_MARKDOWN_MONO_FONT,
  STICKY_MARKDOWN_MONO_FONT_WEIGHT,
  type StickyMarkdownDocument,
  type StickyMarkdownEdit,
  type StickyMarkdownInlineToken,
  type StickyMarkdownLeaf,
  type StickyMarkdownLine,
  type StickyMarkdownSelection,
} from "../../../../objects/sticky/markdown-editing";
import { STICKY_CODE_FONT_EM } from "../../../../objects/sticky/sticky-text";
import { CanvasObjectSchema, CanvasStyleSchema } from "../../../../state/schema/schemas";

const SLOT_JUSTIFY: Record<ResolvedTextSlot["verticalAlign"], string> = {
  top: "flex-start",
  center: "center",
  bottom: "flex-end",
};

const SOURCE_ATTR = "data-sticky-markdown-source";
const LINE_ATTR = "data-sticky-markdown-line";
const LEAF_KEY_ATTR = "data-sticky-markdown-leaf-key";
const LEAF_ROLE_ATTR = "data-sticky-markdown-leaf-role";
const SOURCE_START_ATTR = "data-sticky-markdown-source-start";
const SOURCE_END_ATTR = "data-sticky-markdown-source-end";
const NBSP = "\u00A0";
/** `Node.ELEMENT_NODE` and `Node.TEXT_NODE`, without the DOM global. */
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

// --- DOM selection <-> source offsets (mount only) ---------------------------------

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function sourceNumber(element: HTMLElement, attribute: string): number {
  return Number.parseInt(element.getAttribute(attribute) ?? "0", 10);
}

function isLeaf(node: Node | null): node is HTMLElement {
  return node !== null && node.nodeType === ELEMENT_NODE && (node as HTMLElement).hasAttribute(LEAF_KEY_ATTR);
}

function closestLeaf(node: Node | null, root: HTMLElement): HTMLElement | null {
  let current: Node | null = node;
  if (current?.nodeType === TEXT_NODE) current = current.parentNode;
  while (current && current !== root) {
    if (isLeaf(current)) return current;
    current = current.parentNode;
  }
  return isLeaf(current) ? current : null;
}

function firstLeaf(node: Node | null): HTMLElement | null {
  if (!node) return null;
  if (isLeaf(node)) return node;
  if (node.nodeType === ELEMENT_NODE) return (node as Element).querySelector<HTMLElement>(`[${LEAF_KEY_ATTR}]`);
  return firstLeaf(node.parentElement);
}

function lastLeaf(node: Node | null): HTMLElement | null {
  if (!node) return null;
  if (isLeaf(node)) return node;
  if (node.nodeType === ELEMENT_NODE) {
    const leaves = (node as Element).querySelectorAll<HTMLElement>(`[${LEAF_KEY_ATTR}]`);
    return leaves.item(leaves.length - 1);
  }
  return lastLeaf(node.parentElement);
}

function offsetFromLeaf(leaf: HTMLElement, textOffset: number): number {
  const start = sourceNumber(leaf, SOURCE_START_ATTR);
  const end = sourceNumber(leaf, SOURCE_END_ATTR);
  if (end === start) return start;
  return start + clamp(textOffset, 0, end - start);
}

function domPointToSourceOffset(
  root: HTMLElement,
  node: Node,
  nodeOffset: number,
  fallback: number,
): number {
  const leaf = closestLeaf(node, root);
  if (leaf) return offsetFromLeaf(leaf, nodeOffset);

  if (node.nodeType === ELEMENT_NODE) {
    const next = node.childNodes.item(nodeOffset);
    const nextLeaf = firstLeaf(next);
    if (nextLeaf) return sourceNumber(nextLeaf, SOURCE_START_ATTR);

    const previous = node.childNodes.item(nodeOffset - 1);
    const previousLeaf = lastLeaf(previous);
    if (previousLeaf) return sourceNumber(previousLeaf, SOURCE_END_ATTR);
  }

  return fallback;
}

function documentSelection(root: HTMLElement): Selection | null {
  return root.ownerDocument.getSelection?.() ?? root.ownerDocument.defaultView?.getSelection?.() ?? null;
}

function currentDomSelection(
  root: HTMLElement,
  fallback: StickyMarkdownSelection,
): StickyMarkdownSelection {
  const selection = documentSelection(root);
  if (!selection || selection.rangeCount === 0) return fallback;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return fallback;

  const start = domPointToSourceOffset(root, range.startContainer, range.startOffset, fallback.start);
  const end = domPointToSourceOffset(root, range.endContainer, range.endOffset, fallback.end);
  return { start: Math.min(start, end), end: Math.max(start, end) };
}

function leafElementForKey(root: HTMLElement, leafKey: string): HTMLElement | null {
  for (const element of root.querySelectorAll<HTMLElement>(`[${LEAF_KEY_ATTR}]`)) {
    if (element.getAttribute(LEAF_KEY_ATTR) === leafKey) return element;
  }
  return null;
}

function domPointForSourceOffset(
  root: HTMLElement,
  markdown: StickyMarkdownDocument,
  sourceOffset: number,
): { node: Node; offset: number } {
  const position = sourceOffsetToStickyMarkdownDomPosition(markdown, sourceOffset);
  const element = leafElementForKey(root, position.leafKey);
  if (!element) return { node: root, offset: 0 };
  const first = element.firstChild;
  const node: Node = first?.nodeType === TEXT_NODE ? first : element;
  const maxOffset = node.nodeType === TEXT_NODE ? (node as Text).data.length : node.childNodes.length;
  return { node, offset: clamp(position.offset, 0, maxOffset) };
}

function restoreDomSelection(
  root: HTMLElement,
  markdown: StickyMarkdownDocument,
  selectionRange: StickyMarkdownSelection,
): void {
  const selection = documentSelection(root);
  if (!selection) return;
  const start = domPointForSourceOffset(root, markdown, selectionRange.start);
  const end = domPointForSourceOffset(root, markdown, selectionRange.end);
  const range = root.ownerDocument.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * The markdown source the DOM shows, and the source offset of a DOM point in
 * it. The browser can write outside the leaves: an input method that replaces
 * a bold word removes its leaf spans and leaves the new text in the bare
 * `<strong>`. So every text node counts, wherever it is.
 */
function readMarkdownSource(root: HTMLElement): {
  readonly source: string;
  readonly offsetOf: (node: Node, nodeOffset: number) => number | null;
} {
  let source = "";
  let lines = 0;
  /** Where each node starts in the source, and what it adds. */
  const spans = new Map<Node, { readonly start: number; readonly text: string }>();
  const read = (node: Node) => {
    if (node.nodeType === ELEMENT_NODE && (node as Element).hasAttribute(LINE_ATTR)) {
      if (lines > 0) source += "\n";
      lines += 1;
    }
    const start = source.length;
    if (node.nodeType === TEXT_NODE) {
      const data = (node as Text).data;
      // A placeholder's own character is not text, also next to what the user typed.
      source += closestLeaf(node, root)?.getAttribute(LEAF_ROLE_ATTR) === "placeholder" ? data.replace(NBSP, "") : data;
    } else {
      node.childNodes.forEach(read);
    }
    spans.set(node, { start, text: source.slice(start) });
  };
  root.childNodes.forEach(read);
  return {
    source,
    offsetOf: (node, nodeOffset) => {
      if (node.nodeType === TEXT_NODE) {
        const span = spans.get(node);
        return span ? span.start + Math.min(nodeOffset, span.text.length) : null;
      }
      const next = spans.get(node.childNodes.item(nodeOffset));
      if (next) return next.start;
      const last = spans.get(node.childNodes.item(nodeOffset - 1));
      return last ? last.start + last.text.length : (spans.get(node)?.start ?? null);
    },
  };
}

/** The nodes the view drew below an editor, kept while the browser writes over them. */
interface DrawnNodes {
  /** The browser changed text only: each element still has the children the view gave it. */
  readonly intact: () => boolean;
  /** Reattach deleted spans without bringing back their text or moving the browser's caret. */
  readonly restoreDeletedNodes: () => void;
  /** Puts the view's nodes back, with the text of `markdown`, so the next draw updates the tree it knows. */
  readonly restore: (markdown: StickyMarkdownDocument) => void;
}

function keepDrawnNodes(root: HTMLElement): DrawnNodes {
  const kept: Array<readonly [Element, ReadonlyArray<ChildNode>]> = [];
  const keep = (element: Element) => {
    let texts = 0;
    // The view writes text into leaves only, one node each. Other text is the
    // browser's, from a composition that was open when the view drew.
    const children = Array.from(element.childNodes).filter((child) =>
      child.nodeType !== TEXT_NODE || (child as Text).data === "" || (isLeaf(element) && (texts += 1) === 1));
    // Visit text before reattaching any ancestor that the browser removed.
    for (const child of children) if (child.nodeType === ELEMENT_NODE) keep(child as Element);
    kept.push([element, children]);
  };
  keep(root);
  const intact = ([element, children]: (typeof kept)[number]) =>
    element.childNodes.length === children.length && children.every((child, index) => element.childNodes.item(index) === child);
  return {
    intact: () => kept.every(intact),
    restoreDeletedNodes: () => {
      for (const [element, children] of kept) {
        for (const [index, child] of children.entries()) {
          if (child.nodeType === TEXT_NODE && !root.contains(child)) (child as Text).data = "";
          if (child.parentNode !== element) element.insertBefore(child, element.childNodes.item(index));
        }
      }
    },
    restore: (markdown) => {
      for (const entry of kept) if (!intact(entry)) entry[0].replaceChildren(...entry[1]);
      for (const leaf of markdown.leaves) {
        const text = leafElementForKey(root, leaf.key)?.firstChild;
        if (text?.nodeType === TEXT_NODE && (text as Text).data !== leaf.text) (text as Text).data = leaf.text;
      }
    },
  };
}

/** Whether the leaves on screen are the ones the view draws for `markdown`, with the same text. */
function showsMarkdown(root: HTMLElement, markdown: StickyMarkdownDocument): boolean {
  const leaves = root.querySelectorAll<HTMLElement>(`[${LEAF_KEY_ATTR}]`);
  return leaves.length === markdown.leaves.length &&
    markdown.leaves.every((leaf, index) => {
      const element = leaves.item(index);
      return element.getAttribute(LEAF_KEY_ATTR) === leaf.key && element.textContent === leaf.text;
    }) &&
    readMarkdownSource(root).source === markdown.source;
}

function normalizeCollapsedSelection(
  markdown: StickyMarkdownDocument,
  selection: StickyMarkdownSelection,
  direction: -1 | 0 | 1,
): StickyMarkdownSelection {
  if (selection.start !== selection.end) return selection;
  const offset = normalizeStickyMarkdownCaret(markdown, selection.start, direction);
  return { start: offset, end: offset };
}

function selectionEquals(a: StickyMarkdownSelection, b: StickyMarkdownSelection): boolean {
  return a.start === b.start && a.end === b.end;
}

// --- The mount ------------------------------------------------------------------------

/** The `inputType`s of a composition: WebKit commits with the last three. */
const COMPOSITION_INPUT: ReadonlySet<string> = new Set([
  "insertCompositionText",
  "deleteCompositionText",
  "deleteByComposition",
  "insertFromComposition",
]);

/** What `TrackMarkdownEditing` reports. */
export type MarkdownEditingResult =
  | { readonly _tag: "EditedSource"; readonly source: string; readonly selection: StickyMarkdownSelection }
  | { readonly _tag: "MovedSelection"; readonly selection: StickyMarkdownSelection }
  | { readonly _tag: "PressedEscape" }
  | { readonly _tag: "BlurredEditor" };

/**
 * Owns the contentEditable's input: `beforeinput` edits, the DOM-reconcile
 * fallback for `input` and composition (IME), paste, Enter, Tab/Shift+Tab,
 * Escape, blur, and the selection after a key, a mouse release and a focus. Each
 * new rendered `source` restores the selection the last edit asked for.
 * The blur is reported here, not by the view, so it stays behind the text
 * the editor reported before it.
 *
 * An edit the view has not rendered yet stays the base of the next one (its
 * source and selection), so keys typed faster than a render are not lost.
 */
export const TrackMarkdownEditing = Mount.makeStream(
  "TrackMarkdownEditing",
  { args: { source: Schema.String } },
  (node: HTMLDivElement, args, changes) =>
    Stream.callback<MarkdownEditingResult>((queue) =>
      Effect.gen(function* () {
        const send = (result: MarkdownEditingResult) => {
          Queue.offerUnsafe(queue, result);
        };
        /** The source the DOM shows (the latest rendered args). */
        let rendered = args.source;
        let renderedDocument = parseStickyMarkdown(rendered);
        /** The source the next edit applies to: an edit not rendered yet, else `rendered`. */
        let source = rendered;
        let selection: StickyMarkdownSelection = { start: 0, end: 0 };
        let desired: StickyMarkdownSelection | null = null;
        let composing = false;
        /** The view's nodes since a composition or a native edit wrote over them, until the next draw. */
        let drawn: DrawnNodes | null = null;
        /** The source the screen shows: `rendered`, or a composition's own text that the next draw keeps. */
        let shown = rendered;
        /** The view drew while the composition was open. */
        let redrawn = false;
        /**
         * Where the composed text goes in the source, and the text so far. Null
         * when the text on screen is read instead: the caret stands in text
         * that is on screen, and the input method can take that text up again.
         */
        let replacing: { readonly source: string; readonly selection: StickyMarkdownSelection; text: string | null } | null = null;

        const pending = () => source !== rendered;

        const moveSelection = (next: StickyMarkdownSelection) => {
          selection = next;
          send({ _tag: "MovedSelection", selection: next });
        };

        const applyEditResult = (result: { source: string; selection: StickyMarkdownSelection }) => {
          const nextDocument = parseStickyMarkdown(result.source);
          const nextSelection = normalizeCollapsedSelection(nextDocument, result.selection, 0);
          desired = nextSelection;
          selection = nextSelection;
          source = result.source;
          send({ _tag: "EditedSource", source: result.source, selection: nextSelection });
        };

        const readSelection = (): StickyMarkdownSelection => {
          // While an edit waits for its render, the DOM still maps the older source.
          if (pending()) return selection;
          return normalizeCollapsedSelection(renderedDocument, currentDomSelection(node, selection), 0);
        };

        const restoreDrawn = () => {
          drawn?.restore(renderedDocument);
          drawn = null;
          shown = rendered;
        };

        /**
         * Puts the caret on screen where the last edit left it. Before the next
         * draw that is where the drawn text and the source part. Until then the
         * browser still holds the selection from before the edit, and a
         * composition that starts then would delete the view's own nodes with it.
         */
        const placeCaret = () => {
          let at = 0;
          while (at < rendered.length && rendered[at] === source[at]) at += 1;
          restoreDomSelection(node, renderedDocument, pending() ? { start: at, end: at } : selection);
        };

        /** A typed edit: the source takes it, so the view needs its own nodes for the next draw. */
        const applyTyped = (edit: (selection: StickyMarkdownSelection) => { source: string; selection: StickyMarkdownSelection }) => {
          const result = edit(readSelection());
          restoreDrawn();
          applyEditResult(result);
          placeCaret();
        };

        const applyEdit = (edit: StickyMarkdownEdit) => {
          applyTyped((at) => applyStickyMarkdownEdit(source, at, edit));
        };

        const applyIndent = (delta: 1 | -1) => {
          applyTyped((at) => applyStickyMarkdownIndent(source, at, delta));
        };

        const reconcileDomMutation = () => {
          // The browser wrote into the contentEditable itself: an input
          // method, or an edit that `beforeinput` does not name. Read the
          // text on screen back as the source, with the caret where it is.
          const read = readMarkdownSource(node);
          // Nothing changed on screen, such as an `input` after the
          // composition was already read.
          if (read.source === shown) return;
          const range = documentSelection(node);
          const at = range && range.rangeCount > 0 ? range.getRangeAt(0) : null;
          const start = at && node.contains(at.startContainer) ? read.offsetOf(at.startContainer, at.startOffset) : null;
          const end = at && node.contains(at.endContainer) ? read.offsetOf(at.endContainer, at.endOffset) : null;
          const last = read.source.length;
          applyEditResult({ source: read.source, selection: { start: start ?? last, end: end ?? last } });
          shown = read.source;
        };

        const onBeforeInput = (event: Event) => {
          const input = event as InputEvent;
          // The input method's own text. A browser may leave the composing flag
          // out on the last of these, so their names count as well.
          if (input.isComposing || COMPOSITION_INPUT.has(input.inputType)) return;
          // Text from outside the composition, such as a typed key or the text
          // of a composition that a draw made the browser drop.
          finishComposition();
          let edit: StickyMarkdownEdit | null = null;
          if (input.inputType === "insertText") {
            edit = { type: "insertText", text: input.data ?? "" };
          } else if (input.inputType === "insertParagraph" || input.inputType === "insertLineBreak") {
            edit = { type: "insertLineBreak" };
          } else if (input.inputType === "deleteContentBackward") {
            edit = { type: "deleteContentBackward" };
          } else if (input.inputType === "deleteContentForward") {
            edit = { type: "deleteContentForward" };
          } else if (input.inputType === "insertFromPaste") {
            edit = { type: "insertText", text: input.dataTransfer?.getData("text/plain") ?? input.data ?? "" };
          }
          if (!edit) {
            // The browser makes this edit itself, such as Control+K on macOS or
            // the two halves of a drag, and the text is then read from the
            // screen. While the screen does not show the last edit yet, that
            // would lose it.
            if (readMarkdownSource(node).source !== source) event.preventDefault();
            else drawn ??= keepDrawnNodes(node);
            return;
          }
          event.preventDefault();
          applyEdit(edit);
        };

        const onInput = (event: Event) => {
          const input = event as InputEvent;
          if (composing) {
            // WebKit can insert the user's choice, then blur before compositionend.
            // Replace the last phonetic update only once the insert took place.
            // With no payload, finishComposition reads the text the browser wrote.
            if (replacing && input.inputType === "insertFromComposition") replacing.text = input.data;
            return;
          }
          reconcileDomMutation();
          // A native edit that took nodes of the view away would break the next
          // draw. The first half of a drag waits for the second, which reads
          // the screen it left.
          if (drawn && !drawn.intact() && input.inputType !== "deleteByDrag") {
            // A word delete can remove a whole leaf. Keep the edited text on
            // screen for the next key, even if it arrives before the draw.
            if (input.inputType === "deleteWordBackward" || input.inputType === "deleteWordForward") {
              drawn.restoreDeletedNodes();
              if (drawn.intact() && readMarkdownSource(node).source === source) return;
            }
            restoreDrawn();
            placeCaret();
          }
        };
        /**
         * A draw can wipe the open composition off the screen. The browser then
         * drops it and reports no end, and its text comes again as a new
         * composition or a typed key.
         */
        const dropped = () => composing && redrawn && readMarkdownSource(node).source === rendered;
        const onCompositionStart = () => {
          // A second start with no end between them.
          finishComposition();
          const selected = readSelection();
          replacing = selected.start === selected.end && shown === source ? null : { source, selection: selected, text: null };
          drawn ??= keepDrawnNodes(node);
          composing = true;
          redrawn = false;
        };
        const onCompositionUpdate = (event: Event) => {
          const text = (event as CompositionEvent).data;
          if (replacing && typeof text === "string") replacing.text = text;
        };
        /** Takes the composed text into the source, and leaves the screen ready for the next draw. */
        const finishComposition = (ended = false) => {
          if (!composing) return;
          const lost = !ended && dropped();
          composing = false;
          if (lost) {
            // Nothing is left on screen to take.
          } else if (replacing && replacing.text !== null && replacing.source === source) {
            // A browser can write over a selection in the wrong place, such as
            // twice on the next line. So the source takes the text, as it does
            // for a typed key. No text means that the composition was
            // cancelled: what it would have replaced stays.
            if (replacing.text !== "") {
              applyEditResult(applyStickyMarkdownEdit(source, replacing.selection, { type: "insertText", text: replacing.text }));
            }
          } else {
            reconcileDomMutation();
          }
          replacing = null;
          // Text that already looks as the next draw makes it stays: a next
          // composition can start on it before that draw.
          if (drawn?.intact() && showsMarkdown(node, parseStickyMarkdown(source))) shown = source;
          else restoreDrawn();
          if (!pending()) drawn = null;
        };
        const onCompositionEnd = (event: Event) => {
          // A blur or other text already took this one.
          if (!composing) return;
          // The end names the text that the user confirmed. But over a selection
          // that crosses a line, Chromium can lose track of its own text and
          // report a line break: the last update was right then.
          const acrossLines = replacing !== null && source.slice(replacing.selection.start, replacing.selection.end).includes("\n");
          const wrong = acrossLines && replacing?.text !== null && (event as CompositionEvent).data?.includes("\n");
          if (!wrong) onCompositionUpdate(event);
          finishComposition(true);
          // The browser's caret is right in its own text, when that stays.
          if (shown !== source || !pending()) placeCaret();
        };
        const onBlur = () => {
          if (composing) {
            // No composition outlives the focus, and a browser may send no
            // `compositionend` for this one: the text on screen is the text.
            finishComposition();
            // A selection restored now would pull the focus back.
            desired = null;
          }
          send({ _tag: "BlurredEditor" });
        };
        const onPaste = (event: Event) => {
          // Paste fires before beforeinput; preventing it here suppresses the
          // subsequent paste beforeinput in browsers, avoiding double insertion.
          event.preventDefault();
          const text = (event as ClipboardEvent).clipboardData?.getData("text/plain") ?? "";
          applyEdit({ type: "insertText", text });
        };
        const onKeyDown = (event: Event) => {
          const key = event as KeyboardEvent;
          // A key of the input method (229 is its key code) is never an edit:
          // it would work on the source from before the composition.
          if (key.isComposing || key.keyCode === 229) return;
          // Any other key shows that the composition is over, also when no
          // `compositionend` came.
          finishComposition();
          if (key.key === "Tab") {
            // Tab must never focus-blur the editor and force-commit.
            event.preventDefault();
            applyIndent(key.shiftKey ? -1 : 1);
          } else if (key.key === "Enter") {
            event.preventDefault();
            applyEdit({ type: "insertLineBreak" });
          } else if (key.key === "Escape") {
            // Escape does not cancel: there is no keyboard revert for the
            // markdown editor; reverting is undo's job after commit.
            event.preventDefault();
            send({ _tag: "PressedEscape" });
          }
        };
        const settleSelection = (direction: -1 | 0 | 1) => {
          if (pending() || composing) return;
          const current = currentDomSelection(node, selection);
          const next = normalizeCollapsedSelection(renderedDocument, current, direction);
          if (!selectionEquals(current, next)) restoreDomSelection(node, renderedDocument, next);
          moveSelection(next);
        };
        const onKeyUp = (event: Event) => {
          const key = (event as KeyboardEvent).key;
          settleSelection(key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0);
        };
        const onMouseUp = () => settleSelection(0);
        const onFocus = () => {
          const next = { start: 0, end: source.length };
          desired = next;
          if (!pending()) restoreDomSelection(node, renderedDocument, next);
          moveSelection(next);
        };

        const listeners: ReadonlyArray<readonly [string, (event: Event) => void]> = [
          ["beforeinput", onBeforeInput],
          ["input", onInput],
          ["compositionstart", onCompositionStart],
          ["compositionupdate", onCompositionUpdate],
          ["compositionend", onCompositionEnd],
          ["paste", onPaste],
          ["keydown", onKeyDown],
          ["keyup", onKeyUp],
          ["mouseup", onMouseUp],
          ["focus", onFocus],
          ["blur", onBlur],
        ];
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            for (const [type, listener] of listeners) node.addEventListener(type, listener);
          }),
          () =>
            Effect.sync(() => {
              for (const [type, listener] of listeners) node.removeEventListener(type, listener);
            }),
        );

        // Each render of a new source: restore the selection the edit asked for.
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (next.source === rendered) return;
            rendered = next.source;
            renderedDocument = parseStickyMarkdown(rendered);
            shown = rendered;
            drawn = null;
            if (composing) {
              // An edit from right before the composition is drawn only now.
              drawn = keepDrawnNodes(node);
              redrawn = true;
            } else if (!showsMarkdown(node, renderedDocument)) {
              // The browser's own text is still there, in a leaf the view had no reason to draw again.
              keepDrawnNodes(node).restore(renderedDocument);
            }
            // A source the editor did not type (a later edit is still on its
            // way, or the value came from elsewhere) keeps the newest base.
            if (!pending() || source === rendered) source = rendered;
            if (pending() || desired === null) return;
            // The caret belongs to a composition that is still on screen.
            if (composing && !dropped()) return;
            const wanted = desired;
            desired = null;
            const normalized = normalizeCollapsedSelection(renderedDocument, wanted, 0);
            restoreDomSelection(node, renderedDocument, normalized);
            if (!selectionEquals(wanted, normalized)) moveSelection(normalized);
          }),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

// --- The component -------------------------------------------------------------------

const SelectionSchema = Schema.Struct({ start: Schema.Number, end: Schema.Number });

const MarkdownSlotTextEditorProps = Schema.Struct({
  target: CanvasObjectSchema,
  value: Schema.String,
  style: CanvasStyleSchema,
});

const MarkdownSlotTextEditorModel = Schema.Struct({ selection: SelectionSchema });

const MarkdownSlotTextEditorMessage = UiSchema.TaggedEnum({
  EditedSource: { source: Schema.String, selection: SelectionSchema },
  MovedSelection: { selection: SelectionSchema },
  PressedEscape: {},
  BlurredEditor: {},
});
type MarkdownSlotTextEditorMessage = typeof MarkdownSlotTextEditorMessage.Type;

export const MarkdownSlotTextEditorEvents = UiSchema.TaggedEnum({
  Changed: { value: Schema.String },
  RequestedCommit: {},
});
export type MarkdownSlotTextEditorEvents = typeof MarkdownSlotTextEditorEvents.Type;

const MarkdownSlotTextEditorDef = Html.component({
  name: "MarkdownSlotTextEditor",
  props: MarkdownSlotTextEditorProps,
  model: MarkdownSlotTextEditorModel,
  message: MarkdownSlotTextEditorMessage,
  events: MarkdownSlotTextEditorEvents,
});

const toMessage = (result: MarkdownEditingResult): MarkdownSlotTextEditorMessage => {
  switch (result._tag) {
    case "EditedSource":
      return MarkdownSlotTextEditorMessage.EditedSource({ source: result.source, selection: result.selection });
    case "MovedSelection":
      return MarkdownSlotTextEditorMessage.MovedSelection({ selection: result.selection });
    case "PressedEscape":
      return MarkdownSlotTextEditorMessage.PressedEscape();
    case "BlurredEditor":
      return MarkdownSlotTextEditorMessage.BlurredEditor();
  }
};

function markerHidden(leaf: StickyMarkdownLeaf, markerVisible: boolean): boolean {
  if (leaf.role !== "marker") return false;
  if (
    leaf.markerKind === "indent-prefix" ||
    leaf.markerKind === "heading-prefix" ||
    leaf.markerKind === "bullet-prefix"
  ) {
    return true;
  }
  return !markerVisible;
}

function markerStyle(leaf: StickyMarkdownLeaf, markerVisible: boolean): Html.Style | undefined {
  if (leaf.role !== "marker") return undefined;
  // A hidden marker stays in the DOM (its source offsets map carets back to
  // the raw markdown) but collapses to no box: zero font size and line
  // height (a collapse, not a type size).
  return markerHidden(leaf, markerVisible)
    ? { opacity: "0", fontSize: "0", lineHeight: "0", userSelect: "none" }
    : { opacity: "0.35" };
}

const MarkdownLeaf = <M>(h: Html.H<M>, leaf: StickyMarkdownLeaf, markerVisible: boolean) => {
  const hidden = markerHidden(leaf, markerVisible);
  const style = markerStyle(leaf, markerVisible);
  const span = h.span
    .key(leaf.key)
    .attr(LEAF_KEY_ATTR, leaf.key)
    .attr(LEAF_ROLE_ATTR, leaf.role)
    .attr(SOURCE_START_ATTR, String(leaf.sourceStart))
    .attr(SOURCE_END_ATTR, String(leaf.sourceEnd))
    .attr("data-sticky-markdown-marker", leaf.role === "marker" ? leaf.markerKind : undefined)
    .attr("data-sticky-markdown-marker-hidden", hidden ? "true" : undefined);
  return (style ? span.style(style) : span).children(leaf.text);
};

const MarkdownInlineToken = <M>(h: Html.H<M>, token: StickyMarkdownInlineToken, markerVisible: boolean) => {
  if (token.kind === "text") return MarkdownLeaf(h, token.leaf, markerVisible);
  const parts = [
    MarkdownLeaf(h, token.openMarker, markerVisible),
    MarkdownLeaf(h, token.content, markerVisible),
    MarkdownLeaf(h, token.closeMarker, markerVisible),
  ];
  if (token.kind === "strong") {
    // Bold runs keep the sticky's own family (objects/sticky/markdown STICKY_STRONG_STYLE).
    return h.strong.key(token.content.key).style({ fontFamily: "inherit" }).children(parts);
  }
  return h.code
    .key(token.content.key)
    .style({
      fontFamily: STICKY_MARKDOWN_MONO_FONT,
      fontWeight: String(STICKY_MARKDOWN_MONO_FONT_WEIGHT),
      fontSize: `${STICKY_CODE_FONT_EM}em`,
      // The at-rest paper chip's tint and radius (objects/sticky/markdown).
      background: STICKY_CODE_CHIP_BACKGROUND,
      borderRadius: STICKY_CODE_CHIP_RADIUS,
      padding: "0 0.15em",
    })
    .children(parts);
};

const MarkdownLine = <M>(h: Html.H<M>, line: StickyMarkdownLine, markerVisible: boolean, headingScale: number) => {
  const span = h.span
    .key(String(line.index))
    .class("interactive-canvas-sticky-line")
    .attr(LINE_ATTR, String(line.index))
    .attr("data-heading", line.headingLevel === undefined ? undefined : String(line.headingLevel))
    .attrs(stickyMarkdownLineAttrs(line));
  // A heading row: its em size under the style's stickyHeadingScale, bold
  // (objects/sticky/markdown stickyHeadingStyle).
  const styled = line.headingLevel
    ? span.style({ fontSize: `${stickyHeadingEm(line.headingLevel, headingScale)}em`, fontWeight: "700" })
    : span;
  return styled.children(
    line.prefix ? MarkdownLeaf(h, line.prefix, markerVisible) : null,
    line.placeholder
      ? MarkdownLeaf(h, line.placeholder, markerVisible)
      : line.inline.map((token) =>
        MarkdownInlineToken(h, token, markerVisible).key(token.kind === "text" ? token.leaf.key : token.content.key)
      ),
  );
};

const markdownSlotTextEditorView = MarkdownSlotTextEditorDef.view((h, model) => {
  const { target, value, style } = h.props;
  const slot = objectDefFor(target)?.textSlot;
  if (!slot) return h.div.attr("data-canvas-text-editor", target.id);
  // The canvas style gives the body its sticky paint's text color (a card
  // sticky on a dark board edits in light text, as it renders).
  const resolved = resolveTextSlot(slot, target, 1, { draftText: value, canvasStyle: style });
  const { rect, typography } = resolved;
  const documentModel = parseStickyMarkdown(value);
  const activeLines = activeStickyMarkdownLineIndexes(documentModel, model.selection);
  return h.div
    .attr("data-canvas-text-editor", target.id)
    .attr("data-canvas-text-slot", textPlacementName(slot.placement))
    // The stage input mount ignores presses inside chrome: the editor's own
    // clicks, double clicks and presses stay with the editor.
    .attr("data-canvas-chrome", "true")
    .style({
      position: "absolute",
      left: `${target.geometry.x + rect.x}px`,
      top: `${target.geometry.y + rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      display: "flex",
      flexDirection: "column",
      justifyContent: SLOT_JUSTIFY[resolved.verticalAlign],
      overflow: "hidden",
      // The worldOverlay container is pointer-events: none (inherited), so
      // mouse interaction must be re-enabled on the editor itself.
      pointerEvents: "auto",
    })
    .children(
      h.div
        .attr("role", "textbox")
        .attr("aria-label", "Object text")
        .attr("aria-multiline", "true")
        .attr("contenteditable", "true")
        .attr(SOURCE_ATTR, value)
        .onMount(TrackMarkdownEditing({ source: value }).pipe(Mount.map(toMessage)))
        .style({
          display: "block",
          width: "100%",
          height: "100%",
          // No border, no background, no padding — the object underneath is
          // the trim (D14: no dimming, no visual jump).
          background: "transparent",
          border: "none",
          outline: "none",
          padding: "0",
          margin: "0",
          overflow: "hidden",
          whiteSpace: "pre-wrap",
          overflowWrap: "break-word",
          fontSize: `${typography.fontSizePx}px`,
          fontWeight: String(typography.fontWeight),
          lineHeight: typography.lineHeight,
          textAlign: typography.textAlign,
          color: typography.color,
          caretColor: typography.color,
          fontFamily: typography.fontFamily ?? "inherit",
          // The stage root is user-select: none — the active editor is the
          // one place in-text selection must work (contentEditable does NOT
          // exempt itself from an inherited user-select: none).
          userSelect: "text",
          webkitUserSelect: "text",
        })
        .children(
          documentModel.lines.map((line) =>
            MarkdownLine(h, line, activeLines.has(line.index), style.stickyHeadingScale).key(String(line.index)),
          ),
        ),
    );
});

export const MarkdownSlotTextEditor = MarkdownSlotTextEditorDef.make({
  init: () => ({ selection: { start: 0, end: 0 } }),
  update: {
    EditedSource: ($, { source, selection }) => {
      const step = $.evolve({ selection });
      return source === $.props.value ? step : step.emit(MarkdownSlotTextEditorEvents.Changed({ value: source }));
    },
    MovedSelection: ($, { selection }) => $.evolve({ selection }),
    PressedEscape: ($) => $.emit(MarkdownSlotTextEditorEvents.RequestedCommit()),
    BlurredEditor: ($) => $.emit(MarkdownSlotTextEditorEvents.RequestedCommit()),
  },
  view: markdownSlotTextEditorView,
});
