/**
 * The stdio MCP server: `createCanvasService` behind the SDK's low-level
 * `Server`. The server is in-process — one canvas service per client
 * connection, no daemon — so the toolkit runs in the same process that
 * answers the call and writes the canvas file directly.
 *
 * `serveStdio` is the program `canvas mcp` runs under the CLI's one runner.
 * Each request handler runs its Effect with the services the server was
 * built with, so the handlers read the same Config source as the program.
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { activeBackend } from "@codecaine-ai/text-measure/headless";
import { defaultPath, newRunId, openActionLog, type ActionLog } from "@codecaine-ai/action-log";
import { Config, Console, Data, Effect, Option } from "effect";
import { resolve } from "node:path";

import { version } from "../package.json";
import { type CanvasServiceOptions, type CanvasToolResult, createCanvasService, loadHarfBuzz } from "./service";

/**
 * The canvas prompt block. MCP clients get it as the server instructions at initialize, and `cli.ts instructions`
 * prints it for agent-config. It says when to use the canvas tools and which tool to call first. The rules live in
 * canvas_guidance topics. At most 12 lines and 800 bytes (mcp.test.ts).
 */
export const INSTRUCTIONS = [
  "Use the canvas tools to read and edit Codecaine Canvas boards. Never write a .canvas.json file directly.",
  "Call canvas_capabilities once per thread before the first canvas tool, for the tools, topics and gates.",
  'Read canvas_guidance topic "core" (or alias "workflow") before your first edit. Every edit tool is refused until then.',
  "Open a board with canvas_open, or start one with canvas_create. Each edit saves at once.",
  "Read the matching family guide (system-map, flow, hierarchy, state-machine, or data-model) before you lay out a board.",
  "Call canvas_check before you call a board done.",
  "After an error, context compaction or a stale result, call canvas_capabilities again and re-read the topics you need.",
].join("\n");

/**
 * The target a call acted on: the board the result names in `_meta.canvasId` (a successful open
 * or create, or an edit or check), the requested id or path when the open or create was refused,
 * the board that was active when a failed edit started, or "-" when the call has no board. Calls
 * can interleave, so nothing here reads the active board after the call.
 */
function targetOf(name: string, args: unknown, result: CanvasToolResult, activeBefore: string | undefined): string {
  if (name === "canvas_capabilities" || name === "canvas_list" || name === "canvas_guidance") return "-";
  if (result._meta?.canvasId) return result._meta.canvasId;
  if (name === "canvas_open" || name === "canvas_create") {
    const raw = (args as { canvas?: unknown })?.canvas;
    return typeof raw === "string" && raw.trim() ? raw.trim() : "-";
  }
  return activeBefore ?? "-";
}

/** "refused", or "ok" plus the LINTS line when the text has one. Refusal text stays out, because it can echo the call's payload. */
function summarize(result: { isError?: boolean; content: Array<{ type: string; text?: string }> }): string {
  if (result.isError) return "refused";
  const lines = result.content.filter((part) => part.type === "text").flatMap((part) => (part.text ?? "").split("\n"));
  const lints = lines.find((line) => line.startsWith("LINTS · "));
  return lints && !lints.startsWith("LINTS · clean") ? `ok · ${lints}` : "ok";
}

/** text-measure's HarfBuzz backend did not load. The server never answers with approximate widths. */
class MeasureBackendFailed extends Data.TaggedError("MeasureBackendFailed")<{ readonly cause: unknown }> {
  override get message(): string {
    return this.cause instanceof Error ? this.cause.message : String(this.cause);
  }
}

/** HarfBuzz loaded, but another backend is the active one. */
class HarfBuzzInactive extends Data.TaggedError("HarfBuzzInactive")<{ readonly backend: string }> {
  override get message(): string {
    return `text-measure: HarfBuzz did not become the active backend (${this.backend} is)`;
  }
}

/** The stdio transport did not connect. */
class TransportFailed extends Data.TaggedError("TransportFailed")<{ readonly cause: unknown }> {
  override get message(): string {
    return this.cause instanceof Error ? this.cause.message : String(this.cause);
  }
}

/** An action log record was not written. The tool call still returns its result. */
class ActionLogWriteFailed extends Data.TaggedError("ActionLogWriteFailed")<{ readonly cause: unknown }> {
  override get message(): string {
    return this.cause instanceof Error ? this.cause.message : String(this.cause);
  }
}

/**
 * Who the server serves and where it logs. The harness sets T3CODE_THREAD_ID and AI_AGENT (Claude
 * Code under T3 Code; Codex sets neither). CODECAINE_ACTION_LOG moves the log, else the action
 * log's own default path.
 */
const ActionLogSettings = Config.all({
  path: Config.option(Config.String("CODECAINE_ACTION_LOG")),
  threadId: Config.option(Config.String("T3CODE_THREAD_ID")),
  agent: Config.option(Config.String("AI_AGENT")),
});

/** Build the MCP server for one workspace without connecting a transport (tests connect their own). */
export const makeCanvasMcpServer = Effect.fn("canvas.mcp.make")(function* (options: CanvasServiceOptions) {
  const settings = yield* ActionLogSettings;
  const logPath = Option.getOrElse(settings.path, () => defaultPath({}));
  const threadId = Option.getOrNull(settings.threadId);
  const agent = Option.getOrElse(settings.agent, () => "canvas-mcp");
  // The one runner of every request handler: the services this server was built with.
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  const service = createCanvasService({ ...options, workspace: resolve(options.workspace) });
  const server = new Server(
    { name: "canvas", version },
    { capabilities: { tools: {}, resources: {} }, instructions: INSTRUCTIONS },
  );
  const runId = newRunId();
  let log: ActionLog | undefined;

  /** Record one call. The service pins one guidance snapshot per process, so every record names the guidance it served. */
  const record = (name: string, args: Record<string, unknown>, result: CanvasToolResult, activeBefore: string | undefined) =>
    Effect.try({
      try: () => {
        log ??= openActionLog({ path: logPath });
        const threadArg = args.thread_id;
        if (name === "canvas_open" && !result.isError && typeof threadArg === "string" && threadArg) log.bindThread(runId, threadArg);
        log.record({
          runId,
          threadId,
          agent,
          tool: name,
          target: targetOf(name, args, result, activeBefore),
          result: summarize(result),
          snapshotId: service.guidanceSnapshot(),
          at: new Date(),
        });
      },
      catch: (cause) => new ActionLogWriteFailed({ cause }),
    }).pipe(
      Effect.catchTag("ActionLogWriteFailed", (error) => Console.error(`canvas-mcp: action log write failed: ${error.message}`)),
    );

  const callTool = Effect.fn("canvas.mcp.callTool")(function* (name: string, args: Record<string, unknown>) {
    const activeBefore = service.activeCanvas()?.canvasId;
    const result = yield* service.callEffect(name, args);
    yield* record(name, args, result, activeBefore);
    return result;
  });

  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: service.listTools() }));
  server.setRequestHandler(ListResourcesRequestSchema, () => ({ resources: service.listResources() }));
  server.setRequestHandler(ReadResourceRequestSchema, (request) =>
    run(service.readResourceEffect(request.params.uri).pipe(Effect.map((contents) => ({ contents: [contents] })))));
  server.setRequestHandler(CallToolRequestSchema, (request) =>
    run(callTool(request.params.name, request.params.arguments ?? {})));
  return server;
});

/** Sync facade of `makeCanvasMcpServer`: Config comes from the process environment. */
export function createCanvasMcpServer(options: CanvasServiceOptions): Server {
  return Effect.runSync(makeCanvasMcpServer(options));
}

/**
 * Connect the server to stdio. Loads text-measure's exact HarfBuzz backend
 * first (lints, text fit and renders measure through it); a failure means a
 * broken install and fails, so the server never answers with approximate widths.
 */
const connectStdio = Effect.fn("canvas.mcp.connectStdio")(function* (options: CanvasServiceOptions) {
  yield* loadHarfBuzz((cause) => new MeasureBackendFailed({ cause }));
  const backend = activeBackend();
  if (!backend.exact) return yield* new HarfBuzzInactive({ backend: backend.name });
  const server = yield* makeCanvasMcpServer(options);
  yield* Effect.tryPromise({
    try: () => server.connect(new StdioServerTransport()),
    catch: (cause) => new TransportFailed({ cause }),
  });
  return server;
});

/** Promise facade of the stdio connect: resolves with the connected server. */
export function startMcp(options: CanvasServiceOptions): Promise<Server> {
  return Effect.runPromise(connectStdio(options));
}

/** Serve the canvas tools over stdio until the client disconnects: stdin ends or the transport closes. */
export const serveStdio = Effect.fn("canvas.mcp.serveStdio")(function* (options: CanvasServiceOptions) {
  const server = yield* Effect.acquireRelease(
    connectStdio(options),
    (server) => Effect.tryPromise(() => server.close()).pipe(Effect.ignore),
  );
  yield* Effect.callback<void>((resume) => {
    const done = () => resume(Effect.void);
    if (process.stdin.readableEnded) return done();
    process.stdin.once("end", done);
    process.stdin.once("close", done);
    server.onclose = done;
    return Effect.sync(() => {
      process.stdin.off("end", done);
      process.stdin.off("close", done);
    });
  });
}, Effect.scoped);
