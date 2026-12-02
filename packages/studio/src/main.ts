// The design-system fonts first, as their own stylesheet: Inter 3.19 and IBM
// Plex Mono 2.5, the woff2 files @codecaine-ai/text-measure measures with
// (byte-identical), so the stage paints what lints and layout measured. Vite
// resolves fonts.css's url()s from its own folder only when it loads the file
// itself; inlined into index.css, @tailwindcss/postcss rebuilds the rules and
// the urls would resolve from src/. Vite fingerprints the woff2 files into
// dist/assets/, which the Electron server serves as font/woff2.
import "@codecaine-ai/design-system/fonts.css";
import { useBrowserFonts } from "@codecaine-ai/text-measure/browser";
import { BrowserHost } from "@effect/ui/html";
import { Data, Effect, Layer } from "effect";
// The root stylesheet before App: the component sheets App imports load after the design-system layout.css.
import "./index.css";
import { App } from "./App";
import { readStartup } from "./shared/startup";

// A chunk the browser keeps after a failed load fails every later load: reload the page.
window.addEventListener("vite:preloadError", () => window.location.reload());

// Dev only: the DevTools client logs each session to the machine's DevTools server
// (EFFECT_UI_DEVTOOLS_SERVER, else port 4774). A build folds import.meta.env.DEV to false,
// so it drops devLayer, its error class and the import: a production build holds no DevTools client.
const devLayer = () => {
  class DevLayerUnavailable extends Data.TaggedError("DevLayerUnavailable")<{ readonly cause: unknown }> {}
  return Layer.unwrap(
    Effect.tryPromise({
      try: () => import("@effect/ui-devtools"),
      catch: (cause) => new DevLayerUnavailable({ cause }),
    }).pipe(
      Effect.map(({ DevTools }) =>
        DevTools.layer({ server: import.meta.env.EFFECT_UI_DEVTOOLS_SERVER ?? "http://127.0.0.1:4774" }),
      ),
    ),
  );
};
const DevLive = import.meta.env.DEV ? devLayer() : Layer.empty;

// The entry module: it reads what the first paint needs from the page
// (readStartup), so App's init stays pure, and mounts App.
Effect.runFork(
  Layer.launch(BrowserHost.mount(App, readStartup(), document.getElementById("root")!).pipe(Layer.provide(DevLive))),
);

// Measure text with the browser's own canvas once the bundled faces
// (fonts.css above) have loaded; until then the approximate table backend
// measures. The canvas stage and the gallery lay out again on the switch.
void useBrowserFonts().then(({ backend, reason }) => {
  if (reason) console.warn(`text-measure stays on the ${backend} backend: ${reason}`);
});
