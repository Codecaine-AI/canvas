import { ChevronDownIcon } from "@codecaine-ai/canvas/ui/icons";
import { CANVAS_STYLE_GROUP_LABELS, type CanvasStyleGroup } from "@codecaine-ai/canvas/style";
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import "./styles.css";

export type GroupSectionProps<M, C extends View.Children<M>> = {
  group: CanvasStyleGroup;
  open: boolean;
  overrideCount: number;
  onToggle: M;
  children: C;
};

export const GroupSection = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  { group, open, overrideCount: count, onToggle, children }: GroupSectionProps<M, C>,
) => {
  const bodyId = h.id("group-body", group);
  const label = CANVAS_STYLE_GROUP_LABELS[group];
  return h.section.class("canvas-style-rail-group").attr("data-group", group).children(
    h.button
      .attr("type", "button")
      .class("canvas-style-rail-group-header")
      .attr("aria-expanded", open ? "true" : "false")
      .attr("aria-controls", open ? bodyId : undefined)
      .on("click", onToggle)
      .children(
        h.span.children(label),
        h.span.class("flex items-center gap-2").children(
          count > 0 &&
            h.span
              .class("canvas-style-rail-group-count")
              .attr("title", `${count} ${count === 1 ? "override" : "overrides"} in ${label}`)
              .children(String(count)),
          ChevronDownIcon(h, { class: "h-3 w-3 transition-transform", style: { transform: open ? "none" : "rotate(-90deg)" } }),
        ),
      ),
    open && h.div.id(bodyId).class("canvas-style-rail-group-body").children(children),
  );
};
