import { describe, expect, test } from "bun:test";
import { Effect } from "effect";

import { drawerPrompt, parallelLimit } from "./draw.ts";
import { briefFamily, drawDirName, parseDrawDir } from "./paths.ts";

describe("climb draw --parallel", () => {
  test.each([
    [undefined, 16],
    ["1", 1],
    ["16", 16],
  ])("accepts %p as %p drawers", (value, limit) => {
    expect(Effect.runSync(parallelLimit(value))).toBe(limit);
  });

  test.each(["0", "17", "2.5", "many"])("refuses %p", (value) => {
    expect(Effect.runSync(Effect.flip(parallelLimit(value))).message).toBe("--parallel must be a whole number from 1 to 16");
  });
});

describe("climb draw folders per draw", () => {
  test.each([
    ["kb-state-chart", 1, "kb-state-chart"],
    ["kb-state-chart", 2, "kb-state-chart--2"],
    ["kb-state-chart", 12, "kb-state-chart--12"],
  ])("draw %p #%p lives in %p and reads back", (brief, draw, name) => {
    expect(drawDirName(brief, draw)).toBe(name);
    expect(parseDrawDir(name)).toEqual({ brief, draw });
  });

  test("a frozen set name carries draw 1 explicitly", () => {
    expect(parseDrawDir("kb-state-chart--1")).toEqual({ brief: "kb-state-chart", draw: 1 });
  });
});

describe("climb draw family", () => {
  test("every climb brief declares its family, and the drawer is told to create the board with it", () => {
    expect(Effect.runSync(briefFamily("trace-store-today"))).toBe("data-model");
    expect(Effect.runSync(briefFamily("kb-ownership-map"))).toBe("hierarchy");
    expect(drawerPrompt("trace-store-today", "Brief.", "data-model"))
      .toContain('canvas_create, canvas id "trace-store-today" and family "data-model"');
  });
});
