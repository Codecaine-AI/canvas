/**
 * The open board's session: loading it for the route, autosave (one save in
 * flight at a time, the pending document behind it, the revision hashes sent
 * as If-Match), the on-disk conflict and project lock states a failed save
 * raises, their recovery, and in-place reloads when an external writer
 * changes the file. App owns the session's lifetime and shows its issues.
 */
import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas";
import { Context, Data, Deferred, Effect, Fiber, FiberSet, Layer, Stream, SubscriptionRef } from "effect";
import { fetchCanvas, putCanvas } from "@/shared/canvas-file-client";
import { fetchProjectBoard, getProjectServerOrigin, saveProjectBoard } from "@/shared/docs-server";
import { StudioBrowser } from "@/shared/studio-browser";
import { isDocumentRoute, type Route } from "./route";
import { clone } from "./utils";

/** Mirrors the payload server/canvas-file-watch.ts sends. */
export type CanvasFileChangedPayload = { id: string; hash: string };

/** Event name mirrors CANVAS_FILE_CHANGED_EVENT; importing it would pull the Node-side watcher into the client. */
export const CANVAS_FILE_CHANGED_EVENT = "canvas:file-changed";

export type ProjectSaveIssue = "conflict" | "locked" | null;

/** What the editor shows about a save that cannot go through. */
export type BoardIssues = {
  /** Local board changed on disk under unsaved edits (or a PUT got 412). Autosave pauses. */
  readonly diskConflict: boolean;
  readonly projectSaveIssue: ProjectSaveIssue;
};

export type BoardLoad =
  | { readonly _tag: "Loaded"; readonly document: InteractiveCanvasDocument }
  | { readonly _tag: "NotFound" }
  | { readonly _tag: "Failed"; readonly detail: string | null };

/** The open project board's save target — hash rotates on every 200 PUT. */
type ProjectBoardHandle = {
  origin: string;
  src: string;
  hash: string;
  /** The exact docs-side wire document last loaded or saved (merge base). */
  raw: unknown;
};

type SaveOptions = {
  keepalive?: boolean | undefined;
};

/** `replaced`: another board or a newer load took over while the save ran, so its answer changes nothing. */
type SaveResult = "saved" | "blocked" | "failed" | "replaced";

/** Which editable board a route opens: two routes with the same key share one draft. Null for a route that saves nothing. */
const draftKey = (route: Route): string | null => {
  if (route.name === "canvas") return JSON.stringify([route.id]);
  if (route.name === "project") return JSON.stringify([route.server ?? getProjectServerOrigin(), route.src]);
  return null;
};

const AUTOSAVE_DELAY = "800 millis";

class AdapterUnavailable extends Data.TaggedError("AdapterUnavailable")<{ readonly cause: unknown }> {}

/** The docs adapter loads with the first project board, so the board list never pays for it. */
const loadAdapter = Effect.tryPromise({
  try: () => import("./docs-board-adapter"),
  catch: (cause) => new AdapterUnavailable({ cause }),
});

export class BoardSession extends Context.Service<BoardSession, {
  /** The route changed: drop what belongs to the board before. */
  readonly enterRoute: (route: Route) => Effect.Effect<void>;
  /** Loads the route's board. */
  readonly load: (route: Route) => Effect.Effect<BoardLoad>;
  /** The editor changed the document: save it after a quiet moment. */
  readonly queueAutosave: (document: InteractiveCanvasDocument) => Effect.Effect<void>;
  /** Saves what is pending now. False when a save failed or is blocked. */
  readonly flush: (options?: SaveOptions) => Effect.Effect<boolean>;
  /** Saves, and says whether browser history may leave the board. */
  readonly canLeaveBoard: Effect.Effect<boolean>;
  /** Project conflict or lock recovery: drop pending edits before the board loads again. */
  readonly resetProjectBoard: Effect.Effect<void>;
  /**
   * Reloads the open local board from disk, dropping pending edits. With
   * `onlyIfClean` it re-checks after the fetch, since the user may have
   * edited meanwhile, and raises the conflict instead.
   */
  readonly reloadLocalCanvas: (options?: { onlyIfClean?: boolean }) => Effect.Effect<InteractiveCanvasDocument | undefined>;
  /** "Keep mine": overwrite the on-disk change with the local board. */
  readonly keepLocalCanvas: (document: InteractiveCanvasDocument | null) => Effect.Effect<void>;
  /**
   * An external writer changed a canvas file. A clean open board reloads in
   * place; one with unsaved or in-flight edits gets the conflict instead.
   */
  readonly canvasFileChanged: (payload: CanvasFileChangedPayload) => Effect.Effect<InteractiveCanvasDocument | undefined>;
  readonly issues: Stream.Stream<BoardIssues>;
}>()("studio/BoardSession") {
  static readonly layer = Layer.effect(
    this,
    Effect.gen(function* () {
      const browser = yield* StudioBrowser;
      const runFork = yield* FiberSet.makeRuntime<never>();
      const issues = yield* SubscriptionRef.make<BoardIssues>({ diskConflict: false, projectSaveIssue: null });

      let diskConflict = false;
      let projectSaveIssue: ProjectSaveIssue = null;
      /** sha256 of the local board file as last loaded or saved — sent as If-Match. */
      let canvasHash: string | null = null;
      let activeCanvasId: string | null = null;
      let projectBoard: ProjectBoardHandle | null = null;
      let pending: InteractiveCanvasDocument | null = null;
      /** The board `pending` belongs to (draftKey). */
      let draftBoard: string | null = null;
      let saveInFlight: Deferred.Deferred<SaveResult> | null = null;
      let saveTimer: Fiber.Fiber<boolean> | null = null;
      let savedSnapshot: string | null = null;
      /** Counts the documents the session took over. A save answers only for the one it started under. */
      let generation = 0;
      /** The generation of the save in flight, or of the last one. */
      let savingIn = 0;
      /**
       * "Keep mine" on a disk conflict: the generation whose next save may
       * skip the revision check. One save uses it up, however often the user
       * clicks, and a newer document ends it.
       */
      let overwriteIn: number | null = null;

      const publish = Effect.suspend(() => SubscriptionRef.set(issues, { diskConflict, projectSaveIssue }));
      const setDiskConflict = (value: boolean) =>
        Effect.suspend(() => {
          if (diskConflict === value) return Effect.void;
          diskConflict = value;
          return publish;
        });
      const setProjectSaveIssue = (issue: ProjectSaveIssue) =>
        Effect.suspend(() => {
          if (projectSaveIssue === issue) return Effect.void;
          projectSaveIssue = issue;
          return publish;
        });

      const clearSaveTimer = Effect.suspend(() => {
        const timer = saveTimer;
        if (timer === null) return Effect.void;
        saveTimer = null;
        return Fiber.interrupt(timer);
      });

      /**
       * Route-aware save: local boards PUT to the studio's own file API with
       * the last known file hash as If-Match; project boards adapt back to
       * the docs-side wire shape and PUT to the linked docs-server with the
       * tracked content hash. Both rotate their hash on success.
       */
      const saveDocument = (document: InteractiveCanvasDocument, options: SaveOptions, force: boolean) =>
        Effect.gen(function* () {
          const project = projectBoard;
          if (project) {
            const adapter = yield* loadAdapter;
            const wire = adapter.adaptStudioDocumentToProject(document, project.raw);
            const { contentHash } = yield* saveProjectBoard(project.origin, project.src, project.hash, wire, options);
            project.hash = contentHash;
            project.raw = wire;
            yield* setProjectSaveIssue(null);
            return;
          }
          const id = activeCanvasId;
          if (!id) return;
          const startedIn = generation;
          const contentHash = yield* putCanvas(id, document, { ...options, force, baseHash: canvasHash });
          if (generation === startedIn) canvasHash = contentHash;
        });

      const saveOnce = (document: InteractiveCanvasDocument, options: SaveOptions): Effect.Effect<SaveResult> => {
        const startedIn = generation;
        const force = overwriteIn === startedIn;
        return saveDocument(document, options, force).pipe(
          Effect.flatMap(() => {
            if (generation !== startedIn) return Effect.succeed("replaced" as const);
            savedSnapshot = JSON.stringify(document);
            // The file holds the user's board now: "Keep mine" is done, also
            // when it was clicked behind a save that still went through.
            const kept = overwriteIn === startedIn;
            overwriteIn = null;
            return kept ? Effect.as(setDiskConflict(false), "saved" as const) : Effect.succeed("saved" as const);
          }),
          Effect.catch((error) => {
            if (generation !== startedIn) return Effect.succeed("replaced" as const);
            if (force) overwriteIn = null;
            if (!pending) pending = document;
            switch (error._tag) {
              case "CanvasSaveConflictError":
                return Effect.as(setDiskConflict(true), "blocked" as const);
              case "ProjectSaveConflictError":
                return Effect.as(setProjectSaveIssue("conflict"), "blocked" as const);
              case "ProjectBoardLockedError":
                return Effect.as(setProjectSaveIssue("locked"), "blocked" as const);
              default:
                return Effect.succeed("failed" as const);
            }
          }),
        );
      };

      const flush = (options: SaveOptions = {}): Effect.Effect<boolean> =>
        Effect.gen(function* () {
          yield* clearSaveTimer;
          while (true) {
            const existingSave = saveInFlight;
            if (existingSave) {
              const result = yield* Deferred.await(existingSave);
              // Let the notice reach the user before a waiting caller retries the draft.
              if (result === "blocked" && overwriteIn !== generation) return false;
              continue;
            }
            const id = activeCanvasId;
            const project = projectBoard;
            const document = pending;
            if ((!id && !project) || !document) return true;
            pending = null;
            // The save runs on the session, not on the caller: a caller that
            // goes away (a page change, an unmount) never strands it.
            const save = yield* Deferred.make<SaveResult>();
            saveInFlight = save;
            savingIn = generation;
            runFork(Effect.flatMap(saveOnce(document, options), (result) => {
              saveInFlight = null;
              return Deferred.succeed(save, result);
            }));
            const result = yield* Deferred.await(save);
            if (result === "blocked" || result === "failed") return false;
          }
        });

      const startSaveTimer = Effect.sync(() => {
        saveTimer = runFork(
          Effect.sleep(AUTOSAVE_DELAY).pipe(
            Effect.andThen(
              Effect.suspend(() => {
                saveTimer = null;
                return flush();
              }),
            ),
          ),
        );
      });

      const queueAutosave = (document: InteractiveCanvasDocument) =>
        Effect.gen(function* () {
          if (JSON.stringify(document) === savedSnapshot) {
            yield* clearSaveTimer;
            if (!saveInFlight) {
              pending = null;
              return;
            }
          }
          pending = clone(document);
          yield* clearSaveTimer;
          // Every PUT would 412 while the disk conflict stands; hold the edits
          // until Reload drops them or Keep mine force-saves them.
          if (diskConflict) return;
          yield* startSaveTimer;
        });

      const enterRoute = (route: Route) =>
        Effect.gen(function* () {
          const id = route.name === "canvas" ? route.id : null;
          if (id !== activeCanvasId || projectBoard !== null) generation += 1;
          activeCanvasId = id;
          if (route.name !== "project") {
            projectBoard = null;
            yield* setProjectSaveIssue(null);
          }
          // A draft held by a conflict or lock never follows to another board:
          // the next save would write it there.
          const board = draftKey(route);
          if (board === null || board !== draftBoard) {
            yield* clearSaveTimer;
            pending = null;
            savedSnapshot = null;
            canvasHash = null;
            yield* setDiskConflict(false);
          }
          draftBoard = board;
        });

      const applyLoaded = (document: InteractiveCanvasDocument): BoardLoad => {
        pending = null;
        generation += 1;
        savedSnapshot = JSON.stringify(document);
        return { _tag: "Loaded", document };
      };

      const load = (route: Route): Effect.Effect<BoardLoad> =>
        Effect.gen(function* () {
          if (route.name === "project") {
            const origin = route.server ?? getProjectServerOrigin();
            projectBoard = null;
            yield* setProjectSaveIssue(null);
            return yield* Effect.gen(function* () {
              const payload = yield* fetchProjectBoard(origin, route.src);
              const adapter = yield* loadAdapter;
              const adapted = adapter.adaptProjectCanvasToStudio(payload.canvas);
              if (!adapted.ok) return { _tag: "Failed", detail: adapted.detail } satisfies BoardLoad;
              projectBoard = { origin, src: route.src, hash: payload.contentHash, raw: payload.canvas };
              return applyLoaded(clone(adapted.document));
            }).pipe(
              Effect.catchTags({
                StudioHttpError: (error): Effect.Effect<BoardLoad> => Effect.succeed({ _tag: "Failed", detail: error.message }),
                AdapterUnavailable: (): Effect.Effect<BoardLoad> =>
                  Effect.succeed({ _tag: "Failed", detail: "Could not reach the project server." }),
              }),
            );
          }
          if (!isDocumentRoute(route)) return { _tag: "Failed", detail: null } satisfies BoardLoad;
          // The revision and the conflict stand until the loaded board replaces
          // them: a draft saved before that must not overwrite another writer.
          return yield* fetchCanvas(route.id).pipe(
            Effect.flatMap((result): Effect.Effect<BoardLoad> => {
              if (!result) return Effect.succeed({ _tag: "NotFound" });
              canvasHash = result.contentHash;
              return Effect.as(setDiskConflict(false), applyLoaded(clone(result.canvas)));
            }),
            Effect.orElseSucceed((): BoardLoad => ({ _tag: "Failed", detail: null })),
          );
        });

      const reloadLocalCanvas = (options?: { onlyIfClean?: boolean }) =>
        Effect.gen(function* () {
          const id = activeCanvasId;
          if (!id) return undefined;
          if (!options?.onlyIfClean) {
            yield* clearSaveTimer;
            pending = null;
            if (saveInFlight) yield* Deferred.await(saveInFlight);
          }
          const result = yield* fetchCanvas(id).pipe(Effect.orElseSucceed(() => null));
          if (!result || activeCanvasId !== id) return undefined;
          if (options?.onlyIfClean && (pending || saveInFlight)) {
            yield* setDiskConflict(true);
            return undefined;
          }
          yield* clearSaveTimer;
          pending = null;
          generation += 1;
          canvasHash = result.contentHash;
          const document = clone(result.canvas);
          savedSnapshot = JSON.stringify(document);
          yield* setDiskConflict(false);
          return document;
        });

      // A page that unloads sends what is pending now.
      yield* Effect.forkScoped(Stream.runForEach(browser.beforeUnloads, () => flush({ keepalive: true })));

      return {
        enterRoute,
        load,
        queueAutosave,
        flush,
        canLeaveBoard: Effect.map(
          Effect.suspend(() => flush()),
          // Browser history can leave on a conflict or lock as soon as the save detects it.
          (saved) => saved || diskConflict || projectSaveIssue !== null,
        ),
        resetProjectBoard: Effect.gen(function* () {
          yield* clearSaveTimer;
          pending = null;
          yield* setProjectSaveIssue(null);
        }),
        reloadLocalCanvas,
        keepLocalCanvas: (document) =>
          Effect.suspend(() => {
            // A click after the conflict ended (a double click) has nothing left to overwrite.
            if (diskConflict) {
              overwriteIn = generation;
              // A save of this document that is under way already holds the board.
              if (!pending && !(saveInFlight && savingIn === generation) && document) pending = clone(document);
            }
            return Effect.asVoid(flush());
          }),
        canvasFileChanged: (payload) =>
          Effect.suspend(() => {
            if (payload.id !== activeCanvasId) return Effect.succeed(undefined);
            if (payload.hash === canvasHash) return Effect.succeed(undefined);
            if (diskConflict || pending || saveInFlight) return Effect.as(setDiskConflict(true), undefined);
            return reloadLocalCanvas({ onlyIfClean: true });
          }),
        issues: SubscriptionRef.changes(issues),
      };
    }),
  ).pipe(Layer.provide(StudioBrowser.layer));
}
