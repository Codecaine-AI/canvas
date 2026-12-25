import { describe, expect, it } from "bun:test";
import {
  createInteractiveCanvasState,
  reduceInteractiveCanvasState,
} from "../../../../../state/actions";
import { sectionFitGeometry } from "../../../../../state/geometry";
import type {
  CanvasGeometry,
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
} from "../../../../../state/schema";
import { startSectionFit } from "../../../section-fit-animation";
import { isSectionFitted } from "../animate-section-fit";

function makeObject(
  overrides: Partial<InteractiveCanvasObject> & { id: string },
): InteractiveCanvasObject {
  return {
    type: "process",
    text: overrides.id,
    geometry: { x: 0, y: 0, width: 100, height: 100 },
    ...overrides,
  };
}

function sectionFitDocument(children: InteractiveCanvasObject[] = []): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "section-fit-animation-test",
    mode: "diagram",
    objects: [
      makeObject({
        id: "section-a",
        type: "section",
        text: "Section A",
        geometry: { x: 100, y: 80, width: 520, height: 360 },
        style: { shape: "section" },
      }),
      ...children,
    ],
    connections: [],
  };
}

function childObject(): InteractiveCanvasObject {
  return makeObject({
    id: "child-a",
    text: "Child A",
    parentId: "section-a",
    geometry: { x: 260, y: 220, width: 120, height: 80 },
  });
}

function sectionGeometry(document: InteractiveCanvasDocument): CanvasGeometry {
  const section = document.objects.find((object) => object.id === "section-a");
  expect(section).toBeTruthy();
  return section!.geometry;
}

function requireGeometry(geometry: CanvasGeometry | null): CanvasGeometry {
  if (geometry === null) throw new Error("expected a fitted section geometry");
  return geometry;
}

describe("isSectionFitted", () => {
  it("reports fitted only for sections with no target or geometry already at the fit target", () => {
    let state = createInteractiveCanvasState(sectionFitDocument([childObject()]));
    expect(isSectionFitted(state.document, "section-a")).toBe(false);
    expect(isSectionFitted(state.document, "child-a")).toBe(false);
    expect(isSectionFitted(sectionFitDocument(), "section-a")).toBe(true);
    expect(startSectionFit([], sectionFitDocument(), "section-a", { animate: true })).toEqual({ fits: [], actions: [] });

    const targetGeometry = requireGeometry(sectionFitGeometry(state.document, "section-a"));
    expect(targetGeometry).toBeTruthy();
    state = reduceInteractiveCanvasState(state, {
      type: "canvas.fitSectionToChildren",
      sectionId: "section-a",
    });

    expect(sectionGeometry(state.document)).toEqual(targetGeometry);
    expect(isSectionFitted(state.document, "section-a")).toBe(true);
  });
});
