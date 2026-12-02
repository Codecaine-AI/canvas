import type { Html } from "@effect/ui/html";

import { cn } from "./cn";

/**
 * Vendored shadcn-style Button primitive (see ../../../../PROVENANCE.md for
 * its origin) so this package has no dependency on any host app's
 * component library. Trimmed to the variants/sizes this package's editor UI
 * actually uses.
 *
 * `Button(h, { variant?, size?, class? })` returns the `h.button` builder
 * with `data-slot="button"`, `data-variant`, `data-size` and the merged
 * classes, so callers chain `.attr(...).on(...).children(...)`. React's
 * `asChild` is gone: put `buttonVariants(...)` on another element instead.
 */

type ButtonVariant = keyof typeof BUTTON_VARIANT_CLASSES;
type ButtonSize = keyof typeof BUTTON_SIZE_CLASSES;

const BUTTON_BASE_CLASSES =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded text-ui-lg font-medium font-sans transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[length:var(--ds-border-width-focus)] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive";

const BUTTON_VARIANT_CLASSES = {
  default: "bg-primary text-primary-foreground hover:bg-primary/90",
  destructive: "bg-destructive text-danger-on-solid hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
  outline: "border border-border bg-background hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50",
  secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
  ghost: "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
  link: "text-primary underline-offset-4 hover:underline",
} as const;

const BUTTON_SIZE_CLASSES = {
  default: "h-9 px-4 py-2 has-[>svg]:px-3",
  xs: "h-6 gap-1 rounded px-2 text-ui-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
  sm: "h-8 rounded gap-1.5 px-3 has-[>svg]:px-2.5",
  lg: "h-10 rounded px-6 has-[>svg]:px-4",
  icon: "size-9",
  "icon-xs": "size-6 rounded [&_svg:not([class*='size-'])]:size-3",
  "icon-sm": "size-8",
  "icon-lg": "size-10",
} as const;

export type ButtonVariantArgs = {
  readonly variant?: ButtonVariant | undefined;
  readonly size?: ButtonSize | undefined;
  readonly class?: string | undefined;
};

/** The button's class string for a variant and size (what cva's `buttonVariants` returned). */
export function buttonVariants({ variant = "default", size = "default", class: className }: ButtonVariantArgs = {}): string {
  return cn(BUTTON_BASE_CLASSES, BUTTON_VARIANT_CLASSES[variant], BUTTON_SIZE_CLASSES[size], className);
}

export const Button = <M>(h: Html.H<M>, { variant = "default", size = "default", class: className }: ButtonVariantArgs = {}) =>
  h.button
    .attr("data-slot", "button")
    .attr("data-variant", variant)
    .attr("data-size", size)
    .class(buttonVariants({ variant, size, class: className }));
