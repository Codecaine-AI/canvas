import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema, Stream } from "effect";
import { cssVar } from "@codecaine-ai/design-system";
import { SHAPE_CATALOG, SHAPE_CATALOG_ENTRIES, type ShapeCatalogEntry } from "../../../objects/catalog";
import { ICON_GLYPHS, ICON_GLYPH_CATEGORIES, type IconGlyphId } from "../../../objects/shapes/icon/icon-glyphs";
import { shapeCatalogPreview } from "./shape-previews";
import { Tooltip, type TooltipAlign } from "../../../ui/Tooltip";
import { CanvasObjectSchema, CanvasStyleSchema } from "../../../state/schema/schemas";

/**
 * ShapesPanel — the full-height, left-docked "Shapes" sidebar opened by the
 * dock's shape-tool button (bottom-dock-spec: "Clicking button 5-> full-
 * height LEFT-docked white panel"). Light chrome: it follows the app theme.
 *
 * Two sections mirroring the catalog's arrangement: Icons (the default face
 * — the semantic glyph vocabulary, one small sub-grid per icon category in
 * ICON_GLYPH_CATEGORIES order, brands last) and Shapes (the eight universal
 * marks as a compact utility group). Connectors are the
 * dock's separate "connector" tool, not a Shapes-panel entry — see
 * CanvasDock.ts's ToolId union.
 *
 * Origin reference (fj-053-072): full-height left panel, "Shapes"
 * header + close (x), "Search shapes" input with a focus ring,
 * collapsible sections. The bottom dock remains visible/unaffected while
 * this panel is open (this component doesn't touch dock state; the editor is
 * responsible for coexistence).
 *
 * Effect UI component API (`ShapesPanel(h, { props, onEmit })`):
 *   - props: `canvasStyle: CanvasStyle` (the resolved canvas style the icon
 *     previews draw in; React read it from context), `selectedEntryId?:
 *     string | null` (the armed shape's catalog entry id: that grid button
 *     shows the accent-wash selected state), `exiting?: boolean` (plays the
 *     exit animation), `className?: string`, `style?: Record<string, string>`
 *     (camelCase inline styles, merged last).
 *   - events (React callback -> event); a grid click emits `Picked` then
 *     `PickedEntry`, the panel stays open:
 *       onPick(shapeType)  -> `Picked { shapeType }` (the narrow form, which
 *                             the editor uses to arm `canvas.setTool`)
 *       onPickEntry(entry) -> `PickedEntry { entry }` (the full catalog
 *                             entry, with `direction` and `icon`, for a
 *                             consumer that inserts a fully-formed object)
 *       onClose()          -> `RequestedClose {}`
 *       onExitComplete()   -> `ExitCompleted {}` (the exit animation ended
 *                             while `exiting`)
 *   - no slots. The Model holds the search query, the collapsed sections, the
 *     search focus and the hovered entry.
 *   - DOM: the React fragment `<style/>` + panel is one root here (a view has
 *     one root): the `<style>` is the panel's first child (display:none, so it
 *     is no flex item and takes no gap).
 */

const ShapeCatalogEntrySchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  objectType: CanvasObjectSchema.fields.type,
  direction: CanvasObjectSchema.fields.direction,
  icon: CanvasObjectSchema.fields.icon,
  keywords: Schema.optional(Schema.Array(Schema.String)),
});

const ShapesPanelProps = Schema.Struct({
  canvasStyle: CanvasStyleSchema,
  /**
   * Catalog entry id of the currently armed shape (Shapes creation flow):
   * that grid button renders the accent-wash selected state so the user can see
   * which shape a canvas click will place. Null/absent for no highlight.
   */
  selectedEntryId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  exiting: Schema.optionalKey(Schema.Boolean),
  className: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
export type ShapesPanelProps = typeof ShapesPanelProps.Type;

const ShapesPanelModel = Schema.Struct({
  query: Schema.String,
  collapsedSections: Schema.Array(Schema.String),
  focused: Schema.Boolean,
  hoveredEntryId: Schema.NullOr(Schema.String),
});

const ShapesPanelMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { value: Schema.String },
  FocusedSearch: {},
  BlurredSearch: {},
  ClickedSectionHeader: { id: Schema.String },
  EnteredEntry: { id: Schema.String },
  LeftEntry: { id: Schema.String },
  CancelledEntryPointer: { id: Schema.String },
  FocusedEntry: { id: Schema.String },
  BlurredEntry: { id: Schema.String },
  ClickedEntry: { id: Schema.String },
  ClickedClose: {},
  EndedAnimation: { animationName: Schema.String },
});
type ShapesPanelMessage = typeof ShapesPanelMessage.Type;

export const ShapesPanelEvents = UiSchema.TaggedEnum({
  Picked: { shapeType: CanvasObjectSchema.fields.type },
  PickedEntry: { entry: ShapeCatalogEntrySchema },
  RequestedClose: {},
  ExitCompleted: {},
});
export type ShapesPanelEvents = typeof ShapesPanelEvents.Type;

const ShapesPanelDef = Html.component({
  name: "ShapesPanel",
  props: ShapesPanelProps,
  model: ShapesPanelModel,
  message: ShapesPanelMessage,
  events: ShapesPanelEvents,
});

/** Reports the name of each CSS animation that ends on the panel (the exit animation ends the close). */
export const WatchAnimationEnd = Mount.makeStream("WatchAnimationEnd", {}, (node: HTMLElement) =>
  Stream.fromEventListener<AnimationEvent>(node, "animationend").pipe(Stream.map((event) => event.animationName)),
);

const PANEL_WIDTH_PX = 252;
const SHAPE_GRID_COLUMNS = 4;
const SHAPE_BUTTON_SIZE_PX = 46;
/** The search input's focus border. */
const FOCUS_RING = cssVar("color.focus-ring");
/** Accent wash behind the armed shape's grid button. */
const SELECTED_SHAPE_BG = cssVar("color.fill.accent");
/** Icon-category sub-heading ink: muted against the ink section headers, still AA on the panel. */
const ICON_GROUP_HEADING_COLOR = cssVar("color.text.muted");
const SHAPE_GRID_STYLE: Html.Style = {
  display: "grid",
  gridTemplateColumns: `repeat(${SHAPE_GRID_COLUMNS}, ${SHAPE_BUTTON_SIZE_PX}px)`,
  justifyContent: "space-between",
  rowGap: cssVar("space.1-5"),
};
const PANEL_ENTER_ANIMATION_NAME = "canvas-shapes-panel-enter";
const PANEL_EXIT_ANIMATION_NAME = "canvas-shapes-panel-exit";
const PANEL_ENTER_ANIMATION = `${PANEL_ENTER_ANIMATION_NAME} 180ms cubic-bezier(0.16, 1, 0.3, 1) both`;
const PANEL_EXIT_ANIMATION = `${PANEL_EXIT_ANIMATION_NAME} ${cssVar("motion.duration.base")} cubic-bezier(0.7, 0, 0.84, 0) both`;
const PANEL_ANIMATION_STYLES = `
@keyframes ${PANEL_ENTER_ANIMATION_NAME} {
  from {
    opacity: 0;
    transform: translate3d(calc(-100% - 16px), 0, 0);
  }

  to {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }
}

@keyframes ${PANEL_EXIT_ANIMATION_NAME} {
  from {
    opacity: 1;
    transform: translate3d(0, 0, 0);
  }

  to {
    opacity: 0;
    transform: translate3d(calc(-100% - 16px), 0, 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  [data-shapes-panel] {
    animation-duration: 1ms !important;
  }
}
`;

const SectionHeader = ShapesPanelDef.fragment((h, id: string, label: string, collapsed: boolean) =>
  h.button
    .attr("type", "button")
    .attr("data-section-header", label)
    .on("click", ShapesPanelMessage.ClickedSectionHeader({ id }))
    .attr("aria-expanded", collapsed ? "false" : "true")
    .style({
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      width: "100%",
      background: "transparent",
      border: "none",
      padding: `${cssVar("space.1-5")} ${cssVar("space.1")}`,
      cursor: "pointer",
      fontSize: cssVar("font.size.ui-xs"),
      fontWeight: cssVar("font.weight.semibold"),
      color: cssVar("color.text.ink"),
      textTransform: "none",
    })
    .children(
      h.span.key("label").children(label),
      h.svg
        .key("chevron")
        .attr("viewBox", "0 0 10 6")
        .attr("class", "h-2 w-2.5")
        .style({
          transform: collapsed ? "rotate(-90deg)" : "rotate(0deg)",
          transition: `transform ${cssVar("motion.duration.fast")}`,
          color: cssVar("color.text.muted"),
        })
        .attr("fill", "none")
        .attr("aria-hidden", "true")
        .children(
          h.path
            .attr("d", "M1 1 5 5 9 1")
            .attr("stroke", "currentColor")
            .attr("stroke-width", "1.4")
            .attr("stroke-linecap", "round")
            .attr("stroke-linejoin", "round"),
        ),
    ),
);

function shapeTooltipAlign(entryIndex: number): TooltipAlign {
  const column = entryIndex % SHAPE_GRID_COLUMNS;
  if (column === 0) return "start";
  if (column === SHAPE_GRID_COLUMNS - 1) return "end";
  return "center";
}

function shapeTooltipCaretOffset(tooltipAlign: TooltipAlign) {
  if (tooltipAlign === "start") return SHAPE_BUTTON_SIZE_PX / 2;
  if (tooltipAlign === "end") return `calc(100% - ${SHAPE_BUTTON_SIZE_PX / 2}px)`;
  return "50%";
}

const ShapeGridButton = ShapesPanelDef.fragment(
  (h, entry: ShapeCatalogEntry, tooltipAlign: TooltipAlign, selected: boolean, hovered: boolean) => {
    const Icon = shapeCatalogPreview(entry);
    const id = entry.id;
    return h.div.style({ position: "relative", display: "inline-flex" }).children(
      h.button
        .attr("type", "button")
        .attr("data-shape-entry", id)
        .attr("data-object-type", entry.objectType)
        .attr("data-direction", entry.direction)
        .attr("data-icon", entry.icon)
        .attr("data-selected", selected ? "true" : undefined)
        .attr("aria-label", entry.label)
        .attr("aria-pressed", selected ? "true" : "false")
        .on("pointerenter", ShapesPanelMessage.EnteredEntry({ id }))
        .on("pointerleave", ShapesPanelMessage.LeftEntry({ id }))
        .on("pointercancel", ShapesPanelMessage.CancelledEntryPointer({ id }))
        .on("focus", ShapesPanelMessage.FocusedEntry({ id }))
        .on("blur", ShapesPanelMessage.BlurredEntry({ id }))
        .on("click", ShapesPanelMessage.ClickedEntry({ id }))
        .style({
          width: `${SHAPE_BUTTON_SIZE_PX}px`,
          height: `${SHAPE_BUTTON_SIZE_PX}px`,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: cssVar("radius.base"),
          border: "none",
          background: selected ? SELECTED_SHAPE_BG : hovered ? cssVar("color.fill.hover") : "transparent",
          color: cssVar("color.text.body"),
          cursor: "pointer",
          transition: `background-color ${cssVar("motion.duration.fast")} ${cssVar("motion.easing.decelerate")}`,
        })
        .children(
          h.span
            .attr("data-shape-icon", id)
            .style({
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              transform: hovered ? "scale(1.14)" : "scale(1)",
              transition: "transform 120ms cubic-bezier(0.16, 1, 0.3, 1)",
            })
            .children(Icon(h, { class: "h-6 w-6", canvasStyle: h.props.canvasStyle })),
        ),
      Tooltip(h, {
        label: entry.label,
        visible: hovered,
        placement: "bottom",
        align: tooltipAlign,
        caretOffset: shapeTooltipCaretOffset(tooltipAlign),
      }),
    );
  },
);

/** One grid's buttons: tooltip alignment follows the column within that grid. */
const GridEntries = ShapesPanelDef.fragment((h, entries: readonly ShapeCatalogEntry[], hoveredEntryId: string | null) =>
  entries.map((entry, entryIndex) =>
    ShapeGridButton(
      h,
      entry,
      shapeTooltipAlign(entryIndex),
      entry.id === (h.props.selectedEntryId ?? null),
      entry.id === hoveredEntryId,
    ).key(entry.id),
  ),
);

/**
 * Whether glyph `glyphId` matches a picker query (trimmed, lowercased): its
 * label, its id, or its category's label or id — so "brand" lists every
 * brand and "network" the whole Network group. Every icon picker (this
 * panel, the Inspector's glyph picker) searches through here.
 */
export function iconGlyphMatchesQuery(glyphId: IconGlyphId, query: string): boolean {
  const glyph = ICON_GLYPHS[glyphId];
  if (!glyph) return false;
  const category = ICON_GLYPH_CATEGORIES.find((candidate) => candidate.id === glyph.category);
  return [glyph.label, glyph.id, category?.label, category?.id].some(
    (term) => term !== undefined && term.toLowerCase().includes(query),
  );
}

/**
 * `items` bucketed by their glyph's category in ICON_GLYPH_CATEGORIES order
 * (brands last), input order kept within a bucket; empty buckets drop.
 * Shared by every icon picker so they group alike.
 */
export function groupByIconCategory<T>(
  items: readonly T[],
  glyphOf: (item: T) => IconGlyphId | undefined,
): { category: (typeof ICON_GLYPH_CATEGORIES)[number]; items: T[] }[] {
  return ICON_GLYPH_CATEGORIES.map((category) => ({
    category,
    items: items.filter((item) => {
      const glyphId = glyphOf(item);
      return glyphId !== undefined && ICON_GLYPHS[glyphId]?.category === category.id;
    }),
  })).filter((group) => group.items.length > 0);
}

/** The catalog filtered by the query: labels + def-declared catalog keywords; icon entries also match their glyph id and icon category. */
function filterCategories(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return SHAPE_CATALOG;
  return SHAPE_CATALOG.map((category) => ({
    ...category,
    entries: category.entries.filter(
      (e) =>
        e.label.toLowerCase().includes(q) ||
        e.keywords?.some((k) => k.includes(q)) ||
        (e.icon !== undefined && iconGlyphMatchesQuery(e.icon, q)),
    ),
  })).filter((category) => category.entries.length > 0);
}

const clearHover = (hovered: string | null, id: string): string | null => (hovered === id ? null : hovered);

export const ShapesPanel = ShapesPanelDef.make({
  init: () => ({ query: "", collapsedSections: [], focused: false, hoveredEntryId: null }),
  update: {
    UpdatedQuery: ($, { value }) => $.evolve({ query: value }),
    FocusedSearch: ($) => $.evolve({ focused: true }),
    BlurredSearch: ($) => $.evolve({ focused: false }),
    ClickedSectionHeader: ($, { id }) =>
      $.evolve({
        collapsedSections: (collapsed) =>
          collapsed.includes(id) ? collapsed.filter((section) => section !== id) : [...collapsed, id],
      }),
    EnteredEntry: ($, { id }) => $.evolve({ hoveredEntryId: id }),
    LeftEntry: ($, { id }) => $.evolve({ hoveredEntryId: (hovered) => clearHover(hovered, id) }),
    CancelledEntryPointer: ($, { id }) => $.evolve({ hoveredEntryId: (hovered) => clearHover(hovered, id) }),
    FocusedEntry: ($, { id }) => $.evolve({ hoveredEntryId: id }),
    BlurredEntry: ($, { id }) => $.evolve({ hoveredEntryId: (hovered) => clearHover(hovered, id) }),
    ClickedEntry: ($, { id }) => {
      const step = $.evolve({ hoveredEntryId: (hovered) => clearHover(hovered, id) });
      const entry = SHAPE_CATALOG_ENTRIES.find((candidate) => candidate.id === id);
      return entry === undefined
        ? step
        : step.emit(
            ShapesPanelEvents.Picked({ shapeType: entry.objectType }),
            ShapesPanelEvents.PickedEntry({ entry }),
          );
    },
    ClickedClose: ($) => $.emit(ShapesPanelEvents.RequestedClose()),
    EndedAnimation: ($, { animationName }) =>
      $.props.exiting === true && animationName === PANEL_EXIT_ANIMATION_NAME
        ? $.emit(ShapesPanelEvents.ExitCompleted())
        : $.model,
  },
  view: (h, model) => {
    const exiting = h.props.exiting ?? false;
    const filteredCategories = filterCategories(model.query);
    return h.div
      .attr("data-shapes-panel", "")
      .attr("data-state", exiting ? "closing" : "open")
      .class(h.props.className)
      .onMount(WatchAnimationEnd().pipe(Mount.map((animationName) => ShapesPanelMessage.EndedAnimation({ animationName }))))
      .style({
        width: `${PANEL_WIDTH_PX}px`,
        height: "100%",
        background: cssVar("color.surface.panel"),
        border: `${cssVar("border.width.hairline")} solid ${cssVar("color.border.default")}`,
        borderRadius: cssVar("radius.base"),
        boxShadow: cssVar("shadow.glass"),
        display: "flex",
        flexDirection: "column",
        boxSizing: "border-box",
        padding: `${cssVar("space.3")} 10px`,
        gap: "10px",
        overflowY: "auto",
        animation: exiting ? PANEL_EXIT_ANIMATION : PANEL_ENTER_ANIMATION,
        willChange: "transform, opacity",
        ...h.props.style,
      })
      .children(
        h.el("style").key("animation-styles").children(PANEL_ANIMATION_STYLES),
        h.div
          .key("header")
          .style({ display: "flex", alignItems: "center", justifyContent: "space-between" })
          .children(
            h.span
              .key("title")
              .style({
                fontSize: cssVar("font.size.ui-lg"),
                fontWeight: cssVar("font.weight.bold"),
                color: cssVar("color.text.ink"),
              })
              .children("Shapes"),
            h.button
              .key("close")
              .attr("type", "button")
              .attr("aria-label", "Close shapes panel")
              .on("click", ShapesPanelMessage.ClickedClose())
              .style({
                border: "none",
                background: "transparent",
                cursor: "pointer",
                width: cssVar("space.5"),
                height: cssVar("space.5"),
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                color: cssVar("color.text.muted"),
              })
              .children(
                h.svg
                  .attr("viewBox", "0 0 12 12")
                  .attr("class", "h-3 w-3")
                  .attr("fill", "none")
                  .attr("aria-hidden", "true")
                  .children(
                    h.path
                      .attr("d", "M1.5 1.5 10.5 10.5M10.5 1.5 1.5 10.5")
                      .attr("stroke", "currentColor")
                      .attr("stroke-width", "1.4")
                      .attr("stroke-linecap", "round"),
                  ),
              ),
          ),
        h.input
          .key("search")
          .attr("aria-label", "Search shapes")
          .attr("placeholder", "Search shapes")
          .value(model.query)
          .on("input", ({ value }) => ShapesPanelMessage.UpdatedQuery({ value }))
          .on("focus", ShapesPanelMessage.FocusedSearch())
          .on("blur", ShapesPanelMessage.BlurredSearch())
          .style({
            borderWidth: model.focused ? cssVar("border.width.ring") : cssVar("border.width.hairline"),
            borderStyle: "solid",
            borderColor: model.focused ? FOCUS_RING : cssVar("color.border.default"),
            borderRadius: cssVar("radius.base"),
            padding: `${cssVar("space.1-5")} ${cssVar("space.2")}`,
            fontSize: cssVar("font.size.ui-xs"),
            outline: "none",
            color: cssVar("color.text.body"),
            boxSizing: "border-box",
          }),
        filteredCategories.map((category) => {
          const collapsed = model.collapsedSections.includes(category.id);
          return h.div
            .key(`category-${category.id}`)
            .attr("data-shape-category", category.id)
            .children(
              SectionHeader(h, category.id, category.label, collapsed).key("header"),
              collapsed
                ? null
                : category.id === "icons"
                  ? // One sub-grid per icon category under a muted sub-heading;
                    // the Icons header above stays the section's one collapsible.
                    h.div
                      .key("grid")
                      .attr("data-shape-grid", category.id)
                      .style({ display: "grid", rowGap: cssVar("space.2") })
                      .children(
                        groupByIconCategory(category.entries, (entry) => entry.icon).map(({ category: group, items }) =>
                          h.div
                            .key(group.id)
                            .attr("role", "group")
                            .attr("aria-label", group.label)
                            .attr("data-icon-category", group.id)
                            .children(
                              h.div
                                .key("heading")
                                .attr("aria-hidden", "true")
                                .style({
                                  padding: `${cssVar("space.0-5")} ${cssVar("space.1")} ${cssVar("space.1")}`,
                                  fontSize: cssVar("font.size.ui-2xs"),
                                  fontWeight: cssVar("font.weight.medium"),
                                  color: ICON_GROUP_HEADING_COLOR,
                                })
                                .children(group.label),
                              h.div
                                .key("grid")
                                .attr("data-icon-grid", group.id)
                                .style(SHAPE_GRID_STYLE)
                                .children(GridEntries(h, items, model.hoveredEntryId)),
                            ),
                        ),
                      )
                  : h.div
                      .key("grid")
                      .attr("data-shape-grid", category.id)
                      .style(SHAPE_GRID_STYLE)
                      .children(GridEntries(h, category.entries, model.hoveredEntryId)),
            );
        }),
      );
  },
});
