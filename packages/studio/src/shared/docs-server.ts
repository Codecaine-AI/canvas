/**
 * Client for a linked docs project's docs-server canvas API.
 *
 * A "linked project" is an external docs repo whose docs-server exposes its
 * `.canvas.json` sidecars over HTTP:
 *
 *   GET  {origin}/api/canvases        -> { canvases: [{ src, canvas_path, id, title, updated_at }] }
 *   GET  {origin}/api/canvas?src=...  -> { canvas_path, canvas_document_path, content_hash, canvas }
 *   PUT  {origin}/api/canvas          -> body { src, original_hash, canvas }
 *        200 { ..., content_hash } | 409 stale hash | 404 missing | 423 locked
 *
 * Project boards stay in the project's own repo — Studio edits them in place
 * over this API and never copies them into the local canvases/ folder. The
 * linked server origin persists in localStorage; http://localhost:4803 is the
 * default a fresh Studio talks to.
 */
import { Data, Effect } from "effect";
import { readJson, readJsonOr, request, statusError, StudioHttpError } from "./http";

export const DEFAULT_PROJECT_SERVER_ORIGIN = "http://localhost:4803";

export const PROJECT_SERVER_ORIGIN_STORAGE_KEY = "studio.project-server-origin";

/** Loose origin parse — accepts bare host:port and strips paths/slashes. */
export function normalizeProjectServerOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    return url.origin;
  } catch {
    return null;
  }
}

export function getProjectServerOrigin(): string {
  try {
    const stored = window.localStorage.getItem(PROJECT_SERVER_ORIGIN_STORAGE_KEY);
    if (stored) {
      const normalized = normalizeProjectServerOrigin(stored);
      if (normalized) return normalized;
    }
  } catch {
    // localStorage unavailable — fall through to the default origin.
  }
  return DEFAULT_PROJECT_SERVER_ORIGIN;
}

export type ProjectBoardListItem = {
  /** Docs-root-relative sidecar path — the `src` GET /api/canvas accepts. */
  src: string;
  canvas_path: string;
  id: string | null;
  title: string | null;
  updated_at: string;
};

export type ProjectBoardPayload = {
  canvas: unknown;
  contentHash: string;
};

/** 409 — the sidecar changed on disk since it was loaded. */
export class ProjectSaveConflictError extends Data.TaggedError("ProjectSaveConflictError")<{
  readonly message: string;
  readonly currentHash?: string | undefined;
}> {}

/** 423 — another session holds a draft lock on the sidecar. */
export class ProjectBoardLockedError extends Data.TaggedError("ProjectBoardLockedError")<{
  readonly message: string;
}> {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

const readJsonBody = (response: Response): Effect.Effect<Record<string, unknown>> =>
  Effect.map(readJsonOr<unknown>(response, {}), (payload) => (isRecord(payload) ? payload : {}));

const detailOf = (body: Record<string, unknown>, fallback: string): string =>
  typeof body.detail === "string" ? body.detail : fallback;

export const listProjectBoards = (origin: string): Effect.Effect<ProjectBoardListItem[], StudioHttpError> =>
  Effect.gen(function* () {
    const response = yield* request(`${origin}/api/canvases`);
    if (!response.ok) return yield* Effect.fail(statusError(response));
    const payload = yield* readJson<{ canvases?: unknown }>(response);
    if (!Array.isArray(payload.canvases)) return [];
    return payload.canvases.filter(
      (entry): entry is ProjectBoardListItem => isRecord(entry) && typeof entry.src === "string",
    );
  });

export const fetchProjectBoard = (
  origin: string,
  src: string,
): Effect.Effect<ProjectBoardPayload, StudioHttpError> =>
  Effect.gen(function* () {
    const response = yield* request(`${origin}/api/canvas?src=${encodeURIComponent(src)}`);
    if (response.status === 404) {
      return yield* Effect.fail(
        new StudioHttpError({ message: `Board not found in the linked project: ${src}`, status: 404 }),
      );
    }
    if (!response.ok) {
      const body = yield* readJsonBody(response);
      return yield* Effect.fail(
        new StudioHttpError({ message: `${response.status} ${detailOf(body, response.statusText)}`, status: response.status }),
      );
    }
    const payload = yield* readJsonBody(response);
    if (typeof payload.content_hash !== "string") {
      return yield* Effect.fail(new StudioHttpError({ message: "Project server response is missing content_hash." }));
    }
    return { canvas: payload.canvas, contentHash: payload.content_hash };
  });

export const saveProjectBoard = (
  origin: string,
  src: string,
  originalHash: string,
  canvas: unknown,
  options?: { keepalive?: boolean | undefined },
): Effect.Effect<{ contentHash: string }, ProjectSaveConflictError | ProjectBoardLockedError | StudioHttpError> =>
  Effect.gen(function* () {
    const init: RequestInit = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ src, original_hash: originalHash, canvas }),
    };
    if (options?.keepalive !== undefined) init.keepalive = options.keepalive;
    const response = yield* request(`${origin}/api/canvas`, init);
    if (response.status === 409) {
      const body = yield* readJsonBody(response);
      return yield* Effect.fail(
        new ProjectSaveConflictError({
          message: detailOf(body, "Board changed on disk."),
          currentHash: typeof body.current_hash === "string" ? body.current_hash : undefined,
        }),
      );
    }
    if (response.status === 423) {
      const body = yield* readJsonBody(response);
      return yield* Effect.fail(
        new ProjectBoardLockedError({ message: detailOf(body, "Another session is editing this board.") }),
      );
    }
    if (!response.ok) {
      const body = yield* readJsonBody(response);
      return yield* Effect.fail(
        new StudioHttpError({ message: `${response.status} ${detailOf(body, response.statusText)}`, status: response.status }),
      );
    }
    const payload = yield* readJsonBody(response);
    if (typeof payload.content_hash !== "string") {
      return yield* Effect.fail(new StudioHttpError({ message: "Project server save response is missing content_hash." }));
    }
    return { contentHash: payload.content_hash };
  });
