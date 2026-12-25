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

/** Files the list leaves out (they do not parse) that New board steps over before it gives up. */
const MAX_TAKEN_IDS = 100;

/**
 * Writes an empty board under `id` (a `board-N`), or under the next number whose file
 * does not exist: the list has no entry for a file that does not parse, or
 * that was written since it loaded. Succeeds with the id it wrote.
 */
export const createBoard = (id: string, triesLeft = MAX_TAKEN_IDS): Effect.Effect<string, StudioHttpError> =>
  fetchJson<{ id: string }>("/api/canvases", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, canvas: createStarterCanvasDocument({ id, title: "Untitled board" }) }),
  }).pipe(
    Effect.as(id),
    Effect.catch((error) => {
      const index = id.match(/^board-(\d+)$/)?.[1];
      return error.status === 409 && index !== undefined && triesLeft > 0
        ? createBoard(`board-${Number(index) + 1}`, triesLeft - 1)
        : Effect.fail(error);
    }),
  );

export const deleteBoard = (id: string): Effect.Effect<void, StudioHttpError> =>
  Effect.asVoid(fetchJson<{ ok: true }>(`/api/canvases/${encodeURIComponent(id)}`, { method: "DELETE" }));
