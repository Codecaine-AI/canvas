import { expect, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { useBoardDocument } from "./useBoardDocument";

function revision(title: string): Response {
  return Response.json({
    contentHash: title,
    canvas: { schemaVersion: 1, id: "board", title, mode: "diagram", objects: [], connections: [] },
  });
}

test("a late external reload cannot replace a newer revision of the same clean board", async () => {
  const originalFetch = globalThis.fetch;
  const pending: Array<(response: Response) => void> = [];
  globalThis.fetch = Object.assign(
    () => new Promise<Response>((resolve) => pending.push(resolve)),
    { preconnect: originalFetch.preconnect },
  );
  const editorLoads: string[] = [];
  const options = {
    editorRef: { current: { loadDocument(board: { title: string }) { editorLoads.push(board.title); } } },
    onLoadStart() {},
  } as unknown as Parameters<typeof useBoardDocument>[1];
  const route = { name: "canvas", id: "board" } as const;
  let unmount: (() => void) | undefined;
  try {
    const hook = renderHook(() => useBoardDocument(route, options));
    unmount = hook.unmount;
    await act(async () => pending.shift()!(revision("initial")));
    expect(hook.result.current.activeDocument?.title).toBe("initial");
    let older!: Promise<void>;
    let newer!: Promise<void>;
    act(() => {
      older = hook.result.current.reloadLocalCanvas({ onlyIfClean: true });
      newer = hook.result.current.reloadLocalCanvas({ onlyIfClean: true });
    });
    const respondOlder = pending.shift()!;
    const respondNewer = pending.shift()!;
    await act(async () => { respondNewer(revision("latest")); await newer; });
    expect(hook.result.current.activeDocument?.title).toBe("latest");
    await act(async () => { respondOlder(revision("older")); await older; });
    expect({ document: hook.result.current.activeDocument?.title, editor: editorLoads.at(-1) })
      .toEqual({ document: "latest", editor: "latest" });
  } finally {
    unmount?.();
    globalThis.fetch = originalFetch;
  }
});
