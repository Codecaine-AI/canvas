import { formatColor, formatHex, normalizeColor, parseColor } from "@codecaine-ai/canvas";
import type { Html } from "@effect/ui/html";
import "./styles.css";
import { controlId, controlName } from "../../../../utils";
import type { RowProps } from "../../types";
import { RowLabel } from "../RowLabel";

/**
 * A swatch with the native picker, and the color as text. While focused the
 * field shows what is typed; each valid color applies at once, and leaving
 * the field shows the stored (canonical) value again.
 */
export const ColorRow = <M>(h: Html.H<M>, props: RowProps<M>) => {
  const { control } = props;
  const textId = h.id("color", controlId(control));
  const value = String(props.value);
  const parsed = parseColor(value);
  const shown = props.draft ?? value.replace(/\s+/g, "");
  const invalid = props.draft !== undefined && normalizeColor(props.draft) === null;
  const name = controlName(control);
  return h.div.class("flex min-h-7 items-center justify-between gap-2 text-ui-xs").attr("data-control", controlId(control)).children(
    RowLabel(h, { control, htmlFor: textId, overridden: props.overridden, onReset: props.onReset }),
    h.span.class("flex shrink-0 items-center gap-1.5").children(
      h.span.class("canvas-style-swatch").attr("title", "Pick a color").children(
        h.span.class("canvas-style-swatch-fill").style({ background: value }),
        // A color the picker cannot read gets no picker: the text field fixes it.
        parsed &&
          h.input
            .attr("type", "color")
            .attr("aria-label", `${name} picker`)
            .value(formatHex(parsed).toLowerCase())
            .on("input", ({ value: pickedText }) => {
              const picked = parseColor(pickedText);
              // The native picker has no alpha: keep the token's own.
              return picked ? props.onChange(formatColor({ ...picked, a: parsed.a })) : undefined;
            }),
      ),
      h.input
        .ref(props.draftRef)
        .id(textId)
        .attr("type", "text")
        .class("canvas-style-color-text")
        .attr("aria-label", name)
        .attr("aria-invalid", invalid ? "true" : undefined)
        .attr("spellcheck", "false")
        .attr("autocomplete", "off")
        .value(shown)
        .on("focus", () => props.onDraftFocus(shown))
        .on("input", ({ value: text }) => props.onDraftInput(text))
        .on("blur", props.onDraftBlur)
        .on("keydown", ({ key }) => (key === "Enter" ? props.onDraftEnter : undefined)),
    ),
  );
};
