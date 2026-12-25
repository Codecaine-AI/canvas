import { hitBoundsForObject } from "../../../../../objects/geometry";
import { describe, expect, it } from "bun:test";
import { IDLE_INTERACTION_STATE, MIN_DIRECT_RESIZE_SIZE, RESIZE_HANDLES, applyResizeHandle, cancelInteraction, stepInteraction, type CanvasAction, type CanvasPointerEvent, type InteractionContext, type InteractiveCanvasConnection, type InteractiveCanvasDocument, type InteractiveCanvasObject, type ResizeHandle } from "../../../../../index";
import { canvasThemePreset } from "../../../../../theme/canvas-style";

/** Selection slice resize-handle math and gesture coverage. */
function makeObject(overrides: Partial<InteractiveCanvasObject> & { id: string }): InteractiveCanvasObject {
  return {
    type: "process",
    text: overrides.id,
    geometry: { x: 0, y: 0, width: 100, height: 100 },
    ...overrides,
  };
}

function makeDocument(
  objects: InteractiveCanvasObject[],
  connections: InteractiveCanvasConnection[] = [],
): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "test-doc",
    mode: "diagram",
    objects,
    connections,
  };
}

function makeContext(
  document: InteractiveCanvasDocument,
  overrides: Partial<InteractionContext> = {},
): InteractionContext {
  return {
    document,
    selection: { kind: "none" },
    tool: "select",
    viewport: { x: 0, y: 0, zoom: 1 },
    ...overrides,
  };
}

function pointerEvent(overrides: Partial<CanvasPointerEvent> & { type: CanvasPointerEvent["type"] }): CanvasPointerEvent {
  return {
    world: { x: 0, y: 0 },
    screen: { x: 0, y: 0 },
    button: 0,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    hit: { kind: "canvas" },
    ...overrides,
  };
}

function down(world: { x: number; y: number }, hit: CanvasPointerEvent["hit"], shiftKey = false): CanvasPointerEvent {
  return pointerEvent({ type: "down", world, screen: world, hit, shiftKey });
}

function move(world: { x: number; y: number }, hit: CanvasPointerEvent["hit"] = { kind: "canvas" }): CanvasPointerEvent {
  return pointerEvent({ type: "move", world, screen: world, hit });
}

function up(world: { x: number; y: number }, hit: CanvasPointerEvent["hit"] = { kind: "canvas" }, shiftKey = false): CanvasPointerEvent {
  return pointerEvent({ type: "up", world, screen: world, hit, shiftKey });
}

function updateGeometriesActions(actions: CanvasAction[]) {
  return actions.filter(
    (action): action is Extract<CanvasAction, { type: "canvas.updateObjectGeometries" }> =>
      action.type === "canvas.updateObjectGeometries",
  );
}

function reconcileSectionActions(actions: CanvasAction[]) {
  return actions.filter(
    (action): action is Extract<CanvasAction, { type: "canvas.reconcileSectionMembership" }> =>
      action.type === "canvas.reconcileSectionMembership",
  );
}

describe("interaction: resize snapping", () => {
  it("shows no guide for an edge that the aspect lock moved off its line", () => {
    const context = makeContext(makeDocument([
      makeObject({ id: "a", type: "octagon", geometry: { x: 100, y: 100, width: 200, height: 200 } }),
      makeObject({ id: "b", geometry: { x: 100, y: 600, width: 202, height: 50 } }),
    ]));
    const pressed = stepInteraction(IDLE_INTERACTION_STATE, down({ x: 300, y: 300 }, { kind: "handle", objectId: "a", handle: "se" }), context);
    const moved = stepInteraction(pressed.state, move({ x: 301, y: 350 }), context);

    expect(updateGeometriesActions(moved.dispatch)[0]?.geometries["a"]?.width).toBe(250);
    expect(moved.overlay.guides).toEqual([]);
  });

  it("shows no guide when the aspect lock moved the edge off its line by a fraction of a pixel", () => {
    const context = {
      ...makeContext(makeDocument([
        makeObject({ id: "a", type: "octagon", geometry: { x: 100, y: 100, width: 200, height: 200 } }),
        makeObject({ id: "b", geometry: { x: 302, y: 600, width: 900, height: 50 } }),
      ])),
      viewport: { x: 0, y: 0, zoom: 4 },
    };
    const pressed = stepInteraction(IDLE_INTERACTION_STATE, down({ x: 300, y: 300 }, { kind: "handle", objectId: "a", handle: "se" }), context);
    const moved = stepInteraction(pressed.state, move({ x: 301, y: 302.25 }), context);

    expect(updateGeometriesActions(moved.dispatch)[0]?.geometries["a"]?.width).toBe(202.25);
    expect(moved.overlay.guides).toEqual([]);
  });

  it("leaves a captioned icon at the pointer when its drawn edge cannot reach the line", () => {
    const icon = makeObject({ id: "a", type: "icon", icon: "agent", text: "My process worker", style: { shape: "icon" }, geometry: { x: 100, y: 100, width: 160, height: 72 } });
    const raw = { ...icon.geometry, height: 73 };
    const drawn = hitBoundsForObject({ ...icon, geometry: raw });
    const context = {
      ...makeContext(makeDocument([icon, makeObject({ id: "b", geometry: { x: 700, y: drawn.y, width: 60, height: drawn.height + 1 } })])),
      viewport: { x: 0, y: 0, zoom: 4 },
    };
    const pressed = stepInteraction(IDLE_INTERACTION_STATE, down({ x: 180, y: 172 }, { kind: "handle", objectId: "a", handle: "s" }), context);
    const moved = stepInteraction(pressed.state, move({ x: 180, y: 173 }), context);

    expect(updateGeometriesActions(moved.dispatch)[0]?.geometries["a"]).toEqual(raw);
    expect(moved.overlay.guides).toEqual([]);
  });

  it("keeps the stored width of a box that is narrower than the minimum when only its height changes", () => {
    const narrow = { x: 100, y: 100, width: 40, height: 100 };
    const context = makeContext(makeDocument([makeObject({ id: "a", geometry: narrow }), makeObject({ id: "b", geometry: { x: 500, y: 100, width: 50, height: 152 } })]));
    const pressed = stepInteraction(IDLE_INTERACTION_STATE, down({ x: 120, y: 200 }, { kind: "handle", objectId: "a", handle: "s" }), context);
    const moved = stepInteraction(pressed.state, move({ x: 120, y: 251 }), context);

    expect(updateGeometriesActions(moved.dispatch)[0]?.geometries["a"]).toEqual({ ...narrow, height: 152 });
    expect(moved.overlay.guides?.map((guide) => guide.position)).toEqual([252]);
  });

  const start = { x: 100, y: 100, width: 300, height: 150 };

  // Each other box lines up with an edge or a center the handle does not move.
  it.each([
    ["ignores a line near the fixed edge", "e", { x: 105, y: 600, width: 900, height: 50 }, { x: 401, y: 175 }, { ...start, width: 301 }, []],
    ["ignores a line near the center", "e", { x: 253, y: 600, width: 900, height: 50 }, { x: 401, y: 175 }, { ...start, width: 301 }, []],
    ["snaps the moving edge although the fixed edge is aligned", "e", { x: 100, y: 600, width: 302, height: 50 }, { x: 401, y: 175 }, { ...start, width: 302 }, [402]],
    ["snaps a north-west corner by its own two edges", "nw", { x: 98, y: 98, width: 900, height: 900 }, { x: 99, y: 99 }, { x: 98, y: 98, width: 302, height: 152 }, [98, 98]],
    ["leaves out a west snap below the minimum width", "w", { x: 355, y: 600, width: 900, height: 50 }, { x: 352, y: 175 }, { ...start, x: 352, width: 48 }, []],
    ["leaves out a north snap below the minimum height", "n", { x: 600, y: 205, width: 50, height: 900 }, { x: 250, y: 202 }, { ...start, y: 202, height: 48 }, []],
  ] as const)("%s", (_name, handle, other, to, geometry, guides) => {
    const context = makeContext(makeDocument([makeObject({ id: "a", geometry: start }), makeObject({ id: "b", geometry: other })]));
    const from = { e: { x: 400, y: 175 }, w: { x: 100, y: 175 }, n: { x: 250, y: 100 }, nw: { x: 100, y: 100 } }[handle];
    const pressed = stepInteraction(IDLE_INTERACTION_STATE, down(from, { kind: "handle", objectId: "a", handle }), context);
    const moved = stepInteraction(pressed.state, move(to), context);

    expect(updateGeometriesActions(moved.dispatch)[0]?.geometries["a"]).toEqual(geometry);
    expect(moved.overlay.guides?.map((guide) => guide.position)).toEqual([...guides]);
  });

  it("shows no guide for a snap that the minimum width refused, although the edge is almost on the line", () => {
    const context = {
      ...makeContext(makeDocument([
        makeObject({ id: "a", geometry: start }),
        makeObject({ id: "b", geometry: { x: 352.4, y: 600, width: 900, height: 50 } }),
      ])),
      viewport: { x: 0, y: 0, zoom: 4 },
    };
    const pressed = stepInteraction(IDLE_INTERACTION_STATE, down({ x: 100, y: 175 }, { kind: "handle", objectId: "a", handle: "w" }), context);
    const moved = stepInteraction(pressed.state, move({ x: 352, y: 175 }), context);

    expect(updateGeometriesActions(moved.dispatch)[0]?.geometries["a"]).toEqual({ ...start, x: 352, width: 48 });
    expect(moved.overlay.guides).toEqual([]);
  });
});

describe("interaction: applyResizeHandle", () => {
  const start = { x: 100, y: 100, width: 200, height: 150 };

  it.each([
    ["se", 50, 30, { x: 100, y: 100, width: 250, height: 180 }],
    ["nw", -50, -30, { x: 50, y: 70, width: 250, height: 180 }],
    ["ne", 50, -30, { x: 100, y: 70, width: 250, height: 180 }],
    ["sw", -50, 30, { x: 50, y: 100, width: 250, height: 180 }],
    ["n", 0, 30, { x: 100, y: 130, width: 200, height: 120 }],
    ["s", 0, 30, { x: 100, y: 100, width: 200, height: 180 }],
    ["e", 40, 0, { x: 100, y: 100, width: 240, height: 150 }],
    ["w", -40, 0, { x: 60, y: 100, width: 240, height: 150 }],
  ] as const)("%s handle moves its own edges and anchors the opposite side (dx %d, dy %d)", (handle, dx, dy, expected) => {
    expect(applyResizeHandle(start, handle, dx, dy)).toEqual(expected);
  });

  it("clamps to MIN_DIRECT_RESIZE_SIZE when dragging past the opposite edge, keeping the anchored corner", () => {
    const result = applyResizeHandle(start, "se", -1000, -1000);
    expect(result.width).toBe(MIN_DIRECT_RESIZE_SIZE);
    expect(result.height).toBe(MIN_DIRECT_RESIZE_SIZE);
    // Anchored corner (nw, i.e. x/y) must not move.
    expect(result.x).toBe(100);
    expect(result.y).toBe(100);

    // nw past the se corner: 48x48 with right/bottom held at (300, 250).
    expect(applyResizeHandle(start, "nw", 1000, 1000)).toEqual({ x: 252, y: 202, width: 48, height: 48 });
  });

  it("covers all 8 documented resize handles", () => {
    expect(RESIZE_HANDLES).toHaveLength(8);
    for (const handle of RESIZE_HANDLES) {
      const result = applyResizeHandle(start, handle as ResizeHandle, 5, 5);
      expect(result.width).toBeGreaterThanOrEqual(MIN_DIRECT_RESIZE_SIZE);
      expect(result.height).toBeGreaterThanOrEqual(MIN_DIRECT_RESIZE_SIZE);
    }
  });
});

describe("interaction: resize gesture via stepInteraction", () => {
  it("keeps an octagon square under edge and corner handles", () => {
    const document = makeDocument([
      makeObject({ id: "stop", type: "octagon", geometry: { x: 100, y: 100, width: 140, height: 140 } }),
    ]);
    const ctx = makeContext(document, { selection: { kind: "objects", objectIds: ["stop"] } });
    const drag = (handle: ResizeHandle, from: { x: number; y: number }, to: { x: number; y: number }) => {
      const hit = { kind: "handle" as const, objectId: "stop", handle };
      const started = stepInteraction(IDLE_INTERACTION_STATE, down(from, hit), ctx);
      return updateGeometriesActions(stepInteraction(started.state, move(to, hit), ctx).dispatch)[0]!.geometries.stop!;
    };

    // East edge: the height follows the width, centered on the start box.
    expect(drag("e", { x: 240, y: 170 }, { x: 300, y: 170 })).toEqual({ x: 100, y: 70, width: 200, height: 200 });
    // Corner: the larger implied side wins, the opposite corner holds.
    expect(drag("se", { x: 240, y: 240 }, { x: 300, y: 260 })).toEqual({ x: 100, y: 100, width: 200, height: 200 });
    expect(drag("nw", { x: 100, y: 100 }, { x: 80, y: 40 })).toEqual({ x: 40, y: 40, width: 200, height: 200 });
  });

  it("emits updateObjectGeometries with recordHistory true once, then false, for a handle drag", () => {
    const document = makeDocument([makeObject({ id: "a", geometry: { x: 100, y: 100, width: 200, height: 150 } })]);
    const ctx = makeContext(document, { selection: { kind: "objects", objectIds: ["a"] } });
    const handleHit = { kind: "handle" as const, objectId: "a", handle: "se" as ResizeHandle };

    let result = stepInteraction(IDLE_INTERACTION_STATE, down({ x: 300, y: 250 }, handleHit), ctx);
    expect(result.state.kind).toBe("resize");

    result = stepInteraction(result.state, move({ x: 350, y: 280 }, handleHit), ctx);
    let geometryActions = updateGeometriesActions(result.dispatch);
    expect(geometryActions).toHaveLength(1);
    expect(geometryActions[0]!.recordHistory).toBe(true);
    expect(geometryActions[0]!.geometries.a).toEqual({ x: 100, y: 100, width: 250, height: 180 });

    result = stepInteraction(result.state, move({ x: 360, y: 290 }, handleHit), ctx);
    geometryActions = updateGeometriesActions(result.dispatch);
    expect(geometryActions[0]!.recordHistory).toBe(false);

    result = stepInteraction(result.state, up({ x: 360, y: 290 }, handleHit), ctx);
    expect(result.state.kind).toBe("idle");
    expect(reconcileSectionActions(result.dispatch)).toEqual([
      { type: "canvas.reconcileSectionMembership", recordHistory: false },
    ]);
  });

  it("restores the start geometry on Escape/cancel mid-resize", () => {
    const document = makeDocument([makeObject({ id: "a", geometry: { x: 100, y: 100, width: 200, height: 150 } })]);
    const ctx = makeContext(document, { selection: { kind: "objects", objectIds: ["a"] } });
    const handleHit = { kind: "handle" as const, objectId: "a", handle: "se" as ResizeHandle };

    let result = stepInteraction(IDLE_INTERACTION_STATE, down({ x: 300, y: 250 }, handleHit), ctx);
    result = stepInteraction(result.state, move({ x: 350, y: 280 }, handleHit), ctx);
    expect(result.state.kind).toBe("resize");

    const cancelResult = cancelInteraction(result.state);
    expect(cancelResult.state.kind).toBe("idle");
    const geometryActions = updateGeometriesActions(cancelResult.dispatch);
    expect(geometryActions[0]!.recordHistory).toBe(false);
    expect(geometryActions[0]!.geometries.a).toEqual({ x: 100, y: 100, width: 200, height: 150 });
  });

  it("does not resize a locked section", () => {
    const document = makeDocument([
      makeObject({
        id: "section-a",
        type: "section",
        text: "A",
        color: "gray",
        locked: "background",
        geometry: { x: 100, y: 100, width: 200, height: 150 },
      }),
    ]);
    const ctx = makeContext(document, { selection: { kind: "objects", objectIds: ["section-a"] } });
    const handleHit = { kind: "handle" as const, objectId: "section-a", handle: "se" as ResizeHandle };

    const result = stepInteraction(IDLE_INTERACTION_STATE, down({ x: 300, y: 250 }, handleHit), ctx);

    expect(result.state.kind).toBe("idle");
    expect(updateGeometriesActions(result.dispatch)).toHaveLength(0);
  });

  it("does not resize a child of an all-locked section", () => {
    const document = makeDocument([
      makeObject({
        id: "section-a",
        type: "section",
        text: "A",
        color: "gray",
        locked: "all",
        geometry: { x: 0, y: 0, width: 260, height: 220 },
      }),
      makeObject({
        id: "child",
        parentId: "section-a",
        geometry: { x: 50, y: 50, width: 100, height: 80 },
      }),
    ]);
    const ctx = makeContext(document, { selection: { kind: "objects", objectIds: ["child"] } });
    const handleHit = { kind: "handle" as const, objectId: "child", handle: "se" as ResizeHandle };

    const result = stepInteraction(IDLE_INTERACTION_STATE, down({ x: 150, y: 130 }, handleHit), ctx);

    expect(result.state.kind).toBe("idle");
    expect(updateGeometriesActions(result.dispatch)).toHaveLength(0);
  });
});

describe("interaction: resizing a card note", () => {
  // One line of schematic note text needs 60px (14 + 24 + 14, on the grid): objects/sticky/note-fit.ts.
  const note = makeObject({
    id: "n",
    type: "sticky",
    text: "Short note",
    style: { shape: "note" },
    geometry: { x: 100, y: 100, width: 240, height: 60 },
  });
  const drag = (handle: ResizeHandle, from: { x: number; y: number }, to: { x: number; y: number }) => {
    const ctx = makeContext(makeDocument([note]), {
      selection: { kind: "objects", objectIds: ["n"] },
      canvasStyle: canvasThemePreset("schematic-light"),
    });
    const hit = { kind: "handle" as const, objectId: "n", handle };
    const pressed = stepInteraction(IDLE_INTERACTION_STATE, down(from, hit), ctx);
    return updateGeometriesActions(stepInteraction(pressed.state, move(to, hit), ctx).dispatch)[0]!.geometries.n;
  };

  it("keeps a dragged height taller than its text needs", () => {
    expect(drag("s", { x: 220, y: 160 }, { x: 220, y: 260 })).toEqual({ x: 100, y: 100, width: 240, height: 160 });
  });

  it("stops at the height its text needs, from the south and the north handle", () => {
    expect(drag("s", { x: 220, y: 160 }, { x: 220, y: 120 })).toEqual({ x: 100, y: 100, width: 240, height: 60 });
    expect(drag("n", { x: 220, y: 100 }, { x: 220, y: 140 })).toEqual({ x: 100, y: 100, width: 240, height: 60 });
  });
});
