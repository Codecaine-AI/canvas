import { describe, expect, test } from "bun:test";

import { applyOperationToDraft } from "../apply-ops";
import { box, makeDocument } from "./synthetic";

describe("draft ops: a self-loop", () => {
  test("addConnection from an object to itself is applied, not skipped", () => {
    const baseline = makeDocument([box("idle", 0, 0, 160, 80, "process")]);

    const applied = applyOperationToDraft(
      baseline,
      {
        type: "addConnection",
        connection: { id: "retry", from: { objectId: "idle" }, to: { objectId: "idle" }, label: "retry" },
      },
      "add retry",
    );

    expect(applied.summary).not.toContain("skipped");
    expect(applied.document.connections).toEqual([
      expect.objectContaining({ id: "retry", from: { objectId: "idle" }, to: { objectId: "idle" }, label: "retry" }),
    ]);
  });
});
