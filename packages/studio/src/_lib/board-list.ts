/** The board list (the studio's own canvas files): load it, create the next board-N, delete one. */
import { Effect } from "effect";
import { fetchJson, type StudioHttpError } from "@/shared/http";
import { createStarterCanvasDocument } from "./utils";

export type CanvasListItem = {
  id: string;
  title: string;
  updated_at: string;
};

export const listCanvases: Effect.Effect<CanvasListItem[], StudioHttpError> = Effect.map(
  fetchJson<{ canvases: CanvasListItem[] }>("/api/canvases"),
  (result) => result.canvases,
);

/** The lowest free `board-N` id. */
export function nextBoardId(canvases: ReadonlyArray<CanvasListItem>): string {
  const used = new Set<number>();
  for (const canvas of canvases) {
    const match = canvas.id.match(/^board-(\d+)$/);
    if (match) used.add(Number(match[1]));
  }
  let index = 1;
  while (used.has(index)) index += 1;
  return `board-${index}`;
}

/** Writes an empty board under `id`. */
export const createBoard = (id: string): Effect.Effect<void, StudioHttpError> =>
  Effect.asVoid(
    fetchJson<{ id: string }>("/api/canvases", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, canvas: createStarterCanvasDocument({ id, title: "Untitled board" }) }),
    }),
  );

export const deleteBoard = (id: string): Effect.Effect<void, StudioHttpError> =>
  Effect.asVoid(fetchJson<{ ok: true }>(`/api/canvases/${encodeURIComponent(id)}`, { method: "DELETE" }));
