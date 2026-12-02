import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { Deferred, Effect, Option, Schema, Semaphore } from "effect";
// Relative import for the same Vite/Electron bundling reason as canvas-file-api.ts.
import { validateInteractiveCanvasDocument } from "../../canvas/src/state/schema.ts";
import type {
  CanvasAnnotationIntent,
  InteractiveCanvasAnnotation,
} from "../../canvas/src/state/schema.ts";
import { readdirNames, readFile } from "./node-fs";

/** The SSE stream of annotation events. Outside /api/canvases so no board id can shadow it. */
export const CANVAS_ANNOTATION_EVENTS_ROUTE = "/api/canvas-annotation-events";

const CANVAS_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const CANVAS_SUFFIX = ".canvas.json";
const KEEPALIVE_MS = 30_000;

// A TypeScript type, not a Schema: it uses the canvas package's CanvasAnnotationIntent type.
/** Which annotation a change touched, the same shape as docs-server's DocsAnnotationChange. */
export type CanvasAnnotationChange = {
  id: string;
  intent: CanvasAnnotationIntent;
  change: "created" | "replied" | "resolved" | "thread";
};

// A TypeScript type, not a Schema: it holds CanvasAnnotationChange.
export type CanvasAnnotationEvent = {
  /** Absolute path of the board file. */
  path: string;
  /** The board id: the file name without `.canvas.json`. */
  canvasId: string;
  annotation: CanvasAnnotationChange;
};

function sameThread(a: InteractiveCanvasAnnotation["thread"], b: InteractiveCanvasAnnotation["thread"]) {
  return a?.id === b?.id && a?.title === b?.title;
}

/** Every annotation change between two saved revisions of one board, in document order. */
export function diffAnnotations(
  before: InteractiveCanvasAnnotation[],
  after: InteractiveCanvasAnnotation[],
): CanvasAnnotationChange[] {
  const previous = new Map(before.map((annotation) => [annotation.id, annotation]));
  const changes: CanvasAnnotationChange[] = [];
  for (const annotation of after) {
    const { id, intent } = annotation;
    const old = previous.get(id);
    if (!old) {
      changes.push({ id, intent, change: "created" });
      if (annotation.thread) changes.push({ id, intent, change: "thread" });
      continue;
    }
    if (annotation.replies.length > old.replies.length) changes.push({ id, intent, change: "replied" });
    if (old.status === "open" && annotation.status !== "open") changes.push({ id, intent, change: "resolved" });
    if (!sameThread(old.thread, annotation.thread)) changes.push({ id, intent, change: "thread" });
  }
  return changes;
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

function annotationsOf(contents: string | Buffer): InteractiveCanvasAnnotation[] | null {
  const raw = decodeJson(contents.toString());
  if (Option.isNone(raw)) return null;
  try {
    const validation = validateInteractiveCanvasDocument(raw.value);
    return validation.ok ? (validation.document.annotations ?? []) : null;
  } catch {
    return null;
  }
}

/**
 * Turns saved board revisions into annotation events.
 *
 * One map holds the last saved annotations per board. Each `publish` diffs the
 * new revision against it, so Studio's own write and the file watcher's echo
 * of that write emit once, and an outside writer (the canvas MCP) emits too.
 * The map starts from a scan of the canvases directory, so a board unknown to
 * it is a new board and every annotation on it counts as created.
 */
export function createCanvasAnnotationEvents(options: { canvasesDir: string }) {
  const canvasesDir = resolve(options.canvasesDir);
  const known = new Map<string, InteractiveCanvasAnnotation[]>();
  const listeners = new Set<(event: CanvasAnnotationEvent) => void>();

  // Every publish waits for the scan, and publishes run one at a time in call order.
  const scanned = Deferred.makeUnsafe<void>();
  const publishing = Semaphore.makeUnsafe(1);

  const scan = Effect.gen(function* () {
    const entries = yield* readdirNames(canvasesDir).pipe(Effect.orElseSucceed((): string[] => []));
    for (const name of entries) {
      const canvasId = name.slice(0, -CANVAS_SUFFIX.length);
      if (!name.endsWith(CANVAS_SUFFIX) || !CANVAS_ID_PATTERN.test(canvasId)) continue;
      const contents = yield* readFile(resolve(canvasesDir, name)).pipe(Effect.option);
      const annotations = Option.isSome(contents) ? annotationsOf(contents.value) : null;
      if (annotations) known.set(canvasId, annotations);
    }
  });
  // The scan starts with the hub, so the map holds each board as it was before any later save.
  Effect.runFork(scan.pipe(Effect.ensuring(Deferred.succeed(scanned, undefined))));

  /** Diffs one saved revision against the last, records it, and tells every listener. */
  function publishEffect(canvasId: string, contents: string | Buffer): Effect.Effect<CanvasAnnotationEvent[]> {
    return publishing.withPermits(1)(
      Deferred.await(scanned).pipe(
        Effect.andThen(
          Effect.sync(() => {
            const after = annotationsOf(contents);
            if (!after) return [];
            const changes = diffAnnotations(known.get(canvasId) ?? [], after);
            known.set(canvasId, after);
            const path = resolve(canvasesDir, `${canvasId}${CANVAS_SUFFIX}`);
            const events = changes.map((annotation) => ({ path, canvasId, annotation }));
            for (const event of events) for (const listener of listeners) listener(event);
            return events;
          }),
        ),
      ),
    );
  }

  /** publishEffect as a Promise, for the file watcher's callbacks. */
  function publish(canvasId: string, contents: string | Buffer): Promise<CanvasAnnotationEvent[]> {
    return Effect.runPromise(publishEffect(canvasId, contents));
  }

  function subscribe(listener: (event: CanvasAnnotationEvent) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  /**
   * GET /api/canvas-annotation-events: one unnamed `data:` frame per event,
   * after a named `connected` frame that flushes the headers, with a named
   * `keepalive` frame every 30 seconds. There is no replay.
   */
  function handleStream(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.write("event: connected\ndata: ok\n\n");
    const unsubscribe = subscribe((event) => res.write(`data: ${JSON.stringify(event)}\n\n`));
    const keepalive = setInterval(() => res.write("event: keepalive\ndata: ok\n\n"), KEEPALIVE_MS);
    req.on("close", () => {
      clearInterval(keepalive);
      unsubscribe();
    });
  }

  return { publish, publishEffect, subscribe, handleStream };
}

// The hub's shape, derived from its factory.
export type CanvasAnnotationEvents = ReturnType<typeof createCanvasAnnotationEvents>;
