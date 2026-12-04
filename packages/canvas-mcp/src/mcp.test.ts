/**
 * The MCP surface itself, over the SDK's in-memory transport and over real
 * stdio: tools/list carries every gesture with the agent's own schema, and a
 * spawned `canvas mcp` answers initialize, tools/list, canvas_open,
 * and an edit.
 */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { operationTools, workflowTools } from "@codecaine-ai/canvas/toolkit";

import { openActionLog } from "@codecaine-ai/action-log";
import { getCanvasAuthoringGuidance, VISUAL_PATTERNS, type VisualPattern } from "@codecaine-ai/canvas/authoring";
import { ConfigProvider, Effect } from "effect";
import { createCanvasMcpServer, INSTRUCTIONS, makeCanvasMcpServer } from "./mcp";
import { jsonSchema } from "./service";

const REPO_CANVASES = join(import.meta.dir, "..", "..", "..", "canvases");
const CLI = join(import.meta.dir, "cli.ts");
// A stdio server gets only the SDK's default env, so hand it a temp action log: no test writes the real one.
const STDIO_LOG_DIR = mkdtempSync(join(tmpdir(), "canvas-mcp-stdio-log-"));
afterAll(() => rmSync(STDIO_LOG_DIR, { recursive: true, force: true }));
const STDIO_ENV = { ...getDefaultEnvironment(), CODECAINE_ACTION_LOG: join(STDIO_LOG_DIR, "action-log.sqlite") };

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), "canvas-mcp-protocol-"));
  cleanups.push(() => rmSync(workspace, { recursive: true, force: true }));
  mkdirSync(join(workspace, "canvases"));
  copyFileSync(join(REPO_CANVASES, "v2-flow.canvas.json"), join(workspace, "canvases", "v2-flow.canvas.json"));
  return workspace;
}

describe("canvas MCP server", () => {
  test("tools/list exposes all 20 operation tools with their exact names, descriptions, and schemas", async () => {
    const server = createCanvasMcpServer({ workspace: tempWorkspace() });
    const client = new Client({ name: "canvas-mcp-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    cleanups.push(() => client.close());

    expect(client.getInstructions()).toBe(INSTRUCTIONS);
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    expect(operationTools).toHaveLength(20);
    for (const operation of operationTools) {
      const listed = byName.get(operation.name);
      expect(listed, operation.name).toBeDefined();
      expect(listed!.description).toBe(operation.description);
      expect(listed!.inputSchema).toEqual(jsonSchema(operation.parameters));
    }
    for (const workflow of workflowTools.filter((tool) => tool.name !== "finalize")) {
      expect(byName.get(workflow.name)?.inputSchema).toEqual(jsonSchema(workflow.parameters));
    }
    expect(byName.has("finalize")).toBe(false);
    expect(tools.slice(0, 6).map((tool) => tool.name)).toEqual([
      "canvas_capabilities", "canvas_list", "canvas_open", "canvas_guidance", "canvas_create", "canvas_check",
    ]);
    expect(tools).toHaveLength(7 + 20 + 4);
  });

  test("the prompt block fits 12 lines and 800 bytes, names canvas_capabilities first and says when to call it again", () => {
    const lines = INSTRUCTIONS.split("\n");
    expect(lines.length).toBeLessThanOrEqual(12);
    expect(Buffer.byteLength(INSTRUCTIONS)).toBeLessThanOrEqual(800);
    expect(lines.find((line) => line.includes("canvas_capabilities"))).toContain("before the first canvas tool");
    expect(lines.at(-1)).toBe(
      "After an error, context compaction or a stale result, call canvas_capabilities again and re-read the topics you need.",
    );
  });

  test("tools/list carries the name fields and the section header glyph; no placement or copy takes a detail", async () => {
    const server = createCanvasMcpServer({ workspace: tempWorkspace() });
    const client = new Client({ name: "canvas-mcp-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    cleanups.push(() => client.close());

    const { tools } = await client.listTools();
    const schema = (name: string) => tools.find((tool) => tool.name === name)!.inputSchema as {
      properties: Record<string, any>;
      required?: string[];
    };

    expect(Object.keys(schema("place_section").properties)).toEqual(["id", "text", "at", "size", "icon", "color"]);
    expect(schema("place_section").required).toEqual(["id", "text", "at"]);
    expect(Object.keys(schema("place_shape").properties)).toEqual(["id", "type", "at", "text", "color"]);
    expect(schema("place_shape").required).toEqual(["id", "type", "at"]);
    expect(Object.keys(schema("clone").properties)).not.toContain("detail");
    // update_text still accepts a detail so it can drop one with a note; only the id is required.
    expect(Object.keys(schema("update_text").properties)).toEqual(["id", "text", "detail"]);
    expect(schema("update_text").required).toEqual(["id"]);
    expect(Object.keys(schema("change_shape").properties.patch.properties)).toEqual(["type", "direction", "icon", "border"]);
  });

  test("no listed schema carries a draft-07 tuple, which the Anthropic API rejects", async () => {
    const server = createCanvasMcpServer({ workspace: tempWorkspace() });
    const client = new Client({ name: "canvas-mcp-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    cleanups.push(() => client.close());

    const offenders: string[] = [];
    const walk = (node: unknown, path: string) => {
      if (node === null || typeof node !== "object") return;
      const record = node as Record<string, unknown>;
      if (Array.isArray(record.items) || "additionalItems" in record) offenders.push(path);
      for (const [key, value] of Object.entries(record)) walk(value, `${path}/${key}`);
    };
    const { tools } = await client.listTools();
    for (const tool of tools) walk(tool.inputSchema, tool.name);
    expect(offenders).toEqual([]);

    const at = (tools.find((tool) => tool.name === "place_sticky")!.inputSchema.properties as any).at;
    expect(at).toMatchObject({ type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 });
  });

  test("stdio: initialize, tools/list, canvas_open, and one edit", async () => {
    const workspace = tempWorkspace();
    const path = join(workspace, "canvases", "v2-flow.canvas.json");
    const client = new Client({ name: "canvas-mcp-stdio-test", version: "1.0.0" });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [CLI, "mcp", "--workspace", workspace],
      cwd: workspace,
      stderr: "pipe",
      env: STDIO_ENV,
    }));
    cleanups.push(() => client.close());

    expect(client.getServerVersion()?.name).toBe("canvas");
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain("place_sticky");

    const opened = await client.callTool({ name: "canvas_open", arguments: { canvas: "v2-flow" } });
    expect(opened.isError).toBeFalsy();
    expect((opened.content as Array<{ text: string }>)[0]!.text).toContain("OPENED · v2-flow");
    await client.callTool({ name: "canvas_guidance", arguments: { topic: "workflow" } });

    const placed = await client.callTool({
      name: "place_sticky",
      arguments: { id: "stdio-note", text: "Over stdio", at: [960, 1600] },
    });
    expect(placed.isError).toBeFalsy();
    const saved = JSON.parse(readFileSync(path, "utf8"));
    expect(saved.objects.some((object: { id: string }) => object.id === "stdio-note")).toBe(true);
  });

  test("stdio: --workspace contains every path, the project resolves first, and --canvases holds the ids", async () => {
    const root = mkdtempSync(join(tmpdir(), "canvas-mcp-roots-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const board = join(REPO_CANVASES, "v2-flow.canvas.json");
    // Workspace w has no canvases/. Project w/proj has its own; w/bare does not.
    const [workspace, boards, elsewhere] = [join(root, "w"), join(root, "boards"), join(root, "elsewhere")];
    const [project, bare] = [join(workspace, "proj"), join(workspace, "bare")];
    const sidecar = join(workspace, "pages", "x", "assets", "canvases", "a.canvas.json");
    const projectBoard = join(project, "canvases", "v2.canvas.json");
    const stray = join(elsewhere, "a.canvas.json");
    for (const dir of [join(sidecar, ".."), join(projectBoard, ".."), bare, boards, elsewhere]) {
      mkdirSync(dir, { recursive: true });
    }
    for (const path of [sidecar, projectBoard, join(boards, "standalone.canvas.json"), stray]) copyFileSync(board, path);

    const session = async (cwd: string, extra: string[] = []) => {
      const client = new Client({ name: "canvas-mcp-stdio-test", version: "1.0.0" });
      await client.connect(new StdioClientTransport({
        command: process.execPath,
        args: [CLI, "mcp", "--workspace", workspace, "--canvases", boards, ...extra],
        cwd,
        stderr: "pipe",
        env: STDIO_ENV,
      }));
      cleanups.push(() => client.close());
      return async (canvas: string) => {
        const result = await client.callTool({ name: "canvas_open", arguments: { canvas } });
        return { isError: Boolean(result.isError), text: (result.content as Array<{ text: string }>)[0]!.text };
      };
    };

    const inProject = await session(project);
    const relative = await inProject("canvases/v2.canvas.json");
    expect(relative.isError).toBe(false);
    expect(relative.text).toContain(" · proj/canvases/v2.canvas.json · sha256:");

    const projectId = await inProject("v2");
    expect(projectId.isError).toBe(false);
    expect(projectId.text).toContain(" · proj/canvases/v2.canvas.json · sha256:");

    // Not in the project, so the path resolves against the workspace.
    const page = await inProject("pages/x/assets/canvases/a.canvas.json");
    expect(page.isError).toBe(false);
    expect(page.text).toContain(" · pages/x/assets/canvases/a.canvas.json · sha256:");

    for (const outside of ["../../elsewhere/a.canvas.json", stray]) {
      const refused = await inProject(outside);
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain("is outside the workspace");
    }

    const byId = await (await session(bare))("standalone");
    expect(byId.isError).toBe(false);
    expect(byId.text).toContain(` · ${join(boards, "standalone.canvas.json")} · sha256:`);

    // Each --exclude folder refuses its boards, and the project's canvases/ inside it is not the boards folder.
    const excluded = await session(project, ["--exclude", project, "--exclude", elsewhere]);
    const inExcluded = await excluded("canvases/v2.canvas.json");
    expect(inExcluded.isError).toBe(true);
    expect(inExcluded.text).toContain("is inside the excluded folder");
    expect((await excluded("standalone")).isError).toBe(false);
    expect((await excluded("pages/x/assets/canvases/a.canvas.json")).isError).toBe(false);
  });

  test("stdio: an edit's APPLIED line, lint delta, and fix guidance reach what Claude Code and Codex show", async () => {
    const workspace = tempWorkspace();
    const client = new Client({ name: "canvas-mcp-stdio-test", version: "1.0.0" });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [CLI, "mcp", "--workspace", workspace],
      cwd: workspace,
      stderr: "pipe",
      env: STDIO_ENV,
    }));
    cleanups.push(() => client.close());
    // Both harnesses show structuredContent instead of the text blocks when a
    // result has it, so a result must carry text blocks only.
    const shown = (result: Awaited<ReturnType<typeof client.callTool>>) => {
      expect(result.structuredContent).toBeUndefined();
      return (result.content as Array<{ type: string; text?: string }>)
        .filter((item) => item.type === "text")
        .map((item) => item.text)
        .join("\n");
    };

    const opened = await client.callTool({ name: "canvas_open", arguments: { canvas: "v2-flow" } });
    expect(shown(opened)).toContain("OPENED · v2-flow");
    expect(shown(opened)).toContain("BOARD");
    await client.callTool({ name: "canvas_guidance", arguments: { topic: "workflow" } });

    const placed = await client.callTool({
      name: "place_shape",
      arguments: { id: "fb-shape", type: "process", at: [960, 1600] },
    });
    expect(placed.isError).toBeFalsy();
    expect(shown(placed)).toContain("APPLIED · place_shape fb-shape");

    // Dropped onto predefined-get-next-question: the overlap is the edit's one new error.
    const raised = await client.callTool({ name: "move", arguments: { id: "fb-shape", to: { x: 1917, y: 1988 } } });
    expect(raised.isError).toBeFalsy();
    expect(shown(raised)).toContain("APPLIED · move fb-shape");
    expect(shown(raised)).toMatch(/LINTS · \+1 error \(\d+ open\)/);
    expect(shown(raised)).toMatch(/\+ E\d+ covered-content: .*fb-shape.*predefined-get-next-question|\+ E\d+ covered-content: .*predefined-get-next-question.*fb-shape/);
    expect(shown(raised)).toContain("clear of");

    // Moved clear, nothing new: the resolved finding is not printed.
    const cleared = await client.callTool({ name: "move", arguments: { id: "fb-shape", to: { x: 960, y: 1600 } } });
    expect(shown(cleared)).toContain("APPLIED · move fb-shape");
    expect(shown(cleared)).toMatch(/LINTS · (clean|no new errors)/);
    expect(shown(cleared)).not.toContain("covered-content");
  });
});

describe("canvas MCP action log", () => {
  /** The environment the server reads its action log settings from, as Config. */
  async function connect(env: Record<string, string>, workspace = tempWorkspace()) {
    const server = Effect.runSync(makeCanvasMcpServer({ workspace }).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(env)),
    ));
    const client = new Client({ name: "canvas-mcp-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    cleanups.push(() => client.close());
    return client;
  }

  function logPath(): string {
    const dir = mkdtempSync(join(tmpdir(), "canvas-mcp-log-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return join(dir, "log.sqlite");
  }

  test("a call with T3CODE_THREAD_ID writes one record with that thread and tool", async () => {
    const path = logPath();
    const client = await connect({ CODECAINE_ACTION_LOG: path, T3CODE_THREAD_ID: "thread-env" });
    await client.callTool({ name: "canvas_list", arguments: {} });

    const log = openActionLog({ path });
    cleanups.push(() => log.close());
    const records = log.query({ threadId: "thread-env" });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ tool: "canvas_list", target: "-", result: "ok" });
  });

  test("canvas_open with thread_id joins the whole run to that thread without the env variable", async () => {
    const path = logPath();
    const client = await connect({ CODECAINE_ACTION_LOG: path });
    await client.callTool({ name: "canvas_open", arguments: { canvas: "v2-flow", thread_id: "thread-arg" } });
    await client.callTool({ name: "canvas_guidance", arguments: { topic: "workflow" } });
    await client.callTool({ name: "place_sticky", arguments: { id: "log-note", text: "Logged", at: [960, 1600] } });
    await client.callTool({ name: "canvas_open", arguments: { canvas: "no-such-board" } });
    await client.callTool({ name: "canvas_create", arguments: { canvas: "v2-flow", title: "Taken" } });
    await client.callTool({ name: "canvas_open", arguments: { canvas: "canvases/v2-flow.canvas.json" } });

    const log = openActionLog({ path });
    cleanups.push(() => log.close());
    const records = log.query({ threadId: "thread-arg" });
    expect(records.map((record) => [record.tool, record.target, record.result])).toEqual([
      ["canvas_open", "v2-flow", "ok"],
      ["canvas_guidance", "-", "ok"],
      ["place_sticky", "v2-flow", expect.stringMatching(/^ok/)],
      ["canvas_open", "no-such-board", "refused"],
      ["canvas_create", "v2-flow", "refused"],
      ["canvas_open", "v2-flow", "ok"],
    ]);
    expect(records.every((record) => record.snapshotId === records[1]!.snapshotId && record.snapshotId)).toBe(true);
    await client.callTool({ name: "canvas_open", arguments: { canvas: "no-such-board", thread_id: "thread-refused" } });
    expect(log.query({ threadId: "thread-refused" })).toHaveLength(0);
  });

  test("every record names the snapshot canvas_capabilities served, even after a guidance source changes", async () => {
    const path = logPath();
    const client = await connect({ CODECAINE_ACTION_LOG: path, T3CODE_THREAD_ID: "thread-snapshot" });
    const index = await client.callTool({ name: "canvas_capabilities", arguments: {} });
    const served: string = JSON.parse((index.content as Array<{ text: string }>)[0]!.text).guidance_snapshot;
    // A registry color change alters visual_vocabulary, changing the guidance a fresh process would serve.
    const { OBJECT_PREFERENCES } = await import("../../canvas/src/objects/registry");
    const entry = OBJECT_PREFERENCES[0]!;
    const original = entry.color;
    (entry as { color: string }).color = original === "blue" ? "red" : "blue";
    cleanups.push(() => { (entry as { color: string }).color = original; });
    expect(getCanvasAuthoringGuidance().snapshotId).not.toBe(served);

    await client.callTool({ name: "canvas_guidance", arguments: { topic: "workflow" } });
    await client.callTool({ name: "canvas_open", arguments: { canvas: "v2-flow" } });
    await client.callTool({ name: "place_sticky", arguments: { id: "snapshot-note", text: "Logged", at: [960, 1600] } });

    const log = openActionLog({ path });
    cleanups.push(() => log.close());
    expect(log.query({ threadId: "thread-snapshot" }).map((record) => [record.tool, record.result.split(" ")[0], record.snapshotId])).toEqual([
      ["canvas_capabilities", "ok", served],
      ["canvas_guidance", "ok", served],
      ["canvas_open", "ok", served],
      ["place_sticky", "ok", served],
    ]);
  });

  test("two opens in flight at once each log the board they opened", async () => {
    const path = logPath();
    const workspace = tempWorkspace();
    copyFileSync(join(workspace, "canvases", "v2-flow.canvas.json"), join(workspace, "canvases", "board-b.canvas.json"));
    copyFileSync(join(workspace, "canvases", "v2-flow.canvas.json"), join(workspace, "canvases", "Flow Diagram.canvas.json"));
    const client = await connect({ CODECAINE_ACTION_LOG: path }, workspace);
    await Promise.all([
      client.callTool({ name: "canvas_open", arguments: { canvas: "v2-flow", thread_id: "thread-race" } }),
      client.callTool({ name: "canvas_open", arguments: { canvas: "board-b" } }),
      client.callTool({ name: "canvas_open", arguments: { canvas: "canvases/Flow Diagram.canvas.json" } }),
    ]);
    const log = openActionLog({ path });
    cleanups.push(() => log.close());
    const opens = log.query({ threadId: "thread-race" }).map((record) => record.target).sort();
    expect(opens).toEqual(["Flow Diagram", "board-b", "v2-flow"]);
  });

  test("an edit in flight with an open logs the board it edited", async () => {
    const path = logPath();
    const workspace = tempWorkspace();
    copyFileSync(join(workspace, "canvases", "v2-flow.canvas.json"), join(workspace, "canvases", "board-b.canvas.json"));
    const client = await connect({ CODECAINE_ACTION_LOG: path }, workspace);
    await client.callTool({ name: "canvas_open", arguments: { canvas: "v2-flow", thread_id: "thread-edit-race" } });
    await client.callTool({ name: "canvas_guidance", arguments: { topic: "workflow" } });
    await Promise.all([
      client.callTool({ name: "canvas_open", arguments: { canvas: "board-b" } }),
      client.callTool({ name: "place_sticky", arguments: { id: "race-note", text: "Raced", at: [960, 1600] } }),
    ]);
    const edited = ["v2-flow", "board-b"]
      .filter((id) => readFileSync(join(workspace, "canvases", `${id}.canvas.json`), "utf8").includes("race-note"));
    expect(edited).toHaveLength(1);
    const log = openActionLog({ path });
    cleanups.push(() => log.close());
    const edit = log.query({ threadId: "thread-edit-race" }).find((record) => record.tool === "place_sticky");
    expect(edit?.target).toBe(edited[0]);
  });

  test("a failed log write never fails the tool call", async () => {
    const client = await connect({ CODECAINE_ACTION_LOG: "/dev/null/blocked/log.sqlite" });
    const result = await client.callTool({ name: "canvas_list", arguments: {} });
    expect(result.isError).toBeFalsy();
  });
});
