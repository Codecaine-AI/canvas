import { describe, expect, it } from "bun:test";
import v2FlowElementsDocumentJson from "../../__tests__/__fixtures__/v2-flow-elements.json";
import { createInteractiveCanvasState, reduceInteractiveCanvasState, type CanvasAction } from "../actions";
import { reconcileSectionMembership } from "../section-membership";
import type { InteractiveCanvasDocument } from "../schema";

const fixture = v2FlowElementsDocumentJson as InteractiveCanvasDocument;

// Every action that reconciles membership leaves a document the reconcile
// would not change again: the check the reducer once ran outside production.
const actions: CanvasAction[] = [
  { type: "canvas.resizeObject", objectId: "outer-section", width: 900, height: 700 },
  { type: "canvas.updateObject", objectId: "captured-pill", patch: { geometry: { x: 2000, y: 2000, width: 120, height: 60 } } },
  { type: "canvas.addObject", objectType: "process", geometry: { x: 40, y: 80, width: 120, height: 60 } },
  { type: "canvas.resizeObject", objectId: "inner-section", width: 40, height: 40 },
];

describe("reducer membership fixed point", () => {
  for (const action of actions) {
    it(`${action.type} leaves a reconciled document`, () => {
      const next = reduceInteractiveCanvasState(createInteractiveCanvasState(fixture), action).document;
      expect(reconcileSectionMembership(next)).toBe(next);
    });
  }

  it("holds across the whole sequence", () => {
    let state = createInteractiveCanvasState(fixture);
    for (const action of actions) {
      state = reduceInteractiveCanvasState(state, action);
      expect(reconcileSectionMembership(state.document)).toBe(state.document);
    }
  });
});
