/**
 * World-positioned in-place text editors (section title chip input, slot
 * text editor, live markdown editor, connector label input), drawn into
 * CanvasStage's worldOverlay. Object editors are positioned and
 * typographically styled from the SAME text-slot preset the at-rest renderer
 * consumes (objects/text-slots.ts) — the D14 invariant.
 *
 * API: view function `TextEditingOverlay(h, args)`.
 * - args.state: the editor's `TextEditingState` (text-editing-model.ts),
 *   args.document, args.zoom (the connector label input counter-scales by
 *   1/zoom; the section chip editor chip-scales), args.style (the resolved
 *   canvas style), args.sectionDepths (section nesting depths, 1 when absent).
 * - callbacks (React `TextEditingApi` member -> arg, each returns the caller's message):
 *   | `setObjectTextEditValue(value)` | `onChangeObjectText(value)` |
 *   | `commitObjectText()`            | `onCommitObjectText()`      |
 *   | `cancelObjectTextEdit()`        | `onCancelObjectText()`      |
 *   | `setLabelEditValue(value)`      | `onChangeLabel(value)`      |
 *   | `commitConnectionLabel()`       | `onCommitLabel()`           |
 *   | `cancelConnectionLabelEdit()`   | `onCancelLabel()`           |
 *
 * Every editor root carries `data-canvas-chrome="true"`: the stage input
 * mount ignores presses inside it, as React's stopPropagation on the
 * editors' pointerdown, click and double click did. The editors take the
 * focus as they open and the textareas and the title input select their text
 * on focus (focus-mounts.ts `SeatTextEditor`).
 */
import { flat } from "@codecaine-ai/design-system";
import type { Html } from "@effect/ui/html";
import { objectDefFor } from "../../../../objects/object-def";
import {
  resolveTextSlot,
  slotLineHeightPx,
  textPlacementName,
  TITLE_CHIP,
  type ResolvedTextSlot,
  type TextSlot,
} from "../../../../objects/text-slots";
import { resolveSectionPaint } from "../../../../theme/palette";
import { FIRST_USE_COLORS } from "../../../../state/actions";
import { CANVAS_MONO_FONT_STACK } from "../../../../theme/fonts";
import { titleChipLayout } from "../../../../objects/section/title-chip-layout";
import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../../../../state/schema";
import { stageMarkColors, type CanvasStyle } from "../../../../theme/canvas-style";
import { MarkdownSlotTextEditor } from "./MarkdownSlotTextEditor";
import { SeatTextEditor } from "./focus-mounts";
import { labelEditPoint, objectTextEditTarget, type TextEditingState } from "./text-editing-model";

export interface TextEditingOverlayArgs<M> {
  readonly state: TextEditingState;
  readonly document: InteractiveCanvasDocument;
  /** Current viewport zoom. */
  readonly zoom: number;
  readonly style: CanvasStyle;
  readonly sectionDepths?: ReadonlyMap<string, number> | undefined;
  readonly onChangeObjectText: (value: string) => M;
  /** An input method started or ended a composition in the sticky editor. */
  readonly onChangeObjectTextComposition: (composing: boolean) => M;
  readonly onCommitObjectText: () => M;
  readonly onCancelObjectText: () => M;
  readonly onChangeLabel: (value: string) => M;
  readonly onCommitLabel: () => M;
  readonly onCancelLabel: () => M;
}

const SLOT_JUSTIFY: Record<ResolvedTextSlot["verticalAlign"], string> = {
  top: "flex-start",
  center: "center",
  bottom: "flex-end",
};

interface ObjectEditorArgs<M> {
  readonly target: InteractiveCanvasObject;
  readonly slot: TextSlot;
  readonly value: string;
  readonly style: CanvasStyle;
  readonly onChange: (value: string) => M;
  readonly onCommit: () => M;
  readonly onCancel: () => M;
}

/** Enter commits and Escape cancels; `multiline` leaves Shift+Enter to the field. */
const commitCancelKey = <M>(args: Pick<ObjectEditorArgs<M>, "onCommit" | "onCancel">, multiline: boolean) =>
  ({ key, shift }: Html.KeyPayload): M | undefined =>
    key === "Enter" && !(multiline && shift) ? args.onCommit() : key === "Escape" ? args.onCancel() : undefined;

/**
 * Section title editor — chip-exact (the proven WYSIWYG case from §1.2): the
 * input takes its box, edges, typography, and counter-scale from the SAME
 * title-chip layout the at-rest chip renders with (objects/section/
 * title-chip-layout.ts), floating or pinned, and its text starts exactly
 * where the chip's title starts (past the icon, when the section has one).
 * The layout is resolved against the CURRENT draft value so the input
 * tracks the chip's width-follows-text behavior while typing.
 */
const SectionTitleEditor = <M>(h: Html.H<M>, args: ObjectEditorArgs<M> & { readonly zoom: number; readonly depth: number }) => {
  const { target, slot, value, style: canvasStyle, zoom } = args;
  const draftTitle = value || target.text;
  const resolved = resolveTextSlot(slot, { ...target, text: draftTitle }, zoom, { canvasStyle });
  const { rect, scale } = resolved;
  const layout = titleChipLayout({ ...target, text: draftTitle }, canvasStyle, zoom);
  const { border, radius } = layout;
  const font = layout.title.font;
  const paint = resolveSectionPaint(target.color ?? FIRST_USE_COLORS.section, args.depth, canvasStyle);
  // The chip paints its title past its left edge + padding (+ icon); the
  // input's own left border takes the place of the chip's. The edit frame is
  // a stage mark in the board's ink (decision 56).
  const paddingLeft = layout.title.x - border.left;
  const { ink } = stageMarkColors(canvasStyle);
  const edges: Html.Style =
    layout.placement === "pinned"
      ? {
          borderStyle: "solid",
          borderColor: ink,
          borderWidth: `${border.top}px ${border.right}px ${border.bottom}px ${border.left}px`,
          borderRadius: `${radius.topLeft}px ${radius.topRight}px ${radius.bottomRight}px ${radius.bottomLeft}px`,
        }
      : {
          border: `${border.top}px solid ${ink}`,
          borderRadius: `${radius.topLeft}px`,
        };

  return h.input
    .key("section-title-editor")
    .attr("aria-label", "Section title")
    .attr("placeholder", "Add text")
    .class("interactive-canvas-section-title-editor")
    .attr("data-canvas-section-title-editor", target.id)
    .attr("data-canvas-text-editor", target.id)
    .attr("data-canvas-text-slot", "title-chip")
    .attr("data-canvas-chrome", "true")
    .value(value)
    .on("input", ({ value: next }) => args.onChange(next))
    .on("blur", () => args.onCommit())
    .on("keydown", commitCancelKey(args, false), { preventDefault: true })
    .onMount(SeatTextEditor({ value, selectOnFocus: true, fitMinHeightPx: null }))
    .style({
      position: "absolute",
      left: `${target.geometry.x + rect.x}px`,
      top: `${target.geometry.y + rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      pointerEvents: "auto",
      ...edges,
      padding:
        paddingLeft === TITLE_CHIP.paddingXPx && layout.paddingRightPx === TITLE_CHIP.paddingXPx
          ? `0 ${TITLE_CHIP.paddingXPx}px`
          : `0 ${layout.paddingRightPx}px 0 ${paddingLeft}px`,
      fontSize: `${font.fontSizePx}px`,
      fontWeight: String(font.fontWeight),
      fontFamily: font.font === "mono" ? CANVAS_MONO_FONT_STACK : undefined,
      letterSpacing: font.letterSpacingEm !== 0 ? `${font.letterSpacingEm}em` : undefined,
      textTransform: font.uppercase ? "uppercase" : undefined,
      // A pinned chip's content box is its height less the bottom edge.
      lineHeight: `${layout.placement === "pinned" ? rect.height - border.top - border.bottom : rect.height}px`,
      background: layout.boardTitle ? "transparent" : paint.chipFill,
      color: paint.headerText,
      outline: "none",
      whiteSpace: "nowrap",
      boxSizing: "border-box",
      // The stage root is user-select: none — the active editor is the one
      // place in-text selection must work.
      userSelect: "text",
      webkitUserSelect: "text",
      transform: scale !== 1 ? `scale(${scale})` : undefined,
      transformOrigin: scale !== 1 ? "top left" : undefined,
    });
};

/**
 * The in-place slot editor (D14): a transparent, trim-free textarea
 * positioned at the def's resolved text-slot rect with the slot's exact
 * typography — at rest and mid-edit the text is pixel-identical, caret
 * aside. Vertical anchoring mirrors the at-rest renderer: the wrapper
 * flex-aligns an auto-height textarea for center/bottom slots and below-
 * glyph bands, and stretches it for top-anchored area slots.
 */
const SlotTextEditor = <M>(h: Html.H<M>, args: ObjectEditorArgs<M>) => {
  const { target, slot, value, style: canvasStyle } = args;
  const resolved = resolveTextSlot(slot, target, 1, { draftText: value, canvasStyle });
  const { rect, typography } = resolved;
  const placementName = textPlacementName(slot.placement);
  // Auto-size the textarea to its content so the flex wrapper can anchor the
  // text block exactly where the at-rest span sits (a textarea can't align
  // its own content vertically).
  const fitHeight = resolved.verticalAlign !== "top" || placementName === "below";
  return h.div
    .key("slot-text-editor")
    .attr("data-canvas-text-editor", target.id)
    .attr("data-canvas-text-slot", placementName)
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
      h.textarea
        .attr("aria-label", "Object text")
        .attr("placeholder", "Add text")
        .attr("rows", "1")
        .value(value)
        .on("input", ({ value: next }) => args.onChange(next))
        .on("blur", () => args.onCommit())
        .on("keydown", commitCancelKey(args, true), { preventDefault: true })
        .onMount(SeatTextEditor({
          value,
          selectOnFocus: true,
          fitMinHeightPx: fitHeight ? slotLineHeightPx(typography) : null,
        }))
        .style({
          display: "block",
          width: "100%",
          height: fitHeight ? undefined : "100%",
          // No border, no background, no padding — the object underneath is
          // the trim (D14: no dimming, no visual jump).
          background: "transparent",
          border: "none",
          outline: "none",
          resize: "none",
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
          // one place in-text selection must work.
          userSelect: "text",
          webkitUserSelect: "text",
        }),
    );
};

export const TextEditingOverlay = <M>(h: Html.H<M>, args: TextEditingOverlayArgs<M>) => {
  const { state, document: board, zoom, style } = args;
  const target = objectTextEditTarget(state, board);
  const targetDef = target ? objectDefFor(target) : undefined;
  const targetSlot = targetDef?.textSlot;
  const objectArgs = (object: InteractiveCanvasObject, slot: TextSlot): ObjectEditorArgs<M> => ({
    target: object,
    slot,
    value: state.objectTextEditValue,
    style,
    onChange: args.onChangeObjectText,
    onCommit: args.onCommitObjectText,
    onCancel: args.onCancelObjectText,
  });
  const objectEditor = !target || !targetSlot
    ? null
    : target.type === "section"
      ? SectionTitleEditor(h, {
          ...objectArgs(target, targetSlot),
          zoom,
          depth: args.sectionDepths?.get(target.id) ?? 1,
        })
      : targetDef?.textEditing.markdown
        ? MarkdownSlotTextEditor(h, {
            key: target.id,
            props: { target, value: state.objectTextEditValue, style },
            onEmit: {
              Changed: ({ value }) => args.onChangeObjectText(value),
              ChangedComposition: ({ composing }) => args.onChangeObjectTextComposition(composing),
              RequestedCommit: () => args.onCommitObjectText(),
            },
          })
        : SlotTextEditor(h, objectArgs(target, targetSlot));

  const labelPoint = state.labelEditConnectionId ? labelEditPoint(state, board, style) : null;
  // The connector label input is a stage mark in the board's colors
  // (decision 56): ink frame and text on the board surface.
  const marks = stageMarkColors(style);
  const labelEditor = labelPoint === null
    ? null
    : h.input
      .key("connector-label-editor")
      .attr("aria-label", "Connector label")
      .attr("data-canvas-chrome", "true")
      .value(state.labelEditValue)
      .on("input", ({ value }) => args.onChangeLabel(value))
      .on("blur", () => args.onCommitLabel())
      .on("keydown", commitCancelKey({ onCommit: args.onCommitLabel, onCancel: args.onCancelLabel }, false), {
        preventDefault: true,
      })
      .onMount(SeatTextEditor({ value: state.labelEditValue, selectOnFocus: false, fitMinHeightPx: null }))
      .style({
        position: "absolute",
        left: `${labelPoint.x}px`,
        top: `${labelPoint.y}px`,
        transform: `translate(-50%, -50%) scale(${1 / zoom})`,
        // The worldOverlay container is pointer-events: none (inherited),
        // so mouse interaction must be re-enabled on the input itself.
        pointerEvents: "auto",
        minWidth: "80px",
        maxWidth: "220px",
        border: `1.5px solid ${marks.ink}`,
        borderRadius: flat.base["radius.pill"],
        padding: "2px 8px",
        fontSize: flat.base["font.size.ui-2xs"],
        fontWeight: String(flat.base["font.weight.semibold"]),
        textAlign: "center",
        background: marks.surface,
        color: marks.ink,
        outline: "none",
        // The stage root is user-select: none — the active editor is the
        // one place in-text selection must work.
        userSelect: "text",
        webkitUserSelect: "text",
      });

  return [objectEditor, labelEditor] as const;
};
