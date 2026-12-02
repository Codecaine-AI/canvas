import { afterEach, describe, expect, it } from "bun:test";
import type { View } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Exit, Schema, Scope } from "effect";
import { FIGJAM_CANVAS_STYLE } from "../../theme/canvas-style";
import { resolveObjectRoleColors } from "../object-shell";
import { objectDefForType } from "../object-def";
import { OBJECT_TEXT_COLOR } from "../text-slots";
import { ObjectShape } from "../../stage/ObjectShape";
import type { CanvasColor, InteractiveCanvasObject } from "../../state/schema";
import { resolveSectionColors, resolveShapeColors, resolveStickyFill } from "../../theme/palette";

/** Draws a view function inside a tiny root component on the test DOM (happy-dom). */
async function renderView(view: (h: Html.H<never>) => View.Content<never>): Promise<HTMLElement> {
  const Harness = Html.component({ name: "Harness", model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: {},
    view: (h) => view(h),
  });
  const node = document.createElement("div");
  document.body.append(node);
  const scope = Scope.makeUnsafe("sequential");
  await Effect.runPromise(BrowserHost.mountEffect(Harness, {}, node, { head: false }).pipe(Scope.provide(scope)));
  mounted.push({ node, scope });
  return node;
}

const mounted: Array<{ node: HTMLElement; scope: Scope.Closeable }> = [];

afterEach(async () => {
  for (const { node, scope } of mounted.splice(0)) {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    node.remove();
  }
});

/**
 * P1 role resolution (OBJECT-DEF-OVERHAUL.md §3.2/§3.5, D8/D12/D17): one
 * stored pick, per-kind expression through the palette role tables, one
 * fixed dark text color, per-kind first-use fallbacks when no pick is set.
 */

describe("resolveObjectRoleColors: shape role", () => {
  it("pick = fill + ink border, and white keeps a visible ink border", () => {
    expect(resolveObjectRoleColors({ color: "red" }, "shape", FIGJAM_CANVAS_STYLE)).toEqual({
      fill: "#FFD2CC",
      border: "#D5322F",
      text: OBJECT_TEXT_COLOR,
    });
    expect(resolveObjectRoleColors({ color: "white" }, "shape", FIGJAM_CANVAS_STYLE)).toEqual({
      fill: "#FFFFFF",
      border: "#757980",
      text: OBJECT_TEXT_COLOR,
    });
  });

  it("no pick falls back to the shape first-use default (gray)", () => {
    expect(resolveObjectRoleColors({}, "shape", FIGJAM_CANVAS_STYLE)).toEqual(
      resolveObjectRoleColors({ color: "gray" }, "shape", FIGJAM_CANVAS_STYLE),
    );
    expect(resolveObjectRoleColors({}, "shape", FIGJAM_CANVAS_STYLE).fill).toBe(resolveShapeColors("gray").fill);
  });
});

describe("resolveObjectRoleColors: sticky role", () => {
  it("resolves the exact sticky fill hex, borderless, dark text", () => {
    expect(resolveObjectRoleColors({ color: "blue" }, "sticky", FIGJAM_CANVAS_STYLE)).toEqual({
      fill: resolveStickyFill("blue"),
      border: null,
      text: OBJECT_TEXT_COLOR,
    });
  });

  it("no pick falls back to the classic yellow sticky", () => {
    expect(resolveObjectRoleColors({}, "sticky", FIGJAM_CANVAS_STYLE).fill).toBe(resolveStickyFill("yellow"));
    expect(resolveObjectRoleColors({}, "sticky", FIGJAM_CANVAS_STYLE).fill).toBe("#FFE299");
  });
});

function makeStickyObject(color: CanvasColor): InteractiveCanvasObject {
  return {
    id: `sticky-${color}`,
    type: "sticky",
    text: "Sticky note",
    color,
    parentId: null,
    geometry: { x: 10, y: 20, width: 220, height: 180 },
    style: { shape: "note" },
  } as InteractiveCanvasObject;
}

async function expectRenderedStickyColor(color: CanvasColor) {
  // Rendered under the figjam style explicitly (the default theme is schematic-light).
  const container = await renderView((h) =>
    ObjectShape(h, {
      object: makeStickyObject(color),
      selected: false,
      changed: false,
      style: FIGJAM_CANVAS_STYLE,
      sectionDepths: new Map(),
      containerColors: new Map(),
    }),
  );
  const button = container.querySelector<HTMLButtonElement>("button");
  expect(button).not.toBeNull();
  expect(button!.style.borderWidth).toBe("0px");
  expect(button!.style.background).toBe(resolveStickyFill(color));
}

describe("ObjectShape sticky rendering", () => {
  it("renders sticky picks through the sticky role table", async () => {
    await expectRenderedStickyColor("blue");
  });
});

describe("resolveObjectRoleColors: section role", () => {
  it("fill = tint cell, border = the title chip's FILL color (§3.2)", () => {
    const cells = resolveSectionColors("green");
    expect(resolveObjectRoleColors({ color: "green" }, "section")).toEqual({
      fill: cells.tint,
      border: cells.chip.fill,
      text: OBJECT_TEXT_COLOR,
    });
  });

  it("no pick falls back to the neutral gray family", () => {
    expect(resolveObjectRoleColors({}, "section")).toEqual(
      resolveObjectRoleColors({ color: "gray" }, "section"),
    );
  });
});

describe("ObjectDef.colorRole (§3.5)", () => {
  it("section/sticky use their own roles; everything else uses the shape role", () => {
    expect(objectDefForType("section")?.colorRole).toBe("section");
    expect(objectDefForType("sticky")?.colorRole).toBe("sticky");
    expect(objectDefForType("process")?.colorRole).toBe("shape");
    expect(objectDefForType("icon")?.colorRole).toBe("shape");
  });
});
