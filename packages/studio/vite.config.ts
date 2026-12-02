import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Config, Effect, Option } from "effect";
import { defineConfig, searchForWorkspaceRoot, type Plugin } from "vite";
import { createCanvasAnnotationEvents } from "./server/canvas-annotation-events";
import { createCanvasFileApiHandler } from "./server/canvas-file-api";
import {
  CANVAS_FILE_CHANGED_EVENT,
  CANVAS_STYLE_CHANGED_EVENT,
  createCanvasChangeNotifier,
} from "./server/canvas-file-watch";
import { createEvalsApiHandler } from "./server/evals-api";

const STUDIO_DIR = dirname(fileURLToPath(import.meta.url));

// @codecaine-ai/design-system resolves (workspace:*) to its real folder, outside
// the Core workspace root Vite allows by default: allow it, or the dev server
// answers 403 for its font files (guide/consume.md, "Vite").
const DESIGN_SYSTEM_DIR = dirname(
  createRequire(import.meta.url).resolve("@codecaine-ai/design-system/package.json"),
);

// CANVAS_DIR points the dev server at another canvases directory (a scratch
// copy for experiments), the same override the Electron build honors. The
// config file is evaluated once, so this one runSync is its Config boundary.
const CANVAS_DIR_OVERRIDE = Effect.runSync(
  Config.option(Config.String("CANVAS_DIR")).pipe(Effect.orElseSucceed(() => Option.none<string>())),
);

function canvasFileApiPlugin(): Plugin {
  const canvasesDir = Option.match(CANVAS_DIR_OVERRIDE, {
    onSome: (dir) => resolve(dir),
    onNone: () => resolve(STUDIO_DIR, "../..", "canvases"),
  });
  const evalRunsDir = resolve(STUDIO_DIR, "..", "eval-suite", "runs");

  return {
    name: "studio-canvas-file-api",
    configureServer(server) {
      if (!existsSync(canvasesDir)) {
        server.config.logger.warn(
          `[studio] Canvas directory is missing: ${canvasesDir}`,
        );
      }

      // External writers (the canvas MCP server, editors, git) change canvas
      // files under an open Studio. The canvases dir sits outside the Vite
      // root, so add it to the watcher explicitly; nothing imports these
      // files, so a change never triggers Vite's own HMR/full reload.
      // One annotation event hub for Studio's saves and outside writes alike.
      const annotationEvents = createCanvasAnnotationEvents({ canvasesDir });
      const changeNotifier = createCanvasChangeNotifier({
        canvasesDir,
        onCanvasContents: (id, contents) => {
          void annotationEvents.publish(id, contents);
        },
        send: (payload) => {
          server.ws.send({ type: "custom", event: CANVAS_FILE_CHANGED_EVENT, data: payload });
        },
        // canvas-style.json (workspace style settings) edited by an agent or by hand.
        sendStyleChanged: (payload) => {
          server.ws.send({ type: "custom", event: CANVAS_STYLE_CHANGED_EVENT, data: payload });
        },
      });
      server.watcher.add(canvasesDir);
      const onCanvasFileEvent = (path: string) => {
        void changeNotifier.handleFileEvent(path);
      };
      server.watcher.on("add", onCanvasFileEvent);
      server.watcher.on("change", onCanvasFileEvent);
      // Only canvas-style.json acts on deletes; canvas unlinks are ignored.
      server.watcher.on("unlink", onCanvasFileEvent);

      server.middlewares.use(
        createCanvasFileApiHandler({
          canvasesDir,
          onCanvasWrite: changeNotifier.recordWrite,
          onCanvasStyleWrite: changeNotifier.recordStyleWrite,
          annotationEvents,
        }),
      );
      // The dev server always has dev pages (import.meta.env.DEV), so the
      // evals API mounts unconditionally here; the Electron server gates it.
      server.middlewares.use(createEvalsApiHandler({ runsDir: evalRunsDir }));
    },
  };
}

export default defineConfig({
  appType: "spa",
  // EFFECT_UI_DEVTOOLS_SERVER reaches the dev build as import.meta.env (see src/main.ts).
  envPrefix: ["VITE_", "EFFECT_UI_"],
  plugins: [canvasFileApiPlugin()],
  resolve: {
    alias: {
      "@": resolve(STUDIO_DIR, "src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: 3999,
    fs: { allow: [searchForWorkspaceRoot(STUDIO_DIR), DESIGN_SYSTEM_DIR] },
  },
  preview: {
    host: "0.0.0.0",
    port: 3999,
  },
});
