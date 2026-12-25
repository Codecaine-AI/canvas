/// <reference types="bun" />

import { expect, it, spyOn } from "bun:test";
import { checkPlaceIds } from "@codecaine-ai/design-system/place";
import { settle } from "./test-support/mount";
import { waitFor, withStudioWindow } from "./test-support/browser-window";

it("the board list shows the canvas files in the shell, and New board opens the next board-N", async () => {
  const posted: string[] = [];
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async (url, init) => {
    if (String(url) === "/api/canvases" && init?.method === "POST") {
      posted.push(JSON.parse(String(init.body)).id);
      return Response.json({ id: posted.at(-1) });
    }
    if (String(url) === "/api/canvases") {
      return Response.json({ canvases: [{ id: "board-1", title: "First board", updated_at: "" }] });
    }
    return new Response(null, { status: 404 });
  });
  try {
    await withStudioWindow("/", async ({ container, window }) => {
      expect(await waitFor(() => container.textContent?.includes("First board") === true)).toBe(true);
      expect(container.querySelector("h1.ds-topbar-title")?.textContent).toBe("Boards");
      expect(container.querySelector('a.ds-nav-item[aria-current="page"]')?.textContent).toBe("Boards");
      expect(container.querySelector('[aria-label="Delete First board"]')).not.toBeNull();
      // The card names its board to a screen capture.
      expect(container.querySelector('[aria-label="Delete First board"]')?.closest("button")?.id).toBe("board:board-1");
      expect(checkPlaceIds(container)).toEqual([]);
      const newBoard = [...container.querySelectorAll("button")].find((button) => button.textContent === "New board")!;
      newBoard.click();
      expect(await waitFor(() => window.location.pathname === "/canvas/board-2")).toBe(true);
      expect(posted).toEqual(["board-2"]);
    });
  } finally {
    api.mockRestore();
  }
});

it("New board skips an id whose file the list leaves out", async () => {
  const posted: string[] = [];
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async (url, init) => {
    if (String(url) !== "/api/canvases") return new Response(null, { status: 404 });
    // board-1 is on disk but does not parse, so the list has no entry for it.
    if (init?.method !== "POST") return Response.json({ canvases: [] });
    const { id } = JSON.parse(String(init.body));
    posted.push(id);
    return id === "board-1" ? Response.json({}, { status: 409 }) : Response.json({ id });
  });
  try {
    await withStudioWindow("/", async ({ container, window }) => {
      expect(await waitFor(() => container.textContent?.includes("No canvas files yet") === true)).toBe(true);
      [...container.querySelectorAll("button")].find((button) => button.textContent === "New board")!.click();
      await waitFor(() => window.location.pathname !== "/");
      expect(window.location.pathname).toBe("/canvas/board-2");
      expect(posted).toEqual(["board-1", "board-2"]);
    });
  } finally {
    api.mockRestore();
  }
});

it("two fast clicks on New board make one board", async () => {
  const posted: string[] = [];
  const files = new Set(["board-1", "board-2", "board-3"]);
  let failing = true;
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async (url, init) => {
    if (String(url) !== "/api/canvases") return new Response(null, { status: 404 });
    // board-2 is on disk but does not parse, so the list has no entry for it.
    if (init?.method !== "POST") return Response.json({ canvases: ["board-1", "board-3"].map((id) => ({ id, title: id, updated_at: "" })) });
    const { id } = JSON.parse(String(init.body));
    posted.push(id);
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (failing) return Response.json({}, { status: 500 });
    if (files.has(id)) return Response.json({}, { status: 409 });
    files.add(id);
    return Response.json({ id });
  });
  try {
    await withStudioWindow("/", async ({ container, window }) => {
      expect(await waitFor(() => container.textContent?.includes("board-3") === true)).toBe(true);
      const newBoard = [...container.querySelectorAll("button")].find((button) => button.textContent === "New board")!;
      // A failed try gives the button back.
      newBoard.click();
      await settle(40);
      expect(posted.splice(0)).toEqual(["board-2"]);
      failing = false;
      newBoard.click();
      await settle(5);
      newBoard.click();
      await waitFor(() => window.location.pathname !== "/");
      await settle(60);
      expect(window.location.pathname).toBe("/canvas/board-4");
      expect(posted).toEqual(["board-2", "board-3", "board-4"]);
    });
  } finally {
    api.mockRestore();
  }
});

it("nav links route in place, and the theme toggle and sidebar toggle remember the choice", async () => {
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async (url) =>
    String(url) === "/api/canvases" ? Response.json({ canvases: [] }) : new Response(null, { status: 404 })
  );
  try {
    await withStudioWindow("/", async ({ container, window }) => {
      expect(await waitFor(() => container.textContent?.includes("No canvas files yet") === true)).toBe(true);
      const theme = container.querySelector<HTMLButtonElement>('button[aria-label="Dark theme"]')!;
      expect(theme.getAttribute("aria-pressed")).toBe("false");
      theme.click();
      await settle(10);
      expect(container.querySelector('button[aria-label="Dark theme"]')!.getAttribute("aria-pressed")).toBe("true");
      expect(window.localStorage.getItem("canvas-studio.theme")).toBe("dark");

      const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="Toggle sidebar"]')!;
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      toggle.click();
      await settle(10);
      expect(container.querySelector(".ds-shell")!.getAttribute("data-sidebar")).toBe("collapsed");
      expect(window.localStorage.getItem("canvas-studio.sidebar")).toBe("collapsed");

      container.querySelector<HTMLAnchorElement>('a.ds-nav-item[href="/gallery"]')!.click();
      expect(await waitFor(() => window.location.pathname === "/gallery")).toBe(true);
      expect(await waitFor(() => container.querySelector("h1.ds-topbar-title")?.textContent === "Object Gallery")).toBe(true);
    });
  } finally {
    api.mockRestore();
  }
});

it("a board that is not on disk shows the not-found page with its way back", async () => {
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  try {
    await withStudioWindow("/canvas/missing", async ({ container, window }) => {
      expect(await waitFor(() => container.textContent?.includes('Board "missing" was not found.') === true)).toBe(true);
      [...container.querySelectorAll("button")].find((button) => button.textContent === "Back to boards")!.click();
      expect(await waitFor(() => window.location.pathname === "/")).toBe(true);
      expect(await waitFor(() => container.querySelector("h1.ds-topbar-title")?.textContent === "Boards")).toBe(true);
    });
  } finally {
    api.mockRestore();
  }
});
