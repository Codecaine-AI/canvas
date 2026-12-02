import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, resolve, sep } from "node:path";
// By package name, as the renderer imports it: both then share one copy of
// text-measure (externalized in Vite's config bundle, inlined in the Electron
// bundle), so activeBackend() here is the backend the renderer measures with.
import { activeBackend, type BundledFace } from "@codecaine-ai/text-measure";
// Vite externalizes bare package imports while bundling its Node-side config.
// A relative import keeps the workspace's raw public schema entry in both the
// Vite config bundle and the Electron esbuild bundle.
import { validateInteractiveCanvasDocument } from "../../canvas/src/state/schema.ts";
import type { InteractiveCanvasDocument } from "../../canvas/src/state/schema.ts";
// Same relative-import rule as the schema import above: the Electron esbuild
// bundle must resolve the renderer from source, not the package name.
import { renderDocumentToSvg } from "../../canvas/src/render/static-svg.ts";
import { embedSvgFonts } from "../../canvas/src/render/svg-fonts.ts";
// Same relative-import rule: the workspace-wide style settings contract.
import {
  CANVAS_STYLE_FILENAME,
  DEFAULT_CANVAS_THEME_ID,
  normalizeCanvasStyleOverrides,
  normalizeCanvasStyleSettings,
  resolveCanvasStyle,
  type CanvasStyle,
  type CanvasStyleOverrides,
  type CanvasStyleSettings,
} from "../../canvas/src/theme/canvas-style.ts";
import {
  CANVAS_ANNOTATION_EVENTS_ROUTE,
  createCanvasAnnotationEvents,
  type CanvasAnnotationEvents,
} from "./canvas-annotation-events";
import { sendJson } from "./send-json";

const CANVAS_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const JSON_LIMIT_BYTES = 5 * 1024 * 1024;
const PREVIEW_MIN_DIMENSION = 16;
const PREVIEW_MAX_DIMENSION = 4000;
const PREVIEW_DEFAULT_WIDTH = 640;

/**
 * text-measure's headless entry, imported by a name only known at run time.
 * Keep it out of literal imports: bundlers would then inline it, and the
 * Electron main's esbuild CJS bundle cannot hold it (harfbuzzjs uses
 * top-level await, and the entry finds its TTFs through import.meta.url,
 * which is empty in CJS).
 */
const TEXT_MEASURE_HEADLESS_ENTRY: string = "@codecaine-ai/text-measure/headless";

let exactTextMeasure: Promise<void> | null = null;

/**
 * Switches text-measure to exact HarfBuzz shaping once, before the first
 * preview renders, so previews wrap and fit text the way Studio paints it.
 * Never rejects: when HarfBuzz cannot load, or loads into a copy of
 * text-measure other than the renderer's (a bundle that inlined the
 * renderer), it warns once and previews keep the approximate table backend.
 */
function ensureExactTextMeasure(): Promise<void> {
  // TODO(port:A-CALLBACK): callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  exactTextMeasure ??= (async () => {
    let failure = "HarfBuzz loaded into a copy of text-measure that the renderer does not use";
    try {
      const headless = (await import(TEXT_MEASURE_HEADLESS_ENTRY)) as typeof import("@codecaine-ai/text-measure/headless");
      await headless.useHarfBuzz();
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    if (!activeBackend().exact) {
      console.warn(
        `[studio] Canvas previews measure text with the approximate ${activeBackend().name} backend: ${failure}`,
      );
    }
  })();
  return exactTextMeasure;
}

/**
 * Where a text-measure font file lives on disk: through the package's
 * "./fonts/*" export, by import.meta.resolve in ESM hosts (Vite) and
 * require.resolve in the CommonJS Electron bundle. Null when neither resolves.
 */
function textMeasureFontPath(file: string): string | null {
  const specifier = `@codecaine-ai/text-measure/fonts/${file}`;
  try {
    const resolveEsm = (import.meta as { resolve?: (specifier: string) => string }).resolve;
    if (typeof resolveEsm === "function") return fileURLToPath(resolveEsm(specifier));
  } catch {
    // fall through to CommonJS resolution
  }
  try {
    if (typeof require === "function") return require.resolve(specifier);
  } catch {
    // unresolvable
  }
  return null;
}

const fontFaceBytes = new Map<string, Promise<Uint8Array | null>>();

/** A bundled face's woff2 bytes (read once), or null when the file cannot be found. */
function loadFontFace(face: BundledFace): Promise<Uint8Array | null> {
  let pending = fontFaceBytes.get(face.file);
  if (!pending) {
    // TODO(port:A-CALLBACK): callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
    pending = (async () => {
      const path = textMeasureFontPath(`${face.file}.woff2`);
      if (!path) return null;
      try {
        return new Uint8Array(await fs.readFile(path));
      } catch {
        return null;
      }
    })();
    fontFaceBytes.set(face.file, pending);
  }
  return pending;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > JSON_LIMIT_BYTES) {
        reject(new Error("JSON body exceeds 5 MB."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolveBody(raw ? JSON.parse(raw) : null);
      } catch {
        reject(new Error("Request body must be valid JSON."));
      }
    });
    req.on("error", reject);
  });
}

// TODO(port:A-FN): writeFileAtomic: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/**
 * Write via a temp file in the same directory plus rename — atomic on the
 * same filesystem, so a crash mid-write can never leave a half-written
 * canvas file behind.
 */
async function writeFileAtomic(filePath: string, contents: string): Promise<void> {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, contents);
  try {
    await fs.rename(tempPath, filePath);
  } catch (error) {
    await fs.unlink(tempPath).catch(() => {});
    throw error;
  }
}

/** Studio's workspace-wide canvas style settings (see canvas-style.ts). */
export const CANVAS_STYLE_ROUTE = "/api/canvas-style";

// TODO(port:S-STRUCT) CanvasStyleState stays a TypeScript type: it uses the imported type CanvasStyleSettings.
/** What GET and PUT /api/canvas-style answer. */
export type CanvasStyleState = {
  /** The normalized settings document — exactly what the file stores. */
  settings: CanvasStyleSettings;
  /** The active theme resolved: its preset plus its overrides, every value clamped. */
  style: CanvasStyle;
  /** The active theme's overrides — only the tokens that differ from its preset. */
  overrides: CanvasStyleOverrides;
  /**
   * sha256 of the file bytes (null: no file) — the revision a client sends
   * back as `baseHash` so its save cannot overwrite a write it never saw.
   */
  hash: string | null;
};

/** The response for a normalized settings document. */
export function canvasStyleState(settings: CanvasStyleSettings, hash: string | null): CanvasStyleState {
  return {
    settings,
    style: resolveCanvasStyle(settings),
    overrides: settings.themes[settings.theme] ?? {},
    hash,
  };
}

// TODO(port:A-FN): readCanvasStyleFile: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function readCanvasStyleFile(canvasesDir: string): Promise<{ settings: CanvasStyleSettings; hash: string | null }> {
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(resolve(canvasesDir, CANVAS_STYLE_FILENAME));
  } catch {
    return { settings: normalizeCanvasStyleSettings(null), hash: null }; // Missing — defaults.
  }
  let raw: unknown = null;
  try {
    raw = JSON.parse(bytes.toString("utf8"));
  } catch {
    // Malformed — defaults.
  }
  return { settings: normalizeCanvasStyleSettings(raw), hash: canvasContentHash(bytes) };
}

// TODO(port:A-FN): readCanvasStyleState: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * Reads `<canvasesDir>/canvas-style.json`. A missing, unreadable, or
 * malformed file resolves to the defaults (schematic-light, no overrides); unknown keys
 * are dropped and values clamped, so a hand edit can never break rendering.
 * A pre-theme file (a flat bag of overrides) reads as figjam's overrides.
 */
export async function readCanvasStyleState(canvasesDir: string): Promise<CanvasStyleState> {
  const { settings, hash } = await readCanvasStyleFile(canvasesDir);
  return canvasStyleState(settings, hash);
}

/** Each Studio file's revision check and write run together, across handler instances. */
const pendingWrites = new Map<string, Promise<void>>();

// TODO(port:A-FN): withFileWrite: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function withFileWrite(filePath: string, write: () => Promise<void>): Promise<void> {
  const previous = pendingWrites.get(filePath) ?? Promise.resolve();
  const current = previous.then(write, write);
  pendingWrites.set(filePath, current);
  try {
    await current;
  } finally {
    if (pendingWrites.get(filePath) === current) pendingWrites.delete(filePath);
  }
}

// TODO(port:A-FN): handleCanvasStyleRequest: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * GET  /api/canvas-style                -> { settings, style, overrides, hash }
 * PUT  /api/canvas-style { settings }   -> { settings, style, overrides, hash }
 * PUT  /api/canvas-style { overrides }  -> same; the pre-theme body: the bag
 *                                          replaces the ACTIVE theme's overrides
 *
 * A PUT carrying `baseHash` (the `hash` its settings were built on; null = no
 * file) writes only if the file still has that hash; otherwise it answers 409
 * with the current state, so the client can replay its edits onto it — a
 * second Studio tab or the Canvas MCP never has its write silently undone.
 *
 * PUT normalizes (clamp, drop unknown keys and preset-equal values, drop
 * themes left without overrides) and persists `{ theme, themes }` as pretty
 * JSON. Settings equal to the defaults (the default theme, schematic-light,
 * with no overrides) delete the file, so a reset leaves nothing behind in the
 * canvases directory; any other theme — figjam included — is written.
 */
async function handleCanvasStyleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options: { canvasesDir: string; onCanvasStyleWrite?: (contentHash: string | null) => void },
): Promise<void> {
  if (req.method === "GET") {
    sendJson(res, 200, await readCanvasStyleState(options.canvasesDir));
    return;
  }
  if (req.method !== "PUT") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const body = await readJsonBody(req);
  if (!isRecord(body) || !(isRecord(body.settings) || isRecord(body.overrides))) {
    sendJson(res, 400, { error: "Expected body { settings } or { overrides }." });
    return;
  }
  const baseHash = "baseHash" in body ? body.baseHash : undefined;
  if (baseHash !== undefined && baseHash !== null && typeof baseHash !== "string") {
    sendJson(res, 400, { error: "baseHash must be a string or null." });
    return;
  }
  const filePath = resolve(options.canvasesDir, CANVAS_STYLE_FILENAME);
  // TODO(port:A-CALLBACK): withFileWrite callback: it sits inside a ported function, and a runner must not run inside an Effect
  await withFileWrite(filePath, async () => {
    const current = await readCanvasStyleFile(options.canvasesDir);
    if (baseHash !== undefined && baseHash !== current.hash) {
      sendJson(res, 409, canvasStyleState(current.settings, current.hash));
      return;
    }
    const settings = isRecord(body.settings)
      ? normalizeCanvasStyleSettings(body.settings)
      : normalizeCanvasStyleSettings({
          theme: current.settings.theme,
          themes: {
            ...current.settings.themes,
            [current.settings.theme]: normalizeCanvasStyleOverrides(body.overrides, current.settings.theme),
          },
        });
    let hash: string | null = null;
    if (settings.theme === DEFAULT_CANVAS_THEME_ID && Object.keys(settings.themes).length === 0) {
      options.onCanvasStyleWrite?.(null);
      await fs.unlink(filePath).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    } else {
      const contents = `${JSON.stringify(settings, null, 2)}\n`;
      hash = canvasContentHash(contents);
      options.onCanvasStyleWrite?.(hash);
      await writeFileAtomic(filePath, contents);
    }
    sendJson(res, 200, canvasStyleState(settings, hash));
  });
}

function filePathForId(canvasesDir: string, id: string): string | null {
  if (!CANVAS_ID_PATTERN.test(id)) return null;
  const filePath = resolve(canvasesDir, `${id}.canvas.json`);
  const confinedRoot = canvasesDir.endsWith(sep) ? canvasesDir : `${canvasesDir}${sep}`;
  return filePath.startsWith(confinedRoot) ? filePath : null;
}

function parsePreviewDimension(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return undefined;
  return Math.min(PREVIEW_MAX_DIMENSION, Math.max(PREVIEW_MIN_DIMENSION, value));
}

/** World-space padding override (`pad=`) — small non-negative numbers only. */
function parsePreviewPadding(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value) || value < 0) return undefined;
  return Math.min(400, value);
}

/**
 * Content hash of a canvas file's raw bytes — sha256 hex, the same digest the
 * canvas toolkit uses for its file-conflict check, so one hash names one
 * on-disk revision everywhere.
 */
export function canvasContentHash(contents: string | Buffer): string {
  return createHash("sha256").update(contents).digest("hex");
}

function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header
    .split(",")
    .map((candidate) => candidate.trim())
    .some((candidate) => candidate === etag || candidate === `W/${etag}`);
}

// TODO(port:A-FN): handleThreadRequest: it uses `saveCanvas` where the rule cannot yield an Effect, and a runner must not run inside an Effect
/**
 * PUT /api/canvases/:id/annotations/:annotationId/thread { thread: { id, title? } | null }
 *   -> { id, annotation, contentHash } | 400/404/412/422
 *
 * Binds the annotation to a T3 Code thread, or clears the binding with null.
 * It never changes the annotation's status. If-Match guards it the same way
 * as PUT /api/canvases/:id: the write lands only on the revision it names.
 */
async function handleThreadRequest(
  req: IncomingMessage,
  res: ServerResponse,
  target: {
    id: string;
    filePath: string;
    annotationId: string;
    saveCanvas: (id: string, filePath: string, document: InteractiveCanvasDocument, outside: boolean) => Promise<string>;
  },
): Promise<void> {
  if (req.method !== "PUT") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }
  const body = await readJsonBody(req);
  if (!isRecord(body) || !("thread" in body)) {
    sendJson(res, 400, { error: "Expected body { thread }, where thread is { id, title? } or null." });
    return;
  }
  // TODO(port:A-CALLBACK): withFileWrite callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  await withFileWrite(target.filePath, async () => {
    let raw: Buffer;
    try {
      raw = await fs.readFile(target.filePath);
    } catch {
      sendJson(res, 404, { error: "Canvas not found." });
      return;
    }
    const currentHash = canvasContentHash(raw);
    const ifMatch = req.headers["if-match"];
    if (ifMatch && ifMatch.trim() !== "*" && !etagMatches(ifMatch, `"${currentHash}"`)) {
      res.setHeader("etag", `"${currentHash}"`);
      sendJson(res, 412, { error: "Canvas changed on disk since it was loaded.", currentHash });
      return;
    }
    const current = validateInteractiveCanvasDocument(JSON.parse(raw.toString("utf8")) as unknown);
    if (!current.ok) {
      sendJson(res, 422, { error: "Invalid canvas document.", issues: current.issues });
      return;
    }
    const annotations = current.document.annotations ?? [];
    if (!annotations.some((annotation) => annotation.id === target.annotationId)) {
      sendJson(res, 404, { error: "Annotation not found." });
      return;
    }
    const validation = validateInteractiveCanvasDocument({
      ...current.document,
      annotations: annotations.map((annotation) =>
        annotation.id === target.annotationId
          ? { ...annotation, thread: body.thread === null ? undefined : body.thread }
          : annotation,
      ),
    });
    if (!validation.ok) {
      sendJson(res, 422, { error: "Invalid annotation thread.", issues: validation.issues });
      return;
    }
    // An outside caller binds threads, so the watcher must tell open Studio tabs.
    const contentHash = await target.saveCanvas(target.id, target.filePath, validation.document, true);
    res.setHeader("etag", `"${contentHash}"`);
    sendJson(res, 200, {
      id: target.id,
      annotation: validation.document.annotations?.find((annotation) => annotation.id === target.annotationId),
      contentHash,
    });
  });
}

export function createCanvasFileApiHandler(options: {
  canvasesDir: string;
  /**
   * Called with the content hash of every canvas file this handler writes,
   * *before* the write lands, so a file watcher can tell Studio's own saves
   * apart from external writers (an MCP agent, a text editor, git).
   */
  onCanvasWrite?: (id: string, contentHash: string) => void;
  /**
   * Same as onCanvasWrite for canvas-style.json: the hash of the contents
   * about to be written, or null when the write deletes the file.
   */
  onCanvasStyleWrite?: (contentHash: string | null) => void;
  /**
   * Receives every board this handler saves and serves its SSE stream. Pass
   * the one the file watcher also feeds, so outside writes emit too.
   */
  annotationEvents?: CanvasAnnotationEvents;
}): (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
) => void {
  const { canvasesDir, onCanvasWrite, onCanvasStyleWrite } = options;
  const annotationEvents = options.annotationEvents ?? createCanvasAnnotationEvents({ canvasesDir });

  // TODO(port:A-CALLBACK): saveCanvas: convertible: no await or throw in try, no runner in reach, no returned Promise
  /**
   * Writes a validated board in Studio's format and publishes its annotation changes.
   * An `outside` write is not recorded as Studio's own, so the watcher notifies open tabs.
   */
  async function saveCanvas(
    id: string,
    filePath: string,
    document: InteractiveCanvasDocument,
    outside = false,
  ): Promise<string> {
    const contents = `${JSON.stringify(document, null, 2)}\n`;
    const contentHash = canvasContentHash(contents);
    if (!outside) onCanvasWrite?.(id, contentHash);
    await writeFileAtomic(filePath, contents);
    await annotationEvents.publish(id, contents);
    return contentHash;
  }

  return (req, res, next) => {
    if (req.method === "GET" && req.url?.split("?")[0] === CANVAS_ANNOTATION_EVENTS_ROUTE) {
      annotationEvents.handleStream(req, res);
      return;
    }

    if (req.url?.split("?")[0] === CANVAS_STYLE_ROUTE) {
      void handleCanvasStyleRequest(req, res, { canvasesDir, onCanvasStyleWrite }).catch((error) => {
        sendJson(res, 400, {
          error: error instanceof Error ? error.message : "Bad request.",
        });
      });
      return;
    }

    if (!req.url?.startsWith("/api/canvases")) {
      next();
      return;
    }

    // TODO(port:A-CALLBACK): callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
    void (async () => {
      try {
        const url = new URL(req.url!, "http://studio.local");
        const parts = url.pathname.split("/").filter(Boolean);
        const isPreview = parts.length === 4 && parts[3] === "preview.svg";
        const isThread = parts.length === 6 && parts[3] === "annotations" && parts[5] === "thread";
        const id = parts.length === 3 || isPreview || isThread ? decodeURIComponent(parts[2]) : null;

        if (
          parts.length < 2 ||
          parts[0] !== "api" ||
          parts[1] !== "canvases" ||
          (parts.length > 3 && !isPreview && !isThread)
        ) {
          sendJson(res, 404, { error: "Not found." });
          return;
        }

        if (req.method === "GET" && !id) {
          const entries = await fs.readdir(canvasesDir, { withFileTypes: true });
          const canvases = [];
          for (const entry of entries) {
            if (!entry.isFile() || !entry.name.endsWith(".canvas.json")) continue;
            const canvasId = entry.name.slice(0, -".canvas.json".length);
            if (!CANVAS_ID_PATTERN.test(canvasId)) continue;
            const filePath = resolve(canvasesDir, entry.name);
            try {
              const [raw, stat] = await Promise.all([
                fs.readFile(filePath, "utf8"),
                fs.stat(filePath),
              ]);
              const parsed = JSON.parse(raw) as unknown;
              if (!isRecord(parsed)) continue;
              canvases.push({
                id: canvasId,
                title: typeof parsed.title === "string" ? parsed.title : canvasId,
                updated_at: stat.mtime.toISOString(),
              });
            } catch {
              // Skip malformed or unreadable canvas files; the list endpoint should stay useful.
            }
          }
          canvases.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
          sendJson(res, 200, { canvases });
          return;
        }

        if (!id) {
          if (req.method === "POST" && parts.length === 2) {
            const body = await readJsonBody(req);
            if (!isRecord(body) || typeof body.id !== "string" || !("canvas" in body)) {
              sendJson(res, 400, { error: "Expected body { id, canvas }." });
              return;
            }
            const filePath = filePathForId(canvasesDir, body.id);
            if (!filePath) {
              sendJson(res, 400, { error: "Invalid canvas id." });
              return;
            }
            const boardId = body.id;
            // TODO(port:A-CALLBACK): withFileWrite callback: it uses `saveCanvas` where the rule cannot yield an Effect, and a runner must not run inside an Effect
            await withFileWrite(filePath, async () => {
              if (existsSync(filePath)) {
                sendJson(res, 409, { error: "Canvas already exists." });
                return;
              }
              const validation = validateInteractiveCanvasDocument(body.canvas);
              if (!validation.ok) {
                sendJson(res, 422, { error: "Invalid canvas document.", issues: validation.issues });
                return;
              }
              await saveCanvas(boardId, filePath, validation.document);
              sendJson(res, 201, { id: boardId });
            });
            return;
          }
          sendJson(res, 405, { error: "Method not allowed." });
          return;
        }

        const filePath = filePathForId(canvasesDir, id);
        if (!filePath || basename(filePath) !== `${id}.canvas.json`) {
          sendJson(res, 400, { error: "Invalid canvas id." });
          return;
        }

        if (isThread) {
          await handleThreadRequest(req, res, {
            id,
            filePath,
            annotationId: decodeURIComponent(parts[4]),
            saveCanvas,
          });
          return;
        }

        if (isPreview) {
          if (req.method !== "GET") {
            sendJson(res, 405, { error: "Method not allowed." });
            return;
          }

          let mtimeMs: number;
          try {
            mtimeMs = (await fs.stat(filePath)).mtimeMs;
          } catch {
            sendJson(res, 404, { error: "Canvas not found." });
            return;
          }

          const sectionId = url.searchParams.get("section") ?? undefined;
          const fit = url.searchParams.get("fit") === "content" ? ("content" as const) : undefined;
          const padding = parsePreviewPadding(url.searchParams.get("pad"));
          let width = parsePreviewDimension(url.searchParams.get("w"));
          let height = parsePreviewDimension(url.searchParams.get("h"));
          if (width === undefined && height === undefined) {
            width = PREVIEW_DEFAULT_WIDTH;
          }

          // The workspace style (the active theme, resolved) and the text
          // measuring backend are part of the render, so they are part of the
          // cache key: a theme switch, a token edit, or a backend change
          // re-renders every preview.
          await ensureExactTextMeasure();
          const { style: canvasStyle } = await readCanvasStyleState(canvasesDir);
          const etag = `"${createHash("sha1")
            .update(
              `${mtimeMs}|${sectionId ?? ""}|${width ?? ""}|${height ?? ""}|${fit ?? ""}|${padding ?? ""}|${activeBackend().name}|fonts|${JSON.stringify(canvasStyle)}`,
            )
            .digest("hex")}"`;
          res.setHeader("etag", etag);
          res.setHeader("cache-control", "no-cache");
          if (etagMatches(req.headers["if-none-match"], etag)) {
            res.statusCode = 304;
            res.end();
            return;
          }

          let svg: string;
          try {
            const raw = await fs.readFile(filePath, "utf8");
            const parsed = JSON.parse(raw) as InteractiveCanvasDocument;
            svg = renderDocumentToSvg(parsed, {
              sectionId,
              fit,
              padding,
              width,
              height,
              background: "board",
              canvasStyle,
            }).svg;
          } catch {
            res.statusCode = 500;
            res.setHeader("content-type", "text/plain; charset=utf-8");
            res.end("Canvas preview could not be rendered.\n");
            return;
          }

          // Shown through <img>, the SVG is its own document: it paints the
          // bundled faces its text was measured with only if it carries them.
          svg = await embedSvgFonts(svg, loadFontFace);
          res.statusCode = 200;
          res.setHeader("content-type", "image/svg+xml; charset=utf-8");
          res.end(svg);
          return;
        }

        if (req.method === "GET") {
          // Buffered (not streamed) so the hash and the body name the same
          // bytes even if an external writer replaces the file mid-request.
          let raw: Buffer;
          try {
            raw = await fs.readFile(filePath);
          } catch {
            sendJson(res, 404, { error: "Canvas not found." });
            return;
          }
          const contentHash = canvasContentHash(raw);
          res.statusCode = 200;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.setHeader("etag", `"${contentHash}"`);
          res.setHeader("cache-control", "no-cache");
          res.end(
            `{"id":${JSON.stringify(id)},"contentHash":"${contentHash}","canvas":${raw.toString("utf8")}}\n`,
          );
          return;
        }

        if (req.method === "PUT") {
          const body = await readJsonBody(req);
          if (!isRecord(body) || !("canvas" in body)) {
            sendJson(res, 400, { error: "Expected body { canvas }." });
            return;
          }
          const validation = validateInteractiveCanvasDocument(body.canvas);
          if (!validation.ok) {
            sendJson(res, 422, { error: "Invalid canvas document.", issues: validation.issues });
            return;
          }
          // TODO(port:A-CALLBACK): withFileWrite callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
          await withFileWrite(filePath, async () => {
            // Optimistic concurrency: with If-Match, the write only lands when
            // the file on disk is still the revision the client loaded. Without
            // it (older clients, "Keep mine" force-saves) last write wins.
            const ifMatch = req.headers["if-match"];
            if (ifMatch && ifMatch.trim() !== "*") {
              let currentHash: string | null = null;
              try {
                currentHash = canvasContentHash(await fs.readFile(filePath));
              } catch {
                // Missing file — no revision can match.
              }
              if (!currentHash || !etagMatches(ifMatch, `"${currentHash}"`)) {
                if (currentHash) res.setHeader("etag", `"${currentHash}"`);
                sendJson(res, 412, {
                  error: "Canvas changed on disk since it was loaded.",
                  currentHash,
                });
                return;
              }
            }
            const contentHash = await saveCanvas(id, filePath, validation.document);
            res.setHeader("etag", `"${contentHash}"`);
            sendJson(res, 200, { id, contentHash });
          });
          return;
        }

        if (req.method === "DELETE") {
          // TODO(port:A-CALLBACK): withFileWrite callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
          await withFileWrite(filePath, async () => {
            try {
              await fs.unlink(filePath);
              sendJson(res, 200, { ok: true });
            } catch {
              sendJson(res, 404, { error: "Canvas not found." });
            }
          });
          return;
        }

        sendJson(res, 405, { error: "Method not allowed." });
      } catch (error) {
        sendJson(res, 400, {
          error: error instanceof Error ? error.message : "Bad request.",
        });
      }
    })();
  };
}
