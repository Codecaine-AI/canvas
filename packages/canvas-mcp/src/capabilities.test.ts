/**
 * Capabilities, topic-list, byte-cap, and core/workflow gate tests for canvas-mcp.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CORE_GUIDE_MAX_BYTES,
  FAMILY_GUIDE_MAX_BYTES,
  GUIDE_TOPIC_IDS,
  LOOKUP_TOPIC_IDS,
  getCanvasAuthoringGuidance,
} from "@codecaine-ai/canvas/authoring";
import { createCanvasService } from "./service";
import { CAPABILITIES, UNGATED, WORKFLOW_GATE } from "./guidance-manifest";

const EXPECTED_TOPICS = [...GUIDE_TOPIC_IDS, ...LOOKUP_TOPIC_IDS];

function tempWorkspace() {
  const dir = mkdtempSync(join(tmpdir(), "canvas-mcp-cap-"));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function textOf(result: Awaited<ReturnType<ReturnType<typeof createCanvasService>["call"]>>): string {
  const block = result.content.find((entry) => entry.type === "text");
  return block && block.type === "text" ? block.text : "";
}

describe("canvas_capabilities and canvas_guidance", () => {
  test("serves the 8 expected topics in order: core, 5 family guides, visual_vocabulary, state_grammar", async () => {
    const { dir, cleanup } = tempWorkspace();
    try {
      const service = createCanvasService({ workspace: dir });
      const index = JSON.parse(textOf(await service.call("canvas_capabilities", {})));
      expect(index).toMatchObject({
        protocol_version: CAPABILITIES.protocol_version,
        guidance_tool: "canvas_guidance",
        entry_tool: "canvas_open",
        completion_tools: ["canvas_check"],
      });

      const servedIds = index.topics.map((topic: { id: string }) => topic.id);
      expect(servedIds).toEqual(EXPECTED_TOPICS);

      for (const topic of index.topics as Array<{ id: string; bytes: number }>) {
        const served = textOf(await service.call("canvas_guidance", { topic: topic.id }));
        expect(topic.bytes, topic.id).toBe(Buffer.byteLength(served, "utf8"));
      }

      // Only core gates edit tools.
      expect(
        index.topics
          .filter((topic: { required_for: string[] }) => topic.required_for.length > 0)
          .map((topic: { id: string }) => topic.id),
      ).toEqual(["core"]);
      expect([...UNGATED]).toEqual([
        "canvas_capabilities",
        "canvas_list",
        "canvas_open",
        "canvas_guidance",
        "look",
        "canvas_check",
      ]);
    } finally {
      cleanup();
    }
  });

  test("enforces byte caps on served core (<= 6 KB) and family guides (<= 4 KB each)", async () => {
    const { dir, cleanup } = tempWorkspace();
    try {
      const service = createCanvasService({ workspace: dir });
      const coreText = textOf(await service.call("canvas_guidance", { topic: "core" }));
      expect(Buffer.byteLength(coreText, "utf8")).toBeLessThanOrEqual(CORE_GUIDE_MAX_BYTES);

      for (const family of GUIDE_TOPIC_IDS.filter((id) => id !== "core")) {
        const familyText = textOf(await service.call("canvas_guidance", { topic: family }));
        expect(Buffer.byteLength(familyText, "utf8"), family).toBeLessThanOrEqual(FAMILY_GUIDE_MAX_BYTES);
      }
    } finally {
      cleanup();
    }
  });

  test("workflow alias returns core guide and unlocks edit tools", async () => {
    const { dir, cleanup } = tempWorkspace();
    try {
      const service = createCanvasService({ workspace: dir });

      // Refused before reading core/workflow.
      expect(textOf(await service.call("canvas_create", { canvas: "before", title: "Before" }))).toBe(WORKFLOW_GATE);

      // Reading a non-core topic does not unlock the gate.
      await service.call("canvas_guidance", { topic: "system-map" });
      expect(textOf(await service.call("canvas_create", { canvas: "still-gated", title: "Still Gated" }))).toBe(
        WORKFLOW_GATE,
      );

      // Reading workflow alias returns identical content to core and unlocks the gate.
      const viaWorkflow = textOf(await service.call("canvas_guidance", { topic: "workflow" }));
      const viaCore = textOf(await service.call("canvas_guidance", { topic: "core" }));
      expect(viaWorkflow).toBe(viaCore);
      expect(viaWorkflow).toStartWith("# Canvas Core Guide");

      const created = textOf(await service.call("canvas_create", { canvas: "after", title: "After", family: "flow" }));
      expect(created).not.toBe(WORKFLOW_GATE);
      expect(created).toContain("FAMILY · flow");
    } finally {
      cleanup();
    }
  });

  test("getCanvasAuthoringGuidance snapshotId and topic list stay in sync", () => {
    const guidance = getCanvasAuthoringGuidance();
    expect(guidance.topics.map((t) => t.id)).toEqual(EXPECTED_TOPICS);
    expect(guidance.snapshotId).toStartWith("sha256:");
  });
});
