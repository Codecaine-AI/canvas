/**
 * Entity card colors: VS Code Dark+, the look of the Docs state-shape block
 * (docs-system StateShapeDocsBlock.ts). The card is a code surface, so it
 * stays dark on a light board and takes no color from the board theme or from
 * the object's color pick.
 *
 * The first six tokens are the Docs fallbacks, one to one:
 * - `panel`: the dark code surface (`--docs-panel` in dark mode).
 * - `tile`: the head tile (`--docs-fam-ref-solid`).
 * - `key`: a field name (`--syntax-key`).
 * - `type`: a field type (`--syntax-type`).
 * - `string`: a quoted literal in a type (`--syntax-string`).
 * - `punctuation`: type punctuation, the optional mark and the card's plain
 *   text (`--syntax-punctuation`, also the Dark+ editor foreground).
 *
 * The rest are Dark+ values the Docs block reads for the same parts, or
 * mixes of the tokens above, written as solid colors because the static
 * renderer paints no CSS `color-mix`.
 *
 * Pure constants; no imports.
 */
export const ENTITY_CARD_TOKENS = {
  panel: "#151b23",
  tile: "#6940a5",
  key: "#9cdcfe",
  type: "#4ec9b0",
  string: "#ce9178",
  punctuation: "#d4d4d4",
  /** The glyph on the head tile (`--docs-tile-glyph`). */
  tileGlyph: "#ffffff",
  /** A key badge's text: the Dark+ keyword color (`--syntax-keyword`), as PK and FK are SQL keywords. */
  keyword: "#569cd6",
  /** A method name: the Dark+ function color. */
  method: "#dcdcaa",
  /** The stereotype label and the collapsed pill's column count: punctuation at 60% over the panel. */
  muted: "#888a8d",
  /** The card's hairline edge: punctuation at 16% over the panel. */
  border: "#34393f",
  /** The rule under the head and over the methods: punctuation at 8% over the panel. */
  rule: "#242a31",
  /** A key badge's fill: punctuation at 12% over the panel (the Docs fold chip). */
  badge: "#2c3138",
} as const;

export type EntityCardTokens = typeof ENTITY_CARD_TOKENS;
