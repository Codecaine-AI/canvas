/// <reference types="bun" />

import { expect, it, spyOn } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createStarterCanvasDocument } from "./_lib/utils";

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
  const responseHeld = new Promise<void>(resolve => { releaseResponse = resolve; });
  const autosaveStarted = new Promise<void>(resolve => { notifyStarted = resolve; });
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
    const leave = () => container.querySelector<HTMLButtonElement>('button[aria-label="Back to boards"]')!.click();
    await autosaveStarted;
    await act(async () => {
      leave();
      releaseResponse();
    });
    expect(window.location.pathname + window.location.search).toBe(boardUrl);
    expect(editorTitle()?.textContent).toBe("Revised");
    expect(container.textContent).toContain(notice);
    expect(attemptedTitles).toEqual(["Revised"]);

    await act(async () => leave());
    expect(window.location.pathname + window.location.search).toBe("/");
    expect(editorTitle()).toBeNull();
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
