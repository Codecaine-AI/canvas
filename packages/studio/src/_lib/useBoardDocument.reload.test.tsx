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

    // A double click on Reload can still recover a draft after a save conflict.
    const board = hook.result.current.activeDocument;
    if (!board) throw new Error("Expected a loaded board");
    act(() => hook.result.current.queueAutosave({ ...board, title: "draft" }));
    await act(async () => {
      const saving = hook.result.current.flushPendingSave({ keepalive: true });
      pending.shift()!(Response.json({ currentHash: "disk" }, { status: 412 }));
      await saving;
    });
    expect(hook.result.current.diskConflict).toBe(true);
    await act(async () => {
      const first = hook.result.current.reloadLocalCanvas();
      await Promise.resolve();
      const second = hook.result.current.reloadLocalCanvas();
      await Promise.resolve();
      const successfulRead = pending.shift()!;
      pending.shift()?.(new Response(null, { status: 503 }));
      successfulRead(revision("disk"));
      await Promise.all([first, second]);
    });
    expect([hook.result.current.activeDocument?.title, editorLoads.at(-1), hook.result.current.diskConflict])
      .toEqual(["disk", "disk", false]);
  } finally {
    unmount?.();
    globalThis.fetch = originalFetch;
  }
});
