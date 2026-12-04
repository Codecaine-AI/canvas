"use client";

import type { CanvasColor } from "./colors";
import type {
  CanvasEntityRow,
  CanvasIconGlyph,
  CanvasShapeDirection,
  InteractiveCanvasObjectType,
} from "./object-types";
import type { CanvasObjectStyle } from "./style";

export type CanvasGeometry = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type InteractiveCanvasObject = {
  id: string;
  type: InteractiveCanvasObjectType;
  /**
   * The object's main text — its name, or a sticky's body
   * (OBJECT-DEF-OVERHAUL.md D3/D11) — replaces the legacy
   * `label`/`body`/`title` trio; a shape, icon, or section may add one fact in
   * `detail` below. The kind decides rendering:
   * sections render it as the header title chip, stickies render simple
   * markdown (D18), shapes render it in their declared text slot
   * (objects/text-slots.ts). May be empty (a fresh sticky has no text yet).
   * Connections keep their own
   * separate `label`.
   */
  text: string;
  /**
   * A one-line fact older boards stored under `text` (the name). Kept readable so those boards open and
   * save back unchanged, but it never renders and no tool writes it: a node shows its name only, and extra
   * context goes in a sticky note next to it. Stickies never carry one.
   */
  detail?: string | undefined;
  /**
   * The object's ONE color pick (P1, OBJECT-DEF-OVERHAUL.md D1/D12/D17) —
   * a swatch id from the closed 10-id roster (state/schema/colors.ts). The
   * def's `colorRole` decides how the pick renders (shape fill+border /
   * sticky fill / section tint+chip — palette.ts role tables). Absent =
   * the kind's first-use default (sticky → "yellow", section → "gray",
   * everything else → "gray").
   */
  color?: CanvasColor | undefined;
  parentId?: string | null | undefined;
  geometry: CanvasGeometry;
  style?: CanvasObjectStyle | undefined;
  layout?: {
    mode: "free" | "row" | "column" | "stack";
    padding?: number | undefined;
    gap?: number | undefined;
  } | undefined;
  /**
   * `type: "section"` only (W2). `locked` is a two-mode section lock,
   * enforced in stage/editor/pipeline/core.ts — `"background"` locks the section frame
   * only (children stay movable); `"all"` also locks every descendant object
   * against drag/resize. (The old section `tint` field died in the P1 color
   * cutover — sections color through `color` like every other kind.)
   */
  locked?: "all" | "background" | undefined;
  /**
   * Pointing direction for direction-aware shapes (W2, generalized W5):
   * `arrow-shape` accepts "left" | "right" (soft-default "right" when
   * omitted/invalid); `triangle` accepts "up" | "down" (soft-default "up").
   * Absent/ignored for every other type.
   */
  direction?: CanvasShapeDirection | undefined;
  /** `type: "sticky"` only (W2) — rendered bottom-left at 12px/40% black. */
  author?: string | undefined;
  /**
   * Glyph selector, one of the roster ids in `CanvasIconGlyph`. Valid on
   * `type: "icon"` and `type: "section"`, ignored on every other kind:
   *  - icon (W5): REQUIRED. Missing/unknown is a hard validation error,
   *    since an icon object with no glyph can't be rendered at all.
   *  - section: OPTIONAL header icon, drawn before the title in the header
   *    chip. An unknown id is dropped with a warning (the section still
   *    renders, just without an icon).
   */
  icon?: CanvasIconGlyph | undefined;
  /**
   * `type: "entity"` only. A small label over the name in the card head, such
   * as `table` or `struct`.
   */
  stereotype?: string | undefined;
  /**
   * `type: "entity"` only: the field rows in display order. The validator
   * gives every entity a `rows` array (empty when the board has none), and
   * drops the field from every other type.
   */
  rows?: CanvasEntityRow[] | undefined;
  /**
   * `type: "entity"` only: an optional methods compartment under the rows,
   * for a UML class. Absent draws no compartment.
   */
  methods?: string[] | undefined;
  /**
   * `type: "entity"` only. True draws the collapsed pill, and row wires fall
   * back to the card edge. Absent or false draws every row.
   */
  collapsed?: boolean | undefined;
  /** `type: "entity"` only: a link to a full Docs state-shape block for the record. */
  stateShapeRef?: string | undefined;
};
