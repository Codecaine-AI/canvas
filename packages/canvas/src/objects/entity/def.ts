import type { Html } from "@effect/ui/html";
import { objectTypeDefaults } from "../../state/schema/object-defaults";
import { BBOX_OUTLINE } from "../geometry";
import { ObjectShell, px } from "../object-shell";
import { containerColorOf, type ObjectDef, type ObjectNode, type ObjectRenderArgs } from "../object-def";
import { entityCardDrawing, entityPrimitiveElement, type EntityPrimitive } from "./drawing";
import { ENTITY_CARD, layoutEntityCard } from "./layout";

/**
 * One draw-list primitive as an inline-SVG element: the element name and
 * attributes of entityPrimitiveElement, which the static renderer writes too.
 */
const EntityPrimitiveView = <M>(h: Html.H<M>, primitive: EntityPrimitive, index: number) => {
  const { attributes } = entityPrimitiveElement(primitive);
  const attrs = Object.fromEntries(attributes);
  const key = `${index}-${primitive.part}`;
  if (primitive.kind === "rect") return h.rect.key(key).attrs(attrs);
  if (primitive.kind === "path") return h.path.key(key).attrs(attrs);
  return h.svgText
    .key(key)
    .attrs(attrs)
    .children(
      primitive.runs
        ? primitive.runs.map((run, runIndex) => h.tspan.key(String(runIndex)).attr("fill", run.fill).children(run.text))
        : primitive.text,
    );
};

/**
 * The entity card (the data-model family's record): a dark code panel with a
 * head and one row per field, or the collapsed pill. The card is one inline
 * SVG drawn from the shared draw list (./drawing.ts over ./layout.ts), the
 * same list the static renderer writes, so the stage and a PNG show one card.
 *
 * The button takes the layout's size at the object's stored corner: an
 * entity sizes itself to its rows. It paints nothing of its own (no fill, no
 * border): the SVG's panel is the card.
 *
 * The toggle box carries `data-canvas-entity-toggle` with the object id, and
 * no handler: the stage input mount resolves a hit from the attribute, like
 * every other canvas affordance.
 */
const EntityObjectView = <M>(h: Html.H<M>, args: ObjectRenderArgs): ObjectNode<M> => {
  const { object } = args;
  const layout = layoutEntityCard(object);
  const { width, height } = layout.size;
  return ObjectShell(h, {
    object,
    renderShape: "entity",
    className: "interactive-canvas-object interactive-canvas-object-entity",
    selected: args.selected,
    changed: args.changed,
    dropTarget: args.dropTarget,
    editable: args.editable,
    canvasStyle: args.style,
    container: containerColorOf(args, object.id),
    buttonBorder: "suppressed",
    style: {
      width: px(width),
      height: px(height),
      padding: "0",
      background: "transparent",
      borderColor: "transparent",
      // The base trim clips to the theme's shape radius; the card keeps its
      // own corners (the pill's when collapsed), so the stage ring follows them.
      borderRadius: px(layout.collapsed ? height / 2 : ENTITY_CARD.cornerRadiusPx),
      overflow: "visible",
    },
  })
    .attr("data-canvas-entity-collapsed", layout.collapsed ? "true" : undefined)
    .children(
      h.svg
        .attr("aria-hidden", "true")
        .attr("data-canvas-entity-card", object.id)
        .attr("viewBox", `0 0 ${width} ${height}`)
        .attr("width", String(width))
        .attr("height", String(height))
        .style({ position: "absolute", left: "0", top: "0", overflow: "visible", pointerEvents: "none" })
        .children(
          entityCardDrawing(layout).map((primitive, index) => EntityPrimitiveView(h, primitive, index)),
          h.rect
            .key("toggle-hit")
            .attr("data-canvas-entity-toggle", object.id)
            .attr("aria-label", layout.collapsed ? `Expand ${layout.pillLabel}` : `Collapse ${layout.pillLabel}`)
            .attr("x", String(layout.toggle.x - 4))
            .attr("y", String(layout.toggle.y - 4))
            .attr("width", String(layout.toggle.width + 8))
            .attr("height", String(layout.toggle.height + 8))
            .attr("fill", "transparent")
            .style({ pointerEvents: "all", cursor: "pointer" }),
        ),
    );
};

export const entityDef: ObjectDef = {
  kind: "entity",
  render: EntityObjectView,
  // The card styles itself inline, from the draw list: no stylesheet rules.
  css: "",
  defaults: objectTypeDefaults("entity"),
  // The card paints in its own Dark+ tokens (theme/entity-tokens.ts); the
  // role only names the last-picked color bucket an entity shares with shapes.
  colorRole: "shape",
  buttonBorder: "suppressed",
  outline: BBOX_OUTLINE,
  // The layout owns the size (./layout.ts), so the card has no resize handles.
  handles: "none",
  dragCapture: "none",
  // The name and the rows are drawn by the card, not by a text slot. Tools
  // edit them; the in-place editor does not open on an entity.
  textEditing: { editable: false },
};
