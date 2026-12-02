import { snapToControlStep } from "@codecaine-ai/canvas/style";
import type { Html } from "@effect/ui/html";
import "./styles.css";
import { controlId, controlName } from "../../../../utils";
import type { RowProps } from "../../types";
import { RowLabel } from "../RowLabel";

const optional = (value: number | undefined): string | undefined => (value === undefined ? undefined : String(value));

/**
 * A slider and its exact input. The exact input keeps its own text while
 * focused, so "0." or an empty field can be typed through; every parseable
 * value applies at once, snapped to the step on snapping controls (a typed
 * weight of 450 applies 500; the field shows the applied value once it loses
 * focus).
 */
export const NumberRow = <M>(h: Html.H<M>, props: RowProps<M>) => {
  const { control } = props;
  const sliderId = h.id("slider", controlId(control));
  const value = Number(props.value);
  const name = controlName(control);
  const unit = control.key.endsWith("Px") ? "px" : null;
  return h.div.class("grid gap-1.5 text-ui-xs").attr("data-control", controlId(control)).children(
    h.span.class("flex items-center justify-between gap-3").children(
      RowLabel(h, { control, htmlFor: sliderId, overridden: props.overridden, onReset: props.onReset }),
      h.span.class("flex shrink-0 items-center gap-1 text-ui-2xs text-muted-foreground").children(
        h.input
          .ref(props.draftRef)
          .attr("type", "number")
          .class("canvas-style-number")
          .attr("aria-label", `${name} value`)
          .attr("min", optional(control.min))
          .attr("max", optional(control.max))
          .attr("step", optional(control.step))
          .value(props.draft ?? String(value))
          .on("focus", () => props.onDraftFocus(String(value)))
          .on("input", ({ value: text }) => props.onDraftInput(text))
          .on("blur", props.onDraftBlur)
          .on("keydown", ({ key }) => (key === "Enter" ? props.onDraftEnter : undefined)),
        unit,
      ),
    ),
    h.input
      .id(sliderId)
      .class("canvas-style-range")
      .attr("type", "range")
      .attr("min", optional(control.min))
      .attr("max", optional(control.max))
      .attr("step", optional(control.step))
      .value(String(value))
      .attr("aria-label", name)
      .on("input", ({ value: text }) => props.onChange(snapToControlStep(control, Number(text)))),
  );
};
