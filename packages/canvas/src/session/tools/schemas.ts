/**
 * The JSON Schema contract for every model-facing operation parameter.
 *
 * Each operation tool declares its fields from the payloads and patches below,
 * so the model reads shape, enums, and id format off the tool surface itself
 * rather than out of prose. What a schema can state — presence, type, roster
 * membership, geometry completeness — is stated here exactly once; everything
 * state-dependent belongs to the operation's validator.
 *
 * WIRE CONSTRAINTS — these are hard, and every addition to this file keeps
 * them:
 *
 * 1. Enums are `StringEnum` ONLY. They must serialize as a single `enum`, not
 *    as a union of consts (`anyOf: [{const}, …]`), which is what a plain
 *    `Type.Union(Type.Literal(…))` emits.
 * 2. Everything is INLINED. Providers are free to rebuild a tool's schema
 *    keeping only `properties` and `required`, which drops anything parked at
 *    the root — so there are no `$ref`s and no shared `$defs`. Reusing a
 *    constant below (`Point`, `Size`, `Endpoint`, …) copies its shape into the
 *    tool's schema; it never emits a reference.
 * 3. `Seal` / `Patch` conventions hold: a payload rejects unknown keys, and a
 *    patch additionally demands at least one field.
 *
 * Each payload and patch is exported twice under one name — the TypeBox schema
 * for `fields`, and the `Static` type for the validators and mutators that
 * consume the parsed arguments.
 */
import { StringEnum, Type } from "@mariozechner/pi-ai";
import type { Static, TSchema } from "@mariozechner/pi-ai";

import {
  CANVAS_CARDINALITIES,
  CANVAS_COLORS,
  CANVAS_ENTITY_ROW_KEYS,
  CANVAS_ICON_GLYPHS,
} from "../../state/schema";

import { NAME_TARGET_WORDS } from "../../board/text-rules";
import { SHAPE_OBJECT_TYPES } from "../perception/op-surface";
import { BRAND_GLYPH_PREFIX } from "./glyph-names";
import { PlaceableType } from "./placeable-types";

/** Sealed objects reject unknown keys outright, which is what keeps a payload
 * from carrying a `type` an operation already implies. */
const Seal = { additionalProperties: false } as const;

/** Patches are sealed and must carry at least one field, so an update always
 * asks for something. */
const Patch = { additionalProperties: false, minProperties: 1 } as const;

/** Board ids: the document's own id grammar, enforced at the tool boundary
 * rather than several layers below it. */
const ID_PATTERN = "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,96}$";
export const Id = Type.String({
  pattern: ID_PATTERN,
  description: "A board id: letters, digits, and _ . : - after a leading alphanumeric.",
});

// ---------------------------------------------------------------------------
// Nullable modes — a null field counts as absent
// ---------------------------------------------------------------------------
//
// A merged tool takes one optional value or sub-object per mode, and a null
// one counts as absent, so a client that sends every key with null for the
// unused ones still sends one mode. Only an omitted mode and a null one count
// as absent: any other value of the wrong type is refused.
//
// pi-ai's `validateToolArguments` runs `Value.Convert` before it checks, and
// Convert rewrites a primitive's null inside a TypeBox union: `[String, Null]`
// turns null into "", `[Number, Null]` turns it into 0, and the Null-first
// orders turn "" or 0 into null. Either way the call would mean something it
// did not say. A primitive mode is therefore the JSON type pair, which reaches
// the tool as sent; an enum mode lists null among its values. A sub-object,
// array or literal mode is the union `[Schema, Null]`: Convert keeps a null one
// null, and the type pair would refuse null under an object's own `required`.
//
// Convert still bends a WRONG-TYPED mode: it turns "", 0 or false into null for
// a sub-object, array or literal mode, and "" into null for a number. So the
// toolkit boundary (`callToolkitTool`, toolkit/index.ts) checks each raw mode
// value against the mode's own schema before Convert runs, and refuses
// `points: ""`, `reset: false` or `width: ""` instead of reading them as absent.
// A field whose schema admits null is a mode, which is why only these helpers
// admit null.

/** An optional string where null counts as absent. */
export function nullableString(description: string) {
  return Type.Optional(Type.Unsafe<string | null>({ type: ["string", "null"], description }));
}

/** An optional board id where null counts as absent. */
export function nullableId(description: string) {
  return Type.Optional(
    Type.Unsafe<string | null>({ type: ["string", "null"], pattern: ID_PATTERN, description }),
  );
}

/** An optional number where null counts as absent. */
export function nullableNumber(description: string) {
  return Type.Optional(Type.Unsafe<number | null>({ type: ["number", "null"], description }));
}

/** An optional boolean where null counts as absent. */
export function nullableBoolean(description: string) {
  return Type.Optional(Type.Unsafe<boolean | null>({ type: ["boolean", "null"], description }));
}

/** An optional enum where null counts as absent. One `enum`, as rule 1 asks. */
export function nullableEnum<const T extends readonly string[]>(values: T, description: string) {
  return Type.Optional(
    Type.Unsafe<T[number] | null>({ type: ["string", "null"], enum: [...values, null], description }),
  );
}

/** An optional sub-object, array or literal mode where null counts as absent. */
export function nullable<T extends TSchema>(schema: T, description: string) {
  return Type.Optional(Type.Union([schema, Type.Null()], { description }));
}

/** The closed color roster, read off the canvas package so the tool surface
 * cannot drift from the palette. */
export const Color = StringEnum([...CANVAS_COLORS], {
  description: "A color from the board's roster.",
});

/** Shape types: the object roster minus the kinds that have their own
 * operations. */
const ShapeType = StringEnum([...SHAPE_OBJECT_TYPES], {
  description: "The shape's type.",
});

/** Glyph ids for `type: "icon"`. */
const Glyph = StringEnum([...CANVAS_ICON_GLYPHS], {
  description: "The glyph an icon object draws.",
});

// ---------------------------------------------------------------------------
// Names — the text convention the descriptions below teach
// ---------------------------------------------------------------------------
//
// A shape, icon or section shows its NAME (`text`) only. Extra context goes
// on a sticky note next to it. The numbers come from board/text-rules.ts, so
// every surface quotes one limit. The descriptions are the steering; nothing
// enforces them, because an overlong name is legal and only reads badly.

/** What a name is, said once for every field that writes one. */
export const NAME_RULE =
  `a short name — what the thing is in a few words (≤ ~${NAME_TARGET_WORDS}), one line, no sentences`;

/**
 * A section's header glyph, as a FREE STRING rather than the `Glyph` enum: an
 * enum miss is refused by the schema with a bare "not allowed", while a free
 * string reaches the operation's validator, which answers a near miss with the
 * names it was reaching for (./glyph-names.ts).
 */
const SectionIcon = Type.String({
  description:
    "Optional header glyph — any glyph name place_shape accepts: a generic pictogram for the region's role"
    + ` ("database", "cloud") or a brand logo for a concrete technology it holds ("${BRAND_GLYPH_PREFIX}postgres").`
    + " Omit it when no glyph fits.",
});

/** Facing for the shapes that have one; each type accepts its own subset. */
const Direction = StringEnum(["left", "right", "up", "down"], {
  description: "Which way the shape points.",
});

/** The side of an object an edge meets. */
const Anchor = StringEnum(["top", "right", "bottom", "left", "center"], {
  description: "The side an edge meets. Omit it and the router chooses.",
});

/** Connector line style: how the stroke itself is drawn. */
const LineStyle = StringEnum(["solid", "dashed"], {
  description: "How the connector's line is drawn.",
});

/** Which ends of a connector carry an arrowhead. */
const Arrow = StringEnum(["none", "forward", "back", "both"]);

/** Geometry always travels whole: a partial box has no meaning, and a patch
 * that carried one would leave the other side of the rectangle undefined. */
const Geometry = Type.Object(
  {
    x: Type.Number(),
    y: Type.Number(),
    width: Type.Number(),
    height: Type.Number(),
  },
  { ...Seal, description: "The full box. All four numbers travel together." },
);
type Geometry = Static<typeof Geometry>;

/** A waypoint, as an [x, y] pair. */
export const Point = Type.Tuple([Type.Number(), Type.Number()]);
export type Point = Static<typeof Point>;

/**
 * A box's dimensions with no position — what the gesture surface passes when
 * the position is already named separately (`place_section({ at, size })`) or
 * is not changing at all (`resize`). Both numbers travel together for the same
 * reason `Geometry` does: half a box is not a size.
 */
const Size = Type.Object(
  {
    width: Type.Number(),
    height: Type.Number(),
  },
  { ...Seal, description: "A box's size. Both numbers travel together." },
);
type Size = Static<typeof Size>;

/**
 * A world-space rectangle — a region rather than an object's box. `look at:`
 * frames one; region measurements report against one. Structurally identical
 * to `Geometry`, kept separate because they name different things: `Geometry`
 * IS an object's box, a `Rect` is an area of the board.
 */
const Rect = Type.Object(
  {
    x: Type.Number(),
    y: Type.Number(),
    width: Type.Number(),
    height: Type.Number(),
  },
  { ...Seal, description: "A world-space rectangle: top-left plus size." },
);
type Rect = Static<typeof Rect>;

/** One end of a connector. The steering fields are optional; omitting both
 * hands the choice to the router. `rowId` puts the end on one field row of an
 * entity card: the operation checks that the object has that row. */
export const Endpoint = Type.Object(
  {
    objectId: Id,
    rowId: Type.Optional(Type.String({
      pattern: ID_PATTERN,
      description:
        "Entity cards only: the id of the field row this end attaches to. The end meets the left or right end of"
        + " that row, so anchor is then \"left\" or \"right\", or omitted for the side that faces the other end."
        + " A collapsed card draws the end on its edge.",
    })),
    anchor: Type.Optional(Anchor),
    position: Type.Optional(Point),
  },
  Seal,
);
export type Endpoint = Static<typeof Endpoint>;

// ---------------------------------------------------------------------------
// Cardinality — how many records of an end take part in a relation
// ---------------------------------------------------------------------------
//
// A wire carries one mark an end. The board's cardinalityNotation draws every
// mark as text or as a crow's foot (update_board_meta), so no call here picks
// a notation.

const CARDINALITY_VALUES = `"1" (exactly one), "0..1" (zero or one), "0..*" (zero or more), "1..*" (one or more)`;

/** One end's mark, on a new edge. */
const CardinalityValue = StringEnum([...CANVAS_CARDINALITIES], {
  description: `How many records of this end take part: ${CARDINALITY_VALUES}.`,
});

/** `connect`'s `cardinality`: the mark of each end. An omitted end draws no mark. */
export const Cardinality = Type.Object(
  {
    from: Type.Optional(CardinalityValue),
    to: Type.Optional(CardinalityValue),
  },
  {
    ...Patch,
    description:
      "The cardinality mark of each end. An omitted end draws no mark. An edge with a mark draws no arrowhead"
      + " unless arrow is sent.",
  },
);
export type Cardinality = Static<typeof Cardinality>;

/** One end's mark on an existing edge: a value, or the word that removes it. */
const CardinalityChange = StringEnum([...CANVAS_CARDINALITIES, "none"] as const, {
  description: `This end's mark: ${CARDINALITY_VALUES}, or "none" to remove it.`,
});

/** `style_edge`'s `cardinality`: the ends to change. An omitted end keeps its mark. */
export const CardinalityPatch = Type.Object(
  {
    from: Type.Optional(CardinalityChange),
    to: Type.Optional(CardinalityChange),
  },
  {
    ...Patch,
    description: "The cardinality marks to change. An omitted end keeps its mark, and \"none\" removes one.",
  },
);
export type CardinalityPatch = Static<typeof CardinalityPatch>;

/**
 * Where an edge's label chip is pinned along its own routed path. Absent —
 * the default — leaves the chip at the route's arc-length midpoint.
 * `along` is a fraction of arc length; `offset` pushes the chip
 * perpendicular, positive = left of travel (from → to). Neither is snapped to
 * the board grid: they are fractions and fine placement, not geometry.
 */
const LabelPosition = Type.Object(
  {
    along: Type.Number({
      minimum: 0,
      maximum: 1,
      description: "How far along the routed path the label sits: 0 is the start, 1 the end.",
    }),
    offset: Type.Optional(Type.Number({
      description: "Perpendicular nudge in px; positive is left of the from→to direction.",
    })),
  },
  { ...Seal, description: "Where the label chip sits on the edge. Omit it to let the renderer place the chip clear along its wire." },
);
type LabelPosition = Static<typeof LabelPosition>;

const SectionPayload = Type.Object(
  {
    id: Id,
    text: Type.String(),
    color: Type.Optional(Color),
    geometry: Geometry,
    icon: Type.Optional(Glyph),
  },
  Seal,
);
type SectionPayload = Static<typeof SectionPayload>;

const SectionPatch = Type.Object(
  {
    text: Type.Optional(Type.String()),
    color: Type.Optional(Color),
    geometry: Type.Optional(Geometry),
    icon: Type.Optional(Glyph),
  },
  Patch,
);
type SectionPatch = Static<typeof SectionPatch>;

const StickyPayload = Type.Object(
  {
    id: Id,
    text: Type.String(),
    color: Type.Optional(Color),
    geometry: Geometry,
  },
  Seal,
);
type StickyPayload = Static<typeof StickyPayload>;

const StickyPatch = Type.Object(
  {
    text: Type.Optional(Type.String()),
    color: Type.Optional(Color),
    geometry: Type.Optional(Geometry),
  },
  Patch,
);
type StickyPatch = Static<typeof StickyPatch>;

const ObjectPayload = Type.Object(
  {
    id: Id,
    type: ShapeType,
    text: Type.Optional(Type.String()),
    color: Type.Optional(Color),
    geometry: Geometry,
    direction: Type.Optional(Direction),
    icon: Type.Optional(Glyph),
  },
  Seal,
);
type ObjectPayload = Static<typeof ObjectPayload>;

export const ObjectPatch = Type.Object(
  {
    type: Type.Optional(ShapeType),
    text: Type.Optional(Type.String()),
    color: Type.Optional(Color),
    geometry: Type.Optional(Geometry),
    direction: Type.Optional(Direction),
    icon: Type.Optional(Glyph),
  },
  Patch,
);
export type ObjectPatch = Static<typeof ObjectPatch>;

const ConnectionPayload = Type.Object(
  {
    id: Id,
    from: Endpoint,
    to: Endpoint,
    label: Type.Optional(Type.String()),
    style: Type.Optional(LineStyle),
    arrow: Type.Optional(Arrow),
    cardinality: Type.Optional(Cardinality),
    color: Type.Optional(Color),
    waypoints: Type.Optional(Type.Array(Point)),
    labelPosition: Type.Optional(LabelPosition),
  },
  Seal,
);
type ConnectionPayload = Static<typeof ConnectionPayload>;

export const ConnectionPatch = Type.Object(
  {
    from: Type.Optional(Endpoint),
    to: Type.Optional(Endpoint),
    label: Type.Optional(Type.String()),
    style: Type.Optional(LineStyle),
    arrow: Type.Optional(Arrow),
    cardinality: Type.Optional(Cardinality),
    color: Type.Optional(Color),
    waypoints: Type.Optional(Type.Array(Point)),
    labelPosition: Type.Optional(LabelPosition),
  },
  Patch,
);
export type ConnectionPatch = Static<typeof ConnectionPatch>;

// ---------------------------------------------------------------------------
// Gesture payloads — Place
// ---------------------------------------------------------------------------
//
// The place payloads carry what the UI's creation gesture carries: the pick,
// the click, and the typing that is part of the same motion. Everything else
// about a new object comes from the creation defaults
// (session/tools/creation-defaults.ts), and every property beyond the default
// is its own subsequent gesture — resize, then relabel. There is no
// `geometry` here on purpose. `place_shape` and `place_section` are the
// exceptions on color: climb round 4 measured naming and coloring after
// placement at two of every seven drawer calls, so the color rides along with
// the placement. A section with no color stays the default gray.
//
// `at` is the TOP-LEFT of the box, in world units, snapped to the agent grid
// (session/tools/grid.ts, AGENT_GRID = 20) before it is lowered onto a
// document patch. Section membership is reconciled from geometry afterwards.
//
// The payload/patch shapes above are not a second tool surface: they are the
// internal vocabulary a gesture lowers onto, and nothing above this line except
// the SectionIcon field is offered to the model directly.

/**
 * `place_section` — drawing a frame. Titling it is part of the gesture, so
 * `text` is required; the drawn size is optional because a frame dropped
 * without a drag takes the default section footprint. The header's glyph is
 * part of the same chip as the title, so it rides along too, and so does the
 * frame's color. The header is the title alone.
 */
export const PlaceSectionParams = Type.Object(
  {
    id: Id,
    text: Type.String({ description: `The frame's title: ${NAME_RULE}.` }),
    at: Point,
    size: Type.Optional(Size),
    icon: Type.Optional(SectionIcon),
    color: Type.Optional(Color),
  },
  { ...Seal, description: "Draw a section frame at `at` (its top-left corner), colored in the same call." },
);
export type PlaceSectionParams = Static<typeof PlaceSectionParams>;

/**
 * `place_sticky` — dropping a note. Typing the note is part of the gesture;
 * size and color are the defaults, and there is no parameter for either.
 */
export const PlaceStickyParams = Type.Object(
  {
    id: Id,
    text: Type.String({ description: "The note's body." }),
    at: Point,
  },
  { ...Seal, description: "Drop a sticky note at `at` (its top-left corner)." },
);
export type PlaceStickyParams = Static<typeof PlaceStickyParams>;

/**
 * `place_shape` — the pick and the click, plus the name and the color, each
 * optional. A node shows its name only. No direction: that is `change_shape`
 * afterward. `type` is the FOLDED vocabulary — shape types with the icon
 * glyphs folded in as types of their own — so placing "decision" and placing
 * "memory" are the same gesture with a different pick (see ./placeable-types).
 */
export const PlaceShapeParams = Type.Object(
  {
    id: Id,
    type: PlaceableType,
    at: Point,
    text: Type.Optional(Type.String({
      description: `The name, ${NAME_RULE}. Omit it to place the shape untitled and name it with update_text.`,
    })),
    color: Type.Optional(Color),
  },
  { ...Seal, description: "Place a shape at `at` (its top-left corner), named and colored in the same call." },
);
export type PlaceShapeParams = Static<typeof PlaceShapeParams>;

// ---------------------------------------------------------------------------
// Entity cards — a record drawn as a name and its field rows
// ---------------------------------------------------------------------------

/** The key badge a row draws at its start. */
const RowKey = StringEnum([...CANVAS_ENTITY_ROW_KEYS], {
  description: "The key badge at the row start: a primary key, a foreign key, or both.",
});

const ROW_ID_RULE =
  "The row's id, unique in the card. A wire attaches by this id, and it stays fixed when the row is renamed or moved.";

/** One field row, as `place_entity` and `edit_rows` add it. */
const EntityRowInput = {
  id: Type.Optional(Type.String({
    pattern: ID_PATTERN,
    description: `${ROW_ID_RULE} Omit it and the row takes its name as its id ("run_id").`,
  })),
  name: Type.String({ minLength: 1, description: "The field name." }),
  type: Type.Optional(Type.String({
    description: "The field type as written, such as text or \"open\" | \"done\". A quoted literal draws as a string.",
  })),
  key: Type.Optional(RowKey),
  optional: Type.Optional(Type.Boolean({ description: "True draws ? after the name." })),
};

const EntityRow = Type.Object(EntityRowInput, { ...Seal, description: "One field row of an entity card." });
export type EntityRow = Static<typeof EntityRow>;

/** A row of an existing card, by its id. */
const RowRef = Type.String({ pattern: ID_PATTERN, description: "The id of a row the card has." });

/**
 * `place_entity` — the record card: its name, its field rows and, optionally,
 * the collapsed pill. The card takes the size its rows give, so there is no
 * size here and `resize` refuses one. It draws in its own code-panel colors,
 * so there is no color either.
 */
export const PlaceEntityParams = Type.Object(
  {
    id: Id,
    text: Type.String({ description: "The entity's name in the card head, such as a table or type name." }),
    at: Point,
    rows: Type.Array(EntityRow, { description: "The field rows, top to bottom. Each row id appears once." }),
    stereotype: Type.Optional(Type.String({
      description: "A small label over the name, such as table or struct.",
    })),
    methods: Type.Optional(Type.Array(Type.String(), {
      description: "A methods compartment under the rows, one line each, for a class. Omit it for a record.",
    })),
    collapsed: Type.Optional(Type.Boolean({
      description: "True draws the card as one pill with its name and row count. Its row wires then meet the card edge.",
    })),
    stateShapeRef: Type.Optional(Type.String({
      description: "A link to the full Docs state-shape block of this record.",
    })),
  },
  { ...Seal, description: "Place an entity card at `at` (its top-left corner), with its field rows." },
);
export type PlaceEntityParams = Static<typeof PlaceEntityParams>;

/** One row `edit_rows` adds: a row, and where it goes. */
export const EntityRowAdd = Type.Object(
  {
    ...EntityRowInput,
    before: Type.Optional(Type.String({
      pattern: ID_PATTERN,
      description: "The id of the row this one goes in front of. Omit it to add the row at the end.",
    })),
  },
  { ...Seal, description: "One row to add." },
);
export type EntityRowAdd = Static<typeof EntityRowAdd>;

/** One row `edit_rows` changes in place. The row keeps its id, so its wires stay on it. */
export const EntityRowUpdate = Type.Object(
  {
    row: RowRef,
    name: Type.Optional(Type.String({ minLength: 1, description: "The new field name." })),
    type: Type.Optional(Type.String({ description: "The new field type. An empty string removes it." })),
    key: Type.Optional(StringEnum([...CANVAS_ENTITY_ROW_KEYS, "none"] as const, {
      description: "The new key badge, or \"none\" to remove it.",
    })),
    optional: Type.Optional(Type.Boolean({ description: "True draws ? after the name; false removes it." })),
  },
  { ...Seal, minProperties: 2, description: "One row to rename or change. Name the row and at least one change." },
);
export type EntityRowUpdate = Static<typeof EntityRowUpdate>;

/** One row `edit_rows` moves. */
export const EntityRowMove = Type.Object(
  {
    row: RowRef,
    before: Type.Optional(Type.String({
      pattern: ID_PATTERN,
      description: "The id of the row this one goes in front of. Omit it to move the row to the end.",
    })),
  },
  { ...Seal, description: "One row to move." },
);
export type EntityRowMove = Static<typeof EntityRowMove>;

/**
 * `clone` — "make another one of these". Everything about the source travels
 * with the copy (kind, size, color, shape type/direction/icon, border style),
 * which is the whole point: a row of options matches without re-specifying a
 * single number. `text` is what a row of peers differs in, so it can be
 * overridden in the same call.
 *
 * `at` and `by` are MUTUALLY EXCLUSIVE and both optional — a constraint JSON
 * Schema cannot state without a `oneOf` at the root, which the wire rules above
 * forbid, so the descriptor's validator is the gate and this description is the
 * steering. Neither given puts the copy at the UI's paste offset.
 */
export const CloneParams = Type.Object(
  {
    sourceId: Id,
    id: Id,
    at: Type.Optional(Point),
    by: Type.Optional(Point),
    text: Type.Optional(Type.String({
      description: "Text for the copy. Omit it and the source's text carries over.",
    })),
  },
  {
    ...Seal,
    description:
      "Copy one object. Give `at` (absolute top-left) or `by` (offset from the source), never both; give neither for the paste offset.",
  },
);
export type CloneParams = Static<typeof CloneParams>;

/**
 * `connect` — the separate call after placement, matching the two steps a
 * person performs. Line and arrowheads are here because they are part of
 * drawing the edge; the route is not (`route` owns it) and
 * neither is the label's placement (`move_label`).
 */
export const ConnectParams = Type.Object(
  {
    id: Id,
    from: Endpoint,
    to: Endpoint,
    label: Type.Optional(Type.String({ description: "Text for the edge's label chip." })),
    style: Type.Optional(LineStyle),
    arrow: Type.Optional(Arrow),
    cardinality: Type.Optional(Cardinality),
    color: Type.Optional(Color),
  },
  { ...Seal, description: "Route an edge from one object to another, or from an object back to itself." },
);
export type ConnectParams = Static<typeof ConnectParams>;

// ---------------------------------------------------------------------------
// Gesture payloads — Arrange
// ---------------------------------------------------------------------------

/**
 * `arrange_section` — lay one frame's nodes out in rows the model names, then
 * close the frame around them. The rows are the only layout input: the pitch
 * comes from each node's painted footprint and the craft-target gaps, so the
 * call carries no coordinates.
 */
export const ArrangeSectionParams = Type.Object(
  {
    section: Id,
    rows: Type.Array(
      Type.Array(Id, { minItems: 1, description: "One row of node ids, left to right." }),
      {
        minItems: 1,
        description:
          "The section's nodes as rows, top to bottom. Each id appears once. Shapes and icons only:"
          + " no sections, stickies or nodes of another section.",
      },
    ),
  },
  {
    ...Seal,
    description: "Lay a section's nodes out in the given rows and fit the frame around them.",
  },
);
export type ArrangeSectionParams = Static<typeof ArrangeSectionParams>;

// ---------------------------------------------------------------------------
// Gesture payloads — Sections
// ---------------------------------------------------------------------------

/**
 * The two lock strengths the document model carries, plus `"none"`, which
 * deletes the lock. `"background"` pins the frame itself and leaves its
 * contents draggable; `"all"` freezes every descendant too.
 */
const LockMode = StringEnum(["all", "background", "none"], {
  description:
    "How much the lock covers: the frame alone, the frame and everything in it, or nothing (\"none\" deletes the lock).",
});

export const LockParams = Type.Object(
  {
    id: Id,
    mode: LockMode,
  },
  { ...Seal, description: "Set or delete a section's lock." },
);
export type LockParams = Static<typeof LockParams>;

// ---------------------------------------------------------------------------
// Gesture payloads — Delete
// ---------------------------------------------------------------------------

/**
 * One id, any kind. The gesture is the same motion whatever it lands on; the
 * cascade differs by kind and the descriptor's summary reports which one ran.
 */
export const DeleteParams = Type.Object(
  { id: Id },
  { ...Seal, description: "Remove one object, section, or edge from the board." },
);
export type DeleteParams = Static<typeof DeleteParams>;

// ---------------------------------------------------------------------------
// Gesture payloads — Content & appearance
// ---------------------------------------------------------------------------
//
// `update_text` and `change_color` need no payload type of their own: their
// parameters are `id` plus scalars, declared inline by the descriptor
// (operations/content.ts). `change_shape` is the one that carries a patch,
// because "swap what this is" has independent knobs and asking for none of
// them is not a gesture.

/**
 * `change_shape`'s patch — what the object becomes. `type` is the FOLDED
 * vocabulary (./placeable-types), so a glyph is picked by its own name and the
 * document's `{type: "icon", icon}` split never reaches the model.
 *
 * `direction` is only carried by the four types that point or skew —
 * arrow-shape / parallelogram / chevron (left|right) and triangle (up|down),
 * per the document validator's per-type subsets. Asking for a direction on any
 * other type is legal input; the operation drops it and says so, rather than
 * spending a turn on a rejection.
 *
 * `icon` is a SECTION's header glyph — the one glyph that is not a type,
 * because a frame stays a frame whatever it wears. A free string for the same
 * reason as `SectionIcon`, plus the word that removes it.
 *
 * `border` is a SECTION's frame stroke, already in the document model as
 * `style.strokeStyle` (packages/canvas/src/state/schema/style.ts). The UI
 * flyout offers only solid/dashed; the model and the handler both accept
 * "none", per docs/10-system-design/70-agent-tool-surface/20-gestures §Sections.
 * A null border counts as absent.
 *
 * `icon` and `border` are the two keys a section accepts, and the two keys a
 * shape refuses: a shape's glyph is its `type`, and a shape has no frame.
 */
export const ShapeSwapPatch = Type.Object(
  {
    type: Type.Optional(PlaceableType),
    direction: Type.Optional(Direction),
    icon: Type.Optional(Type.String({
      description:
        "Sections only: the frame's header glyph — any glyph name place_shape accepts, or \"none\" to"
        + " remove it. A shape's or icon's glyph is its `type`, not this.",
    })),
    border: nullableEnum(
      ["solid", "dashed", "none"],
      "Sections only: how the frame's border is stroked. \"none\" leaves the frame invisible but"
      + " fully real. A null border counts as absent.",
    ),
  },
  {
    ...Patch,
    description:
      "What the shape becomes (type, direction), or a section's header glyph (icon) and border. Name at least one.",
  },
);
export type ShapeSwapPatch = Static<typeof ShapeSwapPatch>;

// ---------------------------------------------------------------------------
// Gesture payloads — Edges
// ---------------------------------------------------------------------------
//
// Restyling, repointing, and routing are three different gestures, and the
// schemas are what keep them from bleeding into one another
// (docs/10-system-design/70-agent-tool-surface/20-gestures §Edges):
//
//  - `EdgeStylePatch` carries the LINE, the ARROWHEADS and the CARDINALITY
//    MARKS, and nothing else.
//    An edge's color is `change_color` and an edge's label is `update_text` —
//    one home per concern — so neither has a key here to reach for.
//  - `RepointPatch` carries the two ENDS. It cannot express a route, so a
//    repoint can never smuggle in waypoints.
//  - the route is `route`: `points` (wholesale), `shift` (one elbow) or
//    `reset` (back to the auto-router), whose fields are a point list, two
//    scalars and a flag declared inline by its descriptor.
//  - `LabelAlong` is `move_label`'s one polymorphic field: a fraction, or the
//    word that clears the pin.

/**
 * `style_edge`'s patch — how the wire is DRAWN. Every field is optional and
 * at least one is required, because "restyle this edge" without saying what to
 * change is not a gesture. The cardinality marks are part of the drawn wire:
 * each end names a value or "none", and an end left out keeps its mark.
 */
export const EdgeStylePatch = Type.Object(
  {
    style: Type.Optional(LineStyle),
    arrow: Type.Optional(Arrow),
    cardinality: Type.Optional(CardinalityPatch),
  },
  {
    ...Patch,
    description:
      "How the edge is drawn: its line, its arrowheads, its cardinality marks. Color is change_color and the label is update_text.",
  },
);
export type EdgeStylePatch = Static<typeof EdgeStylePatch>;

/**
 * `change_connection`'s patch — where the edge LANDS: which object, which
 * side, and on an entity card which row. A patch usually carries one side, and
 * the other stays. Both ends may name one object: that is a self-loop.
 */
export const RepointPatch = Type.Object(
  {
    from: Type.Optional(Endpoint),
    to: Type.Optional(Endpoint),
  },
  {
    ...Patch,
    description:
      "Which objects the edge joins, and where on them it meets: a side, or a row of an entity card. Name the end you are moving; the other stays.",
  },
);
export type RepointPatch = Static<typeof RepointPatch>;

/**
 * `move_label`'s `along` — a fraction of the routed path's arc length, or
 * `"auto"` to drop the pin and let the chip return to the midpoint. The union
 * is genuine (a number OR one word), not an enum smuggled in as a union of
 * consts, so it does not fall foul of the wire rules at the top of this file.
 */
export const LabelAlong = Type.Union(
  [
    Type.Number({
      minimum: 0,
      maximum: 1,
      description: "How far along the routed path the chip sits: 0 is the start, 1 the end.",
    }),
    StringEnum(["auto"], {
      description: "Clear the pin and let the renderer place the chip clear along its wire.",
    }),
  ],
  { description: "A 0..1 fraction of the routed path, or \"auto\" for automatic placement." },
);
export type LabelAlong = Static<typeof LabelAlong>;
