import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, getByText } from "@testing-library/dom";
import { BrowserHost } from "@effect/ui/html";
import { ShapeSearchPopover, type ShapeSearchPopoverEvents } from "../ShapeSearchPopover";
import { SHAPE_SEARCH_ENTRIES } from "../../../../objects/catalog";
import { resolveCanvasStyle } from "../../../../theme/canvas-style-context";
import { mountChrome, settle, unmountChrome } from "./chrome-mount";

afterEach(unmountChrome);

async function renderPopover(events: ShapeSearchPopoverEvents[] = []) {
  const { container } = await mountChrome((node) =>
    BrowserHost.mountEffect(ShapeSearchPopover, { canvasStyle: resolveCanvasStyle() }, node, {
      head: false,
      onEmit: (event) => events.push(event),
    }),
  );
  return container;
}

async function search(container: HTMLElement, query: string) {
  const input = container.querySelector("input") as HTMLInputElement;
  fireEvent.input(input, { target: { value: query } });
  await settle();
}

describe("ShapeSearchPopover search filtering", () => {
  // P4 catalog unification: search matches the def-declared keywords too.
  // "chevron" appears in no label but is an arrow-shape def keyword, so it
  // hits both arrow direction variants; "subroutine" is a keyword of the
  // predefined-process def only.
  for (const [query, expected] of [
    ["chevron", ["Left arrow", "Right arrow"]],
    ["subroutine", ["Predefined process"]],
  ] as const) {
    it(`filters entries as the user types, case-insensitively (labels + def keywords): "${query}"`, async () => {
      const container = await renderPopover();
      await search(container, query);
      const labels = [...container.querySelectorAll("[data-shape-entry]")].map((b) => b.getAttribute("aria-label"));
      expect(labels).toEqual([...expected]);
    });
  }

  it("shows a no-results message when nothing matches", async () => {
    const container = await renderPopover();
    await search(container, "zzz-nonexistent");
    expect(getByText(container, "No shapes found")).toBeTruthy();
  });
});

describe("ShapeSearchPopover interaction", () => {
  it("emits Picked with the entry's objectType when an entry is clicked", async () => {
    const events: ShapeSearchPopoverEvents[] = [];
    const container = await renderPopover(events);
    const entry = SHAPE_SEARCH_ENTRIES[0]!;
    fireEvent.click(container.querySelector(`[data-shape-entry="${entry.id}"]`)!);
    await settle();
    expect(events).toEqual([{ _tag: "Picked", shapeType: entry.objectType }]);
  });
});
