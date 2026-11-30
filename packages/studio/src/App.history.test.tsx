/// <reference types="bun" />

import { expect, it, spyOn } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createStarterCanvasDocument } from "./_lib/utils";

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

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window")!;
  const originalActEnvironment = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  const originalTitle = document.title;
  const browser = new Window({ url: "http://studio.test/" });
  const editorTitle = () => container.querySelector<HTMLButtonElement>("button[title='Original'], button[title='Revised']");
  try {
    Object.defineProperty(globalThis, "window", { ...originalWindow, value: browser });
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      configurable: true,
      writable: true,
      value: true,
    });
    window.history.pushState({}, "", boardUrl);
    await act(async () => root.render(<App />));
    await act(async () => editorTitle()!.click());
    const name = container.querySelector<HTMLInputElement>('input[aria-label="Board name"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Revised");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(editorTitle()?.textContent).toBe("Revised");
    expect(attemptedTitles).toEqual([]);
    const leave = () => notice
      ? container.querySelector<HTMLButtonElement>('button[aria-label="Back to boards"]')!.click()
      : window.history.back();
    const currentUrl = () => window.location.pathname + window.location.search + window.location.hash;
    await act(async () => leave());
    expect(attemptedTitles).toEqual(["Revised"]);
    if (forward) {
      expect(currentUrl()).toBe("/");
      expect(editorTitle()?.textContent).toBe("Revised");
      await act(async () => window.history.forward());
      await act(async () => saveResponse.resolve());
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
        await act(async () => window.history.forward());
        expect(currentUrl()).toBe(boardUrl);
      }
      await act(async () => leave());
    }
    expect(currentUrl()).toBe("/");
    expect(editorTitle()).toBeNull();
    expect(disk.title).toBe(status === 503 ? "Revised" : "Original");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    document.title = originalTitle;
    Object.defineProperty(globalThis, "window", originalWindow);
    if (originalActEnvironment) {
      Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", originalActEnvironment);
    } else {
      Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    }
    api.mockRestore();
    await browser.happyDOM.close();
  }
});
