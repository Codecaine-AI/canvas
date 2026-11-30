/// <reference types="bun" />

import { expect, it, spyOn } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createStarterCanvasDocument } from "./_lib/utils";

it("recovers a renamed board after browser Back encounters a temporary save failure", async () => {
  let disk = createStarterCanvasDocument({ id: "history", title: "Original" });
  const attemptedTitles: string[] = [];
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async (url, init) => {
    if (String(url) === "/api/canvases/history") {
      if (init?.method === "PUT") {
        const { canvas } = JSON.parse(String(init.body));
        attemptedTitles.push(canvas.title);
        if (attemptedTitles.length === 1) return new Response(null, { status: 503 });
        disk = canvas;
      }
      return Response.json({ canvas: disk, contentHash: "revision" });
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
    window.history.pushState({}, "", "/canvas/history");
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
    await act(async () => window.history.back());
    expect(attemptedTitles[0]).toBe("Revised");

    // Recovery can keep the editor open or restore the draft when the board reopens.
    if (!editorTitle()) {
      const card = Array.from(container.querySelectorAll("button")).find(button => button.textContent === disk.title);
      expect(card).toBeDefined();
      await act(async () => card!.click());
    }
    expect(editorTitle()?.textContent).toBe("Revised");
    expect(window.location.pathname).toBe("/canvas/history");

    await act(async () => window.history.back());
    expect(window.location.pathname).toBe("/");
    expect(editorTitle()).toBeNull();
    expect(disk.title).toBe("Revised");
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
