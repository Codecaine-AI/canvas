/// <reference types="bun" />

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigProvider, Effect, Fiber, Layer } from "effect";

import { ElectronShell, studioMain, type MenuSection, type WindowOpenAnswer, type WindowOptions } from "../studio-main";

type FakeWindow = {
  options: WindowOptions;
  openHandler: ((details: unknown) => WindowOpenAnswer) | undefined;
};

/** A headless ElectronShell that records what the program asks of Electron. */
function fakeElectron() {
  const beforeQuit: (() => void)[] = [];
  const windowAllClosed: (() => void)[] = [];
  const windows: FakeWindow[] = [];
  const openedExternally: string[] = [];
  const menus: ReadonlyArray<MenuSection>[] = [];
  let quits = 0;
  let resolveLoaded: (url: string) => void = () => {};
  const loaded = new Promise<string>((resolve) => {
    resolveLoaded = resolve;
  });

  const layer = Layer.succeed(ElectronShell, {
    appName: "Canvas",
    isPackaged: false,
    whenReady: Effect.void,
    userDataPath: Effect.succeed("/nonexistent-user-data"),
    quit: Effect.sync(() => {
      quits += 1;
    }),
    onBeforeQuit: (listener) => Effect.sync(() => void beforeQuit.push(listener)),
    onWindowAllClosed: (listener) => Effect.sync(() => void windowAllClosed.push(listener)),
    setApplicationMenu: (template) => Effect.sync(() => void menus.push(template)),
    createWindow: (options) =>
      Effect.sync(() => {
        const window: FakeWindow = { options, openHandler: undefined };
        windows.push(window);
        return {
          setWindowOpenHandler: (handler) => {
            window.openHandler = handler;
          },
          loadURL: (url) => Effect.sync(() => resolveLoaded(url)),
        };
      }),
    openExternal: (url) => Effect.sync(() => void openedExternally.push(url)),
  });

  return {
    layer,
    loaded,
    windows,
    openedExternally,
    menus,
    quits: () => quits,
    quit: () => beforeQuit.forEach((listener) => listener()),
    closeAllWindows: () => windowAllClosed.forEach((listener) => listener()),
  };
}

type Reply = { status: number; contentType: string | undefined; text: string };

// node:http rather than fetch: the happy-dom preload swaps in a browser fetch.
function get(url: string) {
  return new Promise<Reply>((resolve, reject) => {
    const req = request(url, { method: "GET" }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          contentType: res.headers["content-type"],
          text: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

let root: string;
let bundleDir: string;
let canvasesDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "studio-main-"));
  bundleDir = join(root, "studio", "dist-electron");
  mkdirSync(bundleDir, { recursive: true });
  mkdirSync(join(root, "studio", "dist"));
  writeFileSync(join(root, "studio", "dist", "index.html"), "<!doctype html><title>Canvas</title>\n");
  canvasesDir = join(root, "scratch", "canvases");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function start(electron: ReturnType<typeof fakeElectron>) {
  return Effect.runFork(
    studioMain(bundleDir).pipe(
      Effect.provide(
        Layer.merge(electron.layer, ConfigProvider.layer(ConfigProvider.fromUnknown({ CANVAS_DIR: canvasesDir }))),
      ),
    ),
  );
}

describe("studio main process", () => {
  it("creates the canvases dir, serves the app and the API, and opens one window at the server URL", async () => {
    const electron = fakeElectron();
    const fiber = start(electron);
    const studioUrl = await electron.loaded;

    expect(studioUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(existsSync(canvasesDir)).toBe(true);
    expect(electron.windows).toHaveLength(1);
    expect(electron.windows[0]?.options.webPreferences).toEqual({ contextIsolation: true, nodeIntegration: false });
    expect(electron.menus[0]?.map((section) => section.label)).toEqual(["Canvas", "Edit", "View", "Window"]);

    const page = await get(`${studioUrl}/boards/some-board`);
    expect(page).toEqual({
      status: 200,
      contentType: "text/html; charset=utf-8",
      text: "<!doctype html><title>Canvas</title>\n",
    });
    expect(await get(`${studioUrl}/missing.js`)).toMatchObject({ status: 404, text: "Not found.\n" });

    // A board id can hold a dot, so its page is not a file name.
    for (const path of ["/canvas/my.board", "/view/my.board", "/embed/my.board/"]) {
      expect(await get(`${studioUrl}${path}`)).toEqual(page);
    }
    writeFileSync(join(root, "studio", "secret.txt"), "secret");
    for (const path of ["/canvas/..%2f..%2fsecret.txt", "/canvas/my.board/..%2f..%2f..%2fsecret.txt", "/other/my.board"]) {
      expect(await get(`${studioUrl}${path}`)).toMatchObject({ status: 404, text: "Not found.\n" });
    }

    const list = await get(`${studioUrl}/api/canvases`);
    expect(list.status).toBe(200);
    expect(JSON.parse(list.text)).toEqual({ canvases: [] });

    electron.quit();
    await Effect.runPromise(Fiber.join(fiber));
  });

  it("sends http(s) window-open requests to the system browser and denies every other one", async () => {
    const electron = fakeElectron();
    const fiber = start(electron);
    await electron.loaded;
    const openHandler = electron.windows[0]?.openHandler;
    expect(openHandler).toBeDefined();

    expect(openHandler?.({ url: "https://example.com/docs" })).toEqual({ action: "deny" });
    expect(openHandler?.({ url: "http://localhost:3000/" })).toEqual({ action: "deny" });
    expect(openHandler?.({ url: "file:///etc/passwd" })).toEqual({ action: "deny" });
    expect(openHandler?.({ url: "javascript:alert(1)" })).toEqual({ action: "deny" });
    expect(openHandler?.({ url: "not a url" })).toEqual({ action: "deny" });
    expect(openHandler?.({})).toEqual({ action: "deny" });

    electron.quit();
    await Effect.runPromise(Fiber.join(fiber));
    expect(electron.openedExternally).toEqual(["https://example.com/docs", "http://localhost:3000/"]);
  });

  it("quits when the last window closes, and closes the server on quit", async () => {
    const electron = fakeElectron();
    const fiber = start(electron);
    const studioUrl = await electron.loaded;

    electron.closeAllWindows();
    electron.quit();
    await Effect.runPromise(Fiber.join(fiber));

    expect(electron.quits()).toBe(1);
    await expect(get(`${studioUrl}/`)).rejects.toThrow();
  });
});
