/**
 * Client for Studio's own canvas file API (server/canvas-file-api.ts) —
 * the load/save half that carries the on-disk revision hash.
 *
 *   GET /api/canvases/:id -> { id, contentHash, canvas }       (ETag: "<hash>")
 *   PUT /api/canvases/:id  If-Match: "<hash>"  body { canvas }
 *       200 { id, contentHash } | 412 { currentHash } file changed on disk
 *
 * The hash is sha256 of the file bytes, so an external writer (the canvas MCP
 * server, an editor, git) always rotates it.
 */
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas";
import type {
  CanvasStyle,
  CanvasStyleOverrides,
  CanvasStyleSettings,
} from "@codecaine-ai/canvas/style";
import { Data, Effect } from "effect";
import { readJson, readJsonOr, request, statusError, StudioHttpError } from "./http";

export type LoadedCanvas = {
  canvas: InteractiveCanvasDocument;
  /** Null only when talking to a server that predates content hashes. */
  contentHash: string | null;
};

/** 412 — the file changed on disk since the client's last load or save. */
export class CanvasSaveConflictError extends Data.TaggedError("CanvasSaveConflictError")<{
  readonly currentHash: string | null;
}> {}

function canvasUrl(id: string): string {
  return `/api/canvases/${encodeURIComponent(id)}`;
}

/** Succeeds with null on 404. */
export const fetchCanvas = (id: string): Effect.Effect<LoadedCanvas | null, StudioHttpError> =>
  Effect.gen(function* () {
    const response = yield* request(canvasUrl(id), { cache: "no-store" });
    if (response.status === 404) return null;
    if (!response.ok) return yield* Effect.fail(statusError(response));
    const payload = yield* readJson<{ canvas: InteractiveCanvasDocument; contentHash?: string }>(response);
    return { canvas: payload.canvas, contentHash: payload.contentHash ?? null };
  });

/**
 * PUT the document. With `baseHash` the server only writes if the file is
 * still that revision; `force` drops the check (the "Keep mine" path).
 * Succeeds with the new content hash.
 */
export const putCanvas = (
  id: string,
  document: InteractiveCanvasDocument,
  options: { baseHash?: string | null | undefined; force?: boolean | undefined; keepalive?: boolean | undefined } = {},
): Effect.Effect<string | null, CanvasSaveConflictError | StudioHttpError> =>
  Effect.gen(function* () {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (options.baseHash && !options.force) headers["if-match"] = `"${options.baseHash}"`;
    const init: RequestInit = { method: "PUT", headers, body: JSON.stringify({ canvas: document }) };
    if (options.keepalive !== undefined) init.keepalive = options.keepalive;
    const response = yield* request(canvasUrl(id), init);
    if (response.status === 412) {
      const payload = yield* readJsonOr<{ currentHash?: string | null }>(response, {});
      return yield* Effect.fail(new CanvasSaveConflictError({ currentHash: payload.currentHash ?? null }));
    }
    if (!response.ok) {
      return yield* Effect.fail(
        response.status === 409
          ? new StudioHttpError({ message: "409 Conflict", status: 409 })
          : statusError(response),
      );
    }
    const payload = yield* readJsonOr<{ contentHash?: string }>(response, {});
    return payload.contentHash ?? null;
  });

/**
 * Workspace-wide canvas style settings (server/canvas-file-api.ts):
 *
 *   GET /api/canvas-style                        -> { settings, style, overrides, hash }
 *   PUT /api/canvas-style { settings, baseHash } -> { settings, style, overrides, hash }  (normalized)
 *       409 { settings, style, overrides, hash }  the file changed since `baseHash`
 *
 * The file on disk (canvases/canvas-style.json) holds `settings`: the active
 * theme plus each theme's overrides. `style` is the active theme resolved,
 * `overrides` the active theme's entry, and `hash` the file's sha256 (null:
 * no file) — the revision a save names as its base.
 */
export type CanvasStyleState = {
  settings: CanvasStyleSettings;
  style: CanvasStyle;
  overrides: CanvasStyleOverrides;
  hash: string | null;
};

/** The settings file changed since the save's `baseHash`; `current` is what it holds now. */
export class CanvasStyleConflictError extends Data.TaggedError("CanvasStyleConflictError")<{
  readonly current: CanvasStyleState;
}> {}

const CANVAS_STYLE_URL = "/api/canvas-style";

export const fetchCanvasStyle: Effect.Effect<CanvasStyleState, StudioHttpError> = Effect.gen(function* () {
  const response = yield* request(CANVAS_STYLE_URL, { cache: "no-store" });
  if (!response.ok) return yield* Effect.fail(statusError(response));
  return yield* readJson<CanvasStyleState>(response);
});

/**
 * PUT the whole settings document, built on the file revision `baseHash`;
 * succeeds with the server's normalized copy, or fails with
 * CanvasStyleConflictError when the file has changed since.
 */
export const putCanvasStyle = (
  settings: CanvasStyleSettings,
  options: { baseHash: string | null; keepalive?: boolean | undefined },
): Effect.Effect<CanvasStyleState, CanvasStyleConflictError | StudioHttpError> =>
  Effect.gen(function* () {
    const init: RequestInit = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ settings, baseHash: options.baseHash }),
    };
    if (options.keepalive !== undefined) init.keepalive = options.keepalive;
    const response = yield* request(CANVAS_STYLE_URL, init);
    if (response.status === 409) {
      return yield* Effect.fail(new CanvasStyleConflictError({ current: yield* readJson<CanvasStyleState>(response) }));
    }
    if (!response.ok) return yield* Effect.fail(statusError(response));
    return yield* readJson<CanvasStyleState>(response);
  });
