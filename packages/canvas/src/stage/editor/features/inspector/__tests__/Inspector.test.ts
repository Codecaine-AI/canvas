import { afterEach, describe, expect, it, mock } from "bun:test";
import { fireEvent, within } from "@testing-library/dom";
import {
  createInteractiveCanvasState,
  reduceInteractiveCanvasState,
  type CanvasAction,
} from "../../../../../state/actions";
import { noteNeededHeight } from "../../../../../objects/sticky/note-fit";
import { DEFAULT_CANVAS_STYLE } from "../../../../../theme/canvas-style";
import type {
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
} from "../../../../../state/schema";
import { ICON_GLYPHS, ICON_GLYPH_IDS } from "../../../../../objects/shapes/icon/icon-glyphs";
import { mountView, settle, unmountViews } from "../../../../__tests__/canvas-stage-test-utils";
import { mountEditor, unmountEditors } from "../../../__tests__/editor-mount";
import { Inspector, type InspectorProps } from "../Inspector";

afterEach(async () => {
  await unmountViews();
  await unmountEditors();
});

const geometry = { x: 40, y: 40, width: 160, height: 80 };

const OBJECTS = {
  shape: { id: "api", type: "process", text: "API", detail: "port 8080", geometry },
  icon: { id: "db", type: "icon", icon: "database", text: "Database", geometry },
  section: { id: "backend", type: "section", text: "Backend", geometry },
  sticky: { id: "note", type: "sticky", text: "Remember the cache", geometry },
} satisfies Record<string, InteractiveCanvasObject>;

function documentWith(object: InteractiveCanvasObject): InteractiveCanvasDocument {
  return { schemaVersion: 1, id: "inspector-test", mode: "diagram", objects: [object], connections: [] };
}

/** The Inspector's props for one selected object (React: `selectedObject` and `selectionContext` came as props). */
function inspectorFor(object: InteractiveCanvasObject): InspectorProps {
  return {
    document: documentWith(object),
    selection: { kind: "objects", objectIds: [object.id] },
    style: DEFAULT_CANVAS_STYLE,
  };
}

/**
 * Mounts the Inspector for `object`. `dispatch` gets each `RequestedAction`'s
 * action, as the React `dispatch` prop did.
 */
async function renderInspector(
  object: InteractiveCanvasObject,
  dispatch: (action: CanvasAction) => void = mock((_action: CanvasAction) => {}),
) {
  const view = await mountView(Inspector, inspectorFor(object), {
    onEmit: (event) => {
      if (event._tag === "RequestedAction") dispatch(event.action);
    },
  });
  return {
    ...within(view.container),
    container: view.container,
    dispatch: dispatch as ReturnType<typeof mock<(action: CanvasAction) => void>>,
    unmount: view.unmount,
    rerenderWith: (next: InteractiveCanvasObject) => view.setProps(inspectorFor(next)),
  };
}

async function click(element: Element) {
  fireEvent.click(element);
  await settle();
}

/** Types `value` into a field, as one input event. */
async function type(field: Element, value: string) {
  fireEvent.input(field, { target: { value } });
  await settle();
}

async function pressKey(element: Element, key: string) {
  fireEvent.keyDown(element, { key });
  await settle();
}

function updateObject(objectId: string, patch: Partial<InteractiveCanvasObject>): CanvasAction {
  return { type: "canvas.updateObject", objectId, patch };
}

/** The rendered picker groups, in DOM order: category id + glyph ids. */
function pickerGroups(container: HTMLElement) {
  return Array.from(container.querySelectorAll("[data-icon-category]")).map((group) => ({
    category: group.getAttribute("data-icon-category"),
    glyphs: Array.from(group.querySelectorAll("[data-icon-glyph]")).map((cell) =>
      cell.getAttribute("data-icon-glyph"),
    ),
  }));
}

describe("Inspector has no detail field", () => {
  it("shows no Detail field for any kind, a shape with a stored detail included", async () => {
    for (const object of Object.values(OBJECTS)) {
      const { queryByLabelText, queryByDisplayValue, unmount } = await renderInspector(object);
      expect(queryByLabelText("Detail")).toBeNull();
      expect(queryByDisplayValue("port 8080")).toBeNull();
      await unmount();
    }
  });
});

describe("Inspector icon pickers", () => {
  it("section Icon: search, pick, and None write the header icon", async () => {
    const { getByRole, getByLabelText, queryByLabelText, container, dispatch, rerenderWith } =
      await renderInspector(OBJECTS.section);

    await click(getByRole("button", { name: "Icon: None" }));
    expect(getByRole("button", { name: "None" }).getAttribute("aria-pressed")).toBe("true");
    expect(pickerGroups(container).flatMap((group) => group.glyphs)).toHaveLength(
      ICON_GLYPH_IDS.length,
    );

    await type(getByLabelText("Search icons"), "brand");
    const brandIds = ICON_GLYPH_IDS.filter((glyph) => ICON_GLYPHS[glyph].category === "brands");
    expect(pickerGroups(container)).toEqual([{ category: "brands", glyphs: brandIds }]);

    await click(getByRole("button", { name: ICON_GLYPHS["brand-docker"].label }));
    expect(dispatch).toHaveBeenLastCalledWith(updateObject("backend", { icon: "brand-docker" }));
    // Picking closes the picker.
    expect(queryByLabelText("Search icons")).toBeNull();

    await rerenderWith({ ...OBJECTS.section, icon: "brand-docker" });
    await click(getByRole("button", { name: "Icon: Docker" }));
    expect(getByRole("button", { name: "Docker" }).getAttribute("aria-pressed")).toBe("true");
    await click(getByRole("button", { name: "None" }));
    // Strict: the patch must carry `icon: undefined` (a bare {} would keep the icon).
    expect(dispatch.mock.lastCall?.[0]).toStrictEqual(updateObject("backend", { icon: undefined }));
    expect(queryByLabelText("Search icons")).toBeNull();
  });

  it("says so when no icon matches the search", async () => {
    const { getByRole, getByLabelText, getByText, container } = await renderInspector(OBJECTS.section);
    await click(getByRole("button", { name: "Icon: None" }));
    await type(getByLabelText("Search icons"), "zzzz");
    expect(pickerGroups(container)).toEqual([]);
    expect(getByText("No icons found")).toBeTruthy();
  });

  it("icon Glyph: no None option, and a pick writes the glyph", async () => {
    const { getByRole, queryByRole, dispatch } = await renderInspector(OBJECTS.icon);

    await click(getByRole("button", { name: "Glyph: Database" }));
    expect(queryByRole("button", { name: "None" })).toBeNull();
    expect(getByRole("button", { name: "Database" }).getAttribute("aria-pressed")).toBe("true");

    await click(getByRole("button", { name: "Server" }));
    expect(dispatch).toHaveBeenLastCalledWith(updateObject("db", { icon: "server" }));
  });

  it("Escape closes the picker without reaching the window-level canvas hotkeys", async () => {
    const windowKeydown = mock((_event: KeyboardEvent) => {});
    window.addEventListener("keydown", windowKeydown);
    try {
      const { getByRole, queryByLabelText } = await renderInspector(OBJECTS.section);
      const toggle = getByRole("button", { name: "Icon: None" });
      await click(toggle);

      const cell = within(getByRole("group", { name: "Data" })).getByRole("button", {
        name: "Database",
      });
      await pressKey(cell, "Escape");

      expect(queryByLabelText("Search icons")).toBeNull();
      expect(document.activeElement).toBe(toggle);
      expect(windowKeydown).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowKeydown);
    }
  });
});

describe("Inspector keyboard and size fields", () => {
  it("keeps keys on its controls (Backspace after a glyph pick) away from the canvas hotkeys", async () => {
    const windowKeydown = mock((_event: KeyboardEvent) => {});
    window.addEventListener("keydown", windowKeydown);
    try {
      const { getByRole } = await renderInspector(OBJECTS.icon);
      await click(getByRole("button", { name: "Glyph: Database" }));
      await click(getByRole("button", { name: "Server" }));
      // Focus is back on the toggle; Backspace and arrows must not delete or nudge.
      const toggle = document.activeElement as HTMLElement;
      expect(toggle.tagName).toBe("BUTTON");
      await pressKey(toggle, "Backspace");
      await pressKey(toggle, "ArrowLeft");
      expect(windowKeydown).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowKeydown);
    }
  });

  it("applies a typed width on Enter, not per keystroke, and Escape drops the draft", async () => {
    const { getByLabelText, dispatch } = await renderInspector(OBJECTS.shape);
    const width = getByLabelText("Object width") as HTMLInputElement;
    await type(width, "2");
    await type(width, "20");
    await type(width, "200");
    expect(dispatch).not.toHaveBeenCalled();
    await pressKey(width, "Enter");
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "canvas.resizeObject",
      objectId: "api",
      width: 200,
      height: geometry.height,
    });

    const height = getByLabelText("Object height") as HTMLInputElement;
    await type(height, "300");
    await pressKey(height, "Escape");
    fireEvent.blur(height);
    await settle();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(height.value).toBe(String(geometry.height));
  });

  it("keeps a stop-sign octagon square: either typed side drives the other", async () => {
    const stop: InteractiveCanvasObject = {
      id: "stop",
      type: "octagon",
      text: "Cancel",
      geometry: { x: 100, y: 100, width: 144, height: 144 },
    };
    const { getByLabelText, dispatch } = await renderInspector(stop);
    const width = getByLabelText("Object width") as HTMLInputElement;
    await type(width, "288");
    await pressKey(width, "Enter");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "canvas.resizeObject", objectId: "stop", width: 288, height: 288 });

    const height = getByLabelText("Object height") as HTMLInputElement;
    await type(height, "96");
    await pressKey(height, "Enter");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "canvas.resizeObject", objectId: "stop", width: 96, height: 96 });
  });
});

describe("Inspector size fields on a card note", () => {
  // Three lines need 14 + 3×24 + 14 = 100px; the reducer's 16px snap alone would store 96.
  const note: InteractiveCanvasObject = {
    id: "note",
    type: "sticky",
    text: "one\ntwo\nthree",
    color: "yellow",
    geometry: { x: 80, y: 80, width: 240, height: 100 },
    style: { shape: "note" },
  };

  for (const [field, value] of [["Object height", "20"], ["Object width", "256"]] as const) {
    it(`${field} keeps the note as tall as its text after the reducer's snap`, async () => {
      let state = createInteractiveCanvasState(documentWith(note));
      const { getByLabelText } = await renderInspector(note, (action) => {
        state = reduceInteractiveCanvasState(state, action);
      });
      const input = getByLabelText(field);
      await type(input, value);
      await pressKey(input, "Enter");
      const landed = state.document.objects[0]!;
      expect(landed.geometry.height).toBe(noteNeededHeight(landed, DEFAULT_CANVAS_STYLE)!);
      expect(landed.geometry.height).toBe(100);
    });
  }
});

describe("CanvasEditor showInspector", () => {
  it("mounts the Inspector only when asked, and never while cameraOnly", async () => {
    const editorDocument = documentWith(OBJECTS.shape);
    const inspector = (container: HTMLElement) =>
      within(container).queryByText("Inspector", { selector: "aside div" });

    const view = await mountEditor({ document: editorDocument });
    expect(inspector(view.container)).toBeNull();

    await view.setProps({ document: editorDocument, showInspector: true });
    expect(inspector(view.container)).toBeTruthy();

    await view.setProps({ document: editorDocument, showInspector: true, cameraOnly: true });
    expect(inspector(view.container)).toBeNull();
  });
});
