import type { Html } from "@effect/ui/html";

import { IconSvg, type IconProps } from "./icon-props";

/**
 * Hand-authored icons that are NOT part of the generated Nucleo set
 * (see manifest.json `custom: true` entries):
 * - ColorSwatchIcon — a filled circle whose color is data, not trim
 *   styling, so it can't be expressed as a currentColor Nucleo outline.
 * - SectionIcon — FigJam sections icon, not from the Nucleo library
 *   (source asset: ./sections-icon.svg).
 * - StickyIcon — sticky note with a top-left peel, not from the Nucleo
 *   library (source asset: ./sticky-note-icon.svg; the asset's 1024px
 *   y-flipped coordinates are baked down to the 18px trim-icon grid here,
 *   with the fold flap extended past the asset's so the peel stays legible
 *   at dock size).
 *
 * Each is `XIcon(h, props?)` and returns the `h.svg` builder (see IconProps).
 */

/** `color` is the swatch's data; without one the dot takes the surrounding text color. */
export const ColorSwatchIcon = <M>(
  h: Html.H<M>,
  { color = "currentColor", ...props }: IconProps & { readonly color?: string | undefined } = {},
) => IconSvg(h, "0 0 16 16", props).children(h.circle.attr("cx", "8").attr("cy", "8").attr("r", "5.5").attr("fill", color));

export const SectionIcon = <M>(h: Html.H<M>, props: IconProps = {}) =>
  IconSvg(h, "0 0 112 112", props).children(
    h.rect.attr("x", "4").attr("y", "4").attr("width", "56").attr("height", "24").attr("rx", "4").attr("stroke", "currentColor").attr("stroke-width", "8"),
    h.path
      .attr("d", "M76 4H97C103.075 4 108 8.925 108 15V97C108 103.075 103.075 108 97 108H15C8.925 108 4 103.075 4 97V44")
      .attr("stroke", "currentColor")
      .attr("stroke-width", "8")
      .attr("stroke-linecap", "butt")
      .attr("stroke-linejoin", "round"),
  );

/** One round-capped 1.25 outline stroke, as every StickyIcon path draws. */
const StickyStroke = <M>(h: Html.H<M>, d: string) =>
  h.path
    .attr("d", d)
    .attr("fill", "none")
    .attr("stroke", "currentColor")
    .attr("stroke-linecap", "round")
    .attr("stroke-linejoin", "round")
    .attr("stroke-width", "1.25");

export const StickyIcon = <M>(h: Html.H<M>, props: IconProps = {}) =>
  IconSvg(h, "0 0 18 18", props).children(
    StickyStroke(h, "M2.81,7.94 L2.81,15.25 L15.19,15.25 L15.19,2.75 L8.69,2.75"),
    StickyStroke(h, "M2.81,7.94 C3.68,5.98 6.76,2.75 8.69,2.75"),
    StickyStroke(h, "M2.81,7.94 C3.7,6.8 6.1,6.3 8.1,7.7"),
    StickyStroke(h, "M8.1,7.7 C7.5,5.55 7.75,3.75 8.69,2.75"),
  );

/** A 1.6 round-capped connector line. */
const ConnectorLine = <M>(h: Html.H<M>, d: string) =>
  h.path.attr("d", d).attr("stroke", "currentColor").attr("stroke-width", "1.6").attr("stroke-linecap", "round");

/** A filled arrowhead. */
const Arrowhead = <M>(h: Html.H<M>, d: string) => h.path.attr("d", d).attr("fill", "currentColor");

export const ConnectorSolidLineIcon = <M>(h: Html.H<M>, props: IconProps = {}) =>
  IconSvg(h, "0 0 18 18", props).children(ConnectorLine(h, "M3 9H15"));

export const ConnectorDashedLineIcon = <M>(h: Html.H<M>, props: IconProps = {}) =>
  IconSvg(h, "0 0 18 18", props).children(ConnectorLine(h, "M3 9H15").attr("stroke-dasharray", "3 2"));

export const ConnectorNoArrowheadsIcon = <M>(h: Html.H<M>, props: IconProps = {}) =>
  IconSvg(h, "0 0 18 18", props).children(ConnectorLine(h, "M3 9H15"));

export const ConnectorArrowRightIcon = <M>(h: Html.H<M>, props: IconProps = {}) =>
  IconSvg(h, "0 0 18 18", props).children(ConnectorLine(h, "M3 9H12.5"), Arrowhead(h, "M15 9L11 6.5V11.5Z"));

export const ConnectorArrowLeftIcon = <M>(h: Html.H<M>, props: IconProps = {}) =>
  IconSvg(h, "0 0 18 18", props).children(ConnectorLine(h, "M5.5 9H15"), Arrowhead(h, "M3 9L7 6.5V11.5Z"));

export const ConnectorArrowsBothIcon = <M>(h: Html.H<M>, props: IconProps = {}) =>
  IconSvg(h, "0 0 18 18", props).children(
    ConnectorLine(h, "M5.5 9H12.5"),
    Arrowhead(h, "M3 9L7 6.5V11.5Z"),
    Arrowhead(h, "M15 9L11 6.5V11.5Z"),
  );
