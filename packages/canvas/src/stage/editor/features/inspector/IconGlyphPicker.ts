/**
 * IconGlyphPicker — the Inspector's glyph field: a section's optional header
 * icon ("Icon", with a None option) and an icon object's required glyph
 * ("Glyph", no None). The row shows the current glyph as a toggle that opens
 * an inline picker: a search box, then every roster glyph grouped by
 * category. It searches and groups through the Shapes panel's helpers and
 * draws glyphs through shapeCatalogPreview, so every icon picker finds,
 * orders, and draws glyphs the same way.
 *
 * API (component `IconGlyphPicker`):
 * - props: `label` ("Icon" or "Glyph"), `value` (the current glyph; absent
 *   shows "None"), `allowNone` (offer None first; off for icon objects),
 *   `style` (the resolved canvas style the previews draw in; it replaces the
 *   React `useCanvasStyle()` read).
 * - events (React prop -> event): `onPick(glyph)` -> `Picked { glyph }`
 *   (`glyph` absent when None is picked).
 * - Picking or Escape closes the panel and gives the focus back to the
 *   toggle; the search box takes the focus as the panel opens. Escape inside
 *   the panel must not reach the canvas hotkeys: the Inspector root stops
 *   key propagation (focus-mounts.ts `StopKeyPropagation`).
 */
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { ChevronDownIcon } from "../../../../ui/icons";
import { Button } from "../../../../ui/button";
import { Input } from "../../../../ui/input";
import { cn } from "../../../../ui/cn";
import { ICON_GLYPHS, ICON_GLYPH_IDS } from "../../../../objects/shapes/icon/icon-glyphs";
import type { CanvasIconGlyph } from "../../../../state/schema";
import { CANVAS_ICON_GLYPHS } from "../../../../state/schema/object-types";
import { CanvasStyleSchema } from "../../../../state/schema/schemas";
import { groupByIconCategory, iconGlyphMatchesQuery } from "../../components/ShapesPanel";
import { shapeCatalogPreview } from "../../components/shape-previews";
import { FocusOnMount, RefocusOnClose } from "../text-editing/focus-mounts";

/** An ARIA boolean attribute value, as React wrote `aria-*={boolean}`. */
const ariaBool = (value: boolean) => (value ? "true" : "false");

/** A glyph's picker preview, resolved like a Shapes-panel icon entry. */
function glyphPreview(glyph: CanvasIconGlyph) {
  return shapeCatalogPreview({ id: `icon-${glyph}`, objectType: "icon", icon: glyph });
}

const IconGlyphSchema = Schema.Literals(CANVAS_ICON_GLYPHS);

export const IconGlyphPickerProps = Schema.Struct({
  /** Row label: "Icon" for a section's header icon, "Glyph" for an icon object. */
  label: Schema.String,
  /** The current glyph; absent shows "None". */
  value: Schema.optional(IconGlyphSchema),
  /** Offer None first. Off for icon objects: an icon must keep a glyph. */
  allowNone: Schema.optionalKey(Schema.Boolean),
  style: CanvasStyleSchema,
});
export type IconGlyphPickerProps = typeof IconGlyphPickerProps.Type;

const IconGlyphPickerModel = Schema.Struct({
  open: Schema.Boolean,
  /** The panel's search text; it starts empty each time the panel opens. */
  query: Schema.String,
});

export const IconGlyphPickerMessage = UiSchema.TaggedEnum({
  ClickedToggle: {},
  UpdatedQuery: { query: Schema.String },
  ClickedNone: {},
  ClickedGlyph: { glyph: IconGlyphSchema },
  PressedEscape: {},
});
export type IconGlyphPickerMessage = typeof IconGlyphPickerMessage.Type;

export const IconGlyphPickerEvents = UiSchema.TaggedEnum({
  Picked: { glyph: Schema.optional(IconGlyphSchema) },
});
export type IconGlyphPickerEvents = typeof IconGlyphPickerEvents.Type;

const IconGlyphPickerDef = Html.component({
  name: "IconGlyphPicker",
  props: IconGlyphPickerProps,
  model: IconGlyphPickerModel,
  message: IconGlyphPickerMessage,
  events: IconGlyphPickerEvents,
});

const closed = { open: false, query: "" } as const;

const GlyphCell = (h: Html.H<IconGlyphPickerMessage>, glyph: CanvasIconGlyph, pressed: boolean, style: IconGlyphPickerProps["style"]) => {
  const { label } = ICON_GLYPHS[glyph];
  return Button(h, {
    size: "icon-sm",
    variant: "ghost",
    class: "aria-pressed:bg-accent aria-pressed:ring-[length:var(--ds-border-width-hairline)] aria-pressed:ring-foreground/40",
  })
    .key(glyph)
    .attr("type", "button")
    .attr("aria-label", label)
    .attr("aria-pressed", ariaBool(pressed))
    .attr("title", label)
    .attr("data-icon-glyph", glyph)
    .on("click", IconGlyphPickerMessage.ClickedGlyph({ glyph }))
    .children(glyphPreview(glyph)(h, { class: "size-5", canvasStyle: style }));
};

const GlyphPanel = (h: Html.H<IconGlyphPickerMessage>, id: string, query: string, props: IconGlyphPickerProps) => {
  const q = query.trim().toLowerCase();
  const glyphs = q ? ICON_GLYPH_IDS.filter((glyph) => iconGlyphMatchesQuery(glyph, q)) : ICON_GLYPH_IDS;
  const groups = groupByIconCategory(glyphs, (glyph) => glyph);
  return h.div
    .id(id)
    .class("grid gap-2 rounded border border-border/70 p-2")
    // Escape closes the picker.
    .on("keydown", ({ key }) => (key === "Escape" ? IconGlyphPickerMessage.PressedEscape() : undefined))
    .children(
      Input(h, { class: "h-8 text-ui-xs md:text-ui-xs" })
        .attr("aria-label", "Search icons")
        .attr("placeholder", "Search icons")
        .value(query)
        .on("input", ({ value }) => IconGlyphPickerMessage.UpdatedQuery({ query: value }))
        .onMount(FocusOnMount()),
      props.allowNone === true
        ? Button(h, { size: "xs", variant: "ghost", class: "justify-start font-regular aria-pressed:bg-accent" })
          .attr("type", "button")
          .attr("aria-pressed", ariaBool(props.value === undefined))
          .on("click", IconGlyphPickerMessage.ClickedNone())
          .children("None")
        : null,
      h.div.class("max-h-65 overflow-y-auto").children(
        groups.length === 0
          ? h.div.class("py-3 text-center text-ui-xs text-muted-foreground").children("No icons found")
          : h.div.class("grid gap-2").children(
            groups.map(({ category, items }) =>
              h.div
                .key(category.id)
                .attr("role", "group")
                .attr("aria-label", category.label)
                .attr("data-icon-category", category.id)
                .children(
                  h.div.attr("aria-hidden", "true").class("mb-1 text-ui-2xs text-muted-foreground").children(category.label),
                  h.div.class("grid grid-cols-7 gap-1").children(
                    items.map((glyph) => GlyphCell(h, glyph, glyph === props.value, props.style).key(glyph)),
                  ),
                )
            ),
          ),
      ),
    );
};

const iconGlyphPickerView = IconGlyphPickerDef.view((h, model) => {
  const { label, value, style } = h.props;
  const panelId = h.id("glyph-panel");
  const currentLabel = value ? (ICON_GLYPHS[value]?.label ?? value) : "None";
  return h.div.class("grid gap-1 text-ui-xs").children(
    h.span.class("text-muted-foreground").children(label),
    Button(h, { size: "sm", variant: "outline", class: "justify-start font-regular" })
      .attr("type", "button")
      .attr("aria-label", `${label}: ${currentLabel}`)
      .attr("aria-expanded", ariaBool(model.open))
      .attr("aria-controls", model.open ? panelId : undefined)
      .on("click", IconGlyphPickerMessage.ClickedToggle())
      .onMount(RefocusOnClose({ open: model.open }))
      .children(
        // The open panel can draw the same glyph: the toggle's preview keys its mask apart.
        value ? glyphPreview(value)(h, { class: "size-4", canvasStyle: style, idKey: "current" }) : null,
        h.span.class("min-w-0 flex-1 truncate text-left").children(currentLabel),
        ChevronDownIcon(h, {
          class: cn("size-3.5 text-muted-foreground transition-transform", model.open && "rotate-180"),
        }),
      ),
    model.open ? GlyphPanel(h, panelId, model.query, h.props) : null,
  );
});

export const IconGlyphPicker = IconGlyphPickerDef.make({
  init: () => closed,
  update: {
    ClickedToggle: ($) => (
      $.model.open ? $.set(closed) : $.evolve({ open: true })
    ),
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
    ClickedNone: ($) => $.set(closed).emit(IconGlyphPickerEvents.Picked({ glyph: undefined })),
    ClickedGlyph: ($, { glyph }) => $.set(closed).emit(IconGlyphPickerEvents.Picked({ glyph })),
    PressedEscape: ($) => $.set(closed),
  },
  view: iconGlyphPickerView,
});
