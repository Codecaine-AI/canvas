import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { cssVar } from "@codecaine-ai/design-system";
import { EDITOR_STYLE } from "../../../components/editor-style";

/**
 * The selection toolbar's flyout panel: dark in both app themes, like the
 * toolbar (`data-theme="dark"` on the root, unpinned design-system tokens).
 *
 * API: `FlyoutPanel(h, { flyout?, class?, style? })` returns the `h.div`
 * builder; the caller adds the children. `flyout` sets `data-toolbar-flyout`
 * (the React callers spread it as a prop). `style` is merged over the panel
 * style, as the React `style` prop was.
 */
export const FlyoutPanel = <M>(
  h: Html.H<M>,
  args: { readonly flyout?: string; readonly class?: string; readonly style?: Html.Style } = {},
) =>
  h.div
    .attr("data-toolbar-flyout", args.flyout)
    .attr("data-toolbar-flyout-panel", "")
    .attr("data-theme", "dark")
    .class(args.class)
    .style({
      background: EDITOR_STYLE.selectionToolbarBg,
      borderRadius: EDITOR_STYLE.flyoutRadius,
      padding: EDITOR_STYLE.flyoutPadding,
      boxShadow: EDITOR_STYLE.flyoutShadow,
      boxSizing: "border-box",
      ...args.style,
    });

/**
 * A flyout menu item (`role="menuitem"` button).
 *
 * API: `FlyoutMenuButton(h, args)` returns the `h.button` builder with the
 * leading icon already added; the caller chains a click handler and any text
 * children. Args: `active?` (the current option: accent fill), `hovered`
 * (the host's hover state), `onEnter` / `onLeave` (the host's messages for
 * the pointer entering and leaving), `label?` (aria-label), `pressed?`
 * (aria-pressed), `title?`, `data?` (`data-*` attributes by full name),
 * `leadingIcon?`, `style?` (merged over the item style).
 */
export const FlyoutMenuButton = <M>(
  h: Html.H<M>,
  args: {
    readonly active?: boolean;
    readonly hovered: boolean;
    readonly onEnter: M;
    readonly onLeave: M;
    readonly label?: string;
    readonly pressed?: boolean;
    readonly title?: string;
    readonly data?: Readonly<Record<string, string>>;
    readonly leadingIcon?: View.Content<M>;
    readonly style?: Html.Style;
  },
) =>
  h.button
    .attrs(args.data ?? {})
    .attr("aria-label", args.label)
    .attr("aria-pressed", args.pressed === undefined ? undefined : args.pressed ? "true" : "false")
    .attr("title", args.title)
    .attr("type", "button")
    .attr("role", "menuitem")
    .on("pointerenter", args.onEnter)
    .on("pointerleave", args.onLeave)
    .style({
      display: "inline-flex",
      alignItems: "center",
      gap: cssVar("space.2"),
      height: `${EDITOR_STYLE.flyoutItemHeightPx}px`,
      padding: `0 ${cssVar("space.3")}`,
      borderRadius: EDITOR_STYLE.flyoutItemRadius,
      border: "none",
      background: args.active ? EDITOR_STYLE.activeBg : args.hovered ? cssVar("color.fill.hover") : "transparent",
      color: args.active ? EDITOR_STYLE.activeGlyph : cssVar("color.text.ink"),
      cursor: "pointer",
      fontSize: cssVar("font.size.ui-sm"),
      textAlign: "left",
      whiteSpace: "nowrap",
      ...args.style,
    })
    .children(args.leadingIcon);
