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

const turn = () => new Promise((resolve) => setImmediate(resolve));
const quiet = () => new Promise((resolve) => setTimeout(resolve, 850));

/**
 * A board file that another writer also saves, behind a server that checks
 * If-Match. A held save reaches the file at once and its answer waits. A held
 * load reads the file at once (`readsEarly`) or when it answers.
 */
function sharedBoard(options: { readsEarly?: boolean } = {}) {
  let disk = createStarterCanvasDocument({ id: "history", title: "Original" });
  let revision = "original";
  const puts: { title: string; basedOn: string | null }[] = [];
  const holds = new Map<"GET" | "PUT", { promise: Promise<number | "network error"> }>();
  const http: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> } = globalThis;
  const api = spyOn(http, "fetch").mockImplementation(async (_url, init) => {
    const method = init?.method === "PUT" ? "PUT" : "GET";
    const hold = holds.get(method);
    holds.delete(method);
    if (method === "GET") {
      const early = { canvas: disk, contentHash: revision };
      await hold?.promise;
      return Response.json(options.readsEarly ? early : { canvas: disk, contentHash: revision });
    }
    const { canvas } = JSON.parse(String(init!.body));
    const basedOn = new Headers(init!.headers).get("If-Match")?.replaceAll('"', "") ?? null;
    const written = `put-${puts.push({ title: canvas.title, basedOn })}`;
    const accepts = basedOn === null || basedOn === revision;
    const before = { disk, revision };
    if (accepts) [disk, revision] = [canvas, written];
    const answer = await hold?.promise;
    if (typeof answer === "number" && answer !== 200) {
      // The save failed on the server: the file is as it was, unless someone wrote it since.
      if (accepts && revision === written) ({ disk, revision } = before);
      return Response.json({ currentHash: revision }, { status: answer });
    }
    // The save went through, and only its answer was lost.
    if (answer === "network error") throw new TypeError("Failed to fetch");
    return accepts ? Response.json({ contentHash: written }) : Response.json({ currentHash: revision }, { status: 412 });
  });
  return {
    puts,
    title: () => disk.title,
    /** Another writer saves the board. */
    write: (title: string) => {
      disk = { ...disk, title };
      revision = title;
    },
    /** Holds the answer to the next request of this kind. */
    hold: (method: "GET" | "PUT") => {
      const hold = Promise.withResolvers<number | "network error">();
      holds.set(method, hold);
      return hold.resolve;
    },
    restore: () => api.mockRestore(),
  };
}

/** The user's edit met another writer's, and the notice with Reload and Keep mine shows. */
async function openConflict(board: ReturnType<typeof sharedBoard>) {
  const { session, document, run } = await openSession(local);
  const mine = { ...document, title: "Mine" };
  board.write("Theirs");
  await run(session.queueAutosave(mine));
  expect(await run(session.flush())).toBe(false);
  let conflict = true;
  Effect.runFork(Stream.runForEach(session.issues, (issues) => Effect.sync(() => (conflict = issues.diskConflict))));
  await turn();
  return { session, run, document, mine, conflict: () => conflict };
}

const ORDER = ["the reload lands", "the save answers", "a second click", "an edit", "another writer saves"] as const;
const orders = <A>(items: readonly A[]): A[][] =>
  items.length === 0 ? [[]] : items.flatMap((item, at) => orders(items.toSpliced(at, 1)).map((rest) => [item, ...rest]));

it.each([
  ["Reload, then Keep mine", 200],
  ["Reload, then Keep mine", 412],
  ["Reload, then Keep mine", 503],
  ["Reload, then Keep mine", "network error"],
  ["Keep mine alone", 200],
  ["Keep mine alone", 503],
] as const)("%s, and the save answers %j: in every order, only a click on the notice overwrites", async (clicks, answer) => {
  const withReload = clicks !== "Keep mine alone";
  const steps = orders(ORDER.filter((step) => withReload || step !== "the reload lands"));
  for (const [order, readsEarly] of steps.flatMap((order) => (withReload ? [true, false] : [false]).map((early) => [order, early] as const))) {
    const name = `${order.join(" > ")}${readsEarly ? " (the load reads early)" : ""}`;
    const board = sharedBoard({ readsEarly });
    try {
      const { session, run, document, mine, conflict } = await openConflict(board);
      const landReload = board.hold("GET");
      const answerSave = board.hold("PUT");
      let shown: typeof document = mine;
      const running: Promise<unknown>[] = [];
      if (withReload) {
        running.push(run(session.reloadLocalCanvas()).then((loaded) => (shown = loaded ?? shown)));
        await turn();
      }
      running.push(run(session.keepLocalCanvas(mine)));
      await turn();
      expect(board.puts.at(-1), name).toEqual({ title: "Mine", basedOn: null });

      // How many saves may leave without a revision: one for each click that a notice asked for.
      let allowed = 1;
      let answered = false;
      let othersLast: string | null = null;
      for (const step of order) {
        if (step === "the reload lands") landReload(200);
        else if (step === "the save answers") {
          answered = true;
          answerSave(answer);
        } else if (step === "a second click") {
          // After a failed save the notice still stands, so the click is a new choice.
          if (conflict() && answered) {
            allowed += 1;
            othersLast = null;
          }
          running.push(run(session.keepLocalCanvas(shown)));
        } else if (step === "an edit") {
          shown = { ...shown, title: `${shown.title}, edited` };
          await run(session.queueAutosave(shown));
        } else {
          othersLast = "Theirs again";
          board.write(othersLast);
        }
        await turn();
        await turn();
      }
      await Promise.all(running);
      await run(session.flush());

      expect(board.puts.filter((put) => put.basedOn === null).length, name).toBeLessThanOrEqual(allowed);
      // Their board stands, or an edit that was made on it.
      if (othersLast !== null) expect(board.title(), name).toStartWith(othersLast);
    } finally {
      board.restore();
    }
  }
}, 30_000);

it("two clicks on Keep mine during a slow save overwrite one time, also when the next edit is refused", async () => {
  const board = sharedBoard();
  try {
    const { session, run, mine } = await openConflict(board);
    const answerFirst = board.hold("PUT");
    const clicks = [run(session.keepLocalCanvas(mine)), run(session.keepLocalCanvas(mine))];
    await turn();
    await run(session.queueAutosave({ ...mine, title: "Mine, edited" }));
    board.write("Theirs again");
    const answerSecond = board.hold("PUT");
    answerFirst(200);
    await turn();
    board.write("Theirs, the last");
    answerSecond(412);
    await Promise.all(clicks);
    await quiet();
    expect(board.puts.slice(1)).toEqual([
      { title: "Mine", basedOn: null },
      { title: "Mine, edited", basedOn: "put-2" },
    ]);
    expect(board.title()).toBe("Theirs, the last");
  } finally {
    board.restore();
  }
});

it("Keep mine saves one time, and an edit made while it runs follows with a revision check", async () => {
  for (const edited of [false, true]) {
    const board = sharedBoard();
    try {
      const { session, run, mine, conflict } = await openConflict(board);
      const answer = board.hold("PUT");
      const click = run(session.keepLocalCanvas(mine));
      await turn();
      if (edited) await run(session.queueAutosave({ ...mine, title: "Mine, edited" }));
      answer(200);
      await click;
      await quiet();
      expect(board.puts.slice(1)).toEqual([
        { title: "Mine", basedOn: null },
        ...(edited ? [{ title: "Mine, edited", basedOn: "put-2" }] : []),
      ]);
      expect(conflict()).toBe(false);
    } finally {
      board.restore();
    }
  }
});

it("a save that never answers lets nothing out without a revision check", async () => {
  const board = sharedBoard();
  try {
    const { session, run, mine } = await openConflict(board);
    const landReload = board.hold("GET");
    const giveUp = board.hold("PUT");
    const reload = run(session.reloadLocalCanvas());
    await turn();
    void run(session.keepLocalCanvas(mine));
    await turn();
    board.write("Theirs again");
    landReload(200);
    const loaded = await reload;
    await run(session.queueAutosave({ ...loaded!, title: "Theirs, edited" }));
    void run(session.keepLocalCanvas(loaded!));
    await quiet();
    expect(board.puts).toHaveLength(2);
    giveUp("network error");
    await turn();
    await turn();
    expect(board.puts.slice(2)).toEqual([{ title: "Theirs, edited", basedOn: "Theirs again" }]);
  } finally {
    board.restore();
  }
});

it("Keep mine clicked behind a save that still goes through ends the notice and overwrites nothing", async () => {
  const board = sharedBoard();
  try {
    const { session, document, run } = await openSession(local);
    const answer = board.hold("PUT");
    await run(session.queueAutosave({ ...document, title: "Mine" }));
    const saving = run(session.flush());
    await turn();
    // The file watcher reports the session's own save before its answer.
    await run(session.canvasFileChanged({ id: "history", hash: "put-1" }));
    const click = run(session.keepLocalCanvas({ ...document, title: "Mine" }));
    await turn();
    answer(200);
    await Promise.all([saving, click]);
    expect(Array.from(await run(Stream.runCollect(Stream.take(session.issues, 1))))).toEqual([{ diskConflict: false, projectSaveIssue: null }]);
    board.write("Theirs");
    await run(session.queueAutosave({ ...document, title: "Mine, edited" }));
    expect(await run(session.flush())).toBe(false);
    expect(board.puts.map((put) => put.basedOn)).toEqual(["original", "put-1"]);
    expect(board.title()).toBe("Theirs");
  } finally {
    board.restore();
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
