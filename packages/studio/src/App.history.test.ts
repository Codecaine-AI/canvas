/// <reference types="bun" />

import { expect, it, spyOn } from "bun:test";
import { createStarterCanvasDocument } from "./_lib/utils";
import { settle } from "./test-support/mount";
import { waitFor, withStudioWindow } from "./test-support/browser-window";

it.each([
  { name: "local Back retries a failed save", status: 503 },
  { name: "project Back retries a failed save", status: 503, project: true },
  { name: "local Back can leave on a disk conflict", status: 412 },
  { name: "project Back can leave on a disk conflict", status: 409, project: true },
  { name: "project Back can leave on a lock", status: 423, project: true },
  { name: "toolbar Back shows a local conflict first", status: 412, notice: "Canvas changed on disk." },
  { name: "toolbar Back shows a project conflict first", status: 409, project: true, notice: "Board changed on disk" },
  { name: "toolbar Back shows a project lock first", status: 423, project: true, notice: "Another session is editing" },
  { name: "Forward supersedes Back during a delayed save failure", status: 503, forward: true },
  { name: "Forward supersedes Back during a delayed save success", status: 200, forward: true },
])("$name", async ({ status, project, notice, forward }) => {
  const boardUrl = project
    ? "/?src=history.canvas.json&server=http%3A%2F%2Fproject.test#editor"
    : "/canvas/history";
  const saveResponse = Promise.withResolvers<void>();
  let disk = createStarterCanvasDocument({ id: "history", title: "Original" });
  const attemptedTitles: string[] = [];
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async (url, init) => {
    if (String(url) === "/api/canvases/history" || (project && String(url).startsWith("http://project.test/api/canvas"))) {
      if (init?.method === "PUT") {
        const { canvas } = JSON.parse(String(init.body));
        attemptedTitles.push(canvas.title);
        if (forward) await saveResponse.promise;
        if (status !== 200 && (status !== 503 || attemptedTitles.length === 1)) {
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
      const leave = () => notice
        ? container.querySelector<HTMLButtonElement>('button[aria-label="Back to boards"]')!.click()
        : window.history.back();
      const currentUrl = () => window.location.pathname + window.location.search + window.location.hash;
      leave();
      await settle(50);
      expect(attemptedTitles).toEqual(["Revised"]);
      if (forward) {
        expect(currentUrl()).toBe("/");
        expect(editorTitle()?.textContent).toBe("Revised");
        window.history.forward();
        await settle(50);
        saveResponse.resolve();
        await settle(50);
        expect(currentUrl()).toBe(boardUrl);
        expect(editorTitle()?.textContent).toBe("Revised");
        expect(disk.title).toBe(status === 200 ? "Revised" : "Original");
        return;
      }

      if (notice || status === 503) {
        expect(editorTitle()?.textContent).toBe("Revised");
        expect(currentUrl()).toBe(boardUrl);
        if (notice) expect(container.textContent).toContain(notice);
        if (status === 503) {
          window.history.forward();
          await settle(50);
          expect(currentUrl()).toBe(boardUrl);
        }
        leave();
        await settle(50);
      }
      expect(currentUrl()).toBe("/");
      expect(await waitFor(() => editorTitle() === null)).toBe(true);
      expect(disk.title).toBe(status === 503 ? "Revised" : "Original");
    });
  } finally {
    api.mockRestore();
  }
});
