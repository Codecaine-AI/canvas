import type { Html } from "@effect/ui/html";

export const Empty = <M>(h: Html.H<M>, text: string) => h.p.class("text-ui-xs text-muted-foreground").children(text);
