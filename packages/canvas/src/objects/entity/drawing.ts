/**
 * The entity card's draw list: the SVG primitives of one card, in paint
 * order and in card-local px, built from layoutEntityCard's result and the
 * Dark+ tokens.
 *
 * Both renderers paint exactly this list. The Effect UI view (./def.ts) maps
 * each primitive to an inline-SVG element; the static renderer
 * (render/static-svg.ts) writes the same elements as markup under a
 * translate to the card's corner. Each element carries its `part` name as
 * `data-entity-part`, so a test can read the two renders back and compare
 * them (render/__tests__/entity-parity.test.ts).
 *
 * Pure and Node-safe.
 */
import { ENTITY_CARD_TOKENS, type EntityCardTokens } from "../../theme/entity-tokens";
import { CANVAS_MONO_FONT_STACK_SVG } from "../../theme/fonts";
import type { LocalRect } from "../text-slots";
import { ENTITY_CARD, type EntityCardLayout, type EntityTextAnchor } from "./layout";

interface PrimitiveBase {
  /** What the element is: "panel", "tile", "row-name", and so on. */
  readonly part: string;
  /** The row the element belongs to, for the parts of a row. */
  readonly rowId?: string | undefined;
}

export interface EntityRectPrimitive extends PrimitiveBase {
  readonly kind: "rect";
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rx?: number | undefined;
  readonly fill: string;
  readonly stroke?: string | undefined;
  readonly strokeWidth?: number | undefined;
}

export interface EntityPathPrimitive extends PrimitiveBase {
  readonly kind: "path";
  readonly d: string;
  readonly stroke: string;
  readonly strokeWidth: number;
}

export interface EntityTextPrimitive extends PrimitiveBase {
  readonly kind: "text";
  readonly x: number;
  /** The y of the text's vertical center (`dominant-baseline: central`). */
  readonly y: number;
  readonly fontSize: number;
  readonly fontWeight: number;
  readonly anchor: "start" | "middle";
  /** The text's color, and the color of every run that names none. */
  readonly fill: string;
  /** The whole text. With `runs`, the runs concatenate to it. */
  readonly text: string;
  /** Colored runs, painted one after the other. Absent paints `text` in `fill`. */
  readonly runs?: ReadonlyArray<{ readonly text: string; readonly fill: string }> | undefined;
}

export type EntityPrimitive = EntityRectPrimitive | EntityPathPrimitive | EntityTextPrimitive;

/** The font every card text paints in: the canvas mono stack, in its SVG-attribute form. */
export const ENTITY_CARD_FONT_FAMILY = CANVAS_MONO_FONT_STACK_SVG;

/**
 * A draw-list number as both renderers write it: two decimals, no trailing
 * zeros, no "-0" (the static renderer's own number format).
 */
export function entityNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded === 0 ? 0 : rounded);
}

const center = (rect: LocalRect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });

/** The card's edge: a hairline centered half a border inside the box, as a CSS border-box border paints. */
function frame(part: string, rect: LocalRect, radius: number, tokens: EntityCardTokens): EntityRectPrimitive {
  const border = ENTITY_CARD.borderWidthPx;
  return {
    kind: "rect",
    part,
    x: rect.x + border / 2,
    y: rect.y + border / 2,
    width: Math.max(0, rect.width - border),
    height: Math.max(0, rect.height - border),
    rx: Math.max(0, radius - border / 2),
    fill: tokens.panel,
    stroke: tokens.border,
    strokeWidth: border,
  };
}

/** A full-width rule `y` px down the card, inside the hairline edge. */
function rule(part: string, y: number, width: number, tokens: EntityCardTokens): EntityRectPrimitive {
  const border = ENTITY_CARD.borderWidthPx;
  return {
    kind: "rect",
    part,
    x: border,
    y,
    width: Math.max(0, width - border * 2),
    height: ENTITY_CARD.ruleWidthPx,
    fill: tokens.rule,
  };
}

function label(
  part: string,
  at: EntityTextAnchor & { readonly text: string },
  fill: string,
  fontWeight: number,
  fontSize: number = ENTITY_CARD.fontSizePx,
): EntityTextPrimitive {
  return { kind: "text", part, x: at.x, y: at.centerY, fontSize, fontWeight, anchor: "start", fill, text: at.text };
}

/**
 * The toggle's chevron in its box: pointing down on an expanded card (the
 * rows are open) and right on a collapsed one.
 */
function chevron(box: LocalRect, collapsed: boolean, tokens: EntityCardTokens): EntityPathPrimitive {
  const n = entityNumber;
  const { x, y } = box;
  const d = collapsed
    ? `M${n(x + 4.5)} ${n(y + 3)}L${n(x + 7.5)} ${n(y + 6)}L${n(x + 4.5)} ${n(y + 9)}`
    : `M${n(x + 3)} ${n(y + 4.5)}L${n(x + 6)} ${n(y + 7.5)}L${n(x + 9)} ${n(y + 4.5)}`;
  return { kind: "path", part: "toggle", d, stroke: tokens.muted, strokeWidth: 1.5 };
}

/** The head tile and its braces glyph. */
function tile(layout: EntityCardLayout, tokens: EntityCardTokens): EntityPrimitive[] {
  const middle = center(layout.tile);
  return [
    { kind: "rect", part: "tile", ...layout.tile, rx: ENTITY_CARD.tileRadiusPx, fill: tokens.tile },
    {
      kind: "text",
      part: "tile-glyph",
      x: middle.x,
      y: middle.y,
      fontSize: ENTITY_CARD.tileGlyphFontSizePx,
      fontWeight: ENTITY_CARD.titleFontWeight,
      anchor: "middle",
      fill: tokens.tileGlyph,
      text: "{}",
    },
  ];
}

/**
 * The primitives of one entity card, in paint order: the panel, then the
 * head (tile, stereotype, name, toggle), then each row (key badge, name,
 * optional mark, type), then the methods. A collapsed card is its pill: the
 * panel, the tile, the name, the column count and the toggle.
 */
export function entityCardDrawing(
  layout: EntityCardLayout,
  tokens: EntityCardTokens = ENTITY_CARD_TOKENS,
): EntityPrimitive[] {
  const c = ENTITY_CARD;
  const box: LocalRect = { x: 0, y: 0, ...layout.size };

  if (layout.collapsed) {
    return [
      frame("pill", box, layout.size.height / 2, tokens),
      ...tile(layout, tokens),
      label("title", layout.title, tokens.punctuation, c.titleFontWeight),
      ...(layout.count ? [label("count", layout.count, tokens.muted, c.typeFontWeight)] : []),
      chevron(layout.toggle, true, tokens),
    ];
  }

  const parts: EntityPrimitive[] = [frame("panel", box, c.cornerRadiusPx, tokens)];
  if (layout.header) parts.push(rule("header-rule", layout.header.height - c.ruleWidthPx, layout.size.width, tokens));
  parts.push(...tile(layout, tokens));
  if (layout.stereotype) {
    parts.push(label("stereotype", layout.stereotype, tokens.muted, c.stereotypeFontWeight, c.stereotypeFontSizePx));
  }
  parts.push(label("title", layout.title, tokens.punctuation, c.titleFontWeight));
  parts.push(chevron(layout.toggle, false, tokens));

  for (const row of layout.rows) {
    if (row.badge) {
      const middle = center(row.badge.rect);
      parts.push(
        { kind: "rect", part: "row-key", rowId: row.id, ...row.badge.rect, rx: c.badgeRadiusPx, fill: tokens.badge },
        {
          kind: "text",
          part: "row-key-text",
          rowId: row.id,
          x: middle.x,
          y: middle.y,
          fontSize: c.badgeFontSizePx,
          fontWeight: c.badgeFontWeight,
          anchor: "middle",
          fill: tokens.keyword,
          text: row.badge.text,
        },
      );
    }
    parts.push({ ...label("row-name", row.name, tokens.key, c.nameFontWeight), rowId: row.id });
    if (row.name.optional) {
      parts.push({
        ...label("row-optional", { x: row.name.optionalX, centerY: row.name.centerY, text: "?" }, tokens.punctuation, c.nameFontWeight),
        rowId: row.id,
      });
    }
    if (row.type) {
      parts.push({
        ...label("row-type", row.type, tokens.type, c.typeFontWeight),
        rowId: row.id,
        runs: row.type.runs.map((run) => ({ text: run.text, fill: tokens[run.kind] })),
      });
    }
  }

  if (layout.methodsRuleY !== null) parts.push(rule("methods-rule", layout.methodsRuleY, layout.size.width, tokens));
  for (const method of layout.methods) {
    parts.push(label("method", method.text, tokens.method, c.typeFontWeight));
  }
  return parts;
}

/**
 * The SVG element name and attributes of one primitive, numbers formatted:
 * the one mapping both renderers write, so their elements match attribute
 * for attribute. A text's content (its `text`, or its `runs` as tspans) is
 * the renderer's to write.
 */
export function entityPrimitiveElement(primitive: EntityPrimitive): {
  readonly name: "rect" | "path" | "text";
  readonly attributes: ReadonlyArray<readonly [name: string, value: string]>;
} {
  const n = entityNumber;
  const data: Array<readonly [string, string]> = [["data-entity-part", primitive.part]];
  if (primitive.rowId !== undefined) data.push(["data-entity-row", primitive.rowId]);
  if (primitive.kind === "rect") {
    return {
      name: "rect",
      attributes: [
        ...data,
        ["x", n(primitive.x)],
        ["y", n(primitive.y)],
        ["width", n(primitive.width)],
        ["height", n(primitive.height)],
        ...(primitive.rx !== undefined && primitive.rx > 0 ? ([["rx", n(primitive.rx)]] as const) : []),
        ["fill", primitive.fill],
        ...(primitive.stroke !== undefined && primitive.strokeWidth !== undefined
          ? ([
              ["stroke", primitive.stroke],
              ["stroke-width", n(primitive.strokeWidth)],
            ] as const)
          : []),
      ],
    };
  }
  if (primitive.kind === "path") {
    return {
      name: "path",
      attributes: [
        ...data,
        ["d", primitive.d],
        ["fill", "none"],
        ["stroke", primitive.stroke],
        ["stroke-width", n(primitive.strokeWidth)],
        ["stroke-linecap", "round"],
        ["stroke-linejoin", "round"],
      ],
    };
  }
  return {
    name: "text",
    attributes: [
      ...data,
      ["x", n(primitive.x)],
      ["y", n(primitive.y)],
      ["fill", primitive.fill],
      ["font-family", ENTITY_CARD_FONT_FAMILY],
      ["font-size", n(primitive.fontSize)],
      ["font-weight", n(primitive.fontWeight)],
      ["text-anchor", primitive.anchor],
      ["dominant-baseline", "central"],
    ],
  };
}
