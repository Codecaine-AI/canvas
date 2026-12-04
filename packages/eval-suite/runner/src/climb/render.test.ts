import { describe, expect, test } from "bun:test";

import { JUDGE_PNG_MAX_EDGE } from "../../../../canvas/src/render/judge-size.ts";
import { boardExtent, layoutMetrics } from "./render.ts";

describe("climb render board extent", () => {
  test("reports the long edge and flags a board past the judge cap", () => {
    expect(boardExtent({ width: 3000.4, height: 1200 })).toEqual({ longEdge: 3000, overJudgeCap: true });
    expect(boardExtent({ width: 1200, height: JUDGE_PNG_MAX_EDGE })).toEqual({ longEdge: JUDGE_PNG_MAX_EDGE, overJudgeCap: false });
    expect(boardExtent({ width: JUDGE_PNG_MAX_EDGE + 0.4, height: 1200 })).toEqual({ longEdge: JUDGE_PNG_MAX_EDGE, overJudgeCap: true });
  });
});

describe("climb render layout metrics", () => {
  test("keep the layout numbers, round px lengths to whole px, and drop the fields the climb does not read", () => {
    const numbers = {
      wireLength: 1280.6,
      crossings: 2,
      crossingPairs: 1,
      crossingsNearSharedNodes: 1,
      sectionTraversals: 7,
      bends: 9,
      collinearOverlap: 119.5,
      crowdedEnds: 4,
      crowdedPins: 2,
      offGridEnds: 3,
      jogs: 2,
      reversals: 1,
      topCrossingPairs: [{ a: "v", b: "h", crossings: 2 }],
      topTraversals: [{ wire: "h", section: "band", run: 412.4 }],
      longestWires: [{ wire: "h", length: 900.2 }],
      blockedLabels: ["e"],
      topBendWires: [{ wire: "loop", bends: 4 }],
      topOverlapPairs: [{ a: "hp", b: "hq", overlap: 119.5 }],
      topOffGridEnds: [{ wire: "hp", end: "from" as const, lane: 48 }],
      topJogWires: [{ wire: "step", jogs: 2 }],
    };

    expect(layoutMetrics(numbers)).toEqual({
      wireLength: 1281,
      crossings: 2,
      crossingsNearSharedNodes: 1,
      sectionTraversals: 7,
      bends: 9,
      collinearOverlap: 120,
      crowdedEnds: 4,
      crowdedPins: 2,
      offGridEnds: 3,
      jogs: 2,
      reversals: 1,
      topCrossingPairs: [{ a: "v", b: "h", crossings: 2 }],
      topTraversals: [{ wire: "h", section: "band", run: 412 }],
      topBendWires: [{ wire: "loop", bends: 4 }],
      topOverlapPairs: [{ a: "hp", b: "hq", overlap: 120 }],
      topOffGridEnds: [{ wire: "hp", end: "from", lane: 48 }],
      topJogWires: [{ wire: "step", jogs: 2 }],
    });
  });
});
