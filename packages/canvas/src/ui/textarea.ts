import type { Html } from "@effect/ui/html";

import { cn } from "./cn";

/**
 * Vendored shadcn-style Textarea primitive (see ../../../../PROVENANCE.md
 * for its origin) so this package has no dependency on any host app's
 * component library.
 *
 * `Textarea(h, { class? })` returns the `h.textarea` builder with
 * `data-slot="textarea"` and the merged classes, so callers chain
 * `.value(...).on(...)`.
 */

const TEXTAREA_CLASSES = [
  "placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input field-sizing-content min-h-16 w-full min-w-0 rounded border bg-transparent px-3 py-2 text-ui-lg transition-[color,box-shadow] outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-ui-lg",
  "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[length:var(--ds-border-width-focus)]",
  "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
] as const;

export type TextareaArgs = { readonly class?: string | undefined };

export const Textarea = <M>(h: Html.H<M>, { class: className }: TextareaArgs = {}) =>
  h.textarea.attr("data-slot", "textarea").class(cn(...TEXTAREA_CLASSES, className));
