import type { Html } from "@effect/ui/html";

/**
 * Nav links are real links (open in a new tab, copy the address) that route
 * in place on a plain click: a primary click with no modifier key sends
 * `onNavigate` and cancels the browser's own navigation.
 */
export const plainClick = <M>(href: string, onNavigate: (href: string) => M) =>
  (click: Html.PointerPayload): M | undefined =>
    click.button !== 0 || click.meta || click.ctrl || click.shift || click.alt ? undefined : onNavigate(href);
