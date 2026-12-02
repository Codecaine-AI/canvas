import type { Html } from "@effect/ui/html";
import "./styles.css";
import { controlId, controlName } from "../../../../utils";
import type { RowProps } from "../../types";
import { RowLabel } from "../RowLabel";

export const BooleanRow = <M>(h: Html.H<M>, props: RowProps<M>) => {
  const switchId = h.id("switch", controlId(props.control));
  return h.div.class("flex min-h-7 items-center justify-between gap-3 text-ui-xs").attr("data-control", controlId(props.control)).children(
    RowLabel(h, { control: props.control, htmlFor: switchId, overridden: props.overridden, onReset: props.onReset }),
    h.input
      .id(switchId)
      .attr("type", "checkbox")
      .attr("role", "switch")
      .class("canvas-style-toggle")
      .attr("aria-label", controlName(props.control))
      .checked(props.value === true)
      .on("change", ({ checked }) => props.onChange(checked)),
  );
};
