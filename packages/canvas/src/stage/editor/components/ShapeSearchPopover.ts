import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { cssVar } from "@codecaine-ai/design-system";
import { EDITOR_STYLE } from "./editor-style";
import { SHAPE_SEARCH_ENTRIES, type ShapeCatalogEntry } from "../../../objects/catalog";
import { shapeCatalogPreview } from "./shape-previews";
import { Tooltip } from "../../../ui/Tooltip";
import { CanvasObjectSchema, CanvasStyleSchema } from "../../../state/schema/schemas";

/**
 * ShapeSearchPopover — Panel A from figjam-trim-catalog.md section 4: the
 * compact dark "Search for a shape" popover, anchored above the selected
 * object's shape-swap control (NOT the bottom dock — that opens the larger
 * ShapesPanel instead).
 *
 * Ground truth (fj-032-041), FigJam-scale restyle: floats centered as a
 * 232px dark panel matching the color-popover family, with a 5-column,
 * scrollable 36px icon grid. Icons are monochrome technical/object glyphs
 * (chip, database, monitor, envelope, ...) — NOT basic geometric shapes.
 * Dark in both app themes: the root sets `data-theme="dark"` and the panel
 * takes the unpinned design-system tokens.
 *
 * Effect UI component API (`ShapeSearchPopover(h, { props, onEmit })`):
 *   - props: `canvasStyle: CanvasStyle` (the resolved canvas style; the React
 *     previews read it from context), `className?: string`,
 *     `style?: Record<string, string>` (camelCase inline styles, merged last).
 *   - events (React callback -> event):
 *       onPick(shapeType) -> `Picked { shapeType }`
 *   - no slots. The Model holds the search query and the hovered entry.
 */

const ShapeSearchPopoverProps = Schema.Struct({
  canvasStyle: CanvasStyleSchema,
  className: Schema.optionalKey(Schema.String),
  style: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
export type ShapeSearchPopoverProps = typeof ShapeSearchPopoverProps.Type;

const ShapeSearchPopoverModel = Schema.Struct({
  query: Schema.String,
  hoveredId: Schema.NullOr(Schema.String),
});

const ShapeSearchPopoverMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { value: Schema.String },
  EnteredEntry: { id: Schema.String },
  LeftEntry: { id: Schema.String },
  ClickedEntry: { id: Schema.String },
});
type ShapeSearchPopoverMessage = typeof ShapeSearchPopoverMessage.Type;

export const ShapeSearchPopoverEvents = UiSchema.TaggedEnum({
  Picked: { shapeType: CanvasObjectSchema.fields.type },
});
export type ShapeSearchPopoverEvents = typeof ShapeSearchPopoverEvents.Type;

const ShapeSearchPopoverDef = Html.component({
  name: "ShapeSearchPopover",
  props: ShapeSearchPopoverProps,
  model: ShapeSearchPopoverModel,
  message: ShapeSearchPopoverMessage,
  events: ShapeSearchPopoverEvents,
});

const POPOVER_WIDTH_PX = 232;
const POPOVER_BG = EDITOR_STYLE.selectionToolbarBg;

/**
 * Scrollbar restyle for the shape grid: slim round thumb on a transparent
 * track, matching the dark panel (replaces the chunky default trim). The
 * @supports block is the Firefox fallback — it has no ::-webkit-scrollbar,
 * so it gets the standard thin-scrollbar properties instead.
 */
const GRID_SCROLLBAR_STYLES = `
[data-shape-search-grid]::-webkit-scrollbar {
  width: ${cssVar("space.2")};
}
[data-shape-search-grid]::-webkit-scrollbar-track {
  background: transparent;
}
[data-shape-search-grid]::-webkit-scrollbar-thumb {
  background: ${cssVar("color.border.strong")};
  border-radius: ${cssVar("radius.pill")};
  border: ${cssVar("space.0-5")} solid transparent;
  background-clip: padding-box;
}
[data-shape-search-grid]::-webkit-scrollbar-thumb:hover {
  background-color: ${cssVar("color.text.faint")};
}
@supports not selector(::-webkit-scrollbar) {
  [data-shape-search-grid] {
    scrollbar-width: thin;
    scrollbar-color: ${cssVar("color.border.strong")} transparent;
  }
}
`;

/**
 * The entries whose label or def-declared catalog keywords (P4: entries carry
 * the registry's `catalog.keywords`, so "box" finds Square, "subroutine" finds
 * Predefined process) contain the trimmed, lowercased query.
 */
function filterEntries(query: string): readonly ShapeCatalogEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return SHAPE_SEARCH_ENTRIES;
  return SHAPE_SEARCH_ENTRIES.filter((e) => e.label.toLowerCase().includes(q) || e.keywords?.some((k) => k.includes(q)));
}

const SearchEntry = ShapeSearchPopoverDef.fragment((h, entry: ShapeCatalogEntry, hovered: boolean) => {
  const Icon = shapeCatalogPreview(entry);
  return h.div.style({ position: "relative", display: "inline-flex" }).children(
    h.button
      .attr("type", "button")
      .attr("data-shape-entry", entry.id)
      .attr("data-object-type", entry.objectType)
      .attr("aria-label", entry.label)
      .on("pointerenter", ShapeSearchPopoverMessage.EnteredEntry({ id: entry.id }))
      .on("pointerleave", ShapeSearchPopoverMessage.LeftEntry({ id: entry.id }))
      .on("click", ShapeSearchPopoverMessage.ClickedEntry({ id: entry.id }))
      .style({
        width: "36px",
        height: "36px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: EDITOR_STYLE.flyoutItemRadius,
        border: "none",
        background: hovered ? cssVar("color.fill.hover") : "transparent",
        color: cssVar("color.text.ink"),
        cursor: "pointer",
      })
      .children(Icon(h, { class: "h-5 w-5", canvasStyle: h.props.canvasStyle })),
    Tooltip(h, { label: entry.label, visible: hovered, placement: "top" }),
  );
});

export const ShapeSearchPopover = ShapeSearchPopoverDef.make({
  init: () => ({ query: "", hoveredId: null }),
  update: {
    UpdatedQuery: ($, { value }) => $.evolve({ query: value }),
    EnteredEntry: ($, { id }) => $.evolve({ hoveredId: id }),
    // React's mouseleave cleared the hover whichever entry it was on.
    LeftEntry: ($) => $.evolve({ hoveredId: null }),
    ClickedEntry: ($, { id }) => {
      const entry = SHAPE_SEARCH_ENTRIES.find((candidate) => candidate.id === id);
      return entry === undefined ? $.model : $.emit(ShapeSearchPopoverEvents.Picked({ shapeType: entry.objectType }));
    },
  },
  view: (h, model) => {
    const filtered = filterEntries(model.query);
    return h.div
      .attr("role", "dialog")
      .attr("aria-label", "Search for a shape")
      .attr("data-shape-search-popover", "")
      .attr("data-theme", "dark")
      .class(h.props.className)
      .style({
        width: `${POPOVER_WIDTH_PX}px`,
        background: POPOVER_BG,
        borderRadius: EDITOR_STYLE.flyoutRadius,
        padding: EDITOR_STYLE.flyoutPadding,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        gap: cssVar("space.2"),
        ...h.props.style,
      })
      .children(
        h.el("style").key("scrollbar-styles").children(GRID_SCROLLBAR_STYLES),
        h.div
          .key("search")
          .style({
            display: "flex",
            alignItems: "center",
            gap: cssVar("space.1-5"),
            background: cssVar("color.fill.chip"),
            borderRadius: cssVar("radius.base"),
            padding: `${cssVar("space.1-5")} ${cssVar("space.2")}`,
          })
          .children(
            h.svg
              .attr("viewBox", "0 0 16 16")
              .attr("class", "h-3.5 w-3.5")
              .attr("fill", "none")
              .attr("aria-hidden", "true")
              .style({ color: cssVar("color.text.muted") })
              .children(
                h.circle.key("lens").attr("cx", "7").attr("cy", "7").attr("r", "4.5").attr("stroke", "currentColor").attr("stroke-width", "1.4"),
                h.path
                  .key("handle")
                  .attr("d", "M10.5 10.5 14 14")
                  .attr("stroke", "currentColor")
                  .attr("stroke-width", "1.4")
                  .attr("stroke-linecap", "round"),
              ),
            h.input
              .attr("aria-label", "Search for a shape")
              .attr("placeholder", "Search for a shape")
              .value(model.query)
              .on("input", ({ value }) => ShapeSearchPopoverMessage.UpdatedQuery({ value }))
              .style({
                background: "transparent",
                border: "none",
                outline: "none",
                color: cssVar("color.text.body"),
                fontSize: cssVar("font.size.ui-sm"),
                flex: "1",
                minWidth: "0",
              }),
          ),
        h.div
          .key("grid")
          .attr("data-shape-search-grid", "")
          .style({
            display: "grid",
            gridTemplateColumns: "repeat(5, 1fr)",
            gap: cssVar("space.1"),
            maxHeight: "220px",
            overflowY: "auto",
            overflowX: "hidden",
          })
          .children(
            filtered.map((entry) => SearchEntry(h, entry, model.hoveredId === entry.id).key(entry.id)),
            filtered.length === 0 &&
              h.div
                .key("empty")
                .style({
                  gridColumn: "1 / -1",
                  color: cssVar("color.text.muted"),
                  fontSize: cssVar("font.size.ui-2xs"),
                  padding: `${cssVar("space.2")} ${cssVar("space.0-5")}`,
                })
                .children("No shapes found"),
          ),
      );
  },
});
