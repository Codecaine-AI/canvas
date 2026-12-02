import type { Html } from "@effect/ui/html";

export const MonoLine = <M>(h: Html.H<M>, text: string) =>
  h.p.class("break-all font-mono text-ui-2xs leading-ui").children(text);
