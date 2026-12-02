import { CanvasViewer, type CanvasStyle } from "@codecaine-ai/canvas";
import { Badge } from "@codecaine-ai/canvas/ui/badge";
import type { Html } from "@effect/ui/html";
import type { GalleryGroup } from "../../types";

export type GalleryCardProps = {
  group: GalleryGroup;
  canvasStyle: CanvasStyle;
};

export const GalleryCard = <M>(h: Html.H<M>, { group, canvasStyle }: GalleryCardProps) =>
  h.article.class("flex min-w-0 flex-col gap-3 overflow-hidden rounded border border-border bg-card p-3").children(
    h.div.class("flex items-start justify-between gap-3").children(
      h.div.class("min-w-0").children(
        h.h2.class("truncate text-ui-lg font-semibold text-ink").children(group.label),
        h.p.class("mt-1 truncate font-mono text-ui-2xs text-muted-foreground").children(group.type),
      ),
      // Shrinks (and clips) only when the card is narrower than its title and badge.
      Badge(h, { variant: "outline", class: "min-w-0 shrink" }).children(group.placement),
    ),
    h.div.class("grid gap-3").children(
      group.tiles.map((tile) =>
        h.section.key(tile.id).class("min-w-0").children(
          h.div.class("mb-2 flex items-center justify-between gap-2").children(
            h.span.class("min-w-0 truncate font-mono text-ui-2xs text-muted-foreground").children(tile.caption),
            Badge(h, { variant: "ghost" }).children(tile.label),
          ),
          CanvasViewer(h, {
            key: tile.id,
            props: { document: tile.document, compact: true, className: "gallery-canvas-viewer", canvasStyle },
          }),
        )
      ),
    ),
  );
