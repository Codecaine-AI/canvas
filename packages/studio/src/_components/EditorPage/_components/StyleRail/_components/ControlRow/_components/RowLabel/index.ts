import type { CanvasStyleControl } from "@codecaine-ai/canvas/style";
import type { Html } from "@effect/ui/html";
import "./styles.css";
import { controlName } from "../../../../utils";

export type RowLabelProps<M> = {
  control: CanvasStyleControl;
  htmlFor: string | undefined;
  overridden: boolean;
  onReset: M;
};

/** The override dot: a reset button while the token is overridden, a hollow marker otherwise. */
export const RowLabel = <M>(h: Html.H<M>, { control, htmlFor, overridden, onReset }: RowLabelProps<M>) =>
  h.span.class("canvas-style-rail-row-label").attr("title", control.description).children(
    overridden
      ? h.button
        .key("reset")
        .attr("type", "button")
        .class("canvas-style-rail-row-override-dot")
        .attr("data-overridden", "true")
        .attr("aria-label", `Reset ${controlName(control)} to the theme default`)
        .attr("title", "Reset to theme default")
        .on("click", onReset)
      : h.span.key("marker").attr("aria-hidden", "true").class("canvas-style-rail-row-override-dot").attr("data-overridden", "false"),
    htmlFor !== undefined
      ? h.label.attr("for", htmlFor).class("truncate").children(control.label)
      : h.span.class("truncate").children(control.label),
  );
