// The editor half of the React hotkeys test: the keys, the dock, the Shapes
// panel, inline text editing and the section toolbar, through the mounted
// CanvasEditor. The key table itself is in canvas-hotkeys.test.ts.
import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, screen } from "@testing-library/dom";
import syntheticCanvas from "../../../__tests__/__fixtures__/synthetic.json";
import { sectionFitGeometry } from "../../../state/geometry";
import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../../../state/schema";
import { FIGJAM_CANVAS_STYLE } from "../../../theme/canvas-style";
import { TITLE_CHIP } from "../../../objects/text-slots";
import type { CanvasEditorProps } from "../CanvasEditor";
import { worldToScreen } from "../../viewport";
import {
  keyDown,
  lastEditorState,
  mountEditor,
  pointerClick,
  settle,
  stubStageSize,
  unmountEditors,
} from "./editor-mount";

const syntheticCanvasDocument = syntheticCanvas as InteractiveCanvasDocument;

/** Mounts the editor on a measured 1240x760 stage. The stub is restored in `afterEach`. */
let restoreSize: (() => void) | null = null;
async function mountMeasured(props: CanvasEditorProps, host: { readonly sidePanel?: string } = {}) {
  restoreSize = stubStageSize(1240, 760);
  const mounted = await mountEditor(props, host);
  const stage = mounted.container.querySelector("[data-canvas-stage]") as HTMLElement;
  return { ...mounted, stage };
}

afterEach(async () => {
  await unmountEditors();
  restoreSize?.();
  restoreSize = null;
});

async function click(element: Element) {
  fireEvent.click(element);
  await settle();
}

async function doubleClick(element: Element, init: MouseEventInit) {
  fireEvent.doubleClick(element, init);
  await settle();
}

/** Types `value` into a field, as one input event. */
async function type(field: Element, value: string) {
  fireEvent.input(field, { target: { value } });
  await settle();
}

async function pressKey(field: Element, init: KeyboardEventInit) {
  fireEvent.keyDown(field, init);
  await settle();
}

function makeObject(overrides: Partial<InteractiveCanvasObject> & { id: string }): InteractiveCanvasObject {
  return {
    type: "process",
    text: overrides.id,
    geometry: { x: 0, y: 0, width: 100, height: 100 },
    ...overrides,
  };
}

function sectionRenameDocument(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "section-rename-test",
    mode: "diagram",
    size: { width: 1000, height: 700 },
    viewport: { x: 0, y: 0, zoom: 1 },
    objects: [
      {
        id: "section-a",
        type: "section",
        text: "Original section",
        geometry: { x: 100, y: 80, width: 520, height: 360 },
        style: { shape: "section" },
      },
    ],
    connections: [],
  };
}

function sectionFitDocument(): InteractiveCanvasDocument {
  const document = sectionRenameDocument();
  return {
    ...document,
    objects: [
      ...document.objects,
      makeObject({
        id: "child-a",
        text: "Child A",
        parentId: "section-a",
        geometry: { x: 260, y: 220, width: 120, height: 80 },
      }),
    ],
  };
}

/** Makes the page prefer reduced motion, so a section fit lands in one step. Returns the restore function. */
function preferReducedMotion(): () => void {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}

describe("CanvasEditor: hotkeys reach the editor, and a host's side panel keeps its keys", () => {
  function twoObjects(): InteractiveCanvasDocument {
    return {
      schemaVersion: 1,
      id: "hotkeys-test-doc",
      mode: "diagram",
      objects: [
        makeObject({ id: "a", geometry: { x: 96, y: 96, width: 160, height: 96 } }),
        makeObject({ id: "b", geometry: { x: 480, y: 96, width: 160, height: 96 } }),
      ],
      connections: [],
    };
  }

  it("ignores all bindings while an input element has focus", async () => {
    const { container } = await mountMeasured({ document: twoObjects() });
    await keyDown({ key: "e" });
    const stage = container.querySelector("[data-canvas-stage]") as HTMLElement;
    expect(stage.style.cursor).toBe("crosshair");
    const input = window.document.createElement("input");
    window.document.body.appendChild(input);
    input.focus();

    const notCancelled = fireEvent.keyDown(input, { key: "e" });
    await settle();

    // Still in annotation mode: E on the input did not toggle the tool.
    expect(stage.style.cursor).toBe("crosshair");
    expect(notCancelled).toBe(true);
    input.remove();
  });

  it("leaves keys pressed inside a host's side panel alone, Escape included", async () => {
    const { container, events } = await mountMeasured({ document: twoObjects() }, { sidePanel: "Style" });
    const object = () => container.querySelector('button[data-canvas-object-id="a"]');
    // The center of object "a", on the fitted board.
    const center = worldToScreen(lastEditorState(events).viewport, { x: 176, y: 144 });
    const press = { clientX: center.x, clientY: center.y };
    await pointerClick(object()!, press);
    expect(object()!.getAttribute("data-selected")).toBe("true");

    // The studio's Style rail: Backspace on a button and an arrow on a
    // slider must not delete or nudge the selection.
    const railButton = screen.getByRole("button", { name: "Style button" });
    const left = object()!.getAttribute("style");
    const kept = [
      fireEvent.keyDown(railButton, { key: "Backspace" }),
      fireEvent.keyDown(railButton, { key: "Delete" }),
      fireEvent.keyDown(railButton, { key: "ArrowRight" }),
      fireEvent.keyDown(screen.getByLabelText("Style slider"), { key: "ArrowRight" }),
      fireEvent.keyDown(railButton, { key: "d", metaKey: true }),
      fireEvent.keyDown(railButton, { key: "s" }),
      fireEvent.keyDown(railButton, { key: "Escape" }),
    ];
    await settle();

    // No key was cancelled, and none reached the editor: the object is still
    // there, selected and unmoved, no copy was made and no panel opened.
    expect(kept).toEqual([true, true, true, true, true, true, true]);
    expect(object()!.getAttribute("data-selected")).toBe("true");
    expect(object()!.getAttribute("style")).toBe(left);
    expect(container.querySelectorAll("button[data-canvas-object-id]")).toHaveLength(2);
    expect(container.querySelector("[data-shapes-panel]")).toBeNull();

    // The same keys with nothing focused are the editor's.
    await keyDown({ key: "Escape" });
    expect(object()!.getAttribute("data-selected")).not.toBe("true");
    await pointerClick(object()!, press);
    await keyDown({ key: "Backspace" });
    expect(object()).toBeNull();
  });

  it("keeps Escape for an open context menu while focus is inside the menu", async () => {
    const { container } = await mountMeasured({ document: twoObjects() });
    fireEvent.contextMenu(container.querySelector("[data-canvas-object-layer]")!, { clientX: 700, clientY: 500 });
    await settle();
    const menu = screen.getByRole("menu", { name: "Canvas context menu" });
    expect(menu.getAttribute("data-canvas-chrome")).toBe("true");

    fireEvent.keyDown(menu.querySelector("button")!, { key: "Escape" });
    await settle();

    expect(container.querySelector('[role="menu"]')).toBeNull();
  });
});

describe("CanvasEditor: double-click inline text editing (4.2.1)", () => {
  it("keeps the Shapes dock button highlighted while the Shapes panel is open", async () => {
    const { container } = await mountMeasured({ document: syntheticCanvasDocument });

    const shapesButton = container.querySelector('[data-dock-tool="shapes"]') as HTMLElement;
    expect(shapesButton.getAttribute("data-active")).toBe("false");

    await click(shapesButton);

    expect(container.querySelector("[data-shapes-panel]")).toBeTruthy();
    expect(shapesButton.getAttribute("data-active")).toBe("true");
    expect(shapesButton.getAttribute("aria-pressed")).toBe("true");
  });

  it("toggles the Shapes panel from the S hotkey using the dock path", async () => {
    const { container } = await mountMeasured({ document: syntheticCanvasDocument });

    const shapesButton = container.querySelector('[data-dock-tool="shapes"]') as HTMLElement;

    await keyDown({ key: "s" });

    expect(container.querySelector("[data-shapes-panel]")).toBeTruthy();
    expect(shapesButton.getAttribute("data-active")).toBe("true");

    await keyDown({ key: "s" });

    const closingPanel = container.querySelector("[data-shapes-panel]") as HTMLElement;
    expect(closingPanel).toBeTruthy();
    expect(closingPanel.getAttribute("data-state")).toBe("closing");
  });

  it("arms Connector Mode from the G hotkey using the dock path and Escape returns to select", async () => {
    const { container, stage } = await mountMeasured({ document: syntheticCanvasDocument });

    const connectorButton = container.querySelector('[data-dock-tool="connector"]') as HTMLElement;
    const selectButton = container.querySelector('[data-dock-tool="select"]') as HTMLElement;

    await keyDown({ key: "g" });

    expect(connectorButton.getAttribute("data-active")).toBe("true");
    expect(selectButton.getAttribute("data-active")).toBe("false");
    expect(stage.getAttribute("data-canvas-select-tool")).toBeNull();

    await keyDown({ key: "Escape" });

    expect(connectorButton.getAttribute("data-active")).toBe("false");
    expect(selectButton.getAttribute("data-active")).toBe("true");
    expect(stage.getAttribute("data-canvas-select-tool")).toBe("true");
  });

  it("plays the Shapes panel exit animation before unmounting it", async () => {
    const { container } = await mountMeasured({ document: syntheticCanvasDocument });

    await click(container.querySelector('[data-dock-tool="shapes"]')!);
    const closeButton = screen.getByLabelText("Close shapes panel");

    await click(closeButton);

    const closingPanel = container.querySelector("[data-shapes-panel]") as HTMLElement;
    expect(closingPanel).toBeTruthy();
    expect(closingPanel.getAttribute("data-state")).toBe("closing");
    expect(closingPanel.style.animation).toContain("canvas-shapes-panel-exit");

    fireEvent.animationEnd(closingPanel, { animationName: "canvas-shapes-panel-exit" });
    await settle();

    expect(container.querySelector("[data-shapes-panel]")).toBeNull();
  });

  it("double-clicking an object opens a textarea seeded with its text, and Enter commits canvas.updateObject", async () => {
    await mountMeasured({ document: syntheticCanvasDocument });

    const object = screen.getByRole("button", { name: /User brief/i });
    await doubleClick(object, { clientX: 232, clientY: 244 });

    const textarea = screen.getByRole("textbox", { name: "Object text" }) as HTMLTextAreaElement;
    expect(textarea.value).toBe("User brief");
    // Static text hides on the edited object while editing (avoids double rendering).
    expect(object.querySelector(".interactive-canvas-object-label")).toBeNull();

    await type(textarea, "Renamed brief");
    await pressKey(textarea, { key: "Enter" });

    expect(screen.queryByRole("textbox", { name: "Object text" })).toBeNull();
    expect(screen.getAllByText("Renamed brief").length).toBeGreaterThan(0);
  });

  it("Escape cancels an inline text edit without committing changes", async () => {
    await mountMeasured({ document: syntheticCanvasDocument });

    const object = screen.getByRole("button", { name: /User brief/i });
    await doubleClick(object, { clientX: 232, clientY: 244 });

    const textarea = screen.getByRole("textbox", { name: "Object text" }) as HTMLTextAreaElement;
    await type(textarea, "Should not stick");
    await pressKey(textarea, { key: "Escape" });

    expect(screen.queryByRole("textbox", { name: "Object text" })).toBeNull();
    expect(screen.getAllByText("User brief").length).toBeGreaterThan(0);
    expect(screen.queryByText("Should not stick")).toBeNull();
  });

  it("shift-Enter inserts a newline instead of committing", async () => {
    await mountMeasured({ document: syntheticCanvasDocument });

    const object = screen.getByRole("button", { name: /User brief/i });
    await doubleClick(object, { clientX: 232, clientY: 244 });

    const textarea = screen.getByRole("textbox", { name: "Object text" }) as HTMLTextAreaElement;
    await pressKey(textarea, { key: "Enter", shiftKey: true });

    // Still open — shift-Enter must not commit/close the editor.
    expect(screen.getByRole("textbox", { name: "Object text" })).toBeTruthy();
  });

  it("blur commits the inline text edit", async () => {
    await mountMeasured({ document: syntheticCanvasDocument });

    const object = screen.getByRole("button", { name: /User brief/i });
    await doubleClick(object, { clientX: 232, clientY: 244 });

    const textarea = screen.getByRole("textbox", { name: "Object text" }) as HTMLTextAreaElement;
    await type(textarea, "Blurred rename");
    fireEvent.blur(textarea);
    await settle();

    expect(screen.queryByRole("textbox", { name: "Object text" })).toBeNull();
    expect(screen.getAllByText("Blurred rename").length).toBeGreaterThan(0);
  });

  it("double-clicking a section body selects but does not open the text editor", async () => {
    await mountMeasured({ document: sectionRenameDocument() });

    const section = screen.getByRole("button", { name: /Original section/i });
    await pointerClick(section, { clientX: 360, clientY: 280 });
    await doubleClick(section, { clientX: 360, clientY: 280 });

    expect(screen.getByRole("button", { name: /Original section/i }).getAttribute("data-selected")).toBe("true");
    expect(screen.queryByRole("textbox", { name: "Object text" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Section title" })).toBeNull();
  });

  it("double-clicking a section body fits it around recorded children", async () => {
    // No animation: the fit lands in one step (React: no requestAnimationFrame).
    const restoreMotion = preferReducedMotion();
    try {
      const document = sectionFitDocument();
      const targetGeometry = sectionFitGeometry(document, "section-a");
      expect(targetGeometry).toBeTruthy();
      await mountMeasured({ document });

      const section = screen.getByRole("button", { name: /Original section/i }) as HTMLElement;
      await doubleClick(section, { clientX: 360, clientY: 280 });

      expect(section.style.left).toBe(`${targetGeometry!.x}px`);
      expect(section.style.top).toBe(`${targetGeometry!.y}px`);
      expect(section.style.width).toBe(`${targetGeometry!.width}px`);
      expect(section.style.height).toBe(`${targetGeometry!.height}px`);
      expect(screen.queryByRole("textbox", { name: "Object text" })).toBeNull();
      expect(screen.queryByRole("textbox", { name: "Section title" })).toBeNull();
    } finally {
      restoreMotion();
    }
  });

  it("double-clicking a section title chip opens a chip-anchored editor", async () => {
    await mountMeasured({ canvasStyle: FIGJAM_CANVAS_STYLE, document: sectionRenameDocument() });

    const chip = document.querySelector("[data-canvas-section-title-chip='section-a']");
    expect(chip).toBeTruthy();
    await doubleClick(chip!, { clientX: 112, clientY: 92 });

    const input = screen.getByRole("textbox", { name: "Section title" }) as HTMLInputElement;
    expect(input.value).toBe("Original section");
    expect(input.tagName).toBe("INPUT");
    expect(input.className).toContain("interactive-canvas-section-title-editor");
    expect(input.style.left).toBe(`${100 + TITLE_CHIP.insetFromSectionCornerPx}px`);
    expect(input.style.top).toBe(`${80 + TITLE_CHIP.insetFromSectionCornerPx}px`);
    expect(input.style.height).toBe(`${TITLE_CHIP.heightPx}px`);
    expect(Number.parseFloat(input.style.width)).toBeLessThan(520);
  });

  it("commits, cancels, and reverts empty section renames through the chip editor", async () => {
    await mountMeasured({ document: sectionRenameDocument() });

    const chip = () => document.querySelector("[data-canvas-section-title-chip='section-a']")!;
    await doubleClick(chip(), { clientX: 112, clientY: 92 });
    let input = screen.getByRole("textbox", { name: "Section title" }) as HTMLInputElement;
    await type(input, "Renamed section");
    await pressKey(input, { key: "Enter" });
    expect(screen.queryByRole("textbox", { name: "Section title" })).toBeNull();
    expect(screen.getAllByText("Renamed section").length).toBeGreaterThan(0);

    await doubleClick(chip(), { clientX: 112, clientY: 92 });
    input = screen.getByRole("textbox", { name: "Section title" }) as HTMLInputElement;
    await type(input, "Cancelled section");
    await pressKey(input, { key: "Escape" });
    expect(screen.queryByText("Cancelled section")).toBeNull();
    expect(screen.getAllByText("Renamed section").length).toBeGreaterThan(0);

    await doubleClick(chip(), { clientX: 112, clientY: 92 });
    input = screen.getByRole("textbox", { name: "Section title" }) as HTMLInputElement;
    await type(input, "   ");
    fireEvent.blur(input);
    await settle();
    expect(screen.getAllByText("Renamed section").length).toBeGreaterThan(0);
  });
});

describe("CanvasEditor: section toolbar", () => {
  function sectionDocument(): InteractiveCanvasDocument {
    return {
      schemaVersion: 1,
      id: "section-toolbar-test",
      mode: "diagram",
      size: { width: 1240, height: 760 },
      viewport: { x: 0, y: 0, zoom: 1 },
      objects: [
        {
          id: "section-a",
          type: "section",
          text: "Section A",
          color: "blue",
          geometry: { x: 120, y: 120, width: 320, height: 220 },
          style: { shape: "section", strokeStyle: "solid" },
        },
      ],
      connections: [],
    };
  }

  async function selectSection() {
    const section = screen.getByRole("button", { name: /Section A/i });
    await pointerClick(section, { clientX: 180, clientY: 160 });
    return section as HTMLElement;
  }

  it("keeps only one section toolbar flyout mounted when switching color and border style", async () => {
    const { container } = await mountMeasured({ document: sectionDocument() });

    await selectSection();
    await click(container.querySelector('[data-toolbar-action="color"]')!);
    expect(container.querySelectorAll("[data-canvas-color]").length).toBe(10);
    expect(container.querySelector('[data-toolbar-flyout="section-border"]')).toBeNull();

    await click(container.querySelector('[data-toolbar-action="section-border-style"]')!);
    expect(container.querySelectorAll("[data-canvas-color]").length).toBe(0);
    expect(container.querySelector('[data-toolbar-flyout="section-border"]')).toBeTruthy();

    await click(container.querySelector('[data-toolbar-action="color"]')!);
    expect(container.querySelectorAll("[data-canvas-color]").length).toBe(10);
    expect(container.querySelector('[data-toolbar-flyout="section-border"]')).toBeNull();
  });

  it("section color pick updates fill and border together through the section role cells", async () => {
    const { container } = await mountMeasured({ canvasStyle: FIGJAM_CANVAS_STYLE, document: sectionDocument() });

    const section = await selectSection();
    await click(container.querySelector('[data-toolbar-action="color"]')!);
    await click(container.querySelector('[data-canvas-color="green"]')!);

    // One pick drives both colors through the section role cells: body =
    // tint, frame border = the title chip's FILL color (§3.2).
    expect(section.style.background).toBe("#F0F8F2");
    expect(section.style.borderColor).toBe("#C5E9CB");
  });

  it("section border-style flyout sets the stroke style without touching colors", async () => {
    const { container } = await mountMeasured({ canvasStyle: FIGJAM_CANVAS_STYLE, document: sectionDocument() });

    const section = await selectSection();
    await click(container.querySelector('[data-toolbar-action="section-border-style"]')!);
    await click(container.querySelector('[data-section-border-style="dashed"]')!);

    expect(section.style.borderStyle).toBe("dashed");
    // Colors are untouched: the blue section cells (tint fill, chip-fill border).
    expect(section.style.background).toBe("#F1F6FE");
    expect(section.style.borderColor).toBe("#CDDFFF");
  });
});

describe("CanvasEditor: Shapes creation flow (panel-armed repeat placement)", () => {
  /** Empty board with an identity viewport so screen coords === world coords. */
  function emptyBoardDocument(): InteractiveCanvasDocument {
    return {
      schemaVersion: 1,
      id: "shapes-flow-test",
      mode: "diagram",
      viewport: { x: 0, y: 0, zoom: 1 },
      objects: [],
      connections: [],
    };
  }

  const renderEditor = (doc: InteractiveCanvasDocument = emptyBoardDocument()) => mountMeasured({ document: doc });

  async function openShapesPanel(container: HTMLElement) {
    await click(container.querySelector('[data-dock-tool="shapes"]')!);
    return container.querySelector("[data-shapes-panel]") as HTMLElement;
  }

  async function pickShape(container: HTMLElement, entryId: string) {
    await click(container.querySelector(`[data-shape-entry="${entryId}"]`)!);
  }

  /** Sub-threshold click on the stage — down+up at the same point places at that point. */
  const placeAt = (stage: HTMLElement, clientX: number, clientY: number, pointerId = 1) =>
    pointerClick(stage, { pointerId, clientX, clientY });

  async function hover(stage: HTMLElement, clientX: number, clientY: number) {
    fireEvent.pointerMove(stage, { clientX, clientY });
    await settle();
  }

  function placedObjectCount(container: HTMLElement) {
    return container.querySelectorAll(".interactive-canvas-object").length;
  }

  it("picking a shape keeps the panel open and highlights the picked entry", async () => {
    const { container } = await renderEditor();
    const panel = await openShapesPanel(container);

    await pickShape(container, "shape-square");

    expect(panel.getAttribute("data-state")).toBe("open");
    const entry = container.querySelector('[data-shape-entry="shape-square"]') as HTMLElement;
    expect(entry.getAttribute("data-selected")).toBe("true");
    expect(entry.getAttribute("aria-pressed")).toBe("true");
  });

  it("moving the cursor over the canvas with a shape armed shows a real-shape ghost before any click", async () => {
    const { container, stage } = await renderEditor();
    await openShapesPanel(container);
    await pickShape(container, "shape-square");

    expect(container.querySelector("[data-canvas-place-ghost]")).toBeNull();
    await hover(stage, 400, 300);
    // The ghost renders the ACTUAL draft object through ObjectShape, not a
    // generic dashed box.
    const ghost = container.querySelector("[data-canvas-place-ghost]") as HTMLElement;
    expect(ghost).toBeTruthy();
    expect(ghost.querySelector(".interactive-canvas-object")).toBeTruthy();
    expect(container.querySelector("[data-canvas-place-preview]")).toBeNull();

    // Leaving the stage clears the ghost.
    fireEvent.pointerLeave(stage);
    await settle();
    expect(container.querySelector("[data-canvas-place-ghost]")).toBeNull();
  });

  it("an Advanced (icon) pick ghosts and places the actual glyph", async () => {
    const { container, stage } = await renderEditor();
    await openShapesPanel(container);
    await pickShape(container, "icon-database");

    await hover(stage, 400, 300);
    const ghost = container.querySelector("[data-canvas-place-ghost]") as HTMLElement;
    expect(ghost.querySelector('[data-canvas-icon-id="database"]')).toBeTruthy();

    await placeAt(stage, 400, 300);
    expect(container.querySelectorAll("[data-canvas-object-layer] .interactive-canvas-object")).toHaveLength(1);
    const placed = container.querySelector("[data-canvas-object-layer] .interactive-canvas-object") as HTMLElement;
    // The glyph made it onto the object — an icon object without one renders blank.
    expect(placed.querySelector('[data-canvas-icon-id="database"] svg')).toBeTruthy();
  });

  it("a direction-variant pick (triangle down) places with that direction", async () => {
    const { container, stage } = await renderEditor();
    await openShapesPanel(container);
    await pickShape(container, "shape-triangle-down");

    await placeAt(stage, 400, 300);
    expect(container.querySelectorAll("[data-canvas-object-layer] .interactive-canvas-object")).toHaveLength(1);
  });

  it("a human's own placement never wears the agent-change halo (no data-changed ring)", async () => {
    const { container, stage } = await renderEditor();
    await openShapesPanel(container);
    await pickShape(container, "shape-square");

    await placeAt(stage, 300, 240);
    expect(container.querySelectorAll("[data-canvas-object-layer] .interactive-canvas-object")).toHaveLength(1);
    // The gray 5px ring is reserved for agent-sourced changes; direct
    // manipulation (place/move/resize) must not decorate itself.
    expect(container.querySelector('[data-changed="true"]')).toBeNull();
  });

  it("placing a shape keeps the placement tool armed so repeated clicks keep placing", async () => {
    const { container, stage } = await renderEditor();
    const panel = await openShapesPanel(container);
    await pickShape(container, "shape-square");
    expect(placedObjectCount(container)).toBe(0);

    await placeAt(stage, 300, 240);
    expect(container.querySelectorAll("[data-canvas-object-layer] .interactive-canvas-object")).toHaveLength(1);

    // Still in placement mode: panel open, entry highlighted, next click places again.
    expect(panel.getAttribute("data-state")).toBe("open");
    expect(container.querySelector('[data-shape-entry="shape-square"]')!.getAttribute("data-selected")).toBe("true");

    await placeAt(stage, 700, 500, 2);
    expect(container.querySelectorAll("[data-canvas-object-layer] .interactive-canvas-object")).toHaveLength(2);
  });

  it("closing the Shapes panel exits placement mode (tool reverts to select)", async () => {
    const { container, stage } = await renderEditor();
    await openShapesPanel(container);
    await pickShape(container, "shape-square");

    await click(screen.getByLabelText("Close shapes panel"));

    expect(stage.getAttribute("data-canvas-select-tool")).toBe("true");
    await placeAt(stage, 300, 240);
    expect(placedObjectCount(container)).toBe(0);
  });

  it("picking another dock tool closes the panel and exits placement mode", async () => {
    const { container, stage } = await renderEditor();
    await openShapesPanel(container);
    await pickShape(container, "shape-square");

    await click(container.querySelector('[data-dock-tool="select"]')!);

    const panel = container.querySelector("[data-shapes-panel]") as HTMLElement;
    expect(panel.getAttribute("data-state")).toBe("closing");
    expect(stage.getAttribute("data-canvas-select-tool")).toBe("true");
  });

  it("Escape first disarms the shape tool (panel stays open, highlight clears), then closes the panel", async () => {
    const { container, stage } = await renderEditor();
    const panel = await openShapesPanel(container);
    await pickShape(container, "shape-square");
    await hover(stage, 400, 300);
    expect(container.querySelector("[data-canvas-place-ghost]")).toBeTruthy();

    await keyDown({ key: "Escape" });

    expect(panel.getAttribute("data-state")).toBe("open");
    expect(container.querySelector('[data-shape-entry="shape-square"]')!.getAttribute("data-selected")).toBeNull();
    expect(stage.getAttribute("data-canvas-select-tool")).toBe("true");
    expect(container.querySelector("[data-canvas-place-ghost]")).toBeNull();

    await keyDown({ key: "Escape" });

    expect(panel.getAttribute("data-state")).toBe("closing");
  });
});
