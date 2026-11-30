import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createCanvasFileApiHandler } from "../../server/canvas-file-api";
import { useCanvasStyleSettings, type CanvasStyleSettingsController } from "./useCanvasStyleSettings";

test("an acknowledged unload save does not overwrite a newer save by another writer", async () => {
  const dir = mkdtempSync(join(tmpdir(), "style-replay-review-"));
  const handler = createCanvasFileApiHandler({ canvasesDir: dir });
  const server = createServer((req, res) => handler(req, res, () => res.end()));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected TCP listener");
  const endpoint = "http://127.0.0.1:" + address.port + "/api/canvas-style";
  const originalFetch = globalThis.fetch;
  function send(options: RequestInit = {}): Promise<Response> {
    return new Promise((resolve, reject) => {
      const req = request(endpoint, {
        method: options.method ?? "GET",
        headers: options.body ? { "content-type": "application/json" } : {},
      }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => { body += chunk; });
        res.on("end", () => resolve(new Response(body, { status: res.statusCode })));
        res.on("error", reject);
      });
      req.on("error", reject);
      req.end(options.body ? String(options.body) : undefined);
    });
  }
  const originalTimer = globalThis.setTimeout;
  const pending: Array<{ options: RequestInit; reply: (res: Response) => void }> = [];
  let runDebounce: (() => void) | undefined;
  const editDelay = 712345;
  const deliver = async (index: number) => {
    const request = pending.splice(index, 1)[0];
    if (!request) throw new Error("Expected pending request");
    const res = await send(request.options);
    await act(async () => { request.reply(res); });
    return res.status;
  };
  const hook: { current?: CanvasStyleSettingsController } = {};
  function Harness() {
    hook.current = useCanvasStyleSettings({ saveDelayMs: editDelay });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const cancel = (event: Event) => event.preventDefault();
  window.addEventListener("beforeunload", cancel);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  globalThis.fetch = new Proxy(originalFetch, {
    apply(_target, _receiver, [url, options = {}]) {
      if (url !== "/api/canvas-style") throw new Error("Unexpected URL");
      return new Promise<Response>((reply) => { pending.push({ options, reply }); });
    },
  });
  globalThis.setTimeout = new Proxy(originalTimer, {
    apply(target, receiver, args) {
      if (args[1] !== editDelay) return Reflect.apply(target, receiver, args);
      runDebounce = args[0];
      return Reflect.apply(target, receiver, [() => {}, 0]);
    },
  });
  try {
    await act(async () => { root.render(<Harness />); });
    expect(await deliver(0)).toBe(200);
    act(() => { hook.current?.setTheme("schematic-dark"); });
    act(() => { runDebounce?.(); });
    act(() => { hook.current?.setToken("cardFill", "#30364A"); });
    act(() => {
      expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    });
    expect(pending.map(({ options }) => options.keepalive)).toEqual([false, true]);
    expect(await deliver(1)).toBe(200);
    const kept = await (await send()).json();
    expect(kept.settings.themes["schematic-dark"].cardFill).toBe("#30364A");
    const newer = await send({
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        settings: { theme: "schematic-dark", themes: { "schematic-dark": { cardFill: "#445566" } } },
        baseHash: kept.hash,
      }),
    });
    expect(newer.status).toBe(200);
    expect(await deliver(0)).toBe(409);
    for (let i = 0; i !== 5 && pending.length !== 0; i++) await deliver(0);
    expect(pending).toHaveLength(0);
    const stored = JSON.parse(readFileSync(join(dir, "canvas-style.json"), "utf8"));
    expect(stored.themes["schematic-dark"].cardFill).toBe("#445566");
  } finally {
    await act(async () => { root.unmount(); });
    window.removeEventListener("beforeunload", cancel);
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalTimer;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});
