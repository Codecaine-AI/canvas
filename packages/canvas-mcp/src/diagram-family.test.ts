/**
 * The board's diagram family through the service's tool calls: canvas_create
 * sets it, and describe_board prints it only when the board has one.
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

async function workflowService() {
  const workspace = mkdtempSync(join(tmpdir(), "canvas-mcp-family-"));
  dirs.push(workspace);
  const service = createCanvasService({ workspace });
  await service.call("canvas_guidance", { topic: "workflow" });
  return { service, workspace };
}

function textOf(result: CanvasToolResult): string {
  return result.content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n");
}

describe("board diagram family", () => {
  test("canvas_create saves the family, and describe_board prints it", async () => {
    const { service, workspace } = await workflowService();
    const created = await service.call("canvas_create", { canvas: "orders", title: "Orders", family: "flow" });
    expect(created.isError).toBeFalsy();
    expect(textOf(created)).toContain("FAMILY · flow");
    const saved = JSON.parse(readFileSync(join(workspace, "canvases", "orders.canvas.json"), "utf8"));
    expect(saved.family).toBe("flow");

    const described = await service.call("describe_board", { description: "# Orders" });
    expect(described.isError).toBeFalsy();
    expect(textOf(described).split("\n")).toContain("FAMILY · flow");
  });

  test("a board without a family saves no family key and prints no FAMILY line", async () => {
    const { service, workspace } = await workflowService();
    await service.call("canvas_create", { canvas: "plain", title: "Plain" });
    const saved = JSON.parse(readFileSync(join(workspace, "canvases", "plain.canvas.json"), "utf8"));
    expect("family" in saved).toBe(false);

    const described = await service.call("describe_board", { description: "# Plain" });
    expect(described.isError).toBeFalsy();
    expect(textOf(described)).not.toContain("FAMILY");
  });

  test("canvas_create refuses an unknown family and writes no file", async () => {
    const { service, workspace } = await workflowService();
    const refused = await service.call("canvas_create", { canvas: "odd", title: "Odd", family: "sequence" });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("family \"sequence\" is not one of system-map, flow, hierarchy, state-machine, data-model");
    expect(() => readFileSync(join(workspace, "canvases", "odd.canvas.json"))).toThrow();
  });

  test("update_board_meta sets and clears family on the open board", async () => {
    const { service, workspace } = await workflowService();
    await service.call("canvas_create", { canvas: "meta-test", title: "Meta Test" });

    const setRes = await service.call("update_board_meta", { family: "state-machine" });
    expect(setRes.isError).toBeFalsy();
    expect(textOf(setRes)).toContain("FAMILY · state-machine");
    const saved1 = JSON.parse(readFileSync(join(workspace, "canvases", "meta-test.canvas.json"), "utf8"));
    expect(saved1.family).toBe("state-machine");

    const clearRes = await service.call("update_board_meta", { family: null });
    expect(clearRes.isError).toBeFalsy();
    expect(textOf(clearRes)).not.toContain("FAMILY ·");
    const saved2 = JSON.parse(readFileSync(join(workspace, "canvases", "meta-test.canvas.json"), "utf8"));
    expect("family" in saved2).toBe(false);
  });

  test("update_board_meta refuses a conflicted board changed on disk", async () => {
    const { service, workspace } = await workflowService();
    await service.call("canvas_create", { canvas: "conflict-meta", title: "Conflict Meta", family: "flow" });
    const other = createCanvasService({ workspace });
    await other.call("canvas_guidance", { topic: "workflow" });
    await other.call("canvas_open", { canvas: "conflict-meta" });
    await other.call("update_board_meta", { family: "system-map" });

    const stale = await service.call("update_board_meta", { family: "hierarchy" });
    expect(stale.isError).toBe(true);
    expect(textOf(stale)).toContain("changed on disk since it was opened");
    const saved = JSON.parse(readFileSync(join(workspace, "canvases", "conflict-meta.canvas.json"), "utf8"));
    expect(saved.family).toBe("system-map");
  });
});
