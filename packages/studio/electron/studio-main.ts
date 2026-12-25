import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { Cause, Config, Console, Context, Data, Deferred, Effect, FiberSet, Option, Schema } from "effect";
import { createCanvasFileApiHandler } from "../server/canvas-file-api";
import { createEvalsApiHandler } from "../server/evals-api";
import { mkdirp, stat } from "../server/node-fs";
import { writeReply, type HttpReply } from "../server/send-json";

/**
 * The Electron main process as an Effect program. It is written against the
 * ElectronShell service, not the electron module, so it runs headless under
 * test with a fake shell. main.ts provides the real one and runs it.
 */

const HOST = "127.0.0.1";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".otf": "font/otf",
  ".png": "image/png",
  ".svg": "image/svg+xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".ttf": "font/ttf",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/** An Electron call that failed. */
export class ElectronError extends Data.TaggedError("ElectronError")<{
  readonly operation: string;
  readonly cause: unknown;
}> {}

/** The HTTP server could not listen. */
class ServerListenError extends Data.TaggedError("ServerListenError")<{ readonly cause: unknown }> {}

type MenuRole =
  | "about"
  | "services"
  | "hide"
  | "hideOthers"
  | "unhide"
  | "quit"
  | "undo"
  | "redo"
  | "cut"
  | "copy"
  | "paste"
  | "selectAll"
  | "reload"
  | "toggleDevTools"
  | "resetZoom"
  | "zoomIn"
  | "zoomOut"
  | "togglefullscreen"
  | "minimize"
  | "zoom"
  | "front"
  | "close";

type MenuItem = { readonly role: MenuRole } | { readonly type: "separator" };
export type MenuSection = { readonly label: string; readonly submenu: ReadonlyArray<MenuItem> };

export type WindowOptions = {
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
  readonly webPreferences: { readonly contextIsolation: boolean; readonly nodeIntegration: boolean };
};

/** What the window-open handler answers: Studio never opens a second Electron window. */
export type WindowOpenAnswer = { readonly action: "deny" };

/** One BrowserWindow, as much of it as the program uses. */
export interface StudioWindow {
  /** `details` is what the renderer asked to open; the program decodes it. */
  readonly setWindowOpenHandler: (handler: (details: unknown) => WindowOpenAnswer) => void;
  readonly loadURL: (url: string) => Effect.Effect<void, ElectronError>;
}

/** The Electron surface the main process uses: app, BrowserWindow, shell and Menu. */
export class ElectronShell extends Context.Service<
  ElectronShell,
  {
    readonly appName: string;
    readonly isPackaged: boolean;
    readonly whenReady: Effect.Effect<void, ElectronError>;
    readonly userDataPath: Effect.Effect<string>;
    readonly quit: Effect.Effect<void>;
    readonly onBeforeQuit: (listener: () => void) => Effect.Effect<void>;
    readonly onWindowAllClosed: (listener: () => void) => Effect.Effect<void>;
    readonly setApplicationMenu: (template: ReadonlyArray<MenuSection>) => Effect.Effect<void>;
    readonly createWindow: (options: WindowOptions) => Effect.Effect<StudioWindow>;
    readonly openExternal: (url: string) => Effect.Effect<void, ElectronError>;
  }
>()("studio/ElectronShell") {}

/** An http(s) URL: the only kind a window-open request may hand to the system browser. */
const ExternalUrl = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (url: string) => URL.canParse(url) && ["http:", "https:"].includes(new URL(url).protocol),
      { expected: "an http or https URL" },
    ),
  ),
);

/** The renderer's window-open request, decoded at the renderer→main boundary. */
const WindowOpenRequest = Schema.Struct({ url: ExternalUrl });
const decodeWindowOpenRequest = Schema.decodeUnknownOption(WindowOpenRequest);

/** The env the main process reads. */
const StudioEnv = Config.all({
  canvasDir: Config.option(Config.String("CANVAS_DIR")),
  devPagesFlag: Config.option(Config.String("VITE_STUDIO_DEV_PAGES")),
});

function plainText(status: number, message: string): HttpReply {
  return { status, headers: [["content-type", "text/plain; charset=utf-8"]], body: `${message}\n` };
}

/** A board's page (src/_lib/route.ts). Its id can hold a dot, which is no file extension. */
const BOARD_PAGE = /^\/(?:canvas|view|embed)\/[^/]+\/?$/;

/** GET/HEAD of the built renderer in `distDir`; every extensionless path and board page is the SPA's index.html. */
const serveStaticFile = Effect.fn("serveStaticFile")(function* (req: IncomingMessage, distDir: string) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return plainText(405, "Method not allowed.");
  }

  const pathname = yield* Effect.try({
    try: () => decodeURIComponent(new URL(req.url ?? "/", `http://${HOST}`).pathname),
    catch: () => "bad-request" as const,
  }).pipe(Effect.option);
  if (Option.isNone(pathname)) return plainText(400, "Bad request.");

  const isAppPage = extname(pathname.value) === "" || BOARD_PAGE.test(pathname.value);
  const relativePath = isAppPage ? "index.html" : pathname.value.replace(/^\/+/, "");
  const filePath = resolve(distDir, relativePath);
  const confinedRoot = distDir.endsWith(sep) ? distDir : `${distDir}${sep}`;

  if (!filePath.startsWith(confinedRoot)) {
    return plainText(404, "Not found.");
  }

  const fileStat = yield* stat(filePath).pipe(Effect.option);
  if (Option.isNone(fileStat) || !fileStat.value.isFile()) {
    return plainText(404, "Not found.");
  }

  const headers = [
    ["content-type", CONTENT_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream"],
    ["content-length", fileStat.value.size],
  ] as const;
  if (req.method === "HEAD") {
    return { status: 200, headers } satisfies HttpReply;
  }
  return {
    status: 200,
    headers,
    file: filePath,
    onError: plainText(500, "Internal server error."),
  } satisfies HttpReply;
});

/**
 * The Studio HTTP server on 127.0.0.1 and a free port: the two API handlers,
 * then the built renderer. It lives as long as the caller's scope; closing
 * the scope closes the server. Succeeds with its origin.
 */
const studioServer = Effect.fn("studioServer")(function* (options: {
  canvasesDir: string;
  distDir: string;
  evalRunsDir: string | null;
}) {
  const run = yield* FiberSet.makeRuntime<never>();
  const canvasFileApiHandler = createCanvasFileApiHandler({ canvasesDir: options.canvasesDir });
  const evalsApiHandler = options.evalRunsDir === null ? null : createEvalsApiHandler({ runsDir: options.evalRunsDir });

  const serveStatic = (req: IncomingMessage, res: ServerResponse) =>
    run(
      serveStaticFile(req, options.distDir).pipe(
        Effect.flatMap((reply) => Effect.sync(() => writeReply(res, reply))),
        Effect.catchCause(() =>
          Effect.sync(() => {
            if (!res.headersSent) writeReply(res, plainText(500, "Internal server error."));
            else res.destroy();
          }),
        ),
      ),
    );

  const server = yield* Effect.acquireRelease(
    Effect.callback<Server, ServerListenError>((resume) => {
      const created = createServer((req, res) => {
        canvasFileApiHandler(req, res, () => {
          if (evalsApiHandler) evalsApiHandler(req, res, () => serveStatic(req, res));
          else serveStatic(req, res);
        });
      });
      created.once("error", (cause) => resume(Effect.fail(new ServerListenError({ cause }))));
      created.listen(0, HOST, () => resume(Effect.succeed(created)));
    }),
    (created) => Effect.sync(() => created.close()),
  );

  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return `http://${HOST}:${port}`;
});

const APPLICATION_MENU = (appName: string): ReadonlyArray<MenuSection> => [
  {
    label: appName,
    submenu: [
      { role: "about" },
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  },
  {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
    ],
  },
  {
    label: "View",
    submenu: [
      { role: "reload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  },
  {
    label: "Window",
    submenu: [
      { role: "minimize" },
      { role: "zoom" },
      { type: "separator" },
      { role: "front" },
      { type: "separator" },
      { role: "close" },
    ],
  },
];

/** The one Studio window at the server's URL. Window-open requests go to the system browser or nowhere. */
const openStudioWindow = Effect.fn("openStudioWindow")(function* (studioUrl: string) {
  const electron = yield* ElectronShell;
  const run = yield* FiberSet.makeRuntime<never>();
  const mainWindow = yield* electron.createWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Malformed and non-http(s) URLs are denied along with every popup.
  mainWindow.setWindowOpenHandler((details) => {
    const request = decodeWindowOpenRequest(details);
    if (Option.isSome(request)) {
      run(
        electron
          .openExternal(request.value.url)
          .pipe(Effect.catch((error) => Console.error("Failed to open external URL:", error.cause))),
      );
    }
    return { action: "deny" };
  });

  run(mainWindow.loadURL(studioUrl).pipe(Effect.ignore));
});

/**
 * Starts Studio: once Electron is ready, makes the canvases directory, starts
 * the HTTP server, installs the menu and opens the window, then runs until
 * Electron quits. The server closes when the program's scope closes on quit.
 * `bundleDir` is the directory of the built main bundle (dist-electron).
 */
export const studioMain = (bundleDir: string) =>
  Effect.gen(function* () {
    const electron = yield* ElectronShell;
    const env = yield* StudioEnv;
    const quitting = yield* Deferred.make<void>();
    const run = yield* FiberSet.makeRuntime<never>();

    yield* electron.onWindowAllClosed(() => run(electron.quit));
    yield* electron.onBeforeQuit(() => Deferred.doneUnsafe(quitting, Effect.void));

    yield* electron.whenReady;

    const canvasesDir = Option.isSome(env.canvasDir)
      ? resolve(env.canvasDir.value)
      : !electron.isPackaged
        ? resolve(bundleDir, "../../..", "canvases")
        : resolve(yield* electron.userDataPath, "canvases");
    yield* mkdirp(canvasesDir);

    // Server-side twin of the renderer's devPagesEnabled(): unpackaged builds get
    // dev pages by default, packaged builds opt in with VITE_STUDIO_DEV_PAGES=1
    // (the same variable that bakes the dev pages into the renderer bundle).
    const devPages = Option.contains(env.devPagesFlag, "1") || !electron.isPackaged;
    const studioUrl = yield* studioServer({
      canvasesDir,
      distDir: resolve(bundleDir, "../dist"),
      // Eval-suite run artifacts, resolved off the repo root like canvases/.
      evalRunsDir: devPages ? resolve(bundleDir, "../..", "eval-suite", "runs") : null,
    });
    yield* Console.log(`studio ready at ${studioUrl}`);
    yield* electron.setApplicationMenu(APPLICATION_MENU(electron.appName));
    yield* openStudioWindow(studioUrl);

    yield* Deferred.await(quitting);
  }).pipe(
    Effect.scoped,
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : Effect.gen(function* () {
            yield* Console.error("Failed to start studio:", Cause.squash(cause));
            const electron = yield* ElectronShell;
            yield* electron.quit;
          }),
    ),
  );
