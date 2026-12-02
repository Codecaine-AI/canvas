import type { Html } from "@effect/ui/html";
import type { Theme } from "@/shared/studio-browser";

export type ThemeToggleProps<M> = {
  theme: Theme;
  onToggle: M;
};

/** The topbar's theme toggle: pressed while the app is dark. */
export const ThemeToggle = <M>(h: Html.H<M>, { theme, onToggle }: ThemeToggleProps<M>) =>
  h.button
    .attr("type", "button")
    .class("ds-shell-icon-button")
    .attr("aria-pressed", theme === "dark" ? "true" : "false")
    .attr("aria-label", "Dark theme")
    .attr("title", "Dark theme")
    .on("click", onToggle)
    .children(
      h.svg
        .attrs({
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.75",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "aria-hidden": "true",
        })
        .children(h.path.attr("d", "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z")),
    );
