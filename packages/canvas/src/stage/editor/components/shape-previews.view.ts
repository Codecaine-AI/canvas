// generated from src/stage/editor/components/shape-previews.tsx@650b03f72e16f328e94d9d7da86afe0b29b044e5193101c718c038c7af5fd20b
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"

// TODO(port:V-VIEW) GlyphElements: the render helper glyphElementNode is passed as a value

export const EmptyPreview = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => (
  h.svg.attr("viewBox", "0 0 20 20").attr("fill", "none").attr("aria-hidden", "true")
)
