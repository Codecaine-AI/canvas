"use client";

export type InteractiveCanvasObjectType =
  // W6 — "rectangle" replaces the legacy "container" type: a dumb rounded-rect
  // shape with no children. Sections are the only grouping object now.
  | "rectangle"
  | "process"
  | "decision"
  | "sticky"
  // W2 — FigJam sections + V2 Flow shape vocabulary:
  | "section"
  | "arrow-shape"
  | "predefined-process"
  // The universal shape core (operational-maps surface trim): eight placeable
  // marks readable without a legend, plus section/sticky/icon. Icons carry the
  // semantic vocabulary (objects/shapes/icon/icon-glyphs.ts roster).
  | "ellipse"
  | "triangle"
  | "octagon"
  | "icon"
  // The data-model family: a record drawn as a title and field rows, styled
  // like the Docs state-shape block. It is the one type that holds rows and
  // collapses (objects/entity/layout.ts).
  | "entity";

/** The key badge an entity row can carry: primary key, foreign key or both. */
export const CANVAS_ENTITY_ROW_KEYS = ["PK", "FK", "PK FK"] as const;

export type CanvasEntityRowKey = (typeof CANVAS_ENTITY_ROW_KEYS)[number];

const CANVAS_ENTITY_ROW_KEY_SET: ReadonlySet<string> = new Set(CANVAS_ENTITY_ROW_KEYS);

export function isCanvasEntityRowKey(value: unknown): value is CanvasEntityRowKey {
  return typeof value === "string" && CANVAS_ENTITY_ROW_KEY_SET.has(value);
}

/** One field row of a `type: "entity"` object, in display order. */
export type CanvasEntityRow = {
  /**
   * Unique in the entity. It stays fixed when the row is renamed or moved, so
   * a wire attaches by this id (`CanvasConnectionEndpoint.rowId`), not by name.
   */
  id: string;
  /** The field name. */
  name: string;
  /** The field type, as written. A quoted literal paints in the string color. */
  type?: string | undefined;
  /** Draws a key badge at the row start. */
  key?: CanvasEntityRowKey | undefined;
  /** True draws `?` after the name. */
  optional?: boolean | undefined;
};

// (The legacy color enums — InteractiveCanvasTone, CanvasPaletteToken,
// CanvasSectionTint — died in the P1 color cutover, OBJECT-DEF-OVERHAUL.md
// D1/D10: color is now the single `color?: CanvasColor` pick, see
// state/schema/colors.ts.)

/**
 * Directional field shared by every direction-aware shape (W5). Individual
 * types only accept a subset of these 4 values — see `direction` on
 * `InteractiveCanvasObject` and the per-type soft-default validation in
 * `validateInteractiveCanvasDocument` (arrow-shape: "left" | "right",
 * default "right"; triangle: "up" | "down", default "up").
 */
export type CanvasShapeDirection = "left" | "right" | "up" | "down";

/**
 * Arrow-shape pointing direction (W2). Kept as a back-compat alias of the
 * generalized `CanvasShapeDirection` (W5) for any external reference to
 * this name; arrow-shape's own accepted values are still just left|right.
 */
export type CanvasArrowShapeDirection = CanvasShapeDirection;

/**
 * Icon glyph selector for `type: "icon"` (and a section's header icon) — the
 * single source of truth for the glyph roster, in roster order: the 30
 * operational-map glyphs, then the generic additions, then the `brand-*`
 * logos. objects/shapes/icon/icon-glyphs.ts derives ICON_GLYPH_IDS from this
 * list and holds the glyph registry (labels, categories, per-pack geometry)
 * beside the icon object def. Generic ids draw an outline glyph (Nucleo or
 * Tabler per the theme's icon pack); brand ids draw a filled Simple Icons
 * logo. Ids are persisted in documents: add freely, never rename or remove.
 */
export const CANVAS_ICON_GLYPHS = [
  // The operational-map corpus (Nucleo glyphs in the default pack).
  "agent",
  "model",
  "human",
  "orchestrator",
  "memory",
  "knowledge",
  "queue",
  "server",
  "terminal",
  "config",
  "api",
  "message",
  "send",
  "event",
  "guardrail",
  "monitor",
  "judge",
  "document",
  "documents",
  "activity",
  "archive",
  "key",
  "coin",
  "package",
  "voice",
  "search",
  "tool",
  "wait",
  "lock",
  "eval",
  // Generic additions (Tabler outline glyphs in both packs).
  "database",
  "brain",
  "function",
  "container",
  "cloud",
  "network",
  "globe",
  "webhook",
  "branch",
  "pull-request",
  "merge",
  "commit",
  "cache",
  "schedule",
  "code-file",
  "folder",
  "users",
  "browser",
  "desktop",
  "laptop",
  "mobile",
  "plug",
  "dashboard",
  "chart",
  "gauge",
  "bell",
  "mail",
  "loop",
  "code",
  "bug",
  "cpu",
  "layers",
  "table",
  "link",
  "route",
  "filter",
  // Brand logos (Simple Icons, filled).
  "brand-postgres",
  "brand-sqlite",
  "brand-redis",
  "brand-mongodb",
  "brand-docker",
  "brand-kubernetes",
  "brand-github",
  "brand-git",
  "brand-anthropic",
  "brand-claude",
  "brand-huggingface",
  "brand-ollama",
  "brand-bun",
  "brand-node",
  "brand-typescript",
  "brand-python",
  "brand-go",
  "brand-rust",
  "brand-react",
  "brand-nextjs",
  "brand-vite",
  "brand-electron",
  "brand-vercel",
  "brand-cloudflare",
  "brand-supabase",
  "brand-terraform",
  "brand-kafka",
  "brand-linear",
  "brand-figma",
] as const;

export type CanvasIconGlyph = (typeof CANVAS_ICON_GLYPHS)[number];
