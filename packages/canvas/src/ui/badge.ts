import type { Html } from "@effect/ui/html";

import { cn } from "./cn";

/**
 * Vendored shadcn-style Badge primitive (see ../../../../PROVENANCE.md for
 * its origin) so this package has no dependency on any host app's
 * component library. Used by the studio app's board library UI.
 *
 * `Badge(h, { variant?, class? })` returns the `h.span` builder with
 * `data-slot="badge"`, `data-variant` and the merged classes, so callers
 * chain `.attr(...).children(...)`. React's `asChild` is gone: put
 * `badgeVariants(...)` on another element instead.
 */

export type BadgeVariant = keyof typeof BADGE_VARIANT_CLASSES;

const BADGE_BASE_CLASSES =
  "inline-flex items-center justify-center rounded border border-transparent px-2 py-0.5 text-ui-xs font-medium font-display uppercase tracking-micro w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[length:var(--ds-border-width-focus)] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden";

const BADGE_VARIANT_CLASSES = {
  default: "bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
  secondary: "bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
  destructive: "bg-destructive text-danger-on-solid [a&]:hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
  outline: "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
  ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
  link: "text-primary underline-offset-4 [a&]:hover:underline",
} as const;

export type BadgeVariantArgs = {
  readonly variant?: BadgeVariant | undefined;
  readonly class?: string | undefined;
};

/** The badge's class string for a variant (what cva's `badgeVariants` returned, plus `class`). */
export function badgeVariants({ variant = "default", class: className }: BadgeVariantArgs = {}): string {
  return cn(BADGE_BASE_CLASSES, BADGE_VARIANT_CLASSES[variant], className);
}

export const Badge = <M>(h: Html.H<M>, { variant = "default", class: className }: BadgeVariantArgs = {}) =>
  h.span.attr("data-slot", "badge").attr("data-variant", variant).class(badgeVariants({ variant, class: className }));
