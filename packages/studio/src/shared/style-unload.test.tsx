import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useCanvasStyleSettings, type CanvasStyleSettingsController } from "./useCanvasStyleSettings";

const editDelay = 712345;

test.each([
  ["conflict arrives first", true],
  ["first save response arrives first", false],
] as const)("retains a later edit when unload is canceled and %s", async (_label, conflictFirst) => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  let debouncedSave: (() => void) | undefined;
  globalThis.setTimeout = new Proxy(originalSetTimeout, {
    apply(target, receiver, args) {
      if (args[1] === editDelay) {
        debouncedSave = args[0];
        return Reflect.apply(target, receiver, [() => {}, 0]);
      }
      return Reflect.apply(target, receiver, args);
    },
  });
  let file = { theme: "figjam", themes: {} };
  let revision = 0;
  let held = 0;
  const replies: Array<() => void> = [];
  const state = (status = 200) => Response.json({
    settings: file, hash: String(revision),
  }, { status });
  globalThis.fetch = new Proxy(originalFetch, {
    async apply(_target, _receiver, [, options]: Parameters<typeof fetch>) {
      if (options?.method !== "PUT") return state();
      const { settings, baseHash } = JSON.parse(String(options.body));
      const conflict = baseHash !== String(revision);
      if (!conflict) {
        file = settings;
        revision++;
      }
      const response = state(conflict ? 409 : 200);
      if (held++ < 2) return new Promise<Response>((resolve) => {
        replies.push(() => resolve(response));
      });
      return response;
    },
  });
  const hook: { current?: CanvasStyleSettingsController } = {};
  function Harness() {
    hook.current = useCanvasStyleSettings({ saveDelayMs: editDelay });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const cancel = (event: Event) => event.preventDefault();
  window.addEventListener("beforeunload", cancel);
  try {
    window.localStorage.clear();
    await act(async () => root.render(<Harness />));
    expect(hook.current?.serverStyle?.theme).toBe("figjam");
    act(() => hook.current?.setTheme("schematic-dark"));
    act(() => debouncedSave?.());
    expect(file.theme).toBe("schematic-dark");
    act(() => hook.current?.setToken("cardFill", "#30364A"));
    act(() => {
      expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    });
    expect(replies).toHaveLength(2);
    await act(async () => replies[conflictFirst ? 1 : 0]());
    await act(async () => replies[conflictFirst ? 0 : 1]());
    expect(file).toEqual({
      theme: "schematic-dark",
      themes: { "schematic-dark": { cardFill: "#30364A" } },
    });
  } finally {
    await act(async () => root.unmount());
    window.removeEventListener("beforeunload", cancel);
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    window.localStorage.clear();
  }
});
