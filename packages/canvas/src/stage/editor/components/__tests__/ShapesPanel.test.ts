import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, getByLabelText, getByRole } from "@testing-library/dom";
import { BrowserHost } from "@effect/ui/html";
import { cssVar } from "@codecaine-ai/design-system";
import { ShapesPanel, type ShapesPanelEvents, type ShapesPanelProps } from "../ShapesPanel";
import { ICON_GLYPHS, ICON_GLYPH_CATEGORIES, ICON_GLYPH_IDS } from "../../../../objects/shapes/icon/icon-glyphs";
import { resolveCanvasStyle } from "../../../../theme/canvas-style-context";
import { mountChrome, settle, unmountChrome } from "./chrome-mount";

afterEach(unmountChrome);

async function renderPanel(props: Omit<ShapesPanelProps, "canvasStyle"> = {}, events: ShapesPanelEvents[] = []) {
  const { container } = await mountChrome((node) =>
    BrowserHost.mountEffect(ShapesPanel, { canvasStyle: resolveCanvasStyle(), ...props }, node, {
      head: false,
      onEmit: (event) => events.push(event),
    }),
  );
  return container;
}

/** The rendered icon groups, in DOM order: category id + the glyph ids inside it. */
function renderedIconGroups(container: HTMLElement) {
  return Array.from(container.querySelectorAll("[data-icon-category]")).map((group) => ({
    category: group.getAttribute("data-icon-category"),
    glyphs: Array.from(group.querySelectorAll("[data-shape-entry]")).map((button) => button.getAttribute("data-icon")),
  }));
}

/** Roster glyph ids in `category`, roster order. */
function glyphsIn(category: string) {
  return ICON_GLYPH_IDS.filter((glyph) => ICON_GLYPHS[glyph].category === category);
}

async function search(container: HTMLElement, query: string) {
  fireEvent.input(getByLabelText(container, "Search shapes"), { target: { value: query } });
  await settle();
}

describe("ShapesPanel geometry", () => {
  it("animates out to the left before reporting exit completion", async () => {
    const events: ShapesPanelEvents[] = [];
    const container = await renderPanel({ exiting: true }, events);
    const panel = container.querySelector("[data-shapes-panel]") as HTMLElement;

    expect(panel.getAttribute("data-state")).toBe("closing");
    expect(panel.style.animation).toContain("canvas-shapes-panel-exit");

    fireEvent.animationEnd(panel, { animationName: "canvas-shapes-panel-enter" });
    await settle();
    expect(events).toEqual([]);

    fireEvent.animationEnd(panel, { animationName: "canvas-shapes-panel-exit" });
    await settle();
    expect(events.map((event) => event._tag)).toEqual(["ExitCompleted"]);
  });
});

describe("ShapesPanel sections", () => {
  it("collapses and expands a section's grid when its header is clicked", async () => {
    const container = await renderPanel();
    const header = container.querySelector('[data-section-header="Icons"]') as HTMLElement;
    expect(container.querySelector('[data-shape-grid="icons"]')).toBeTruthy();
    fireEvent.click(header);
    await settle();
    expect(container.querySelector('[data-shape-grid="icons"]')).toBeNull();
    fireEvent.click(header);
    await settle();
    expect(container.querySelector('[data-shape-grid="icons"]')).toBeTruthy();
  });

  it("groups icons by category in ICON_GLYPH_CATEGORIES order, brands last, every glyph exactly once", async () => {
    const container = await renderPanel();
    const groups = renderedIconGroups(container);

    const expected = ICON_GLYPH_CATEGORIES.map((category) => ({
      category: category.id,
      glyphs: glyphsIn(category.id),
    })).filter((group) => group.glyphs.length > 0);
    expect(groups).toEqual(expected);
    expect(groups.at(-1)?.category).toBe("brands");

    const rendered = groups.flatMap((group) => group.glyphs);
    expect(rendered.length).toBe(ICON_GLYPH_IDS.length);
    expect(new Set(rendered)).toEqual(new Set(ICON_GLYPH_IDS));

    // Each group is labeled by its category's visible sub-heading.
    const brands = getByRole(container, "group", { name: "Brands" });
    expect(brands.textContent).toContain("Brands");
  });
});

describe("ShapesPanel search", () => {
  it("filters categories/entries by query and hides empty categories", async () => {
    const container = await renderPanel();
    await search(container, "octagon");
    const categories = container.querySelectorAll("[data-shape-category]");
    // "Octagon" only appears in Shapes per the catalog data.
    expect(categories.length).toBe(1);
    expect(categories[0]!.getAttribute("data-shape-category")).toBe("shapes");
  });

  it("lists a whole icon category when the query matches the category's name", async () => {
    const container = await renderPanel();

    // The whole group, not just the glyph that is also named "Network".
    await search(container, "network");
    expect(renderedIconGroups(container)).toEqual([{ category: "network", glyphs: glyphsIn("network") }]);

    // "control" appears only in the "Status & control" label.
    await search(container, "Control");
    expect(renderedIconGroups(container)).toEqual([{ category: "status", glyphs: glyphsIn("status") }]);

    // "brand" lists every brand and nothing else, still grouped under icons.
    await search(container, "brand");
    const categories = Array.from(container.querySelectorAll("[data-shape-category]")).map((c) =>
      c.getAttribute("data-shape-category"),
    );
    expect(categories).toEqual(["icons"]);
    expect(renderedIconGroups(container)).toEqual([{ category: "brands", glyphs: glyphsIn("brands") }]);
  });
});

describe("ShapesPanel interaction", () => {
  it("shows shape tooltips below icons and aligns edge-column labels inside the panel", async () => {
    const container = await renderPanel();
    // Columns count within each icon-category grid: the second grid's first
    // button is column 0 even when the first grid's last row is partial.
    const [firstGrid, secondGrid] = Array.from(container.querySelectorAll("[data-icon-grid]"));
    const firstColumnButton = secondGrid!.querySelector("[data-shape-entry]") as HTMLElement;
    const lastColumnButton = firstGrid!.querySelectorAll<HTMLElement>("[data-shape-entry]")[3]!;

    fireEvent.pointerEnter(firstColumnButton);
    await settle();

    let tooltip = container.querySelector('[role="tooltip"]') as HTMLElement;
    let caret = tooltip.querySelector("[data-trim-tooltip-caret]") as HTMLElement;
    expect(tooltip.getAttribute("data-placement")).toBe("bottom");
    expect(tooltip.getAttribute("data-align")).toBe("start");
    expect(tooltip.style.left).toBe("0px");
    expect(tooltip.style.transform).toBe("none");
    expect(caret).toBeTruthy();
    expect(caret.style.left).toBe("23px");
    expect(caret.style.top).toBe("-6px");

    fireEvent.pointerLeave(firstColumnButton);
    await settle();
    fireEvent.pointerEnter(lastColumnButton);
    await settle();

    tooltip = container.querySelector('[role="tooltip"]') as HTMLElement;
    caret = tooltip.querySelector("[data-trim-tooltip-caret]") as HTMLElement;
    expect(tooltip.getAttribute("data-placement")).toBe("bottom");
    expect(tooltip.getAttribute("data-align")).toBe("end");
    expect(tooltip.style.right).toBe("0px");
    expect(tooltip.style.transform).toBe("none");
    expect(caret.style.left).toBe("calc(100% - 23px)");
    expect(caret.style.top).toBe("-6px");
  });

  for (const [selector, expectedType, expectedEntry] of [
    ['[data-shape-entry="shape-square"]', "rectangle", { objectType: "rectangle" }],
    ['[data-shape-entry="shape-triangle-down"]', "triangle", { objectType: "triangle", direction: "down" }],
    ['[data-shape-entry][data-icon="model"]', "icon", { objectType: "icon", icon: "model" }],
  ] as const) {
    it(`emits Picked and PickedEntry together on the same click, with the entry's insert fields (${selector})`, async () => {
      const events: ShapesPanelEvents[] = [];
      const container = await renderPanel({}, events);
      fireEvent.click(container.querySelector(selector)!);
      await settle();
      expect(events.map((event) => event._tag)).toEqual(["Picked", "PickedEntry"]);
      expect(events[0]).toEqual(expect.objectContaining({ shapeType: expectedType }));
      expect(events[1]).toEqual(expect.objectContaining({ entry: expect.objectContaining(expectedEntry) }));
    });
  }

  it("emits RequestedClose when the close button is clicked", async () => {
    const events: ShapesPanelEvents[] = [];
    const container = await renderPanel({}, events);
    fireEvent.click(getByLabelText(container, "Close shapes panel"));
    await settle();
    expect(events.map((event) => event._tag)).toEqual(["RequestedClose"]);
  });

  it("clicking a shape entry never emits RequestedClose — the panel stays open in placement mode", async () => {
    const events: ShapesPanelEvents[] = [];
    const container = await renderPanel({}, events);
    fireEvent.click(container.querySelector('[data-shape-entry="shape-square"]')!);
    await settle();
    expect(events.filter((event) => event._tag === "Picked")).toHaveLength(1);
    expect(events.some((event) => event._tag === "RequestedClose")).toBe(false);
  });
});

describe("ShapesPanel selected-entry highlight", () => {
  it("renders the accent selected state on the entry matching selectedEntryId only", async () => {
    const container = await renderPanel({ selectedEntryId: "shape-square" });
    const selected = container.querySelector('[data-shape-entry="shape-square"]') as HTMLElement;
    const other = container.querySelector('[data-shape-entry="shape-ellipse"]') as HTMLElement;

    expect(selected.getAttribute("data-selected")).toBe("true");
    expect(selected.getAttribute("aria-pressed")).toBe("true");
    expect(selected.style.background).toBe(cssVar("color.fill.accent"));

    expect(other.getAttribute("data-selected")).toBeNull();
    expect(other.getAttribute("aria-pressed")).toBe("false");
    expect(other.style.background).toBe("transparent");
  });

  it("selected state beats the hover wash so the armed shape keeps the accent wash", async () => {
    const container = await renderPanel({ selectedEntryId: "shape-square" });
    const selected = container.querySelector('[data-shape-entry="shape-square"]') as HTMLElement;
    fireEvent.pointerEnter(selected);
    await settle();
    expect(selected.style.background).toBe(cssVar("color.fill.accent"));
    expect(selected.style.background).not.toBe(cssVar("color.fill.hover"));
  });

  it("renders no selected state when selectedEntryId is null", async () => {
    const container = await renderPanel({ selectedEntryId: null });
    expect(container.querySelector('[data-selected="true"]')).toBeNull();
  });
});
