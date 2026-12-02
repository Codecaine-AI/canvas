import type { Html } from "@effect/ui/html";
import type { Lightbox as LightboxTarget } from "../../types";

export type LightboxProps<M> = {
  lightbox: LightboxTarget;
  onClose: M;
};

export const Lightbox = <M>(h: Html.H<M>, { lightbox, onClose }: LightboxProps<M>) =>
  h.div
    .attr("role", "button")
    .attr("aria-label", "Close full-size render")
    // A dark region in either app theme, like the agent's render viewer.
    .attr("data-theme", "dark")
    .class("fixed inset-0 z-popover flex cursor-zoom-out flex-col items-center justify-center gap-3 bg-page/85 p-8")
    .on("click", onClose)
    .children(
      h.img.attr("src", lightbox.src).attr("alt", lightbox.caption).class("min-h-0 max-w-full flex-1 object-contain"),
      h.span.class("font-mono text-ui-xs text-secondary").children(lightbox.caption),
    );
