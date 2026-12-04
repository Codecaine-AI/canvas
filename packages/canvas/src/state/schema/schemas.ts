/**
 * Effect Schemas for the canvas data types that cross component boundaries
 * (Effect UI component props, models and messages).
 *
 * The TS types in `state/schema/*.ts`, `state/geometry.ts`,
 * `state/actions/types.ts`, `stage/viewport.ts` and `theme/canvas-style.ts`
 * stay the source of truth. Each Schema here decodes to EXACTLY that type: the
 * `Equals` proofs at the bottom of this file fail the typecheck if a type and
 * its Schema drift apart (readonly modifiers and optional `| undefined`
 * included). So every key is `mutableKey`, every array is `mutable`, and a
 * field the TS type spells `x?: T | undefined` is `optional` (an optional key
 * that also takes `undefined`); `x?: T` is `optionalKey`.
 *
 * These Schemas describe shapes only. Document validation (soft defaults,
 * warnings, clamping) stays in `state/schema/validate.ts`.
 */
import { Schema, Struct } from "effect";

import type { CanvasAnnotationTarget, InteractiveCanvasAnnotation } from "./annotations";
import { CANVAS_COLORS, type CanvasColor } from "./colors";
import { CANVAS_CARDINALITIES, type InteractiveCanvasConnection } from "./connections";
import {
  CANVAS_CARDINALITY_NOTATIONS,
  CANVAS_DIAGRAM_FAMILIES,
  type CanvasViewport,
  type InteractiveCanvasDocument,
} from "./document";
import { CANVAS_ENTITY_ROW_KEYS, CANVAS_ICON_GLYPHS } from "./object-types";
import type { CanvasGeometry, InteractiveCanvasObject } from "./objects";
import type { CanvasSelection, CanvasTool } from "../actions/types";
import type { CanvasBounds, CanvasPoint } from "../geometry";
import type { ViewportState } from "../../stage/viewport";
import { CANVAS_THEME_IDS, type CanvasStyle, type CanvasStyleInput } from "../../theme/canvas-style";

const req = <S extends Schema.Top>(schema: S) => Schema.mutableKey(schema);
const opt = <S extends Schema.Top>(schema: S) => Schema.mutableKey(Schema.optional(schema));

// --- Primitives ---------------------------------------------------------------

export const CanvasColorSchema = Schema.Literals(CANVAS_COLORS as readonly CanvasColor[] as [CanvasColor, ...CanvasColor[]]);

export const CanvasPointSchema = Schema.Struct({
  x: req(Schema.Number),
  y: req(Schema.Number),
});

export const CanvasGeometrySchema = Schema.Struct({
  x: req(Schema.Number),
  y: req(Schema.Number),
  width: req(Schema.Number),
  height: req(Schema.Number),
});

/** `CanvasBounds` is an alias of `CanvasGeometry`. */
export const CanvasBoundsSchema = CanvasGeometrySchema;

/** The document viewport and the stage's `ViewportState` share one shape. */
export const CanvasViewportSchema = Schema.Struct({
  x: req(Schema.Number),
  y: req(Schema.Number),
  zoom: req(Schema.Number),
});

// --- Objects ------------------------------------------------------------------

const CanvasObjectTypeSchema = Schema.Literals([
  "rectangle",
  "process",
  "decision",
  "sticky",
  "section",
  "arrow-shape",
  "predefined-process",
  "ellipse",
  "triangle",
  "octagon",
  "icon",
  "entity",
]);

const CanvasEntityRowSchema = Schema.Struct({
  id: req(Schema.String),
  name: req(Schema.String),
  type: opt(Schema.String),
  key: opt(Schema.Literals(CANVAS_ENTITY_ROW_KEYS)),
  optional: opt(Schema.Boolean),
});

const CanvasObjectStyleSchema = Schema.Struct({
  shape: opt(
    Schema.Literals([
      "rounded-rect",
      "diamond",
      "note",
      "marker",
      "section",
      "arrow-shape",
      "predefined-process",
      "ellipse",
      "triangle",
      "octagon",
      "icon",
      "entity",
    ]),
  ),
  strokeWidth: opt(Schema.Number),
  strokeStyle: opt(Schema.Literals(["solid", "dashed", "none"])),
});

export const CanvasObjectSchema = Schema.Struct({
  id: req(Schema.String),
  type: req(CanvasObjectTypeSchema),
  text: req(Schema.String),
  detail: opt(Schema.String),
  color: opt(CanvasColorSchema),
  parentId: opt(Schema.NullOr(Schema.String)),
  geometry: req(CanvasGeometrySchema),
  style: opt(CanvasObjectStyleSchema),
  layout: opt(
    Schema.Struct({
      mode: req(Schema.Literals(["free", "row", "column", "stack"])),
      padding: opt(Schema.Number),
      gap: opt(Schema.Number),
    }),
  ),
  locked: opt(Schema.Literals(["all", "background"])),
  direction: opt(Schema.Literals(["left", "right", "up", "down"])),
  author: opt(Schema.String),
  icon: opt(Schema.Literals(CANVAS_ICON_GLYPHS)),
  stereotype: opt(Schema.String),
  rows: opt(Schema.mutable(Schema.Array(CanvasEntityRowSchema))),
  methods: opt(Schema.mutable(Schema.Array(Schema.String))),
  collapsed: opt(Schema.Boolean),
  stateShapeRef: opt(Schema.String),
});

// --- Connections ----------------------------------------------------------------

const CanvasPairSchema = Schema.mutable(Schema.Tuple([Schema.Number, Schema.Number]));

const CanvasConnectionEndpointSchema = Schema.Struct({
  objectId: req(Schema.String),
  rowId: opt(Schema.String),
  anchor: opt(Schema.Literals(["top", "right", "bottom", "left", "center"])),
  position: opt(CanvasPairSchema),
});

export const CanvasConnectionSchema = Schema.Struct({
  id: req(Schema.String),
  from: req(CanvasConnectionEndpointSchema),
  to: req(CanvasConnectionEndpointSchema),
  label: opt(Schema.String),
  style: opt(Schema.Literals(["solid", "dashed"])),
  arrow: opt(Schema.Literals(["none", "forward", "back", "both"])),
  cardinality: opt(
    Schema.Struct({
      from: opt(Schema.Literals(CANVAS_CARDINALITIES)),
      to: opt(Schema.Literals(CANVAS_CARDINALITIES)),
    }),
  ),
  color: opt(CanvasColorSchema),
  waypoints: opt(Schema.mutable(Schema.Array(CanvasPairSchema))),
  labelPosition: opt(
    Schema.Struct({
      along: req(Schema.Number),
      offset: opt(Schema.Number),
    }),
  ),
});

// --- Annotations ----------------------------------------------------------------

const CanvasAnnotationTargetSchema = Schema.Union([
  Schema.Struct({ kind: req(Schema.Literal("object")), objectId: req(Schema.String) }),
  Schema.Struct({ kind: req(Schema.Literal("connection")), connectionId: req(Schema.String) }),
  Schema.Struct({ kind: req(Schema.Literal("region")), region: req(CanvasGeometrySchema) }),
]);

const CanvasAnnotationAuthorSchema = Schema.Literals(["human", "agent", "system"]);

export const CanvasAnnotationSchema = Schema.Struct({
  id: req(Schema.String),
  target: req(CanvasAnnotationTargetSchema),
  intent: req(Schema.Literals(["note", "agent-request"])),
  body: req(Schema.String),
  status: req(Schema.Literals(["open", "applied", "resolved"])),
  createdBy: req(CanvasAnnotationAuthorSchema),
  createdAt: opt(Schema.String),
  replies: req(
    Schema.mutable(
      Schema.Array(
        Schema.Struct({
          id: req(Schema.String),
          author: req(CanvasAnnotationAuthorSchema),
          body: req(Schema.String),
          createdAt: opt(Schema.String),
        }),
      ),
    ),
  ),
  thread: opt(Schema.Struct({ id: req(Schema.String), title: opt(Schema.String) })),
});

// --- Document -------------------------------------------------------------------

export const CanvasDocumentSchema = Schema.Struct({
  schemaVersion: req(Schema.Literal(1)),
  id: req(Schema.String),
  title: opt(Schema.String),
  description: opt(Schema.String),
  family: opt(Schema.Literals(CANVAS_DIAGRAM_FAMILIES)),
  cardinalityNotation: opt(Schema.Literals(CANVAS_CARDINALITY_NOTATIONS)),
  mode: req(Schema.Literal("diagram")),
  viewport: opt(CanvasViewportSchema),
  size: opt(Schema.Struct({ width: req(Schema.Number), height: req(Schema.Number) })),
  objects: req(Schema.mutable(Schema.Array(CanvasObjectSchema))),
  connections: req(Schema.mutable(Schema.Array(CanvasConnectionSchema))),
  annotations: opt(Schema.mutable(Schema.Array(CanvasAnnotationSchema))),
});

// --- Editor state ---------------------------------------------------------------

export const CanvasSelectionSchema = Schema.Union([
  Schema.Struct({ kind: req(Schema.Literal("none")) }),
  Schema.Struct({
    kind: req(Schema.Literal("objects")),
    objectIds: req(Schema.mutable(Schema.Array(Schema.String))),
  }),
  Schema.Struct({ kind: req(Schema.Literal("connection")), connectionId: req(Schema.String) }),
  Schema.Struct({ kind: req(Schema.Literal("annotation")), annotationId: req(Schema.String) }),
  Schema.Struct({ kind: req(Schema.Literal("region")), region: req(CanvasGeometrySchema) }),
]);

export const CanvasToolSchema = Schema.Literals([
  "select",
  "hand",
  "rectangle",
  "process",
  "decision",
  "sticky",
  "annotation",
  "section",
  "arrow-shape",
  "predefined-process",
  "connector",
  "ellipse",
  "triangle",
  "octagon",
  "icon",
  "entity",
]);

// --- Canvas style ---------------------------------------------------------------

const CanvasStyleFontSchema = Schema.Literals(["sans", "mono"]);

/** The token fields of `CanvasStyle` minus `palette`, unwrapped (no key modifiers). */
const canvasStyleTokenFields = {
  theme: Schema.Literals(CANVAS_THEME_IDS),
  shapeCornerRadiusPx: Schema.Number,
  processCornerRadiusPx: Schema.Number,
  shapeBorderWidthPx: Schema.Number,
  sectionCornerRadiusPx: Schema.Number,
  sectionBorderWidthPx: Schema.Number,
  titleChipCornerRadiusPx: Schema.Number,
  titleChipBorderWidthPx: Schema.Number,
  labelChipCornerRadiusPx: Schema.Number,
  connectorStrokeWidthPx: Schema.Number,
  connectorCornerRadiusPx: Schema.Number,
  boardBackground: Schema.String,
  gridDotColor: Schema.String,
  hairlineColor: Schema.String,
  textColor: Schema.String,
  textFontWeight: Schema.Number,
  textFontSizePx: Schema.Number,
  detailColor: Schema.String,
  detailFont: CanvasStyleFontSchema,
  detailFontSizePx: Schema.Number,
  shapeFill: Schema.Literals(["tint", "card", "ink-card"]),
  cardFill: Schema.String,
  sectionFill: Schema.Literals(["flat", "layer-cake"]),
  sectionTintBase: Schema.Number,
  sectionTintStep: Schema.Number,
  sectionTintMax: Schema.Number,
  sectionTintMixBase: Schema.String,
  sectionBorderOpacity: Schema.Number,
  headerPlacement: Schema.Literals(["floating", "pinned"]),
  headerFont: CanvasStyleFontSchema,
  headerUppercase: Schema.Boolean,
  headerFontSizePx: Schema.Number,
  boardTitleFontSizePx: Schema.Number,
  headerChipMix: Schema.Number,
  iconPack: Schema.Literals(["nucleo", "tabler"]),
  iconStyle: Schema.Literals(["glyph", "tile"]),
  iconTileGlyphColor: Schema.String,
  iconTileFill: Schema.Literals(["solid", "tint", "auto"]),
  iconTileSolidMaxPx: Schema.Number,
  iconTileMaxPx: Schema.Number,
  connectorLabelFont: CanvasStyleFontSchema,
  connectorLabelFontSizePx: Schema.Number,
  connectorLabelHeightPx: Schema.Number,
  connectorLabelBackground: Schema.String,
  connectorLabelTextColor: Schema.String,
  stickyStyle: Schema.Literals(["paper", "card"]),
  stickyFontSizePx: Schema.Number,
  stickyLineHeightPx: Schema.Number,
  stickyPaddingXPx: Schema.Number,
  stickyPaddingTopPx: Schema.Number,
  stickyPaddingBottomPx: Schema.Number,
  stickyCornerRadiusPx: Schema.Number,
  stickyHeadingScale: Schema.Number,
  stickyRuleWidthPx: Schema.Number,
};

const paletteFields = {
  gray: Schema.String,
  red: Schema.String,
  orange: Schema.String,
  yellow: Schema.String,
  green: Schema.String,
  teal: Schema.String,
  blue: Schema.String,
  violet: Schema.String,
  pink: Schema.String,
  white: Schema.String,
} satisfies Record<CanvasColor, Schema.String>;

/** The full, resolved `CanvasStyle`. */
export const CanvasStyleSchema = Schema.Struct({
  ...Struct.map(canvasStyleTokenFields, Schema.mutableKey),
  palette: req(Schema.Struct(Struct.map(paletteFields, Schema.mutableKey))),
});

/** A partial `CanvasStyleInput`: any subset of tokens, palette inks included one by one. */
export const CanvasStyleInputSchema = Schema.Struct({
  ...Struct.map(Struct.map(canvasStyleTokenFields, Schema.optionalKey), Schema.mutableKey),
  palette: Schema.mutableKey(
    Schema.optionalKey(Schema.Struct(Struct.map(Struct.map(paletteFields, Schema.optionalKey), Schema.mutableKey))),
  ),
});

// --- Type proofs ----------------------------------------------------------------

/** Exact type equality: readonly modifiers and optional `| undefined` count. */
type Equals<A, B> =
  (<T>() => T extends Flat<A> ? 1 : 2) extends <T>() => T extends Flat<B> ? 1 : 2 ? true : false;
/** Flattens one level of intersections (`Partial<Omit<…>> & {…}`) so equal shapes compare equal. */
type Flat<T> = { [K in keyof T]: T[K] };
/** Fails the typecheck unless `T` is `true`. */
type Assert<T extends true> = T;

/** One entry per Schema: each fails the typecheck if the Schema's type drifts from its TS type. */
type CanvasSchemaTypeProofs = [
  Assert<Equals<Schema.Schema.Type<typeof CanvasGeometrySchema>, CanvasGeometry>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasBoundsSchema>, CanvasBounds>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasPointSchema>, CanvasPoint>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasColorSchema>, CanvasColor>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasViewportSchema>, CanvasViewport>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasViewportSchema>, ViewportState>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasObjectSchema>, InteractiveCanvasObject>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasConnectionSchema>, InteractiveCanvasConnection>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasAnnotationTargetSchema>, CanvasAnnotationTarget>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasAnnotationSchema>, InteractiveCanvasAnnotation>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasDocumentSchema>, InteractiveCanvasDocument>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasSelectionSchema>, CanvasSelection>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasToolSchema>, CanvasTool>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasStyleSchema>, CanvasStyle>>,
  Assert<Equals<Schema.Schema.Type<typeof CanvasStyleInputSchema>, CanvasStyleInput>>,
];
