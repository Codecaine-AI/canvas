import type { Html } from "@effect/ui/html";

import { cn } from "./cn";

/**
 * Vendored shadcn-style Input primitive (see ../../../../PROVENANCE.md for
 * its origin) so this package has no dependency on any host app's
 * component library.
 *
 * `Input(h, { class? })` returns the `h.input` builder with
 * `data-slot="input"` and the merged classes, so callers chain
 * `.attr("type", ...).value(...).on(...)`.
 */

const INPUT_CLASSES = [
  "file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input h-9 w-full min-w-0 rounded border bg-transparent px-3 py-1 text-ui-lg font-sans transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-ui-lg file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-ui-lg",
  "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[length:var(--ds-border-width-focus)]",
  "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
] as const;

export type InputArgs = { readonly class?: string | undefined };

export const Input = <M>(h: Html.H<M>, { class: className }: InputArgs = {}) =>
  h.input.attr("data-slot", "input").class(cn(...INPUT_CLASSES, className));
