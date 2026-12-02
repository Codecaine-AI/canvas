// generated from src/stage/editor/features/selection-toolbar/SelectionToolbar.tsx@476358f4662dc3ba7789c717f81a712b1db97ea8ff6c46a3260a9bbc63a97e40
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"

// TODO(port:V-CHILD) SelectionToolbarComponent: the child <ToolbarButton> is not an E1 view of this file

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

export const BlankIcon = <M>(h: Html.H<M>, { className }: { className?: string; color?: string }) => {
  return h.span.class(viewAttr(className));
}
