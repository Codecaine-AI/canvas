import { describe, expect, test } from "bun:test";

import { viewSections } from "./view.ts";

const section = (id: string, parentId: string | null = null) => ({ id, type: "section", parentId });
const node = (id: string, parentId: string | null = null) => ({ id, type: "rect", parentId });

describe("judge view sections", () => {
  test("crops each top-level section, not nested ones or nodes", () => {
    const objects = [section("api"), section("store"), section("cache", "store"), node("loose")];
    expect(viewSections(objects).map((s) => s.id)).toEqual(["api", "store"]);
  });

  test("steps inside page frames that hold the whole board", () => {
    const objects = [section("page"), section("frame", "page"), section("api", "frame"), section("store", "frame"), node("a", "api")];
    expect(viewSections(objects).map((s) => s.id)).toEqual(["api", "store"]);
  });

  test("keeps a lone section that holds no sections", () => {
    expect(viewSections([section("only"), node("a", "only")]).map((s) => s.id)).toEqual(["only"]);
  });
});
