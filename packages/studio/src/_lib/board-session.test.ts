/// <reference types="bun" />

import { afterEach, expect, it, spyOn } from "bun:test";
import { Context, Effect, Exit, Fiber, Layer, Scope, Stream } from "effect";
import { BoardSession } from "./board-session";
import type { Route } from "./route";
import { createStarterCanvasDocument } from "./utils";

const scopes: Scope.Closeable[] = [];

afterEach(async () => {
  for (const scope of scopes.splice(0)) await Effect.runPromise(Scope.close(scope, Exit.void));
});

/**
 * A fake file API (or a linked project's) that answers each PUT with the next status, then 200.
 * The board "other" answers a load with the status `other`, and takes every PUT.
 */
function fakeServer(options: { project: boolean; statuses: number[]; other?: number }) {
  let disk = createStarterCanvasDocument({ id: "history", title: "Original" });
  const attempted: string[] = [];
  const basedOn: (string | null)[] = [];
  const writtenToOther: string[] = [];
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async (url, init) => {
    const target = String(url);
    if (target === "/api/canvases/history" || (options.project && target.startsWith("http://project.test/api/canvas"))) {
      if (init?.method === "PUT") {
        const { canvas } = JSON.parse(String(init.body));
        attempted.push(canvas.title);
        basedOn.push(new Headers(init.headers).get("If-Match"));
        const status = options.statuses.shift() ?? 200;
        if (status !== 200) return Response.json({}, { status });
        disk = canvas;
      }
      return Response.json({ canvas: disk, contentHash: "revision", content_hash: "revision" });
    }
    if (target === "/api/canvases/other") {
      if (init?.method !== "PUT") return new Response(null, { status: options.other ?? 404 });
      writtenToOther.push(JSON.parse(String(init.body)).canvas.title);
      return Response.json({ contentHash: "revision" });
    }
    return new Response(null, { status: 404 });
  });
  return { attempted, basedOn, writtenToOther, disk: () => disk, restore: () => api.mockRestore() };
}

async function openSession(route: Route) {
  const scope = Scope.makeUnsafe();
  scopes.push(scope);
  const session = Context.get(await Effect.runPromise(Layer.buildWithScope(BoardSession.layer, scope)), BoardSession);
  await Effect.runPromise(session.enterRoute(route));
  const loaded = await Effect.runPromise(session.load(route));
  if (loaded._tag !== "Loaded") throw new Error(`The board did not load: ${loaded._tag}`);
  return { session, document: loaded.document, run: <A>(effect: Effect.Effect<A>) => Effect.runPromise(effect) };
}

const local: Route = { name: "canvas", id: "history" };
const project: Route = { name: "project", src: "history.canvas.json", server: "http://project.test" };

it.each([
  { name: "local", route: local },
  { name: "project", route: project },
])("$name: a failed save keeps the board, and the next try saves it", async ({ route }) => {
  const server = fakeServer({ project: route.name === "project", statuses: [503] });
  try {
    const { session, document, run } = await openSession(route);
    await run(session.queueAutosave({ ...document, title: "Revised" }));
    expect(await run(session.canLeaveBoard)).toBe(false);
    expect(server.attempted).toEqual(["Revised"]);
    expect(await run(session.canLeaveBoard)).toBe(true);
    expect(server.disk().title).toBe("Revised");
  } finally {
    server.restore();
  }
});

it.each([
  { name: "local disk conflict", route: local, status: 412, issue: { diskConflict: true, projectSaveIssue: null } },
  { name: "project conflict", route: project, status: 409, issue: { diskConflict: false, projectSaveIssue: "conflict" } },
  { name: "project lock", route: project, status: 423, issue: { diskConflict: false, projectSaveIssue: "locked" } },
])("$name: history may leave once the save detects it, and the notice shows", async ({ route, status, issue }) => {
  const server = fakeServer({ project: route.name === "project", statuses: [status] });
  try {
    const { session, document, run } = await openSession(route);
    // The stream starts with the issues as they stand: none.
    const issues = Effect.runFork(Stream.runCollect(Stream.take(session.issues, 2)));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await run(session.queueAutosave({ ...document, title: "Revised" }));
    expect(await run(session.canLeaveBoard)).toBe(true);
    expect(server.attempted).toEqual(["Revised"]);
    expect(server.disk().title).toBe("Original");
    expect(Array.from(await run(Fiber.join(issues)))).toEqual([{ diskConflict: false, projectSaveIssue: null }, issue]);
  } finally {
    server.restore();
  }
});

it.each([
  { name: "local disk conflict", route: local, status: 412 },
  { name: "project lock", route: project, status: 423 },
])("$name: the editor's Back stays to show the notice first", async ({ route, status }) => {
  const server = fakeServer({ project: route.name === "project", statuses: [status] });
  try {
    const { session, document, run } = await openSession(route);
    await run(session.queueAutosave({ ...document, title: "Revised" }));
    expect(await run(session.flush())).toBe(false);
    expect(server.disk().title).toBe("Original");
  } finally {
    server.restore();
  }
});

it.each([
  { name: "local conflict, the next board is missing", route: local, status: 412, nextLoad: 404 },
  { name: "local conflict, the next board does not load", route: local, status: 412, nextLoad: 503 },
  { name: "project conflict, the next board does not load", route: project, status: 409, nextLoad: 503 },
])("$name: the held draft is never written to the next board", async ({ route, status, nextLoad }) => {
  const server = fakeServer({ project: route.name === "project", statuses: [status], other: nextLoad });
  try {
    const { session, document, run } = await openSession(route);
    await run(session.queueAutosave({ ...document, title: "Revised" }));
    expect(await run(session.canLeaveBoard)).toBe(true);
    const next: Route = { name: "canvas", id: "other" };
    await run(session.enterRoute(next));
    expect((await run(session.load(next)))._tag).toBe(nextLoad === 404 ? "NotFound" : "Failed");
    expect(await run(session.canLeaveBoard)).toBe(true);
    expect(server.writtenToOther).toEqual([]);
  } finally {
    server.restore();
  }
});

it("a move that stays on the board keeps its held draft", async () => {
  const server = fakeServer({ project: false, statuses: [412] });
  try {
    const { session, document, run } = await openSession(local);
    await run(session.queueAutosave({ ...document, title: "Revised" }));
    expect(await run(session.canLeaveBoard)).toBe(true);
    await run(session.enterRoute(local));
    expect(await run(session.canLeaveBoard)).toBe(true);
    expect(server.disk().title).toBe("Revised");
  } finally {
    server.restore();
  }
});

it("a held draft keeps its revision while the same board loads again", async () => {
  const server = fakeServer({ project: false, statuses: [412, 412] });
  try {
    const { session, document, run } = await openSession(local);
    await run(session.queueAutosave({ ...document, title: "Revised" }));
    expect(await run(session.canLeaveBoard)).toBe(true);
    // Back to the same board with another fragment, then Forward before it has loaded.
    await run(session.enterRoute(local));
    const loading = Effect.runFork(session.load(local));
    expect(await run(session.canLeaveBoard)).toBe(true);
    await run(Fiber.join(loading));
    expect(server.basedOn).toEqual([server.basedOn[0]!, server.basedOn[0]!]);
    expect(server.basedOn[0]).toContain("revision");
    expect(server.disk().title).toBe("Original");
  } finally {
    server.restore();
  }
});

it.each([412, 503, 200])("a save answered %i after the same board loaded again changes nothing on the loaded board", async (status) => {
  let theirs = createStarterCanvasDocument({ id: "history", title: "Original" });
  let revision = "one";
  const puts: { title: string; basedOn: string | null }[] = [];
  let answerSave: () => void = () => {};
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async (_url, init) => {
    if (init?.method !== "PUT") return Response.json({ canvas: theirs, contentHash: revision });
    puts.push({ title: JSON.parse(String(init.body)).canvas.title, basedOn: new Headers(init.headers).get("If-Match") });
    if (puts.length === 1) {
      await new Promise<void>((resolve) => (answerSave = resolve));
      return Response.json(status === 200 ? { contentHash: "mine" } : {}, { status });
    }
    return Response.json({ contentHash: "three" });
  });
  try {
    const { session, document, run } = await openSession(local);
    await run(session.queueAutosave({ ...document, title: "Mine" }));
    const leaving = run(session.canLeaveBoard);
    await new Promise((resolve) => setTimeout(resolve, 0));
    theirs = { ...theirs, title: "Theirs" };
    revision = "two";
    await run(session.enterRoute(local));
    expect(await run(session.load(local))).toMatchObject({ _tag: "Loaded", document: { title: "Theirs" } });
    answerSave();
    expect(await leaving).toBe(true);

    // The old draft is gone, no notice stands, and an edit builds on the loaded revision.
    expect(await run(session.canLeaveBoard)).toBe(true);
    expect(Array.from(await run(Stream.runCollect(Stream.take(session.issues, 1))))).toEqual([{ diskConflict: false, projectSaveIssue: null }]);
    await run(session.queueAutosave({ ...theirs, title: "Theirs, edited" }));
    expect(await run(session.flush())).toBe(true);
    expect(puts.map((put) => put.title)).toEqual(["Mine", "Theirs, edited"]);
    expect(puts[1]?.basedOn).toContain("two");
  } finally {
    api.mockRestore();
  }
});

it("Keep mine force-saves over a disk conflict", async () => {
  const server = fakeServer({ project: false, statuses: [412] });
  try {
    const { session, document, run } = await openSession(local);
    const revised = { ...document, title: "Revised" };
    await run(session.queueAutosave(revised));
    expect(await run(session.flush())).toBe(false);
    await run(session.keepLocalCanvas(revised));
    expect(server.disk().title).toBe("Revised");
  } finally {
    server.restore();
  }
});

it("an edit autosaves after a quiet moment, and an unchanged document saves nothing", async () => {
  const server = fakeServer({ project: false, statuses: [] });
  try {
    const { session, document, run } = await openSession(local);
    await run(session.queueAutosave(document));
    await run(session.queueAutosave({ ...document, title: "Revised" }));
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(server.attempted).toEqual(["Revised"]);
  } finally {
    server.restore();
  }
});
