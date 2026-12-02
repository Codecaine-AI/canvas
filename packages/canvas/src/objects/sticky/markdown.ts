import type { Html } from "@effect/ui/html";
import { FIGJAM_CANVAS_STYLE } from "../../theme/canvas-style";
import { withAlpha } from "../../theme/color-math";
import type { StickyPaint } from "../../theme/palette";
import { codeKind } from "./code-kind";
import {
  parseStickyMarkdown,
  STICKY_MARKDOWN_MONO_FONT,
  STICKY_MARKDOWN_MONO_FONT_WEIGHT,
  stickyHeadingEm,
  type StickyMarkdownInlineToken,
  type StickyMarkdownLine,
} from "./markdown-editing";
import { STICKY_CODE_FONT_EM } from "./sticky-text";

/**
 * Minimal sticky markdown (D18) — just enough to style sticky text without a
 * style bar, shared by the at-rest renderer (sticky def) and the in-place
 * live preview editor. The draft string remains raw markdown while editing;
 * only this closed token model decides how that source is visually decorated.
 *
 * Scope, deliberately closed: H1–H3 (`#`/`##`/`###` line prefixes),
 * structural two-space indentation, `- ` bullets, `**bold**`, and inline
 * `` `code` ``. Nothing else — no links, no images, no tables (a heading line
 * is a heading, a bullet line is a bullet; inline marks apply within either).
 */

/**
 * A heading row's style: its em size under the style's `stickyHeadingScale`
 * (markdown-editing.ts stickyHeadingEm), bold. No line height of its own:
 * every row inherits the slot's px line box (CanvasStyle.stickyLineHeightPx),
 * so raw-source editing and at-rest markdown share one vertical budget.
 * The live editor (MarkdownSlotTextEditor) draws its headings the same way.
 */
function stickyHeadingStyle(level: 1 | 2 | 3, headingScale: number): Html.Style {
  return { fontSize: `${stickyHeadingEm(level, headingScale)}em`, fontWeight: "700" };
}

type StickyMarkdownLineAttrs = {
  "data-line-depth": string;
  "data-bullet"?: "true";
  "data-bullet-glyph"?: "1" | "2" | "3";
};

/**
 * Shared D14 line attributes for at-rest and live-editor line rendering.
 * Visual indentation clamps at depth 5, while bullet glyph buckets keep depth
 * 2+ visually stable.
 */
export function stickyMarkdownLineAttrs(line: StickyMarkdownLine): StickyMarkdownLineAttrs {
  const depth = line.depth;
  const attrs: StickyMarkdownLineAttrs = {
    "data-line-depth": String(Math.min(depth, 5)),
  };
  if (line.kind === "bullet") {
    attrs["data-bullet"] = "true";
    attrs["data-bullet-glyph"] = depth === 0 ? "1" : depth === 1 ? "2" : "3";
  }
  return attrs;
}

/**
 * Bold runs keep the sticky's own family: a host stylesheet (the docs
 * reader's `.docs-markdown strong` rule) must not repaint them in another
 * font than the one they were measured in.
 */
const STICKY_STRONG_STYLE: Html.Style = { fontFamily: "inherit" };

/**
 * Inline `code` chip tint on a paper sticky: the text color at this alpha.
 * Card stickies take their sticky paint's codeChip (theme/palette.ts).
 */
const STICKY_CODE_CHIP_ALPHA = 0.08;

/** Inline `code` chip tint on a paper sticky: the figjam text color at STICKY_CODE_CHIP_ALPHA (`rgba(0, 0, 0, 0.08)`). */
export const STICKY_CODE_CHIP_BACKGROUND = withAlpha(FIGJAM_CANVAS_STYLE.textColor, STICKY_CODE_CHIP_ALPHA);

/**
 * Inline `code` chip corner radius: 2px like every board corner, shared by the at-rest
 * chip here and the live editor's chip (MarkdownSlotTextEditor) so both
 * draw the same box.
 */
export const STICKY_CODE_CHIP_RADIUS = "2px";

/** How inline `code` paints: the chip body, and the text color per kind (null: the body text color). */
interface StickyCodePaint {
  background: string;
  text: StickyPaint["codeText"];
}

/** Inline pass: `**bold**` and `` `code` `` (no nesting), from the shared D18 tokens. */
const StickyMarkdownInline = <M>(
  h: Html.H<M>,
  tokens: readonly StickyMarkdownInlineToken[],
  code: StickyCodePaint,
) =>
  tokens.map((token) => {
    if (token.kind === "text") return token.leaf.text;
    if (token.kind === "strong") {
      return h.strong.key(token.content.key).style(STICKY_STRONG_STYLE).children(token.content.text);
    }
    return h.code
      .key(token.content.key)
      .style({
        fontFamily: STICKY_MARKDOWN_MONO_FONT,
        fontWeight: String(STICKY_MARKDOWN_MONO_FONT_WEIGHT),
        fontSize: `${STICKY_CODE_FONT_EM}em`,
        background: code.background,
        ...(code.text ? { color: code.text[codeKind(token.content.text)] } : null),
        borderRadius: STICKY_CODE_CHIP_RADIUS,
        padding: "0 0.15em",
      })
      .children(token.content.text);
  });

/** The D14 line attributes as a builder chain: depth, then the bullet pair. */
const withLineAttrs = <B extends { attr: (name: string, value: string | undefined) => B }>(
  builder: B,
  line: StickyMarkdownLine,
): B => {
  const attrs = stickyMarkdownLineAttrs(line);
  return builder
    .attr("data-line-depth", attrs["data-line-depth"])
    .attr("data-bullet", attrs["data-bullet"])
    .attr("data-bullet-glyph", attrs["data-bullet-glyph"]);
};

const StickyMarkdownLineView = <M>(
  h: Html.H<M>,
  line: StickyMarkdownLine,
  code: StickyCodePaint,
  headingScale: number,
) => {
  if (line.kind === "heading") {
    const level = line.headingLevel!;
    return withLineAttrs(
      h.span.class("interactive-canvas-sticky-line").attr("data-heading", String(level)),
      line,
    )
      .style(stickyHeadingStyle(level, headingScale))
      .children(...StickyMarkdownInline(h, line.inline, code));
  }
  // A blank line keeps its line box (nbsp) so at-rest paragraph spacing
  // matches the raw-source line count the editor shows (D14).
  return withLineAttrs(h.span.class("interactive-canvas-sticky-line"), line).children(
    ...(line.placeholder ? [line.placeholder.text] : StickyMarkdownInline(h, line.inline, code)),
  );
};

/**
 * Renders sticky `text` as the D18 markdown line stack (one span per line).
 * `codeBackground` tints inline `code` chips (a card sticky passes its
 * paint's codeChip), and `codeText` colors each chip's text by its kind
 * (StickyPaint.codeText).
 */
export const StickyMarkdown = <M>(
  h: Html.H<M>,
  {
    text,
    codeBackground = STICKY_CODE_CHIP_BACKGROUND,
    codeText = null,
    headingScale = 1,
  }: {
    text: string;
    codeBackground?: string | undefined;
    codeText?: StickyPaint["codeText"] | undefined;
    /** CanvasStyle.stickyHeadingScale (1 = the full heading scale). */
    headingScale?: number | undefined;
  },
) => {
  const code = { background: codeBackground, text: codeText };
  // Lines are position-stable within a render: each keys by its index.
  return parseStickyMarkdown(text).lines.map((line) =>
    StickyMarkdownLineView(h, line, code, headingScale).key(String(line.index)),
  );
};
