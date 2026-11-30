// Called from preflight.py after it has confined the environment and fixture roots.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { Writable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { OPEN_TOOLS } from "@codecaine-ai/canvas/authoring";
import { createCanvasMcpServer } from "../../packages/canvas-mcp/src/mcp";
import { CANVAS_STYLE_ROUTE, createCanvasFileApiHandler } from "../../packages/studio/server/canvas-file-api";
import { createEvalsApiHandler } from "../../packages/studio/server/evals-api";
import { runFileUrl } from "../../packages/studio/src/_components/EvalsPage/utils";

function digest(bytes) {
  return { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

async function get(handler, url, headers = {}, expected = 200) {
  const chunks = [];
  const responseHeaders = {};
  const body = await new Promise((resolve, reject) => {
    const res = new Writable({
      write(chunk, _, done) { chunks.push(chunk); done(); },
    });
    res.setHeader = (name, value) => { responseHeaders[name.toLowerCase()] = value; };
    res.on("finish", () => {
      if (res.statusCode !== expected) reject(new Error(`${url}: ${res.statusCode} (expected ${expected})`));
      else resolve(Buffer.concat(chunks));
    });
    res.on("error", reject);
    handler({ method: "GET", url, headers }, res, () => reject(new Error(`Unhandled GET ${url}`)));
  });
  const type = responseHeaders["content-type"] ?? "";
  return {
    status: expected, headers: responseHeaders,
    body: type.includes("json") ? JSON.parse(body) : type.startsWith("text/") ? body.toString() : digest(body),
  };
}

export function serializeCapture(http, mcp) {
  const records = {};
  for (const [key, result] of Object.entries(mcp)) {
    if (Array.isArray(result.content)) {
      const content = result.content.map(item => item.type === "image" && typeof item.data === "string"
        ? { ...item, data: digest(Buffer.from(item.data, "base64")) } : item);
      records[key] = { ...result, content };
    } else if (Array.isArray(result.contents)) {
      const contents = result.contents.map(item => typeof item.blob === "string"
        ? { ...item, blob: digest(Buffer.from(item.blob, "base64")) } : item);
      records[key] = { ...result, contents };
    } else {
      records[key] = result;
    }
  }
  return JSON.stringify({ http, mcp: records }, null, 2);
}

export async function capture(project) {
  const canvasesDir = join(project, "canvases");
  const runsDir = join(project, "runs");
  const boards = createCanvasFileApiHandler({ canvasesDir });
  const evals = createEvalsApiHandler({ runsDir });
  const http = {};
  const list = await get(boards, "/api/canvases");
  http["/api/canvases"] = list;
  http[CANVAS_STYLE_ROUTE] = await get(boards, CANVAS_STYLE_ROUTE);
  assert.equal(list.body.canvases.length, 1);
  const board = list.body.canvases[0].id;
  const boardUrl = `/api/canvases/${encodeURIComponent(board)}`;
  http[boardUrl] = await get(boards, boardUrl);
  const view = http[boardUrl].body.canvas.objects.find(o => o.type === "section").id;
  const svg = boardUrl + "/preview.svg";
  http[svg] = await get(boards, svg);
  http[svg + " (cached)"] = await get(boards, svg, { "if-none-match": http[svg].headers.etag }, 304);
  const runs = "/api/evals/runs";
  http[runs] = await get(evals, runs);
  assert.ok(http[runs].body.runs.length);
  for (const { run_id: id } of http[runs].body.runs) {
    const detail = runs + "/" + encodeURIComponent(id);
    http[detail] = await get(evals, detail);
    const files = readdirSync(join(runsDir, id), { recursive: true, withFileTypes: true })
      .filter(file => file.isFile())
      .map(file => join(file.parentPath, file.name).slice(join(runsDir, id).length + 1))
      .sort();
    for (const path of files) {
      const url = runFileUrl(id, ...path.split("/"));
      http[url] = await get(evals, url);
    }
  }

  const client = new Client({ name: "canvas-read-capture", version: "1" });
  const server = createCanvasMcpServer({ workspace: project, canvasesDir });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const mcp = {};
  const called = new Set();
  async function call(name, args = {}) {
    assert.ok(OPEN_TOOLS.includes(name));
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result.content));
    called.add(name);
    mcp[name + (Object.keys(args).length ? " " + JSON.stringify(args) : "")] = result;
    return result;
  }
  try {
    mcp.initialize = { version: client.getServerVersion(), instructions: client.getInstructions(),
      capabilities: client.getServerCapabilities() };
    mcp["tools/list"] = await client.listTools();
    const caps = await call("canvas_capabilities");
    const index = JSON.parse(caps.content[0].text);
    assert.equal(index.scope.workspace, project);
    index.scope.workspace = "<fixture-workspace>";
    caps.content[0].text = JSON.stringify(index);
    await call("canvas_list");
    await call("canvas_open", { canvas: board });
    await call("canvas_guidance");
    for (const { id } of index.topics) await call("canvas_guidance", { topic: id });
    await call("look", { view });
    await call("canvas_check");
    assert.deepEqual(called, new Set(OPEN_TOOLS));
    const resources = await client.listResources();
    mcp["resources/list"] = resources;
    for (const { uri } of resources.resources) mcp[uri] = await client.readResource({ uri });
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
  console.log(serializeCapture(http, mcp));
}
