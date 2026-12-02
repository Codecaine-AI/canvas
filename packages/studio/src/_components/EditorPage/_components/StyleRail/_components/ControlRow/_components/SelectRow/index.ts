import type { Html } from "@effect/ui/html";
import "./styles.css";
import { controlId, controlName } from "../../../../utils";
import type { RowProps } from "../../types";
import { RowLabel } from "../RowLabel";

export const SelectRow = <M>(h: Html.H<M>, props: RowProps<M>) => {
  const radioName = h.id("options", controlId(props.control));
  const value = String(props.value);
  return h.div.class("grid gap-1.5 text-ui-xs").attr("data-control", controlId(props.control)).children(
    RowLabel(h, { control: props.control, htmlFor: undefined, overridden: props.overridden, onReset: props.onReset }),
    h.div.attr("role", "radiogroup").attr("aria-label", controlName(props.control)).class("canvas-style-segmented").children(
      (props.control.options ?? []).map((option) =>
        h.label
          .key(String(option.value))
          .class("canvas-style-segment")
          .attr("data-active", option.value === value ? "true" : "false")
          .attr("title", option.label)
          .children(
            h.input
              .attr("type", "radio")
              .class("canvas-style-visually-hidden")
              .attr("name", radioName)
              .value(String(option.value))
              .checked(option.value === value)
              .on("change", () => props.onChange(option.value)),
            h.span.class("truncate").children(option.label),
          )
      ),
    ),
  );
};
