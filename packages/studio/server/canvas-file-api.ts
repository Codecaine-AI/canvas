import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, resolve, sep } from "node:path";
import { Console, Data, Deferred, Effect, Schema } from "effect";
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
import type { RenderStaticSvgOptions } from "../../canvas/src/render/types.ts";
import { embedSvgFonts, svgFontFaces } from "../../canvas/src/render/svg-fonts.ts";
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
import {
  access,
  readdirEntries,
  readFile,
  readFileUtf8,
  stat,
  unlink,
  withFileWrite,
  writeFileAtomic,
} from "./node-fs";
import { jsonReply, runMiddleware, type HttpReply } from "./send-json";

const CANVAS_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const JSON_LIMIT_BYTES = 5 * 1024 * 1024;
const PREVIEW_MIN_DIMENSION = 16;
const PREVIEW_MAX_DIMENSION = 4000;
const PREVIEW_DEFAULT_WIDTH = 640;

/** A request the API cannot read: its body, its JSON, its shape, or its URL. Answered 400 with the message. */
class BadRequest extends Data.TaggedError("BadRequest")<{ readonly message: string }> {}

/** A canvas file on disk that is not JSON. Answered 400 with the parser's message. */
class CanvasFileParseError extends Data.TaggedError("CanvasFileParseError")<{ readonly message: string }> {}

/** text-measure's HarfBuzz backend did not load. */
class HarfBuzzLoadError extends Data.TaggedError("HarfBuzzLoadError")<{ readonly message: string }> {}

/** The static SVG renderer failed on a canvas file. */
class PreviewRenderError extends Data.TaggedError("PreviewRenderError")<{ readonly cause: unknown }> {}

const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** A JSON object: not null, not an array. */
const JsonObject = Schema.Record(Schema.String, Schema.Unknown);
const UnknownFromJson = Schema.fromJsonString(Schema.Unknown);
const decodeJson = Schema.decodeUnknownEffect(UnknownFromJson);
const decodeJsonObject = Schema.decodeUnknownEffect(Schema.fromJsonString(JsonObject));

/** PUT /api/canvas-style: a settings object wins over an overrides object. */
const StyleBody = Schema.Union([Schema.Struct({ settings: JsonObject }), Schema.Struct({ overrides: JsonObject })]);
const StyleBaseHash = Schema.Struct({ baseHash: Schema.optionalKey(Schema.NullOr(Schema.String)) });
/** POST /api/canvases. */
const CreateBody = Schema.Struct({ id: Schema.String, canvas: Schema.Unknown });
/** PUT /api/canvases/:id. */
const SaveBody = Schema.Struct({ canvas: Schema.Unknown });
/** PUT /api/canvases/:id/annotations/:annotationId/thread; the validator checks the thread itself. */
const ThreadBody = Schema.Struct({ thread: Schema.Unknown });

const decodeBody = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, message: string) => {
  const decode = Schema.decodeUnknownEffect(schema);
  return (body: unknown): Effect.Effect<S["Type"], BadRequest> =>
    decode(body).pipe(Effect.mapError(() => new BadRequest({ message })));
};

/**
 * Runs `compute` once per key: later callers wait for the first run's result.
 * The memo lives for the process, across handler instances.
 */
function onceFor<A>(cache: Map<string, Deferred.Deferred<A>>, key: string, compute: Effect.Effect<A>): Effect.Effect<A> {
  return Effect.suspend(() => {
    const known = cache.get(key);
    if (known) return Deferred.await(known);
    const deferred = Deferred.makeUnsafe<A>();
    cache.set(key, deferred);
    return compute.pipe(
      Effect.exit,
      Effect.flatMap((exit) => Deferred.done(deferred, exit)),
      Effect.andThen(Deferred.await(deferred)),
    );
  });
}

/**
 * text-measure's headless entry, imported by a name only known at run time.
 * Keep it out of literal imports: bundlers would then inline it, and the
 * Electron main's esbuild CJS bundle cannot hold it (harfbuzzjs uses
 * top-level await, and the entry finds its TTFs through import.meta.url,
 * which is empty in CJS).
 */
const TEXT_MEASURE_HEADLESS_ENTRY: string = "@codecaine-ai/text-measure/headless";

const exactTextMeasure = new Map<string, Deferred.Deferred<void>>();

/**
 * Switches text-measure to exact HarfBuzz shaping once, before the first
 * preview renders, so previews wrap and fit text the way Studio paints it.
 * Never fails: when HarfBuzz cannot load, or loads into a copy of
 * text-measure other than the renderer's (a bundle that inlined the
 * renderer), it warns once and previews keep the approximate table backend.
 */
const ensureExactTextMeasure: Effect.Effect<void> = onceFor(
  exactTextMeasure,
  TEXT_MEASURE_HEADLESS_ENTRY,
  Effect.gen(function* () {
    const failure = yield* Effect.tryPromise({
      try: async () => {
        const headless = (await import(TEXT_MEASURE_HEADLESS_ENTRY)) as typeof import("@codecaine-ai/text-measure/headless");
        await headless.useHarfBuzz();
      },
      catch: (cause) => new HarfBuzzLoadError({ message: errorMessage(cause) }),
    }).pipe(
      Effect.match({
        onFailure: (error) => error.message,
        onSuccess: () => "HarfBuzz loaded into a copy of text-measure that the renderer does not use",
      }),
    );
    if (!activeBackend().exact) {
      yield* Console.warn(
        `[studio] Canvas previews measure text with the approximate ${activeBackend().name} backend: ${failure}`,
      );
    }
  }),
);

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

const fontFaceBytes = new Map<string, Deferred.Deferred<Uint8Array | null>>();

/** A bundled face's woff2 bytes (read once), or null when the file cannot be found. */
function loadFontFace(face: BundledFace): Effect.Effect<Uint8Array | null> {
  return onceFor(
    fontFaceBytes,
    face.file,
    Effect.suspend(() => {
      const path = textMeasureFontPath(`${face.file}.woff2`);
      if (!path) return Effect.succeed(null);
      return readFile(path).pipe(
        Effect.map((bytes): Uint8Array | null => new Uint8Array(bytes)),
        Effect.orElseSucceed(() => null),
      );
    }),
  );
}

/** `svg` with the bundled faces it paints embedded (embedSvgFonts over bytes read through Effect). */
const embedPreviewFonts = Effect.fn("embedPreviewFonts")(function* (svg: string) {
  const loaded = new Map<string, Uint8Array | null>();
  for (const face of svgFontFaces(svg)) loaded.set(face.file, yield* loadFontFace(face));
  return yield* Effect.tryPromise({
    try: () => embedSvgFonts(svg, (face) => Promise.resolve(loaded.get(face.file) ?? null)),
    catch: (cause) => new BadRequest({ message: errorMessage(cause) }),
  });
});

/** The request body, parsed as JSON (null when empty). Fails with the message the API answers. */
function readJsonBody(req: IncomingMessage): Effect.Effect<unknown, BadRequest> {
  const raw = Effect.callback<string, BadRequest>((resume) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > JSON_LIMIT_BYTES) {
        resume(Effect.fail(new BadRequest({ message: "JSON body exceeds 5 MB." })));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resume(Effect.succeed(Buffer.concat(chunks).toString("utf8"))));
    req.on("error", (error) => resume(Effect.fail(new BadRequest({ message: error.message }))));
  });
  return raw.pipe(
    Effect.flatMap((text) =>
      text
        ? decodeJson(text).pipe(Effect.mapError(() => new BadRequest({ message: "Request body must be valid JSON." })))
        : Effect.succeed(null),
    ),
  );
}

/** Studio's workspace-wide canvas style settings (see canvas-style.ts). */
export const CANVAS_STYLE_ROUTE = "/api/canvas-style";

// A TypeScript type, not a Schema: its fields are the canvas package's style types.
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

/** canvas-style.json normalized, with its hash. A missing or malformed file reads as the defaults. */
function readCanvasStyleFile(
  canvasesDir: string,
): Effect.Effect<{ settings: CanvasStyleSettings; hash: string | null }> {
  return readFile(resolve(canvasesDir, CANVAS_STYLE_FILENAME)).pipe(
    Effect.flatMap((bytes) =>
      decodeJson(bytes.toString("utf8")).pipe(
        Effect.orElseSucceed(() => null), // Malformed — defaults.
        Effect.map((raw) => ({ settings: normalizeCanvasStyleSettings(raw), hash: canvasContentHash(bytes) })),
      ),
    ),
    Effect.orElseSucceed(() => ({ settings: normalizeCanvasStyleSettings(null), hash: null })), // Missing — defaults.
  );
}

const canvasStyleStateOf = (canvasesDir: string): Effect.Effect<CanvasStyleState> =>
  readCanvasStyleFile(canvasesDir).pipe(Effect.map(({ settings, hash }) => canvasStyleState(settings, hash)));

/**
 * Reads `<canvasesDir>/canvas-style.json`. A missing, unreadable, or
 * malformed file resolves to the defaults (schematic-light, no overrides); unknown keys
 * are dropped and values clamped, so a hand edit can never break rendering.
 * A pre-theme file (a flat bag of overrides) reads as figjam's overrides.
 * The Promise facade for callers outside the server; the handlers use the Effect.
 */
export function readCanvasStyleState(canvasesDir: string): Promise<CanvasStyleState> {
  return Effect.runPromise(canvasStyleStateOf(canvasesDir));
}

const decodeStyleBody = decodeBody(StyleBody, "Expected body { settings } or { overrides }.");
const decodeStyleBaseHash = decodeBody(StyleBaseHash, "baseHash must be a string or null.");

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
const handleCanvasStyleRequest = Effect.fn("handleCanvasStyleRequest")(function* (
  req: IncomingMessage,
  options: { canvasesDir: string; onCanvasStyleWrite?: ((contentHash: string | null) => void) | undefined },
) {
  if (req.method === "GET") {
    return jsonReply(200, yield* canvasStyleStateOf(options.canvasesDir));
  }
  if (req.method !== "PUT") {
    return jsonReply(405, { error: "Method not allowed." });
  }
  const raw = yield* readJsonBody(req);
  const body = yield* decodeStyleBody(raw);
  const { baseHash } = yield* decodeStyleBaseHash(raw);
  const filePath = resolve(options.canvasesDir, CANVAS_STYLE_FILENAME);
  return yield* withFileWrite(filePath)(
    Effect.gen(function* () {
      const current = yield* readCanvasStyleFile(options.canvasesDir);
      if (baseHash !== undefined && baseHash !== current.hash) {
        return jsonReply(409, canvasStyleState(current.settings, current.hash));
      }
      const settings =
        "settings" in body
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
        yield* unlink(filePath).pipe(Effect.catchIf((error) => error.code === "ENOENT", () => Effect.void));
      } else {
        const contents = `${JSON.stringify(settings, null, 2)}\n`;
        hash = canvasContentHash(contents);
        options.onCanvasStyleWrite?.(hash);
        yield* writeFileAtomic(filePath, contents);
      }
      return jsonReply(200, canvasStyleState(settings, hash));
    }),
  );
});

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

/** decodeURIComponent as an Effect: a malformed escape is a bad request. */
const decodeSegment = (segment: string) =>
  Effect.try({
    try: () => decodeURIComponent(segment),
    catch: (cause) => new BadRequest({ message: errorMessage(cause) }),
  });

/** True when the file exists (existsSync semantics: any failure reads as absent). */
const fileExists = (path: string) =>
  access(path).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

type SaveCanvas = (
  id: string,
  filePath: string,
  document: InteractiveCanvasDocument,
  outside?: boolean,
) => Effect.Effect<string, Error>;

const decodeThreadBody = decodeBody(ThreadBody, "Expected body { thread }, where thread is { id, title? } or null.");

/**
 * PUT /api/canvases/:id/annotations/:annotationId/thread { thread: { id, title? } | null }
 *   -> { id, annotation, contentHash } | 400/404/412/422
 *
 * Binds the annotation to a T3 Code thread, or clears the binding with null.
 * It never changes the annotation's status. If-Match guards it the same way
 * as PUT /api/canvases/:id: the write lands only on the revision it names.
 */
const handleThreadRequest = Effect.fn("handleThreadRequest")(function* (
  req: IncomingMessage,
  target: { id: string; filePath: string; annotationId: string; saveCanvas: SaveCanvas },
) {
  if (req.method !== "PUT") {
    return jsonReply(405, { error: "Method not allowed." });
  }
  const body = yield* decodeThreadBody(yield* readJsonBody(req));
  return yield* withFileWrite(target.filePath)(
    Effect.gen(function* () {
      const raw = yield* readFile(target.filePath).pipe(Effect.option);
      if (raw._tag === "None") return jsonReply(404, { error: "Canvas not found." });
      const currentHash = canvasContentHash(raw.value);
      const ifMatch = req.headers["if-match"];
      if (ifMatch && ifMatch.trim() !== "*" && !etagMatches(ifMatch, `"${currentHash}"`)) {
        return jsonReply(412, { error: "Canvas changed on disk since it was loaded.", currentHash }, [
          ["etag", `"${currentHash}"`],
        ]);
      }
      // JSON.parse, not a Schema decode: a malformed file answers the parser's own message.
      const parsed = yield* Effect.try({
        try: (): unknown => JSON.parse(raw.value.toString("utf8")),
        catch: (cause) => new CanvasFileParseError({ message: errorMessage(cause) }),
      });
      const current = validateInteractiveCanvasDocument(parsed);
      if (!current.ok) {
        return jsonReply(422, { error: "Invalid canvas document.", issues: current.issues });
      }
      const annotations = current.document.annotations ?? [];
      if (!annotations.some((annotation) => annotation.id === target.annotationId)) {
        return jsonReply(404, { error: "Annotation not found." });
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
        return jsonReply(422, { error: "Invalid annotation thread.", issues: validation.issues });
      }
      // An outside caller binds threads, so the watcher must tell open Studio tabs.
      const contentHash = yield* target.saveCanvas(target.id, target.filePath, validation.document, true);
      return jsonReply(
        200,
        {
          id: target.id,
          annotation: validation.document.annotations?.find((annotation) => annotation.id === target.annotationId),
          contentHash,
        },
        [["etag", `"${contentHash}"`]],
      );
    }),
  );
});

/** GET /api/canvases: every readable board, newest first. */
const listCanvases = Effect.fn("listCanvases")(function* (canvasesDir: string) {
  const entries = yield* readdirEntries(canvasesDir);
  const canvases: { id: string; title: string; updated_at: string }[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".canvas.json")) continue;
    const canvasId = entry.name.slice(0, -".canvas.json".length);
    if (!CANVAS_ID_PATTERN.test(canvasId)) continue;
    const filePath = resolve(canvasesDir, entry.name);
    const item = yield* Effect.all([readFileUtf8(filePath), stat(filePath)], { concurrency: 2 }).pipe(
      Effect.flatMap(([raw, fileStat]) =>
        decodeJsonObject(raw).pipe(
          Effect.map((parsed) => ({
            id: canvasId,
            title: typeof parsed.title === "string" ? parsed.title : canvasId,
            updated_at: fileStat.mtime.toISOString(),
          })),
        ),
      ),
      // Skip malformed or unreadable canvas files; the list endpoint should stay useful.
      Effect.option,
    );
    if (item._tag === "Some") canvases.push(item.value);
  }
  canvases.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return jsonReply(200, { canvases });
});

/** GET /api/canvases/:id/preview.svg: a cached static render in the workspace style. */
const renderPreview = Effect.fn("renderPreview")(function* (
  req: IncomingMessage,
  url: URL,
  canvasesDir: string,
  filePath: string,
) {
  if (req.method !== "GET") {
    return jsonReply(405, { error: "Method not allowed." });
  }
  const fileStat = yield* stat(filePath).pipe(Effect.option);
  if (fileStat._tag === "None") return jsonReply(404, { error: "Canvas not found." });
  const mtimeMs = fileStat.value.mtimeMs;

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
  yield* ensureExactTextMeasure;
  const { style: canvasStyle } = yield* canvasStyleStateOf(canvasesDir);
  const etag = `"${createHash("sha1")
    .update(
      `${mtimeMs}|${sectionId ?? ""}|${width ?? ""}|${height ?? ""}|${fit ?? ""}|${padding ?? ""}|${activeBackend().name}|fonts|${JSON.stringify(canvasStyle)}`,
    )
    .digest("hex")}"`;
  const cacheHeaders = [
    ["etag", etag],
    ["cache-control", "no-cache"],
  ] as const;
  if (etagMatches(req.headers["if-none-match"], etag)) {
    return { status: 304, headers: cacheHeaders } satisfies HttpReply;
  }

  const options: RenderStaticSvgOptions = {
    ...(sectionId !== undefined ? { sectionId } : {}),
    ...(fit !== undefined ? { fit } : {}),
    ...(padding !== undefined ? { padding } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    background: "board",
    canvasStyle,
  };
  const rendered = yield* readFileUtf8(filePath).pipe(
    Effect.flatMap((raw) => decodeJson(raw)),
    Effect.flatMap((parsed) =>
      Effect.try({
        // The renderer takes the file as written; it was validated when it was saved.
        try: () => renderDocumentToSvg(parsed as InteractiveCanvasDocument, options).svg,
        catch: (cause) => new PreviewRenderError({ cause }),
      }),
    ),
    Effect.option,
  );
  if (rendered._tag === "None") {
    return {
      status: 500,
      headers: [...cacheHeaders, ["content-type", "text/plain; charset=utf-8"]],
      body: "Canvas preview could not be rendered.\n",
    } satisfies HttpReply;
  }

  // Shown through <img>, the SVG is its own document: it paints the
  // bundled faces its text was measured with only if it carries them.
  const svg = yield* embedPreviewFonts(rendered.value);
  return {
    status: 200,
    headers: [...cacheHeaders, ["content-type", "image/svg+xml; charset=utf-8"]],
    body: svg,
  } satisfies HttpReply;
});

const decodeCreateBody = decodeBody(CreateBody, "Expected body { id, canvas }.");
const decodeSaveBody = decodeBody(SaveBody, "Expected body { canvas }.");

export function createCanvasFileApiHandler(options: {
  canvasesDir: string;
  /**
   * Called with the content hash of every canvas file this handler writes,
   * *before* the write lands, so a file watcher can tell Studio's own saves
   * apart from external writers (an MCP agent, a text editor, git).
   */
  onCanvasWrite?: ((id: string, contentHash: string) => void) | undefined;
  /**
   * Same as onCanvasWrite for canvas-style.json: the hash of the contents
   * about to be written, or null when the write deletes the file.
   */
  onCanvasStyleWrite?: ((contentHash: string | null) => void) | undefined;
  /**
   * Receives every board this handler saves and serves its SSE stream. Pass
   * the one the file watcher also feeds, so outside writes emit too.
   */
  annotationEvents?: CanvasAnnotationEvents | undefined;
}): (
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
) => void {
  const { canvasesDir, onCanvasWrite, onCanvasStyleWrite } = options;
  const annotationEvents = options.annotationEvents ?? createCanvasAnnotationEvents({ canvasesDir });

  /**
   * Writes a validated board in Studio's format and publishes its annotation changes.
   * An `outside` write is not recorded as Studio's own, so the watcher notifies open tabs.
   */
  const saveCanvas: SaveCanvas = (id, filePath, document, outside = false) =>
    Effect.gen(function* () {
      const contents = `${JSON.stringify(document, null, 2)}\n`;
      const contentHash = canvasContentHash(contents);
      if (!outside) onCanvasWrite?.(id, contentHash);
      yield* writeFileAtomic(filePath, contents);
      yield* annotationEvents.publishEffect(id, contents);
      return contentHash;
    });

  const handleCanvasesRequest = Effect.fn("handleCanvasesRequest")(function* (req: IncomingMessage, requestUrl: string) {
    const url = new URL(requestUrl, "http://studio.local");
    const parts = url.pathname.split("/").filter(Boolean);
    const isPreview = parts.length === 4 && parts[3] === "preview.svg";
    const isThread = parts.length === 6 && parts[3] === "annotations" && parts[5] === "thread";
    const idSegment = parts.length === 3 || isPreview || isThread ? parts[2] : undefined;
    const id = idSegment === undefined ? null : yield* decodeSegment(idSegment);

    if (
      parts.length < 2 ||
      parts[0] !== "api" ||
      parts[1] !== "canvases" ||
      (parts.length > 3 && !isPreview && !isThread)
    ) {
      return jsonReply(404, { error: "Not found." });
    }

    if (req.method === "GET" && !id) {
      return yield* listCanvases(canvasesDir);
    }

    if (!id) {
      if (req.method === "POST" && parts.length === 2) {
        const body = yield* decodeCreateBody(yield* readJsonBody(req));
        const filePath = filePathForId(canvasesDir, body.id);
        if (!filePath) {
          return jsonReply(400, { error: "Invalid canvas id." });
        }
        return yield* withFileWrite(filePath)(
          Effect.gen(function* () {
            if (yield* fileExists(filePath)) {
              return jsonReply(409, { error: "Canvas already exists." });
            }
            const validation = validateInteractiveCanvasDocument(body.canvas);
            if (!validation.ok) {
              return jsonReply(422, { error: "Invalid canvas document.", issues: validation.issues });
            }
            yield* saveCanvas(body.id, filePath, validation.document);
            return jsonReply(201, { id: body.id });
          }),
        );
      }
      return jsonReply(405, { error: "Method not allowed." });
    }

    const filePath = filePathForId(canvasesDir, id);
    if (!filePath || basename(filePath) !== `${id}.canvas.json`) {
      return jsonReply(400, { error: "Invalid canvas id." });
    }

    const annotationSegment = parts[4];
    if (isThread && annotationSegment !== undefined) {
      return yield* handleThreadRequest(req, {
        id,
        filePath,
        annotationId: yield* decodeSegment(annotationSegment),
        saveCanvas,
      });
    }

    if (isPreview) {
      return yield* renderPreview(req, url, canvasesDir, filePath);
    }

    if (req.method === "GET") {
      // Buffered (not streamed) so the hash and the body name the same
      // bytes even if an external writer replaces the file mid-request.
      const raw = yield* readFile(filePath).pipe(Effect.option);
      if (raw._tag === "None") return jsonReply(404, { error: "Canvas not found." });
      const contentHash = canvasContentHash(raw.value);
      return {
        status: 200,
        headers: [
          ["content-type", "application/json; charset=utf-8"],
          ["etag", `"${contentHash}"`],
          ["cache-control", "no-cache"],
        ],
        body: `{"id":${JSON.stringify(id)},"contentHash":"${contentHash}","canvas":${raw.value.toString("utf8")}}\n`,
      } satisfies HttpReply;
    }

    if (req.method === "PUT") {
      const body = yield* decodeSaveBody(yield* readJsonBody(req));
      const validation = validateInteractiveCanvasDocument(body.canvas);
      if (!validation.ok) {
        return jsonReply(422, { error: "Invalid canvas document.", issues: validation.issues });
      }
      return yield* withFileWrite(filePath)(
        Effect.gen(function* () {
          // Optimistic concurrency: with If-Match, the write only lands when
          // the file on disk is still the revision the client loaded. Without
          // it (older clients, "Keep mine" force-saves) last write wins.
          const ifMatch = req.headers["if-match"];
          if (ifMatch && ifMatch.trim() !== "*") {
            // A missing file has no revision that can match.
            const current = yield* readFile(filePath).pipe(Effect.option);
            const currentHash = current._tag === "Some" ? canvasContentHash(current.value) : null;
            if (!currentHash || !etagMatches(ifMatch, `"${currentHash}"`)) {
              return jsonReply(
                412,
                { error: "Canvas changed on disk since it was loaded.", currentHash },
                currentHash ? [["etag", `"${currentHash}"`]] : [],
              );
            }
          }
          const contentHash = yield* saveCanvas(id, filePath, validation.document);
          return jsonReply(200, { id, contentHash }, [["etag", `"${contentHash}"`]]);
        }),
      );
    }

    if (req.method === "DELETE") {
      return yield* withFileWrite(filePath)(
        unlink(filePath).pipe(
          Effect.as(jsonReply(200, { ok: true })),
          Effect.orElseSucceed(() => jsonReply(404, { error: "Canvas not found." })),
        ),
      );
    }

    return jsonReply(405, { error: "Method not allowed." });
  });

  return (req, res, next) => {
    const path = req.url?.split("?")[0];
    if (req.method === "GET" && path === CANVAS_ANNOTATION_EVENTS_ROUTE) {
      annotationEvents.handleStream(req, res);
      return;
    }

    if (path === CANVAS_STYLE_ROUTE) {
      runMiddleware(res, handleCanvasStyleRequest(req, { canvasesDir, onCanvasStyleWrite }));
      return;
    }

    const requestUrl = req.url;
    if (requestUrl === undefined || !requestUrl.startsWith("/api/canvases")) {
      next();
      return;
    }

    runMiddleware(res, handleCanvasesRequest(req, requestUrl));
  };
}
