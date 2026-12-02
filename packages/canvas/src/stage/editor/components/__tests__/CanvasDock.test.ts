import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, queryByRole } from "@testing-library/dom";
import { BrowserHost } from "@effect/ui/html";
import { cssVar } from "@codecaine-ai/design-system";
import { CanvasDock, type CanvasDockEvents, type CanvasDockProps } from "../CanvasDock";
import { EDITOR_STYLE } from "../editor-style";
import { mountChrome, settle, unmountChrome } from "./chrome-mount";

afterEach(unmountChrome);

async function renderDock(props: CanvasDockProps = {}, events: CanvasDockEvents[] = []) {
  const { container } = await mountChrome((node) =>
    BrowserHost.mountEffect(CanvasDock, props, node, { head: false, onEmit: (event) => events.push(event) }),
  );
  return container;
}

const selectedTools = (events: CanvasDockEvents[]) =>
  events.flatMap((event) => (event._tag === "SelectedTool" ? [event.tool] : []));

describe("CanvasDock button inventory", () => {
  it("renders exactly 6 tool buttons and no overflow button", async () => {
    const container = await renderDock();
    const buttons = container.querySelectorAll("[data-dock-tool]");
    expect(buttons.length).toBe(6);
    expect(container.querySelector('[data-dock-tool="overflow"]')).toBeNull();
  });

  it("renders the buttons in the documented left-to-right order", async () => {
    const container = await renderDock();
    const buttons = Array.from(container.querySelectorAll("[data-dock-tool]")).map((el) => el.getAttribute("data-dock-tool"));
    expect(buttons).toEqual(["sticky", "section", "shapes", "select", "hand", "connector"]);
  });

  it("groups buttons into 2 clusters separated by 1 vertical divider", async () => {
    const container = await renderDock();
    const groups = container.querySelectorAll("[data-dock-group]");
    expect(groups.length).toBe(2);
    for (const group of groups) {
      expect(group.querySelectorAll("[data-dock-tool]").length).toBe(3);
    }
    const dividers = container.querySelectorAll("[data-divider]");
    expect(dividers.length).toBe(1);
    for (const divider of dividers) {
      const dividerEl = divider as HTMLElement;
      expect(dividerEl.style.width).toBe("1.5px");
      expect(dividerEl.style.height).toBe(cssVar("space.8"));
      expect(dividerEl.style.margin).toBe("0px 10px");
      expect(dividerEl.style.background).toBe(cssVar("color.border.default"));
    }
    expect(container.textContent).not.toContain("|");
  });
});

describe("CanvasDock state rules", () => {
  it("shows no active button when activeTool is null", async () => {
    const container = await renderDock({ activeTool: null });
    const activeButtons = container.querySelectorAll('[data-active="true"]');
    expect(activeButtons.length).toBe(0);
  });

  for (const tool of ["hand", "connector"] as const) {
    it(`highlights exactly the button matching activeTool "${tool}" with the solid accent tile`, async () => {
      const container = await renderDock({ activeTool: tool });
      const active = container.querySelector(`[data-dock-tool="${tool}"]`) as HTMLElement;
      expect(active.getAttribute("data-active")).toBe("true");
      expect(active.style.background).toBe(cssVar("color.accent"));
      // The glyph on the accent tile is the on-solid glyph; resting glyphs stay body text.
      expect(active.style.color).toBe(cssVar("color.text.on-solid"));

      const others = container.querySelectorAll('[data-active="true"]');
      expect(others.length).toBe(1);
      for (const button of container.querySelectorAll<HTMLElement>(`[data-dock-tool]:not([data-dock-tool="${tool}"])`)) {
        expect(button.style.background).not.toBe(cssVar("color.accent"));
      }
    });
  }

  // regression: 3c5f8ac
  it("shows a hover fill distinct from the solid accent tile", async () => {
    const container = await renderDock({ activeTool: "select" });
    const connectorButton = container.querySelector('[data-dock-tool="connector"]') as HTMLElement;
    // The hover listener sits on the button's wrapper, as in React.
    fireEvent.pointerEnter(connectorButton.parentElement!);
    await settle();
    expect(connectorButton.style.background).toBe(EDITOR_STYLE.dockHoverBg);
    expect(connectorButton.style.background).toBe(cssVar("color.fill.hover"));
    // The active button keeps the accent tile, independent of the hovered one.
    const selectButton = container.querySelector('[data-dock-tool="select"]') as HTMLElement;
    expect(selectButton.style.background).toBe(cssVar("color.accent"));
    expect(selectButton.style.background).not.toBe(connectorButton.style.background);
  });

  it("shows a tooltip only while hovering, using the button's shortcut hint", async () => {
    const container = await renderDock();
    const handButton = container.querySelector('[data-dock-tool="hand"]') as HTMLElement;
    expect(queryByRole(container, "tooltip")).toBeNull();
    fireEvent.pointerEnter(handButton.parentElement!);
    await settle();
    expect(queryByRole(container, "tooltip")?.textContent).toBe("Hand — F");
    fireEvent.pointerLeave(handButton.parentElement!);
    await settle();
    expect(queryByRole(container, "tooltip")).toBeNull();
  });

  it("shows at most one dock tooltip at a time", async () => {
    const container = await renderDock();
    const handButton = container.querySelector('[data-dock-tool="hand"]') as HTMLElement;
    const stickyButton = container.querySelector('[data-dock-tool="sticky"]') as HTMLElement;
    fireEvent.pointerEnter(handButton.parentElement!);
    await settle();
    fireEvent.pointerEnter(stickyButton.parentElement!);
    await settle();
    const tooltips = container.querySelectorAll('[role="tooltip"]');
    expect(tooltips.length).toBe(1);
    expect(tooltips[0]!.textContent).toBe("Sticky note — ⌘A");
  });
});

describe("CanvasDock events", () => {
  it("emits SelectedTool with the clicked tool id", async () => {
    const events: CanvasDockEvents[] = [];
    const container = await renderDock({}, events);
    fireEvent.click(container.querySelector('[data-dock-tool="sticky"]')!);
    await settle();
    expect(selectedTools(events)).toEqual(["sticky"]);
  });

  it("emits SelectedTool with section when the Section button is clicked", async () => {
    const events: CanvasDockEvents[] = [];
    const container = await renderDock({}, events);
    fireEvent.click(container.querySelector('[data-dock-tool="section"]')!);
    await settle();
    expect(selectedTools(events)).toEqual(["section"]);
  });

  it("emits RequestedOpenShapes (in addition to SelectedTool) when the shapes button is clicked", async () => {
    const events: CanvasDockEvents[] = [];
    const container = await renderDock({}, events);
    fireEvent.click(container.querySelector('[data-dock-tool="shapes"]')!);
    await settle();
    expect(events.map((event) => event._tag)).toEqual(["RequestedOpenShapes", "SelectedTool"]);
    expect(selectedTools(events)).toEqual(["shapes"]);
  });

  it("disables all buttons when disabled", async () => {
    const events: CanvasDockEvents[] = [];
    const container = await renderDock({ disabled: true }, events);
    const selectButton = container.querySelector('[data-dock-tool="select"]') as HTMLButtonElement;
    expect(selectButton.disabled).toBe(true);
    expect(selectButton.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(selectButton);
    await settle();
    expect(events).toEqual([]);
  });
});
