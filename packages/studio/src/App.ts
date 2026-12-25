import { Button } from "@codecaine-ai/canvas/ui/button";
import { PlusIcon, RotateCcwIcon } from "@codecaine-ai/canvas/ui/icons";
import { Command, Component, Head, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html";
import { Effect, Layer, Schema, Stream } from "effect";
import { isToggleShortcut } from "./_components/AppShell/utils";
import { BoardsPage } from "./_components/BoardsPage";
import { ProjectBoardsSection } from "./_components/BoardsPage/_components/ProjectBoardsSection";
import { APP_NAME, RouterShell, SHELL_PATHS } from "./_components/RouterShell";
import { StatusPage } from "./_components/StatusPage";
import { BoardSession, CANVAS_FILE_CHANGED_EVENT } from "./_lib/board-session";
import { createBoard, deleteBoard, listCanvases, nextBoardId } from "./_lib/board-list";
import {
  INSPECTOR_OPEN_STORAGE_KEY,
  STYLE_RAIL_OPEN_STORAGE_KEY,
  storedPanelOpen,
  toggleInspector,
  toggleStyle,
} from "./_lib/editor-panels";
import { isDocumentRoute, parseRoute, Route, shellPageTitle } from "./_lib/route";
import { clone, styleCacheKey } from "./_lib/utils";
import { CanvasStyleSync } from "./shared/canvas-style-sync";
import { devPagesEnabled } from "./shared/dev-flag";
import {
  CanvasDocument,
  CanvasListItem,
  PaletteColor,
  ProjectSaveIssue,
  StyleKey,
  StyleSettings,
  styleOf,
  Theme,
  ThemeId,
  TokenValue,
} from "./shared/schemas";
import { SIDEBAR_STORAGE_KEY } from "./shared/startup";
import { StudioBrowser, THEME_STORAGE_KEY } from "./shared/studio-browser";

/**
 * The studio: the board list, the object gallery and the evals page inside
 * the design-system app shell, and one board full-bleed: the editor
 * (/canvas/<id>, /?src=) or the viewer (/view, /embed).
 *
 * Routes are real URLs. Every move (a link, Back, Forward) arrives as a
 * popstate and becomes the route only once the open board can leave: its
 * pending save lands, or a conflict or lock notice stands. A refused move
 * puts the board's URL back. App owns the board session (BoardSession) and
 * the workspace style settings (CanvasStyleSync), which outlive the pages.
 *
 * The editor, the viewer, the gallery and the evals page load from chunks of
 * their own, so the board list's first load stays small.
 */

const EditorPage = Component.lazy("EditorPage", () =>
  import("./_components/EditorPage").then((module) => module.EditorPage));
const ViewerPage = Component.lazy("ViewerPage", () =>
  import("./_components/ViewerPage").then((module) => module.ViewerPage));
const GalleryPage = Component.lazy("GalleryPage", () =>
  import("./_components/GalleryPage").then((module) => module.GalleryPage));
const EvalsPage = Component.lazy("EvalsPage", () =>
  import("./_components/EvalsPage").then((module) => module.EvalsPage));

const StudioLocation = Schema.Struct({ href: Schema.String, pathname: Schema.String, search: Schema.String });

const AppProps = Schema.Struct({
  /** The URL the page opened at. */
  initialLocation: StudioLocation,
  initialTheme: Theme,
  initialSidebarCollapsed: Schema.Boolean,
  initialShowStyle: Schema.Boolean,
  initialShowInspector: Schema.Boolean,
  /** The cached style settings, until the server answers. */
  initialStyleSettings: StyleSettings,
  /** The sidebar shortcut's text for tooltips: ⌘\ or Ctrl+\. */
  shortcut: Schema.String,
});
type AppProps = typeof AppProps.Type;

const BoardStatus = Schema.Literals(["loading", "ready", "not-found", "error"]);

const AppModel = Schema.Struct({
  route: Route,
  /** The URL of the route on screen: a refused move goes back to it. */
  committedUrl: Schema.String,
  /** Bumped by each history move and Back press: a slower answer for an older one is dropped. */
  navigationAttempt: Schema.Number,
  board: Schema.Struct({
    status: BoardStatus,
    errorDetail: Schema.NullOr(Schema.String),
    /** The document the editor opened with: a load or an in-place reload. */
    loaded: Schema.NullOr(CanvasDocument),
    /** Bumped by each in-place reload, so the editor loads the document again. */
    revision: Schema.Number,
    /** The document as last edited. */
    active: Schema.NullOr(CanvasDocument),
  }),
  diskConflict: Schema.Boolean,
  projectSaveIssue: ProjectSaveIssue,
  showStyle: Schema.Boolean,
  showInspector: Schema.Boolean,
  styleSettings: StyleSettings,
  /** The settings the server last answered with; null until it answers. */
  serverSettings: Schema.NullOr(StyleSettings),
  canvases: Schema.Array(CanvasListItem),
  listState: Schema.Literals(["idle", "loading", "error"]),
  /** New board was clicked, and its file is not written yet. */
  creatingBoard: Schema.Boolean,
  /** Boards whose thumbnail failed to load: they hide it. */
  failedThumbnails: Schema.Array(Schema.String),
  /** Bumped by the Evals page's Refresh button in the shell topbar. */
  evalsRefreshSignal: Schema.Number,
  theme: Theme,
  sidebarCollapsed: Schema.Boolean,
});
type AppModel = typeof AppModel.Type;

const LoadFailure = Schema.Literals(["not-found", "error"]);

export const AppMessage = UiSchema.TaggedEnum({
  ChangedLocation: { location: StudioLocation },
  CompletedCheckLeaveBoard: {
    attempt: Schema.Number,
    location: StudioLocation,
    canLeave: Schema.Boolean,
    /** The browser still shows `location`. */
    current: Schema.Boolean,
  },
  ClickedNavLink: { href: Schema.String },
  ClickedStatusBack: {},
  SucceededLoadBoard: { route: Route, document: CanvasDocument },
  FailedLoadBoard: { route: Route, reason: LoadFailure, detail: Schema.NullOr(Schema.String) },
  ChangedBoardIssues: { diskConflict: Schema.Boolean, projectSaveIssue: ProjectSaveIssue },
  ChangedCanvasFile: { id: Schema.String, hash: Schema.String },
  CompletedHandleCanvasFileChange: { document: Schema.NullOr(CanvasDocument) },
  CompletedReloadLocalCanvas: { document: Schema.NullOr(CanvasDocument) },
  CompletedFlushBeforeBack: { attempt: Schema.Number, leave: Schema.Boolean },
  ChangedEditorDocument: { document: CanvasDocument },
  RequestedEditorBack: {},
  RequestedEditorInspectorToggle: {},
  RequestedEditorStyleToggle: {},
  RequestedEditorStyleClose: {},
  SelectedEditorTheme: { theme: ThemeId },
  ChangedEditorToken: { key: StyleKey, value: TokenValue, paletteColor: Schema.optional(PaletteColor) },
  RequestedEditorTokenReset: { key: StyleKey, paletteColor: Schema.optional(PaletteColor) },
  RequestedEditorThemeReset: {},
  RequestedEditorProjectReload: {},
  RequestedEditorLocalReload: {},
  RequestedEditorKeepMine: {},
  RequestedViewerBack: {},
  RequestedViewerEdit: {},
  ChangedStyleSettings: { settings: StyleSettings, serverSettings: Schema.NullOr(StyleSettings) },
  ClickedNewBoard: {},
  SucceededCreateBoard: { id: Schema.String },
  FailedCreateBoard: {},
  ClickedBoardCard: { id: Schema.String },
  ClickedDeleteBoard: { id: Schema.String, title: Schema.String },
  CompletedDeleteBoard: { deleted: Schema.Boolean },
  FailedDeleteBoard: {},
  FailedBoardThumbnail: { id: Schema.String },
  SucceededLoadBoards: { canvases: Schema.Array(CanvasListItem) },
  FailedLoadBoards: {},
  RequestedOpenProjectBoards: { src: Schema.String },
  ClickedEvalsRefresh: {},
  ClickedThemeToggle: {},
  ChangedTheme: { theme: Theme },
  ClickedSidebarToggle: {},
  PressedSidebarShortcut: { repeat: Schema.Boolean },
});
export type AppMessage = typeof AppMessage.Type;

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** Saves the open board, then says whether the move to `location` may land. */
export class CheckLeaveBoard extends Command.Service<CheckLeaveBoard>()("studio/CheckLeaveBoard", {
  args: { attempt: Schema.Number, location: StudioLocation },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const session = yield* BoardSession;
    const browser = yield* StudioBrowser;
    return Effect.fnUntraced(function* ({ attempt, location }) {
      const canLeave = yield* session.canLeaveBoard;
      const now = yield* browser.location;
      return AppMessage.CompletedCheckLeaveBoard({ attempt, location, canLeave, current: now.href === location.href });
    });
  }));
}

/** Moves to `url` the way a link does. A plain nav click on the page already shown does nothing. */
export class NavigateTo extends Command.Service<NavigateTo>()("studio/NavigateTo", {
  args: { url: Schema.String, skipIfShown: Schema.Boolean },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const browser = yield* StudioBrowser;
    return Effect.fnUntraced(function* ({ url, skipIfShown }) {
      const now = yield* browser.location;
      if (!(skipIfShown && now.pathname === url && !now.search)) yield* browser.navigate(url);
      return Component.noop;
    });
  }));
}

/**
 * The browser already moved for a refused Back or Forward: restore the
 * board's URL and keep the attempted destination right behind it.
 */
export class RestoreUrl extends Command.Service<RestoreUrl>()("studio/RestoreUrl", {
  args: { url: Schema.String },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const browser = yield* StudioBrowser;
    return ({ url }) => Effect.as(browser.pushState(url), Component.noop);
  }));
}

/** Drops the board before and loads the route's board. `resetProject` drops pending project edits first. */
export class LoadBoard extends Command.Service<LoadBoard>()("studio/LoadBoard", {
  args: { route: Route, resetProject: Schema.Boolean },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const session = yield* BoardSession;
    return Effect.fnUntraced(function* ({ route, resetProject }) {
      if (resetProject) yield* session.resetProjectBoard;
      yield* session.enterRoute(route);
      const result = yield* session.load(route);
      switch (result._tag) {
        case "Loaded":
          return AppMessage.SucceededLoadBoard({ route, document: result.document });
        case "NotFound":
          return AppMessage.FailedLoadBoard({ route, reason: "not-found", detail: null });
        case "Failed":
          return AppMessage.FailedLoadBoard({ route, reason: "error", detail: result.detail });
      }
    });
  }));
}

/** A route with no board: the session drops the board before. */
export class LeaveBoard extends Command.Service<LeaveBoard>()("studio/LeaveBoard", {
  args: { route: Route },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const session = yield* BoardSession;
    return ({ route }) => Effect.as(session.enterRoute(route), Component.noop);
  }));
}

export class QueueAutosave extends Command.Service<QueueAutosave>()("studio/QueueAutosave", {
  args: { document: CanvasDocument },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const session = yield* BoardSession;
    return (args) => Effect.as(session.queueAutosave(args.document), Component.noop);
  }));
}

/** The editor's Back button: save first; leave once saved, or when a notice already stands. */
export class FlushBeforeBack extends Command.Service<FlushBeforeBack>()("studio/FlushBeforeBack", {
  args: { attempt: Schema.Number, noticeVisible: Schema.Boolean },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const session = yield* BoardSession;
    return Effect.fnUntraced(function* ({ attempt, noticeVisible }) {
      const saved = yield* session.flush();
      return AppMessage.CompletedFlushBeforeBack({ attempt, leave: saved || noticeVisible });
    });
  }));
}

/** "Reload" on the disk conflict: the open local board from disk, pending edits dropped. */
class ReloadLocalCanvas extends Command.Service<ReloadLocalCanvas>()("studio/ReloadLocalCanvas", {
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const session = yield* BoardSession;
    return () =>
      Effect.map(session.reloadLocalCanvas(), (doc) => AppMessage.CompletedReloadLocalCanvas({ document: doc ?? null }));
  }));
}

/** An external writer changed a canvas file (the dev server's file watcher). */
class HandleCanvasFileChange extends Command.Service<HandleCanvasFileChange>()("studio/HandleCanvasFileChange", {
  args: { id: Schema.String, hash: Schema.String },
  success: AppMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const session = yield* BoardSession;
    return ({ id, hash }) =>
      Effect.map(session.canvasFileChanged({ id, hash }), (doc) =>
        AppMessage.CompletedHandleCanvasFileChange({ document: doc ?? null }));
  }));
}

/** "Keep mine": overwrite the on-disk change with the local board. */
class KeepLocalCanvas extends Command.Service<KeepLocalCanvas>()("studio/KeepLocalCanvas", {
  args: { document: Schema.NullOr(CanvasDocument) },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const session = yield* BoardSession;
    return (args) => Effect.as(session.keepLocalCanvas(args.document), Component.noop);
  }));
}

export class LoadBoards extends Command.Service<LoadBoards>()("studio/LoadBoards", {
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(Effect.succeed(() =>
    listCanvases.pipe(
      Effect.match({
        onSuccess: (canvases) => AppMessage.SucceededLoadBoards({ canvases }),
        onFailure: () => AppMessage.FailedLoadBoards(),
      }),
    )
  ));
}

/** Writes the next free `board-N`, from `id` up, as an empty board. */
export class CreateBoard extends Command.Service<CreateBoard>()("studio/CreateBoard", {
  args: { id: Schema.String },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ id }: { readonly id: string }) =>
    createBoard(id).pipe(
      Effect.match({
        onSuccess: (created) => AppMessage.SucceededCreateBoard({ id: created }),
        onFailure: () => AppMessage.FailedCreateBoard(),
      }),
    )
  ));
}

/** Deletes a board once the native confirm says yes. */
class DeleteBoard extends Command.Service<DeleteBoard>()("studio/DeleteBoard", {
  args: { id: Schema.String, title: Schema.String },
  success: AppMessage,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const browser = yield* StudioBrowser;
    return Effect.fnUntraced(function* ({ id, title }) {
      if (!(yield* browser.confirm(`Delete "${title}"?`))) return AppMessage.CompletedDeleteBoard({ deleted: false });
      return yield* deleteBoard(id).pipe(
        Effect.match({
          onSuccess: () => AppMessage.CompletedDeleteBoard({ deleted: true }),
          onFailure: () => AppMessage.FailedDeleteBoard(),
        }),
      );
    });
  }));
}

/** Stores one preference; null removes it. Only an explicit choice is stored. */
export class StorePreference extends Command.Service<StorePreference>()("studio/StorePreference", {
  args: { key: Schema.String, value: Schema.NullOr(Schema.String) },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const browser = yield* StudioBrowser;
    return ({ key, value }) => Effect.as(browser.writeStorage(key, value), Component.noop);
  }));
}

/** The workspace style edits, applied at once and saved after the debounce. */
class SelectStyleTheme extends Command.Service<SelectStyleTheme>()("studio/SelectStyleTheme", {
  args: { theme: ThemeId },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const sync = yield* CanvasStyleSync;
    return ({ theme }) => Effect.as(sync.setTheme(theme), Component.noop);
  }));
}

class ChangeStyleToken extends Command.Service<ChangeStyleToken>()("studio/ChangeStyleToken", {
  args: { key: StyleKey, value: TokenValue, paletteColor: Schema.optional(PaletteColor) },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const sync = yield* CanvasStyleSync;
    return ({ key, value, paletteColor }) => Effect.as(sync.setToken(key, value, paletteColor), Component.noop);
  }));
}

class ResetStyleToken extends Command.Service<ResetStyleToken>()("studio/ResetStyleToken", {
  args: { key: StyleKey, paletteColor: Schema.optional(PaletteColor) },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const sync = yield* CanvasStyleSync;
    return ({ key, paletteColor }) => Effect.as(sync.resetToken(key, paletteColor), Component.noop);
  }));
}

class ResetStyleTheme extends Command.Service<ResetStyleTheme>()("studio/ResetStyleTheme", {
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const sync = yield* CanvasStyleSync;
    return () => Effect.as(sync.resetTheme, Component.noop);
  }));
}

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
});

/** The `$` an update handler gets. */
type Step = Component.Update<AppModel, AppMessage, never, AppProps>;

type BoardRoute = Extract<Route, { readonly name: "canvas" | "view" | "embed" | "project" }>;

const isBoardRoute = (route: Route): route is BoardRoute => isDocumentRoute(route) || route.name === "project";

const sameRoute = (a: Route, b: Route): boolean => JSON.stringify(a) === JSON.stringify(b);

const emptyBoard = (status: AppModel["board"]["status"]): AppModel["board"] => ({
  status,
  errorDetail: null,
  loaded: null,
  revision: 0,
  active: null,
});

/** The Commands a route starts: its board loads, or the board list loads. */
const openRoute = ($: Step, route: Route, committedUrl: string) => {
  if (isBoardRoute(route)) {
    return $.evolve({ route, committedUrl, board: emptyBoard("loading") })
      .run(LoadBoard.make({ route, resetProject: false }));
  }
  const step = $.evolve({ route, committedUrl, board: emptyBoard("ready") }).run(LeaveBoard.make({ route }));
  return route.name === "list" ? step.evolve({ listState: "loading" }).run(LoadBoards.make()) : step;
};

const navigate = (url: string) => NavigateTo.make({ url, skipIfShown: false });

const storePanels = (panels: { showStyle: boolean; showInspector: boolean }) => [
  StorePreference.make({ key: STYLE_RAIL_OPEN_STORAGE_KEY, value: storedPanelOpen(panels.showStyle) }),
  StorePreference.make({ key: INSPECTOR_OPEN_STORAGE_KEY, value: storedPanelOpen(panels.showInspector) }),
];

const togglePanels = ($: Step, toggle: typeof toggleStyle) => {
  const panels = toggle($.model);
  const [style, inspector] = storePanels(panels);
  return $.evolve(panels).run(style!).run(inspector!);
};

const toggleSidebar = ($: Step) => {
  const collapsed = !$.model.sidebarCollapsed;
  return $.evolve({ sidebarCollapsed: collapsed })
    .run(StorePreference.make({ key: SIDEBAR_STORAGE_KEY, value: collapsed ? "collapsed" : "expanded" }));
};

/** An in-place reload: the editor keeps its camera and loads the document again. */
const reloaded = ($: Step, doc: AppModel["board"]["loaded"]) =>
  doc === null
    ? $.model
    : $.evolve({
      board: (board) => ({ ...board, loaded: clone(doc), active: doc, revision: board.revision + 1 }),
    });

export const AppNoDeps = AppDef.make({
  init: ($) => {
    const route = parseRoute($.props.initialLocation.pathname, $.props.initialLocation.search);
    const model: AppModel = {
      route,
      committedUrl: $.props.initialLocation.href,
      navigationAttempt: 0,
      board: emptyBoard(isBoardRoute(route) ? "loading" : "ready"),
      diskConflict: false,
      projectSaveIssue: null,
      showStyle: $.props.initialShowStyle,
      showInspector: $.props.initialShowInspector,
      styleSettings: $.props.initialStyleSettings,
      serverSettings: null,
      canvases: [],
      listState: route.name === "list" ? "loading" : "idle",
      creatingBoard: false,
      failedThumbnails: [],
      evalsRefreshSignal: 0,
      theme: $.props.initialTheme,
      sidebarCollapsed: $.props.initialSidebarCollapsed,
    };
    const step = $.set(model);
    if (isBoardRoute(route)) return step.run(LoadBoard.make({ route, resetProject: false }));
    return route.name === "list" ? step.run(LoadBoards.make()) : step;
  },
  update: {
    ChangedLocation: ($, { location }) => {
      // Every move counts, the one back to the URL on screen included: it
      // supersedes a slower move still waiting for its save.
      const attempt = $.model.navigationAttempt + 1;
      const step = $.evolve({ navigationAttempt: attempt });
      return location.href === $.model.committedUrl
        ? step
        : step.run(CheckLeaveBoard.make({ attempt, location }));
    },
    CompletedCheckLeaveBoard: ($, { attempt, location, canLeave, current }) => {
      if (attempt !== $.model.navigationAttempt || !current) return $.model;
      if (!canLeave) return $.run(RestoreUrl.make({ url: $.model.committedUrl }));
      const route = parseRoute(location.pathname, location.search);
      return openRoute($, route, location.href);
    },
    ClickedNavLink: ($, { href }) => $.run(NavigateTo.make({ url: href, skipIfShown: true })),
    ClickedStatusBack: ($) => $.run(navigate("/")),
    SucceededLoadBoard: ($, { route, document: doc }) =>
      sameRoute(route, $.model.route)
        ? $.evolve({ board: { status: "ready", errorDetail: null, loaded: doc, revision: 0, active: doc } })
        : $.model,
    FailedLoadBoard: ($, { route, reason, detail }) =>
      sameRoute(route, $.model.route)
        ? $.evolve({ board: { ...emptyBoard(reason), errorDetail: detail } })
        : $.model,
    ChangedBoardIssues: ($, { diskConflict, projectSaveIssue }) => $.evolve({ diskConflict, projectSaveIssue }),
    ChangedCanvasFile: ($, { id, hash }) => $.run(HandleCanvasFileChange.make({ id, hash })),
    CompletedHandleCanvasFileChange: ($, { document: doc }) => reloaded($, doc),
    CompletedReloadLocalCanvas: ($, { document: doc }) => reloaded($, doc),
    ChangedEditorDocument: ($, { document: doc }) =>
      $.evolve({ board: (board) => ({ ...board, active: clone(doc) }) }).run(QueueAutosave.make({ document: doc })),
    RequestedEditorBack: ($) =>
      $.run(FlushBeforeBack.make({
        attempt: $.model.navigationAttempt,
        noticeVisible: $.model.projectSaveIssue !== null || $.model.diskConflict,
      })),
    CompletedFlushBeforeBack: ($, { attempt, leave }) =>
      leave && attempt === $.model.navigationAttempt ? $.run(navigate("/")) : $.model,
    RequestedEditorInspectorToggle: ($) => togglePanels($, toggleInspector),
    RequestedEditorStyleToggle: ($) => togglePanels($, toggleStyle),
    RequestedEditorStyleClose: ($) =>
      $.evolve({ showStyle: false })
        .run(StorePreference.make({ key: STYLE_RAIL_OPEN_STORAGE_KEY, value: storedPanelOpen(false) })),
    SelectedEditorTheme: ($, { theme }) => $.run(SelectStyleTheme.make({ theme })),
    ChangedEditorToken: ($, { key, value, paletteColor }) =>
      $.run(ChangeStyleToken.make(paletteColor === undefined ? { key, value } : { key, value, paletteColor })),
    RequestedEditorTokenReset: ($, { key, paletteColor }) =>
      $.run(ResetStyleToken.make(paletteColor === undefined ? { key } : { key, paletteColor })),
    RequestedEditorThemeReset: ($) => $.run(ResetStyleTheme.make()),
    RequestedEditorProjectReload: ($) =>
      $.evolve({ board: emptyBoard("loading") }).run(LoadBoard.make({ route: $.model.route, resetProject: true })),
    RequestedEditorLocalReload: ($) => $.run(ReloadLocalCanvas.make()),
    RequestedEditorKeepMine: ($) => $.run(KeepLocalCanvas.make({ document: $.model.board.active })),
    RequestedViewerBack: ($) => $.run(navigate("/")),
    RequestedViewerEdit: ($) => {
      const route = $.model.route;
      return route.name === "view" || route.name === "embed"
        ? $.run(navigate(`/canvas/${encodeURIComponent(route.id)}`))
        : $.model;
    },
    ChangedStyleSettings: ($, { settings, serverSettings }) => $.evolve({ styleSettings: settings, serverSettings }),
    // A second click while the first board is on its way would make a second board.
    ClickedNewBoard: ($) =>
      $.model.creatingBoard
        ? $.model
        : $.evolve({ creatingBoard: true }).run(CreateBoard.make({ id: nextBoardId($.model.canvases) })),
    SucceededCreateBoard: ($, { id }) => $.evolve({ creatingBoard: false }).run(navigate(`/canvas/${encodeURIComponent(id)}`)),
    FailedCreateBoard: ($) => $.evolve({ creatingBoard: false }),
    ClickedBoardCard: ($, { id }) => $.run(navigate(`/canvas/${encodeURIComponent(id)}`)),
    ClickedDeleteBoard: ($, { id, title }) => $.run(DeleteBoard.make({ id, title })),
    CompletedDeleteBoard: ($, { deleted }) =>
      deleted ? $.evolve({ listState: "loading" }).run(LoadBoards.make()) : $.model,
    FailedDeleteBoard: ($) => $.model,
    FailedBoardThumbnail: ($, { id }) =>
      $.model.failedThumbnails.includes(id) ? $.model : $.evolve({ failedThumbnails: (ids) => [...ids, id] }),
    SucceededLoadBoards: ($, { canvases }) => $.evolve({ canvases, listState: "idle" }),
    FailedLoadBoards: ($) => $.evolve({ listState: "error" }),
    RequestedOpenProjectBoards: ($, { src }) => $.run(navigate(`/?src=${encodeURIComponent(src)}`)),
    ClickedEvalsRefresh: ($) => $.evolve({ evalsRefreshSignal: (signal) => signal + 1 }),
    ClickedThemeToggle: ($) => {
      const theme = $.model.theme === "dark" ? "light" : "dark";
      return $.evolve({ theme }).run(StorePreference.make({ key: THEME_STORAGE_KEY, value: theme }));
    },
    ChangedTheme: ($, { theme }) => (theme === $.model.theme ? $.model : $.evolve({ theme })),
    ClickedSidebarToggle: toggleSidebar,
    PressedSidebarShortcut: ($, { repeat }) => (repeat ? $.model : toggleSidebar($)),
  },
  subscriptions: ({ model }) => [
    Subscription.make(
      "location",
      Stream.unwrap(Effect.map(StudioBrowser, (browser) => browser.popstates)).pipe(
        Stream.map((location) => AppMessage.ChangedLocation({ location })),
      ),
    ),
    Subscription.make(
      "board-issues",
      Stream.unwrap(Effect.map(BoardSession, (session) => session.issues)).pipe(
        Stream.map((issues) => AppMessage.ChangedBoardIssues(issues)),
      ),
    ),
    Subscription.make(
      "style-settings",
      Stream.unwrap(Effect.map(CanvasStyleSync, (sync) => sync.changes)).pipe(
        Stream.map((state) => AppMessage.ChangedStyleSettings(state)),
      ),
    ),
    // External writers (the canvas MCP server, editors, git) announce changes
    // through the dev server's file watcher; Studio's own PUTs are filtered
    // server-side, and the session's hash check drops anything this tab has.
    model.route.name === "canvas" &&
      Subscription.make(
        "canvas-file-changes",
        Stream.unwrap(Effect.map(StudioBrowser, (browser) => browser.hotEvents(CANVAS_FILE_CHANGED_EVENT))).pipe(
          Stream.map(fileChange),
          Stream.filter((change) => change !== undefined),
          Stream.map((change) => AppMessage.ChangedCanvasFile(change)),
        ),
      ),
    Subscription.make(
      "theme",
      Stream.unwrap(Effect.map(StudioBrowser, (browser) => browser.themeChanges)).pipe(
        Stream.map((theme) => AppMessage.ChangedTheme({ theme })),
      ),
    ),
    !isBoardRoute(model.route) &&
      HtmlSubscription.onDocument(
        "keydown",
        (key) =>
          !key.defaultPrevented && isToggleShortcut(key) ? AppMessage.PressedSidebarShortcut({ repeat: key.repeat }) : undefined,
        { preventDefault: true },
      ),
  ],
  head: ({ model }) => [
    // The document title is the shell page's h1 (layout.md rule 10); the
    // editor and /view keep the app's name.
    Head.title(shellPageTitle(model.route) ?? APP_NAME),
    // tokens.css, the design-system Tailwind theme and every shadcn knob in index.css follow data-theme on <html>.
    HtmlHead.htmlData("data-theme", model.theme),
  ],
  view: (h, model) => {
    const route = model.route;
    const style = styleOf(model.styleSettings);

    if (isBoardRoute(route)) {
      const onBack = route.name === "embed" ? undefined : AppMessage.ClickedStatusBack();
      const { board } = model;
      if (board.status === "loading") return StatusPage(h, { message: "Loading board...", onBack });
      if (board.status === "not-found") {
        const label = route.name === "project" ? route.src : route.id;
        return StatusPage(h, { message: `Board "${label}" was not found.`, onBack });
      }
      if (board.status === "error" || board.loaded === null || board.active === null) {
        return StatusPage(h, { message: board.errorDetail ?? "Could not load this board.", onBack });
      }
      if (route.name === "view" || route.name === "embed") {
        return ViewerPage(h, {
          key: `${route.name}:${route.id}`,
          props: { route, document: board.active, canvasStyle: style },
          onEmit: {
            RequestedBack: () => AppMessage.RequestedViewerBack(),
            RequestedEdit: () => AppMessage.RequestedViewerEdit(),
          },
          fallback: PageFallback(h),
        });
      }
      const devPages = devPagesEnabled();
      return EditorPage(h, {
        props: {
          isLocalBoard: route.name === "canvas",
          document: board.loaded,
          documentRevision: String(board.revision),
          activeDocument: devPages ? board.active : null,
          settings: model.styleSettings,
          style,
          overrides: model.styleSettings.themes[model.styleSettings.theme] ?? {},
          showStyle: model.showStyle,
          showInspector: model.showInspector,
          diskConflict: model.diskConflict,
          projectSaveIssue: model.projectSaveIssue,
          devPages,
        },
        onEmit: {
          DocumentChanged: (event) => AppMessage.ChangedEditorDocument({ document: event.document }),
          RequestedBack: () => AppMessage.RequestedEditorBack(),
          RequestedInspectorToggle: () => AppMessage.RequestedEditorInspectorToggle(),
          RequestedStyleToggle: () => AppMessage.RequestedEditorStyleToggle(),
          RequestedStyleClose: () => AppMessage.RequestedEditorStyleClose(),
          SelectedTheme: ({ theme }) => AppMessage.SelectedEditorTheme({ theme }),
          Changed: ({ key, value, paletteColor }) =>
            AppMessage.ChangedEditorToken(paletteColor === undefined ? { key, value } : { key, value, paletteColor }),
          RequestedResetKey: ({ key, paletteColor }) =>
            AppMessage.RequestedEditorTokenReset(paletteColor === undefined ? { key } : { key, paletteColor }),
          RequestedResetTheme: () => AppMessage.RequestedEditorThemeReset(),
          RequestedProjectReload: () => AppMessage.RequestedEditorProjectReload(),
          RequestedLocalReload: () => AppMessage.RequestedEditorLocalReload(),
          RequestedKeepMine: () => AppMessage.RequestedEditorKeepMine(),
        },
        fallback: PageFallback(h),
      });
    }

    // Boards, Object Gallery and Evals render inside one design-system app
    // shell: one element tree across these pages, so the sidebar and the
    // theme toggle keep their state and focus. The editor and /view (above)
    // stay full-bleed with their own floating chrome (guide/layout.md: a
    // full-screen canvas does not use the shell).
    const showDevPages = devPagesEnabled();
    const shell = {
      title: shellPageTitle(route) ?? APP_NAME,
      showDevPages,
      theme: model.theme,
      collapsed: model.sidebarCollapsed,
      shortcut: h.props.shortcut,
      onToggleTheme: AppMessage.ClickedThemeToggle(),
      onToggleSidebar: AppMessage.ClickedSidebarToggle(),
      onNavigate: (href: string) => AppMessage.ClickedNavLink({ href }),
    };

    if (route.name === "gallery") {
      return RouterShell(h, {
        ...shell,
        path: SHELL_PATHS.gallery,
        lane: undefined,
        actions: [],
        children: [GalleryPage(h, { props: { canvasStyle: style }, fallback: PageFallback(h) })],
      });
    }

    if (route.name === "evals") {
      return RouterShell(h, {
        ...shell,
        path: SHELL_PATHS.evals,
        lane: showDevPages ? "full" : undefined,
        actions: showDevPages
          ? [
            Button(h, { size: "sm", variant: "outline" })
              .key("refresh")
              .attr("type", "button")
              .on("click", AppMessage.ClickedEvalsRefresh())
              .children(RotateCcwIcon(h, { class: "h-4 w-4" }), "Refresh"),
          ]
          : [],
        children: [
          showDevPages
            ? EvalsPage(h, {
              props: { refreshSignal: model.evalsRefreshSignal, boardBackground: style.boardBackground },
              fallback: PageFallback(h),
            })
            : h.p.class("text-ui-lg text-muted-foreground").children("Evals are only available with dev pages enabled."),
        ],
      });
    }

    // Board-list thumbnails are server renders: their URL carries the style
    // the server holds, so a theme switch or token edit fetches fresh ones
    // once its save lands, instead of reusing the document's cached image.
    const thumbnailStyle = model.serverSettings === null ? style : styleOf(model.serverSettings);
    return RouterShell(h, {
      ...shell,
      path: SHELL_PATHS.boards,
      lane: undefined,
      actions: [
        Button(h, { size: "sm" })
          .key("new-board")
          .attr("type", "button")
          .on("click", AppMessage.ClickedNewBoard())
          .children(PlusIcon(h, { class: "h-4 w-4" }), "New board"),
      ],
      children: [
        BoardsPage(h, {
          canvases: model.canvases,
          listState: model.listState,
          boardBackground: style.boardBackground,
          previewStyleKey: styleCacheKey(thumbnailStyle),
          failedThumbnails: model.failedThumbnails,
          onOpen: (canvas) => AppMessage.ClickedBoardCard({ id: canvas.id }),
          onDelete: (canvas) => AppMessage.ClickedDeleteBoard({ id: canvas.id, title: canvas.title }),
          onThumbnailError: (canvas) => AppMessage.FailedBoardThumbnail({ id: canvas.id }),
          projectBoards: [
            ProjectBoardsSection(h, {
              onEmit: { RequestedOpen: ({ src }) => AppMessage.RequestedOpenProjectBoards({ src }) },
            }),
          ],
        }),
      ],
    });
  },
});

/**
 * What shows in a lazy page's place while its chunk loads (nothing), or if
 * the load failed.
 */
const PageFallback = <M>(h: Html.H<M>) => (result: { readonly _tag: string }) =>
  result._tag === "Failure"
    ? h.p.class("text-ui-lg text-muted-foreground").children("Could not load this page. Reload to try again.")
    : h.div;

/** A canvas-file HMR payload, read defensively: it crosses from the dev server. */
function fileChange(payload: unknown): { id: string; hash: string } | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const { id, hash } = payload as { id?: unknown; hash?: unknown };
  return typeof id === "string" && typeof hash === "string" ? { id, hash } : undefined;
}

export const App = AppNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      CheckLeaveBoard.layer,
      NavigateTo.layer,
      RestoreUrl.layer,
      LoadBoard.layer,
      LeaveBoard.layer,
      QueueAutosave.layer,
      FlushBeforeBack.layer,
      ReloadLocalCanvas.layer,
      HandleCanvasFileChange.layer,
      KeepLocalCanvas.layer,
      LoadBoards.layer,
      CreateBoard.layer,
      DeleteBoard.layer,
      StorePreference.layer,
      SelectStyleTheme.layer,
      ChangeStyleToken.layer,
      ResetStyleToken.layer,
      ResetStyleTheme.layer,
    ).pipe(Layer.provideMerge(Layer.mergeAll(BoardSession.layer, CanvasStyleSync.layer, StudioBrowser.layer))),
  ),
);
