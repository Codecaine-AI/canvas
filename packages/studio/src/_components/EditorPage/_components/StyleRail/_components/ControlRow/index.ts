import type { Html } from "@effect/ui/html";
import "./styles.css";
import type { RowProps } from "./types";
import { BooleanRow } from "./_components/BooleanRow";
import { ColorRow } from "./_components/ColorRow";
import { NumberRow } from "./_components/NumberRow";
import { SelectRow } from "./_components/SelectRow";

export type ControlRowProps<M> = RowProps<M> & {
  /** Why an overridden row shows while its condition does not hold; undefined for a live row. */
  inactiveNote: string | undefined;
};

const ControlRowBody = <M>(h: Html.H<M>, props: RowProps<M>) => {
  switch (props.control.kind) {
    case "number":
      return NumberRow(h, props);
    case "color":
      return ColorRow(h, props);
    case "select":
      return SelectRow(h, props);
    case "boolean":
      return BooleanRow(h, props);
  }
};

export const ControlRow = <M>(h: Html.H<M>, { inactiveNote: note, ...props }: ControlRowProps<M>) => {
  if (!note) return ControlRowBody(h, props);
  return h.div.class("canvas-style-rail-inactive-row").attr("data-inactive", "true").children(
    ControlRowBody(h, props),
    h.p.class("canvas-style-rail-inactive-note").children(note),
  );
};
