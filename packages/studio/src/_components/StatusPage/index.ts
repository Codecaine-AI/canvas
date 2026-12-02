import { Button } from "@codecaine-ai/canvas/ui/button";
import type { Html } from "@effect/ui/html";

export type StatusPageProps<M> = {
  message: string;
  /** The "Back to boards" button's message; undefined hides the button (/embed). */
  onBack: M | undefined;
};

/** A board route's loading, not-found and error page, outside the shell. */
export const StatusPage = <M>(h: Html.H<M>, { message, onBack }: StatusPageProps<M>) =>
  h.div.class("flex min-h-screen items-center justify-center bg-background p-8").children(
    h.div.class("flex flex-col items-center gap-4 text-center").children(
      h.p.class("text-ui-lg text-muted-foreground").children(message),
      onBack !== undefined &&
        Button(h, { variant: "outline" }).attr("type", "button").on("click", onBack).children("Back to boards"),
    ),
  );
