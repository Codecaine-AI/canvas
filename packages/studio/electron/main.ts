import { app, BrowserWindow, Menu, shell, type MenuItemConstructorOptions } from "electron";
import { Effect, Layer } from "effect";
import { ElectronError, ElectronShell, studioMain, type StudioWindow } from "./studio-main";

app.setName("Canvas");

/** The real Electron surface behind ElectronShell. */
const ElectronShellLive = Layer.succeed(ElectronShell, {
  appName: app.name,
  isPackaged: app.isPackaged,
  whenReady: Effect.tryPromise({
    try: () => app.whenReady(),
    catch: (cause) => new ElectronError({ operation: "whenReady", cause }),
  }),
  userDataPath: Effect.sync(() => app.getPath("userData")),
  quit: Effect.sync(() => app.quit()),
  onBeforeQuit: (listener) => Effect.sync(() => void app.on("before-quit", listener)),
  onWindowAllClosed: (listener) => Effect.sync(() => void app.on("window-all-closed", listener)),
  setApplicationMenu: (template) =>
    Effect.sync(() => {
      const items: MenuItemConstructorOptions[] = template.map((section) => ({
        label: section.label,
        submenu: section.submenu.map((item): MenuItemConstructorOptions => ({ ...item })),
      }));
      Menu.setApplicationMenu(Menu.buildFromTemplate(items));
    }),
  createWindow: (options) =>
    Effect.sync((): StudioWindow => {
      const window = new BrowserWindow({ ...options, webPreferences: { ...options.webPreferences } });
      return {
        setWindowOpenHandler: (handler) => window.webContents.setWindowOpenHandler((details) => handler(details)),
        loadURL: (url) =>
          Effect.tryPromise({
            try: () => window.loadURL(url),
            catch: (cause) => new ElectronError({ operation: "loadURL", cause }),
          }),
        onClosed: (listener) => void window.on("closed", listener),
      };
    }),
  openExternal: (url) =>
    Effect.tryPromise({
      try: () => shell.openExternal(url),
      catch: (cause) => new ElectronError({ operation: "openExternal", cause }),
    }),
});

// The one runner of the main process.
Effect.runFork(studioMain(__dirname).pipe(Effect.provide(ElectronShellLive)));
