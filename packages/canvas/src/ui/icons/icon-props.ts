import type { Html } from "@effect/ui/html";

/**
 * Shared args for every icon view function in this folder — the generated
 * Nucleo icons (nucleo/*.ts) and the hand-authored ones (custom-icons.ts).
 * Each icon is `XIcon(h, args?)` and returns the `h.svg` builder, so callers
 * can chain more attributes onto it.
 *
 * - `class`: class tokens for the svg (the React `className`).
 * - `style`: inline style for the svg.
 * - `size`: sets both `width` and `height`; omit it to size the icon with CSS.
 */
export type IconProps = {
  readonly class?: string | undefined;
  readonly style?: Html.Style | undefined;
  readonly size?: number | string | undefined;
};

/** The icon root: `<svg viewBox class style fill="none" aria-hidden="true">`, as the React icons rendered it. */
export const IconSvg = <M>(h: Html.H<M>, viewBox: string, { class: className, style, size }: IconProps) => {
  const svg = h.svg.attr("viewBox", viewBox).class(className);
  const styled = style === undefined ? svg : svg.style(style);
  const root = styled.attr("fill", "none").attr("aria-hidden", "true");
  return size === undefined ? root : root.attr("width", String(size)).attr("height", String(size));
};
