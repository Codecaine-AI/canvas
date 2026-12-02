/// <reference types="bun" />

import { expect, it, spyOn } from "bun:test";
import { createStarterCanvasDocument } from "./_lib/utils";
import { settle } from "./test-support/mount";
import { waitFor, withStudioWindow } from "./test-support/browser-window";

it.each([
  { status: 412, project: false, notice: "Canvas changed on disk." },
  { status: 409, project: true, notice: "Board changed on disk" },
  { status: 423, project: true, notice: "Another session is editing" },
])("shows the HTTP $status notice when Back to boards joins a pending autosave", async ({ status, project, notice }) => {
  const boardUrl = project ? "/?src=history.canvas.json&server=http%3A%2F%2Fproject.test" : "/canvas/history";
  let disk = createStarterCanvasDocument({ id: "history", title: "Original" });
  const attemptedTitles: string[] = [];
  let releaseResponse = () => {};
  let notifyStarted = () => {};
  const responseHeld = new Promise<void>((resolve) => { releaseResponse = resolve; });
  const autosaveStarted = new Promise<void>((resolve) => { notifyStarted = resolve; });
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async (url, init) => {
    if (String(url) === "/api/canvases/history" || (project && String(url).startsWith("http://project.test/api/canvas"))) {
      if (init?.method === "PUT") {
        const { canvas } = JSON.parse(String(init.body));
        attemptedTitles.push(canvas.title);
        if (attemptedTitles.length === 1) {
          notifyStarted();
          await responseHeld;
          return Response.json({}, { status });
        }
        disk = canvas;
      }
      return Response.json({ canvas: disk, contentHash: "revision", content_hash: "revision" });
    }
    if (String(url) === "/api/canvases") {
      return Response.json({ canvases: [{ id: disk.id, title: disk.title }] });
    }
    return new Response(null, { status: 404 });
  });

  try {
    await withStudioWindow(boardUrl, async ({ container, window }) => {
      const editorTitle = () =>
        container.querySelector<HTMLButtonElement>("button[title='Original'], button[title='Revised']");
      expect(await waitFor(() => editorTitle() !== null)).toBe(true);
      editorTitle()!.click();
      await settle();
      const name = container.querySelector<HTMLInputElement>('input[aria-label="Board name"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Revised");
      name.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
      name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await settle();
      expect(editorTitle()?.textContent).toBe("Revised");
      expect(attemptedTitles).toEqual([]);
      const leave = () => container.querySelector<HTMLButtonElement>('button[aria-label="Back to boards"]')!.click();
      // The autosave (800 ms after the edit) is in flight when Back is pressed.
      await autosaveStarted;
      leave();
      releaseResponse();
      await settle(50);
      expect(window.location.pathname + window.location.search).toBe(boardUrl);
      expect(editorTitle()?.textContent).toBe("Revised");
      expect(container.textContent).toContain(notice);
      expect(attemptedTitles).toEqual(["Revised"]);

      leave();
      await settle(50);
      expect(window.location.pathname + window.location.search).toBe("/");
      expect(await waitFor(() => editorTitle() === null)).toBe(true);
    });
  } finally {
    api.mockRestore();
  }
});
