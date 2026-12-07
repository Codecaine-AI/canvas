import { placeAttrs } from "@codecaine-ai/design-system/place";
import { TrashIcon } from "@codecaine-ai/canvas/ui/icons";
import type { Html } from "@effect/ui/html";
import type { CanvasListItem } from "@/_lib/board-list";

export type BoardCardProps<M> = {
  canvas: CanvasListItem;
  /** The board color behind the thumbnail. */
  boardBackground: string;
  /** Names the style the server-rendered thumbnail was drawn with. */
  previewStyleKey: string;
  /** The thumbnail failed to load: it hides. */
  thumbnailFailed: boolean;
  onOpen: M;
  onDelete: M;
  onThumbnailError: M;
};

/** One board in the list: its server-rendered thumbnail and title; opens the editor. */
export const BoardCard = <M>(h: Html.H<M>, props: BoardCardProps<M>) =>
  h.button
    .attr("type", "button")
    .attrs(placeAttrs("board", props.canvas.id))
    .on("click", props.onOpen)
    .class("group relative overflow-hidden rounded border border-border bg-card text-left transition-colors hover:bg-muted/50")
    .children(
      h.span
        .class("block aspect-16/10 w-full overflow-hidden border-b border-border")
        .style({ background: props.boardBackground })
        .children(
          h.img
            .attr("src", `/api/canvases/${encodeURIComponent(props.canvas.id)}/preview.svg?style=${props.previewStyleKey}`)
            .attr("loading", "lazy")
            .attr("alt", "")
            .attr("draggable", "false")
            .class("h-full w-full object-contain")
            .style(props.thumbnailFailed ? { display: "none" } : {})
            .on("error", props.onThumbnailError),
        ),
      h.span.class("block px-4 py-3").children(
        h.span.class("block truncate pr-6 text-ui-lg font-medium text-ink").children(props.canvas.title),
      ),
      // The delete control sits inside the card's button: its own handler
      // takes the click, so the card does not open.
      h.span
        .attr("role", "button")
        .attr("aria-label", `Delete ${props.canvas.title}`)
        .on("click", props.onDelete)
        .class("absolute right-3 top-3 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-danger-soft hover:text-danger group-hover:opacity-100")
        .children(TrashIcon(h, { class: "h-3.5 w-3.5" })),
    );
