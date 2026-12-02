import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { CanvasListItem } from "@/_lib/board-list";
import { BoardCard } from "./_components/BoardCard";

export type BoardsPageProps<M, P extends View.Children<M>> = {
  canvases: ReadonlyArray<CanvasListItem>;
  listState: "idle" | "loading" | "error";
  /** The board color behind each thumbnail. */
  boardBackground: string;
  /** Names the style the server-rendered thumbnails were drawn with. */
  previewStyleKey: string;
  /** Ids of the boards whose thumbnail failed to load. */
  failedThumbnails: ReadonlyArray<string>;
  onOpen: (canvas: CanvasListItem) => M;
  onDelete: (canvas: CanvasListItem) => M;
  onThumbnailError: (canvas: CanvasListItem) => M;
  /** The linked project's boards (ProjectBoardsSection). */
  projectBoards: P;
};

/** The board list's content: the studio's canvas files, then the linked project's boards. */
export const BoardsPage = <M, P extends View.Children<M>>(h: Html.H<M>, props: BoardsPageProps<M, P>) =>
  h.div.class("flex flex-col gap-6").children(
    h.section.children(
      h.h2.class("mb-3 text-ui-xs font-medium uppercase tracking-micro text-muted-foreground").children("Canvas files"),
      props.listState === "loading"
        ? h.p.class("text-ui-lg text-muted-foreground").children("Loading canvas files...")
        : props.listState === "error"
        ? h.p.class("text-ui-lg text-destructive").children("Could not load canvas files.")
        : props.canvases.length === 0
        ? h.p.class("text-ui-lg text-muted-foreground").children("No canvas files yet. Create a board to add one.")
        : h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-3").children(
          props.canvases.map((canvas) =>
            BoardCard(h, {
              canvas,
              boardBackground: props.boardBackground,
              previewStyleKey: props.previewStyleKey,
              thumbnailFailed: props.failedThumbnails.includes(canvas.id),
              onOpen: props.onOpen(canvas),
              onDelete: props.onDelete(canvas),
              onThumbnailError: props.onThumbnailError(canvas),
            }).key(canvas.id)
          ),
        ),
    ),
    props.projectBoards,
  );
