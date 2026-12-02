import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export type SectionProps<M, C extends View.Children<M>> = { title: string; children: C };

export const Section = <M, C extends View.Children<M>>(h: Html.H<M>, { title, children }: SectionProps<M, C>) =>
  h.section.class("flex flex-col gap-1.5").children(
    h.h3.class("text-micro font-medium uppercase tracking-micro text-muted-foreground").children(title),
    children,
  );
