import { describe, expect, it } from "bun:test";
import { createInteractiveCanvasState, reduceInteractiveCanvasState, type CanvasAction } from "../../../state/actions";
import { sectionFitGeometry } from "../../../state/geometry";
import type { InteractiveCanvasDocument } from "../../../state/schema";
import { advanceSectionFits, startSectionFit } from "../section-fit-animation";

// The section fit as pure steps: live frames are non-history geometry
// updates, and the final fit action is the single undoable commit.

function board(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "section-fit-doc",
    mode: "diagram",
    objects: [
      {
        id: "section",
        type: "section",
        text: "Section",
        geometry: { x: 0, y: 0, width: 800, height: 600 },
        style: { shape: "section" },
      },
      { id: "child", type: "process", text: "Child", parentId: "section", geometry: { x: 96, y: 128, width: 160, height: 96 } },
    ],
    connections: [],
  };
}

const original = { x: 0, y: 0, width: 800, height: 600 };

function geometryOf(action: CanvasAction | undefined) {
  return action?.type === "canvas.updateObjectGeometries" ? action.geometries["section"] : undefined;
}

describe("section fit animation", () => {
  it("moves the section through eased frames, then restores it and commits one fit", () => {
    const document = board();
    const target = sectionFitGeometry(document, "section");
    const started = startSectionFit([], document, "section", { animate: true });
    expect(started.actions).toEqual([]);
    expect(started.fits).toHaveLength(1);

    // The first frame starts the clock at the original geometry.
    const first = advanceSectionFits(started.fits, 16);
    expect(geometryOf(first.actions[0])).toEqual(original);
    expect(first.actions[0]).toMatchObject({ recordHistory: false, snap: false, summary: "Fit section" });

    // Half way: between the original and the target, past the middle (ease-out).
    const middle = advanceSectionFits(first.fits, 90);
    const halfway = geometryOf(middle.actions[0]);
    expect(halfway?.width).toBeLessThan(original.width);
    expect(halfway?.width).toBeGreaterThan(target?.width ?? 0);
    expect(halfway?.width).toBeLessThan((original.width + (target?.width ?? 0)) / 2);

    // The end: the original geometry comes back, and the fit is the undoable step.
    const end = advanceSectionFits(middle.fits, 90);
    expect(end.fits).toEqual([]);
    expect(geometryOf(end.actions[0])).toEqual(original);
    expect(end.actions[1]).toEqual({ type: "canvas.fitSectionToChildren", sectionId: "section" });
  });

  it("commits at once when motion is reduced", () => {
    const step = startSectionFit([], board(), "section", { animate: false });

    expect(step.fits).toEqual([]);
    expect(step.actions).toEqual([{ type: "canvas.fitSectionToChildren", sectionId: "section" }]);
  });

  it.each([
    ["a full run", [16, 90, 90]],
    ["a run restarted midway", [16, 90, "restart", 16, 90, 90]],
  ] as const)("%s leaves one history entry, and undo restores the exact geometry", (_name, steps) => {
    let state = createInteractiveCanvasState(board());
    let fits = startSectionFit([], state.document, "section", { animate: true }).fits;
    for (const step of steps) {
      const next =
        step === "restart"
          ? startSectionFit(fits, state.document, "section", { animate: true })
          : advanceSectionFits(fits, step);
      fits = next.fits;
      state = next.actions.reduce(reduceInteractiveCanvasState, state);
    }
    expect(state.document.objects[0]?.geometry).toEqual(sectionFitGeometry(board(), "section")!);
    expect(state.history.past).toHaveLength(1);
    expect(reduceInteractiveCanvasState(state, { type: "canvas.undo" }).document.objects[0]?.geometry).toEqual(original);
  });

  it("starts nothing for a fitted section, a missing section or an object that is no section", () => {
    const document = board();
    const target = sectionFitGeometry(document, "section");
    const fitted: InteractiveCanvasDocument = {
      ...document,
      objects: document.objects.map((object) =>
        object.id === "section" && target ? { ...object, geometry: target } : object,
      ),
    };

    for (const [source, id] of [
      [fitted, "section"],
      [document, "missing"],
      [document, "child"],
    ] as const) {
      expect(startSectionFit([], source, id, { animate: true })).toEqual({ fits: [], actions: [] });
    }
  });

  it("restarts a running fit from the section's original geometry", () => {
    const document = board();
    const running = advanceSectionFits(startSectionFit([], document, "section", { animate: true }).fits, 16);
    const midway = advanceSectionFits(running.fits, 60);
    // The document a second request sees holds the mid-animation geometry.
    const moving: InteractiveCanvasDocument = {
      ...document,
      objects: document.objects.map((object) =>
        object.id === "section" ? { ...object, geometry: geometryOf(midway.actions[0]) ?? object.geometry } : object,
      ),
    };

    const restarted = startSectionFit(midway.fits, moving, "section", { animate: true });

    expect(geometryOf(restarted.actions[0])).toEqual(original);
    expect(restarted.fits).toHaveLength(1);
    expect(restarted.fits[0]).toMatchObject({ originalGeometry: original, elapsedMs: null });
  });

  it.each([
    ["a full run", [16, 90, 90]],
    ["a run restarted midway", [16, 90, "restart", 16, 90, 90]],
  ] as const)("one undo after %s brings back the section and its connector's manual bends", (_name, steps) => {
    const waypoints: Array<[number, number]> = [[900, 300], [900, 700]];
    const start: InteractiveCanvasDocument = {
      ...board(),
      objects: [
        ...board().objects,
        { id: "outside", type: "process", text: "Outside", geometry: { x: 1000, y: 700, width: 160, height: 96 } },
      ],
      connections: [{ id: "c", from: { objectId: "section" }, to: { objectId: "outside" }, waypoints }],
    };
    let state = createInteractiveCanvasState(start);
    let fits = startSectionFit([], state.document, "section", { animate: true }).fits;
    for (const step of steps) {
      const next =
        step === "restart"
          ? startSectionFit(fits, state.document, "section", { animate: true })
          : advanceSectionFits(fits, step);
      fits = next.fits;
      state = next.actions.reduce(reduceInteractiveCanvasState, state);
    }
    expect(fits).toEqual([]);
    expect(state.history.past).toHaveLength(1);

    const undone = reduceInteractiveCanvasState(state, { type: "canvas.undo" }).document;
    expect(undone.objects[0]?.geometry).toEqual(original);
    expect(undone.connections[0]?.waypoints).toEqual(waypoints);
  });
});
