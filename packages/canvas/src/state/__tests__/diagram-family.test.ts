import { describe, expect, it } from "bun:test";
import { diffDocuments } from "../../board/doc-diff";
import { applyOperationToDraft } from "../../session/apply-ops";
import { createInteractiveCanvasState, reduceInteractiveCanvasState } from "../actions";
import type { InteractiveCanvasDocument } from "../schema";
import { CANVAS_DIAGRAM_FAMILIES, validateInteractiveCanvasDocument } from "../schema";

function makeDocument(extra: Record<string, unknown> = {}): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "family-test",
    mode: "diagram",
    objects: [],
    connections: [],
    ...extra,
  } as InteractiveCanvasDocument;
}

describe("board diagram family", () => {
  it("keeps every valid family through validation and a JSON round trip", () => {
    for (const family of CANVAS_DIAGRAM_FAMILIES) {
      const result = validateInteractiveCanvasDocument(makeDocument({ family }));
      if (!result.ok) throw new Error("expected a valid document");
      expect(result.warnings).toBeUndefined();
      expect(result.document.family).toBe(family);
      const again = validateInteractiveCanvasDocument(JSON.parse(JSON.stringify(result.document)));
      if (!again.ok) throw new Error("expected a valid document");
      expect(again.document.family).toBe(family);
    }
  });

  it("loads a board without a family unchanged, with no family key", () => {
    const result = validateInteractiveCanvasDocument(makeDocument());
    if (!result.ok) throw new Error("expected a valid document");
    expect(result.warnings).toBeUndefined();
    expect("family" in result.document).toBe(false);
  });

  it("drops an unknown family with a warning and still loads the board", () => {
    for (const family of ["sequence", 7, null]) {
      const result = validateInteractiveCanvasDocument(makeDocument({ family }));
      if (!result.ok) throw new Error("expected a valid document");
      expect("family" in result.document).toBe(false);
      expect(result.warnings).toEqual([
        { path: "$.family", message: `Unknown diagram family ${JSON.stringify(family)}; it was dropped.` },
      ]);
    }
  });

  it("sets and clears the family through updateBoardMeta as one agent history entry", () => {
    const state = createInteractiveCanvasState(makeDocument());
    const set = reduceInteractiveCanvasState(state, {
      type: "canvas.applyAgentPatch",
      operations: [{ type: "updateBoardMeta", meta: { family: "flow" } }],
    });
    expect(set.document.family).toBe("flow");
    expect(set.history.past).toEqual([state.document]);

    // An omitted key leaves the family alone: no change, no history entry.
    const untouched = reduceInteractiveCanvasState(set, {
      type: "canvas.applyAgentPatch",
      operations: [{ type: "updateBoardMeta", meta: {} }],
    });
    expect(untouched.document.family).toBe("flow");

    // null is the wire spelling of a clear.
    const cleared = reduceInteractiveCanvasState(set, {
      type: "canvas.applyAgentPatch",
      operations: [{ type: "updateBoardMeta", meta: { family: null } }],
    });
    expect("family" in cleared.document).toBe(false);
  });

  it("diffs a family change to updateBoardMeta, and the draft applier replays it", () => {
    const baseline = makeDocument();
    const draft = makeDocument({ family: "state-machine" });
    const operations = diffDocuments(baseline, draft);
    expect(operations).toEqual([{ type: "updateBoardMeta", meta: { family: "state-machine" } }]);
    expect(applyOperationToDraft(baseline, operations[0]!).document.family).toBe("state-machine");

    const clear = diffDocuments(draft, baseline);
    expect(clear).toEqual([{ type: "updateBoardMeta", meta: { family: null } }]);
    expect("family" in applyOperationToDraft(draft, clear[0]!).document).toBe(false);
  });
});
