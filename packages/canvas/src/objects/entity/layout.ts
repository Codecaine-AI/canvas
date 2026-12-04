/**
 * layoutEntityCard: the one layout of an entity card.
 *
 * A pure function from an entity's content (name, stereotype, rows, methods,
 * collapsed) to every size and position the card needs: the card box, the
 * head, the collapsed pill, each row's box and the y of its left and right
 * wire ends. The Effect UI view (./def.ts) and the static renderer
 * (render/static-svg.ts) both draw from it, through the one draw list in
 * ./drawing.ts, and the router reads its row ends (connectors/row-endpoints.ts).
 * So the two renderers and the wires cannot disagree about where a row is.
 *
 * The card sizes itself. Its width is the measured text of its widest line,
 * through @codecaine-ai/text-measure (theme/text-measure.ts), rounded up to
 * the 20px agent grid so two measuring backends land on one width. Every row
 * has one fixed height, so a wire end finds its row without a DOM read. An
 * entity's stored `geometry` gives the card its top-left corner only: the
 * size comes from here (entityCardBounds), and the writers store the same
 * size back (session/tools/operations/auto-size.ts).
 *
 * All positions are card-local px: (0, 0) is the card's top-left corner.
 * Node-safe; no DOM.
 */
import type { CanvasBounds, CanvasPoint } from "../../state/geometry";
import type { CanvasEntityRow, CanvasEntityRowKey, InteractiveCanvasObject } from "../../state/schema";
import { CANVAS_MONO_FONT_STACK } from "../../theme/fonts";
import { measureWidth, type FontSpec } from "../../theme/text-measure";
import type { LocalRect } from "../text-slots";

/** The entity fields the layout reads. An `InteractiveCanvasObject` is one. */
export type EntityCardContent = Pick<
  InteractiveCanvasObject,
  "text" | "stereotype" | "rows" | "methods" | "collapsed"
>;

/**
 * Entity card metrics, in px. The row height, the 13px code text and the 16px
 * head tile are the Docs state-shape block's (`--docs-shape-row-min-height`,
 * `--docs-shape-text-size`, `[data-ref-tile]`).
 */
export const ENTITY_CARD = {
  /** The card never draws narrower than this. */
  minWidthPx: 160,
  /** Widths round up to this step: the agent grid (session/tools/grid.ts AGENT_GRID). */
  widthStepPx: 20,
  cornerRadiusPx: 6,
  borderWidthPx: 1,
  /** Left and right inset of every line. */
  padXPx: 12,
  /** Head height without and with a stereotype line. */
  headHeightPx: 36,
  headWithStereotypeHeightPx: 48,
  /** The stereotype line's center, and the name line's center under it. */
  stereotypeCenterYPx: 14,
  nameUnderStereotypeCenterYPx: 31,
  /** The head tile: a rounded square with the braces glyph. */
  tileSizePx: 16,
  tileRadiusPx: 3,
  tileGlyphFontSizePx: 10,
  /** Gap between the tile, the name and the toggle. */
  headGapPx: 8,
  /** The collapse toggle's box (the chevron sits inside it). */
  toggleSizePx: 12,
  ruleWidthPx: 1,
  /** One row. Fixed, so a wire end finds its row by index. */
  rowHeightPx: 28,
  /** Room over the first row and under the last one of a compartment. */
  compartmentPadYPx: 4,
  /** A key badge: its height, its inner inset and the gap to the name. */
  badgeHeightPx: 16,
  badgePadXPx: 4,
  badgeRadiusPx: 3,
  badgeGapPx: 8,
  /** Gap between the name column and the type column. */
  columnGapPx: 16,
  /** The collapsed pill. */
  pillHeightPx: 32,
  pillPadXPx: 10,
  fontSizePx: 13,
  nameFontWeight: 500,
  typeFontWeight: 400,
  titleFontWeight: 600,
  stereotypeFontSizePx: 10,
  stereotypeFontWeight: 500,
  badgeFontSizePx: 9,
  badgeFontWeight: 600,
} as const;

const font = (size: number, weight: number): FontSpec => ({ family: CANVAS_MONO_FONT_STACK, size, weight });

const TITLE_FONT = font(ENTITY_CARD.fontSizePx, ENTITY_CARD.titleFontWeight);
const NAME_FONT = font(ENTITY_CARD.fontSizePx, ENTITY_CARD.nameFontWeight);
const TYPE_FONT = font(ENTITY_CARD.fontSizePx, ENTITY_CARD.typeFontWeight);
const STEREOTYPE_FONT = font(ENTITY_CARD.stereotypeFontSizePx, ENTITY_CARD.stereotypeFontWeight);
const BADGE_FONT = font(ENTITY_CARD.badgeFontSizePx, ENTITY_CARD.badgeFontWeight);

/** How a run of a field type paints: a type name, a quoted literal, or punctuation. */
export type EntityTypeRunKind = "type" | "string" | "punctuation";

export interface EntityTypeRun {
  readonly text: string;
  readonly kind: EntityTypeRunKind;
}

/** A quoted literal, a run of punctuation, a run of spaces, or anything else (a type name). */
const TYPE_RUN = /("[^"]*"|'[^']*'|`[^`]*`)|([|&<>[\]{}(),;:=?]+)|(\s+)|([^\s"'`|&<>[\]{}(),;:=?]+)/g;

/**
 * A field type as written, with every whitespace run one space and the ends
 * trimmed: the text both renderers paint and the layout measures.
 */
export function entityTypeText(type: string | undefined): string {
  return (type ?? "").replace(/\s+/g, " ").trim();
}

/**
 * A field type split into the runs the card colors the way an editor colors a
 * TypeScript type: a quoted literal as a string, operators and brackets as
 * punctuation, and every other word as a type. Spaces join the run before
 * them, so the runs concatenate back to `entityTypeText(type)`.
 */
export function entityTypeRuns(type: string | undefined): EntityTypeRun[] {
  const text = entityTypeText(type);
  const runs: Array<{ text: string; kind: EntityTypeRunKind }> = [];
  for (const match of text.matchAll(TYPE_RUN)) {
    const [whole, quoted, punctuation, space] = match;
    if (space !== undefined) {
      const last = runs[runs.length - 1];
      if (last) last.text += space;
      continue;
    }
    const kind: EntityTypeRunKind = quoted !== undefined ? "string" : punctuation !== undefined ? "punctuation" : "type";
    const last = runs[runs.length - 1];
    // Neighbors of one kind merge only when no space parted them.
    if (last && last.kind === kind && !last.text.endsWith(" ")) last.text += whole;
    else runs.push({ text: whole, kind });
  }
  return runs;
}

/** A text line's start: its left x and the y of its vertical center. */
export interface EntityTextAnchor {
  readonly x: number;
  readonly centerY: number;
}

export interface EntityRowLayout {
  /** The row id a wire end names (`CanvasConnectionEndpoint.rowId`). */
  readonly id: string;
  readonly index: number;
  /** The row's full-width box. */
  readonly rect: LocalRect;
  /** The y of the row's wire ends: the row's vertical center. */
  readonly anchorY: number;
  /** Where a wire on the card's left edge meets the row. */
  readonly left: CanvasPoint;
  /** Where a wire on the card's right edge meets the row. */
  readonly right: CanvasPoint;
  /** The key badge, when the row carries a key. */
  readonly badge: { readonly rect: LocalRect; readonly text: CanvasEntityRowKey } | null;
  /** The field name. `optional` paints `?` right after it, at `optionalX`. */
  readonly name: EntityTextAnchor & { readonly text: string; readonly optional: boolean; readonly optionalX: number };
  /** The field type, colored by run, or null when the row names none. */
  readonly type: (EntityTextAnchor & { readonly text: string; readonly runs: readonly EntityTypeRun[] }) | null;
}

export interface EntityMethodLayout {
  readonly index: number;
  readonly rect: LocalRect;
  readonly text: EntityTextAnchor & { readonly text: string };
}

export interface EntityCardLayout {
  readonly collapsed: boolean;
  /** The card's drawn size: the pill when collapsed, else the full card. */
  readonly size: { readonly width: number; readonly height: number };
  /** The expanded card's head box, or null when collapsed. */
  readonly header: LocalRect | null;
  /** The collapsed pill's box, or null when expanded. */
  readonly pill: LocalRect | null;
  /** What the collapsed pill reads: `{} name · N cols`. Set in both states (the toggle's label names it). */
  readonly pillLabel: string;
  /** The head tile with the braces glyph. */
  readonly tile: LocalRect;
  /** The entity name beside the tile. */
  readonly title: EntityTextAnchor & { readonly text: string };
  /** The stereotype label over the name (`«table»`), or null. */
  readonly stereotype: (EntityTextAnchor & { readonly text: string }) | null;
  /** The collapsed pill's column count (`· 3 cols`), or null when expanded. */
  readonly count: (EntityTextAnchor & { readonly text: string }) | null;
  /** The collapse toggle's box, at the right end of the head or the pill. */
  readonly toggle: LocalRect;
  /** One per field, in display order. Empty when collapsed: a row wire then falls back to the card edge. */
  readonly rows: readonly EntityRowLayout[];
  /** The y of the rule over the methods compartment, or null when there is none. */
  readonly methodsRuleY: number | null;
  /** One per method. Empty when collapsed or when the entity has none. */
  readonly methods: readonly EntityMethodLayout[];
}

function ceilToStep(value: number, step: number): number {
  return Math.ceil(value / step - 1e-9) * step;
}

/** The pill's column count: `1 col`, `3 cols`. */
function columnCountText(count: number): string {
  return `${count} ${count === 1 ? "col" : "cols"}`;
}

function collapsedLayout(name: string, rowCount: number): EntityCardLayout {
  const c = ENTITY_CARD;
  const centerY = c.pillHeightPx / 2;
  const count = `· ${columnCountText(rowCount)}`;
  const titleX = c.pillPadXPx + c.tileSizePx + c.headGapPx;
  const countX = titleX + measureWidth(name, TITLE_FONT) + c.headGapPx;
  const toggleX = countX + measureWidth(count, TYPE_FONT) + c.headGapPx;
  // A pill hugs its text: no grid step, so a short name stays a small pill.
  const width = Math.ceil(toggleX + c.toggleSizePx + c.pillPadXPx);
  const size = { width, height: c.pillHeightPx };
  return {
    collapsed: true,
    size,
    header: null,
    pill: { x: 0, y: 0, ...size },
    pillLabel: `{} ${name} ${count}`,
    tile: { x: c.pillPadXPx, y: centerY - c.tileSizePx / 2, width: c.tileSizePx, height: c.tileSizePx },
    title: { x: titleX, centerY, text: name },
    stereotype: null,
    count: { x: countX, centerY, text: count },
    toggle: {
      x: width - c.pillPadXPx - c.toggleSizePx,
      y: centerY - c.toggleSizePx / 2,
      width: c.toggleSizePx,
      height: c.toggleSizePx,
    },
    rows: [],
    methodsRuleY: null,
    methods: [],
  };
}

/**
 * The layout of an entity card: see the module doc. `entity.collapsed` picks
 * the pill; otherwise every row is laid out.
 */
export function layoutEntityCard(entity: EntityCardContent): EntityCardLayout {
  const c = ENTITY_CARD;
  const name = entity.text;
  const rows: readonly CanvasEntityRow[] = entity.rows ?? [];
  if (entity.collapsed) return collapsedLayout(name, rows.length);

  const methods = entity.methods ?? [];
  const stereotypeText = entity.stereotype ? `«${entity.stereotype}»` : null;
  const headHeight = stereotypeText ? c.headWithStereotypeHeightPx : c.headHeightPx;
  const nameCenterY = stereotypeText ? c.nameUnderStereotypeCenterYPx : headHeight / 2;
  const titleX = c.padXPx + c.tileSizePx + c.headGapPx;

  // Columns: the key badges (when any row carries one), the names, the types.
  const badgeWidths = rows.map((row) => (row.key ? measureWidth(row.key, BADGE_FONT) + c.badgePadXPx * 2 : 0));
  const badgeColumn = Math.max(0, ...badgeWidths);
  const nameX = c.padXPx + (badgeColumn > 0 ? badgeColumn + c.badgeGapPx : 0);
  const nameWidths = rows.map((row) => measureWidth(row.name, NAME_FONT));
  const optionalWidth = measureWidth("?", NAME_FONT);
  const nameColumn = Math.max(0, ...rows.map((row, index) => nameWidths[index]! + (row.optional ? optionalWidth : 0)));
  const typeTexts = rows.map((row) => entityTypeText(row.type));
  const typeColumn = Math.max(0, ...typeTexts.map((text) => (text === "" ? 0 : measureWidth(text, TYPE_FONT))));
  const typeX = nameX + nameColumn + c.columnGapPx;

  const headWidth =
    titleX +
    Math.max(measureWidth(name, TITLE_FONT), stereotypeText ? measureWidth(stereotypeText, STEREOTYPE_FONT) : 0) +
    c.headGapPx +
    c.toggleSizePx +
    c.padXPx;
  const rowsWidth = rows.length === 0 ? 0 : (typeColumn > 0 ? typeX + typeColumn : nameX + nameColumn) + c.padXPx;
  const methodsWidth = Math.max(0, ...methods.map((method) => measureWidth(method, TYPE_FONT))) + c.padXPx * 2;
  const width = ceilToStep(
    Math.max(c.minWidthPx, headWidth, rowsWidth, methods.length > 0 ? methodsWidth : 0),
    c.widthStepPx,
  );

  const rowsTop = headHeight + c.compartmentPadYPx;
  const rowLayouts: EntityRowLayout[] = rows.map((row, index) => {
    const y = rowsTop + index * c.rowHeightPx;
    const anchorY = y + c.rowHeightPx / 2;
    const typeText = typeTexts[index]!;
    return {
      id: row.id,
      index,
      rect: { x: 0, y, width, height: c.rowHeightPx },
      anchorY,
      left: { x: 0, y: anchorY },
      right: { x: width, y: anchorY },
      badge: row.key
        ? {
            rect: { x: c.padXPx, y: anchorY - c.badgeHeightPx / 2, width: badgeWidths[index]!, height: c.badgeHeightPx },
            text: row.key,
          }
        : null,
      name: {
        x: nameX,
        centerY: anchorY,
        text: row.name,
        optional: row.optional === true,
        optionalX: nameX + nameWidths[index]!,
      },
      type: typeText === "" ? null : { x: typeX, centerY: anchorY, text: typeText, runs: entityTypeRuns(row.type) },
    };
  });

  const rowsBottom = rowsTop + rows.length * c.rowHeightPx + c.compartmentPadYPx;
  const methodsRuleY = methods.length > 0 ? rowsBottom : null;
  const methodsTop = rowsBottom + c.ruleWidthPx + c.compartmentPadYPx;
  const methodLayouts: EntityMethodLayout[] = methods.map((method, index) => {
    const y = methodsTop + index * c.rowHeightPx;
    return {
      index,
      rect: { x: 0, y, width, height: c.rowHeightPx },
      text: { x: c.padXPx, centerY: y + c.rowHeightPx / 2, text: method },
    };
  });
  const height =
    methods.length > 0 ? methodsTop + methods.length * c.rowHeightPx + c.compartmentPadYPx : rowsBottom;

  return {
    collapsed: false,
    size: { width, height },
    header: { x: 0, y: 0, width, height: headHeight },
    pill: null,
    pillLabel: `{} ${name} · ${columnCountText(rows.length)}`,
    tile: { x: c.padXPx, y: nameCenterY - c.tileSizePx / 2, width: c.tileSizePx, height: c.tileSizePx },
    title: { x: titleX, centerY: nameCenterY, text: name },
    stereotype: stereotypeText ? { x: titleX, centerY: c.stereotypeCenterYPx, text: stereotypeText } : null,
    count: null,
    toggle: {
      x: width - c.padXPx - c.toggleSizePx,
      y: nameCenterY - c.toggleSizePx / 2,
      width: c.toggleSizePx,
      height: c.toggleSizePx,
    },
    rows: rowLayouts,
    methodsRuleY,
    methods: methodLayouts,
  };
}

/** Whether `object` draws as an entity card. */
export function isEntity(object: Pick<InteractiveCanvasObject, "type">): boolean {
  return object.type === "entity";
}

/**
 * The world box an entity card draws in: its stored top-left corner and the
 * size its layout gives (the pill when collapsed).
 */
export function entityCardBounds(object: InteractiveCanvasObject): CanvasBounds {
  const { size } = layoutEntityCard(object);
  return { x: object.geometry.x, y: object.geometry.y, width: size.width, height: size.height };
}

/**
 * The object patch that flips an entity card between its rows and its pill:
 * the new `collapsed` (an own `undefined` clears it, the stored spelling of an
 * expanded card) and the box the flipped card draws in. The top-left corner
 * is held, so the card opens downward from its head.
 */
export function entityCollapsePatch(
  object: InteractiveCanvasObject,
): Pick<InteractiveCanvasObject, "collapsed" | "geometry"> {
  const collapsed = object.collapsed ? undefined : true;
  return { collapsed, geometry: entityCardBounds({ ...object, collapsed }) };
}

/**
 * The world point where a wire on `side` meets row `rowId` of `object`, or
 * null when the end has no row to attach to: the object is not an entity, the
 * card is collapsed, or no row has that id. A null end falls back to the card
 * edge (connectors/row-endpoints.ts).
 */
export function entityRowAnchorPoint(
  object: InteractiveCanvasObject,
  rowId: string,
  side: "left" | "right",
): CanvasPoint | null {
  if (!isEntity(object)) return null;
  const row = layoutEntityCard(object).rows.find((candidate) => candidate.id === rowId);
  if (!row) return null;
  const local = row[side];
  return { x: object.geometry.x + local.x, y: object.geometry.y + local.y };
}
