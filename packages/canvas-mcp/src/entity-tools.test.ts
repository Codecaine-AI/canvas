/**
 * A data-model board drawn only through the service's tool calls, as an agent
 * draws it: entity cards, rows, row wires with cardinality, a self-loop and
 * the board's cardinality notation. Each case reads the saved file, because
 * every applied edit must land on disk as the tool reported it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createCanvasService, type CanvasToolResult } from "./service";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function textOf(result: CanvasToolResult): string {
  return result.content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n");
}

/** A service that read topic workflow, with a new board `id` open. */
async function boardService(id: string, create: Record<string, unknown> = {}) {
  const workspace = mkdtempSync(join(tmpdir(), "canvas-mcp-entity-"));
  dirs.push(workspace);
  const service = createCanvasService({ workspace });
  await service.call("canvas_guidance", { topic: "workflow" });
  const created = await service.call("canvas_create", { canvas: id, title: "Runs", ...create });
  expect(created.isError, textOf(created)).toBeFalsy();
  const path = join(workspace, "canvases", `${id}.canvas.json`);
  const saved = () => JSON.parse(readFileSync(path, "utf8"));
  /** One tool call that must apply and save. */
  const apply = async (tool: string, args: Record<string, unknown>) => {
    const result = await service.call(tool, args);
    const text = textOf(result);
    expect(result.isError, text).toBeFalsy();
    expect(text).toContain("SAVED · ");
    return text;
  };
  return { service, workspace, path, saved, apply };
}

const RUNS = {
  id: "runs",
  text: "agent_runs",
  at: [120, 160],
  stereotype: "table",
  rows: [
    { name: "id", type: "text", key: "PK" },
    { name: "parent_run_id", type: "text", key: "FK", optional: true },
  ],
};
const SESSIONS = {
  id: "sessions",
  text: "harness_sessions",
  at: [640, 160],
  rows: [{ name: "id", type: "text", key: "PK" }, { name: "run_id", type: "text", key: "FK" }],
};

describe("entity cards through the canvas service", () => {
  test("tools/list offers place_entity and edit_rows, and the row and cardinality arguments of the edge tools", async () => {
    const { service } = await boardService("listed");
    const tools = new Map(service.listTools().map((tool) => [tool.name, tool]));
    const properties = (name: string, ...path: string[]) => {
      let node = tools.get(name)!.inputSchema as { properties?: Record<string, unknown> };
      for (const key of path) node = node.properties![key] as { properties?: Record<string, unknown> };
      return Object.keys(node.properties ?? {});
    };

    expect(properties("place_entity")).toEqual(
      ["id", "text", "at", "rows", "stereotype", "methods", "collapsed", "stateShapeRef"],
    );
    expect(properties("edit_rows")).toEqual(
      ["id", "remove", "update", "add", "move", "collapsed", "stereotype", "methods"],
    );
    expect(properties("connect")).toContain("cardinality");
    expect(properties("connect", "from")).toEqual(["objectId", "rowId", "anchor", "position"]);
    expect(properties("change_connection", "patch", "to")).toContain("rowId");
    expect(properties("style_edge", "patch")).toEqual(["style", "arrow", "cardinality"]);
    expect(properties("update_board_meta")).toEqual(["family", "cardinalityNotation"]);
    expect(properties("canvas_create")).toContain("cardinalityNotation");
  });

  test("place_entity and edit_rows save the card, its rows and its collapsed state", async () => {
    const { saved, apply } = await boardService("cards");

    const placed = await apply("place_entity", RUNS);
    expect(placed).toContain('APPLIED · place_entity runs 120,160');
    expect(placed).toContain('"agent_runs" · 2 rows');
    // The file holds the card as the tool reported it: the save derived nothing else.
    expect(placed).not.toContain("NOTE · the saved file differs");
    expect(saved().objects.find((object: any) => object.id === "runs")).toMatchObject({
      type: "entity",
      text: "agent_runs",
      stereotype: "table",
      rows: [
        { id: "id", name: "id", type: "text", key: "PK" },
        { id: "parent_run_id", name: "parent_run_id", type: "text", key: "FK", optional: true },
      ],
    });

    const edited = await apply("edit_rows", {
      id: "runs",
      update: [{ row: "parent_run_id", name: "parent_id" }],
      add: [{ name: "status", type: '"open" | "done"' }],
      move: [{ row: "status", before: "parent_run_id" }],
      collapsed: true,
    });
    expect(edited).toContain("runs  + row status status: \"open\" | \"done\"");
    expect(edited).toContain("runs  collapsed false → true");
    const runs = saved().objects.find((object: any) => object.id === "runs");
    expect(runs.rows.map((row: any) => `${row.id}=${row.name}`)).toEqual(
      ["id=id", "status=status", "parent_run_id=parent_id"],
    );
    expect(runs.collapsed).toBe(true);
    // The pill: one line high.
    expect(runs.geometry.height).toBe(32);

    await apply("edit_rows", { id: "runs", collapsed: false });
    expect("collapsed" in saved().objects.find((object: any) => object.id === "runs")).toBe(false);
  });

  test("connect saves row ends with cardinality and a row self-loop, and the edge tools change them", async () => {
    const { service, saved, apply } = await boardService("wires");
    await apply("place_entity", RUNS);
    await apply("place_entity", SESSIONS);

    const owns = await apply("connect", {
      id: "owns",
      from: { objectId: "sessions", rowId: "run_id", anchor: "left" },
      to: { objectId: "runs", rowId: "id", anchor: "right" },
      cardinality: { from: "0..*", to: "1" },
    });
    expect(owns).toContain("APPLIED · connect owns sessions.run_id→runs.id 0..*→1");
    const recursive = await apply("connect", {
      id: "parent",
      from: { objectId: "runs", rowId: "parent_run_id" },
      to: { objectId: "runs", rowId: "id" },
      cardinality: { from: "0..*", to: "0..1" },
      label: "parent",
    });
    // A self-loop is routed, not refused, and it is not a broken wire.
    expect(recursive).toContain("ROUTES");
    expect(recursive).toMatch(/parent {2}anchors (left→left|right→right)/);

    expect(saved().connections).toMatchObject([
      {
        id: "owns",
        from: { objectId: "sessions", rowId: "run_id", anchor: "left" },
        to: { objectId: "runs", rowId: "id", anchor: "right" },
        cardinality: { from: "0..*", to: "1" },
        // The marks say how the ends relate, so the saved edge draws no arrowhead.
        arrow: "none",
      },
      {
        id: "parent",
        from: { objectId: "runs", rowId: "parent_run_id" },
        to: { objectId: "runs", rowId: "id" },
        label: "parent",
        cardinality: { from: "0..*", to: "0..1" },
      },
    ]);

    await apply("style_edge", { id: "owns", patch: { cardinality: { from: "1..*" } } });
    await apply("change_connection", { id: "owns", patch: { to: { objectId: "runs", rowId: "parent_run_id" } } });
    const ownsSaved = saved().connections.find((connection: any) => connection.id === "owns");
    expect(ownsSaved.cardinality).toEqual({ from: "1..*", to: "1" });
    expect(ownsSaved.to).toEqual({ objectId: "runs", rowId: "parent_run_id" });

    const refused = await service.call("connect", {
      id: "bad",
      from: { objectId: "sessions", rowId: "ghost" },
      to: { objectId: "runs" },
    });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toBe(
      'ERROR · connect — from.rowId "ghost" is not a row of "sessions" — its rows are id, run_id.',
    );
    expect(saved().connections.map((connection: any) => connection.id)).toEqual(["owns", "parent"]);

    const check = textOf(await service.call("canvas_check", {}));
    expect(check).toContain("0 errors");
  });

  test("a state self-loop saves through connect and survives a reopen", async () => {
    const { service, saved, apply } = await boardService("states", { family: "state-machine" });
    await apply("place_shape", { id: "running", type: "rectangle", text: "Running", at: [200, 200] });

    const loop = await apply("connect", {
      id: "heartbeat",
      from: { objectId: "running" },
      to: { objectId: "running" },
      label: "heartbeat",
    });
    expect(loop).toContain("+ heartbeat  running → running");
    expect(saved().connections).toMatchObject([
      { id: "heartbeat", from: { objectId: "running" }, to: { objectId: "running" }, label: "heartbeat" },
    ]);

    const reopened = textOf(await service.call("canvas_open", { canvas: "states" }));
    expect(reopened).not.toContain("BROKEN WIRES");
    expect(reopened).toContain('heartbeat running→running "heartbeat"');
  });

  test("update_board_meta sets and clears cardinalityNotation, and the digest and describe_board print the model", async () => {
    const { service, saved, apply } = await boardService("notation", { family: "data-model", cardinalityNotation: "text" });
    expect(saved().cardinalityNotation).toBe("text");
    await apply("place_entity", RUNS);
    await apply("place_entity", SESSIONS);
    await apply("connect", {
      id: "owns",
      from: { objectId: "sessions", rowId: "run_id" },
      to: { objectId: "runs", rowId: "id" },
      cardinality: { from: "0..*", to: "1" },
    });

    const set = await service.call("update_board_meta", { cardinalityNotation: "crows-foot" });
    expect(textOf(set).split("\n").slice(0, 3)).toEqual([
      "APPLIED · cardinalityNotation=crows-foot",
      "FAMILY · data-model",
      "CARDINALITY · crows-foot",
    ]);
    expect(saved().cardinalityNotation).toBe("crows-foot");
    // The family was not named, so it stays, and so does the board.
    expect(saved().family).toBe("data-model");
    expect(saved().connections).toHaveLength(1);

    const opened = textOf(await service.call("canvas_open", { canvas: "notation" }));
    expect(opened).toContain("BOARD · cardinalityNotation=crows-foot");
    expect(opened).toContain('runs entity "agent_runs" 120,160');
    expect(opened).toContain("rows=2 stereotype=\"table\"");
    expect(opened).toContain("· parent_run_id FK parent_run_id?: text");
    expect(opened).toContain("owns sessions→runs — arrow=none row=run_id→id cardinality=0..*→1");

    const described = textOf(await service.call("describe_board", { description: "# Runs and sessions" }));
    const lines = described.split("\n");
    expect(lines).toContain("FAMILY · data-model");
    expect(lines).toContain("CARDINALITY · crows-foot");
    expect(lines).toContain("ENTITIES · 2 cards");
    expect(lines).toContain("    · run_id FK run_id: text");
    expect(lines).toContain("ENTITY EDGES · 1 edge");
    expect(lines).toContain("  owns sessions→runs — arrow=none row=run_id→id cardinality=0..*→1");

    const refused = await service.call("update_board_meta", { cardinalityNotation: "chen" });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toBe(
      'update_board_meta rejected: cardinalityNotation "chen" is not one of text, crows-foot.',
    );
    expect(saved().cardinalityNotation).toBe("crows-foot");

    const cleared = await service.call("update_board_meta", { cardinalityNotation: null, family: "data-model" });
    expect(textOf(cleared).split("\n")[0]).toBe("APPLIED · family=data-model · cleared cardinalityNotation");
    expect(textOf(cleared)).not.toContain("CARDINALITY ·");
    expect("cardinalityNotation" in saved()).toBe(false);
  });

  test("update_board_meta refuses a notation change on a board another process saved, and leaves that save", async () => {
    const { service, workspace, saved } = await boardService("shared");
    const other = createCanvasService({ workspace });
    await other.call("canvas_guidance", { topic: "workflow" });
    await other.call("canvas_open", { canvas: "shared" });
    await other.call("update_board_meta", { cardinalityNotation: "text" });

    const stale = await service.call("update_board_meta", { cardinalityNotation: "crows-foot" });

    expect(stale.isError).toBe(true);
    expect(textOf(stale)).toContain("changed on disk since it was opened");
    expect(saved().cardinalityNotation).toBe("text");
  });
});
