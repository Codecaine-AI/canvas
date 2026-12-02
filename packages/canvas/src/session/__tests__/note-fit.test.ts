/**
 * A card note has one height, the height its text needs, fitted on write
 * (objects/sticky/note-fit.ts, auto-size.ts rule 0).
 */
import { describe, expect, test } from "bun:test";

import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../../state/schema";
import { fitNotesToText, noteNeededHeight, noteTextPatch } from "../../objects/sticky/note-fit";
import { createInteractiveCanvasState, reduceInteractiveCanvasState } from "../../state/actions";
import { canvasThemePreset, FIGJAM_CANVAS_STYLE } from "../../theme/canvas-style";
import { makeTestSession, runOp } from "./helpers";
import { box, makeDocument } from "./synthetic";

const CARD = canvasThemePreset("schematic-light");

function note(id: string, text: string, x = 200, y = 200, width = 240, height = 240): InteractiveCanvasObject {
  return { ...box(id, x, y, width, height, "sticky"), text, color: "yellow", style: { shape: "note" } };
}

function pageBoard(objects: InteractiveCanvasObject[]): InteractiveCanvasDocument {
  return makeDocument([{ ...box("page", 0, 0, 1600, 1200, "section"), text: "Page" }, ...objects]);
}

function neededHeight(object: InteractiveCanvasObject, style: ReturnType<typeof canvasThemePreset>): number {
  const height = noteNeededHeight(object, style);
  if (height === undefined) throw new Error("expected a card note");
  return height;
}

function geometryOf(document: InteractiveCanvasDocument, id: string) {
  return document.objects.find((object) => object.id === id)!.geometry;
}

const FIVE_LINES = "one\ntwo\nthree\nfour\nfive";

describe("card note · fit on write", () => {
  test("update_text shrinks a tall note to one line of text and grows it back for five, top-left held", () => {
    const session = makeTestSession(pageBoard([note("n", "Short")]), ["page"], { canvasStyle: CARD });

    runOp(session, "update_text", { id: "n", text: "Short note" });
    const short = geometryOf(session.draft, "n");
    // 14px padding + one 24px line + 14px padding = 52, on the grid: 60.
    expect(short).toEqual({ x: 200, y: 200, width: 240, height: 60 });

    runOp(session, "update_text", { id: "n", text: FIVE_LINES });
    const tall = geometryOf(session.draft, "n");
    expect(tall).toMatchObject({ x: 200, y: 200, width: 240 });
    expect(tall.height).toBe(neededHeight(session.draft.objects.find((o) => o.id === "n")!, CARD));
    expect(tall.height).toBeGreaterThan(short.height);
  });

  test("place_sticky lands at the height its text needs", () => {
    const session = makeTestSession(pageBoard([]), ["page"], { canvasStyle: CARD });

    const result = runOp(session, "place_sticky", { id: "n", at: [200, 200], text: "Retries are capped at three." });

    const placed = session.draft.objects.find((object) => object.id === "n")!;
    expect(placed.geometry.height).toBe(neededHeight(placed, CARD));
    expect(result.text).toContain(`${placed.geometry.width}×${placed.geometry.height}`);
  });

  test("resize keeps a dragged height at or above the needed one, and lifts one below it", () => {
    const session = makeTestSession(pageBoard([note("n", FIVE_LINES, 200, 200, 240, 400)]), ["page"], { canvasStyle: CARD });
    const needed = noteNeededHeight(note("n", FIVE_LINES), CARD)!;

    runOp(session, "resize", { id: "n", height: needed + 80 });
    expect(geometryOf(session.draft, "n").height).toBe(needed + 80);

    runOp(session, "resize", { id: "n", height: 40 });
    expect(geometryOf(session.draft, "n")).toMatchObject({ y: 200, width: 240, height: needed });
  });

  test("a figjam paper sticky keeps its square on update_text", () => {
    const session = makeTestSession(pageBoard([note("n", "Short")]), ["page"], { canvasStyle: FIGJAM_CANVAS_STYLE });

    runOp(session, "update_text", { id: "n", text: "Short note" });

    expect(geometryOf(session.draft, "n")).toMatchObject({ width: 240, height: 240 });
  });
});

describe("fitNotesToText", () => {
  test("fits every card note and leaves shapes and the frame of a note that shrank alone", () => {
    const document = makeDocument([
      { ...box("frame", 0, 0, 400, 340, "section"), text: "Frame" },
      { ...note("tall", "Short", 40, 60, 240, 240), parentId: "frame" },
      box("shape", 600, 60, 160, 96, "process"),
    ]);

    const fitted = fitNotesToText(document, CARD);

    expect(geometryOf(fitted, "tall")).toEqual({ x: 40, y: 60, width: 240, height: 60 });
    expect(geometryOf(fitted, "shape")).toEqual({ x: 600, y: 60, width: 160, height: 96 });
    expect(geometryOf(fitted, "frame")).toEqual({ x: 0, y: 0, width: 400, height: 340 });
    // Fitting is a fixed point.
    expect(fitNotesToText(fitted, CARD)).toBe(fitted);
  });

  test("grows the section that holds a note whose text needs more room", () => {
    const document = makeDocument([
      { ...box("frame", 0, 0, 400, 200, "section"), text: "Frame" },
      { ...note("deep", "x\n".repeat(6).trim(), 40, 60, 240, 100), parentId: "frame" },
    ]);

    const fitted = fitNotesToText(document, CARD);

    const deep = geometryOf(fitted, "deep");
    expect(deep.height).toBe(neededHeight(fitted.objects.find((o) => o.id === "deep")!, CARD));
    expect(deep.height).toBeGreaterThan(100);
    const frame = geometryOf(fitted, "frame");
    expect(frame.y + frame.height).toBeGreaterThanOrEqual(deep.y + deep.height);
  });

  test("leaves every figjam paper sticky as it is", () => {
    const document = makeDocument([note("paper", "Short", 0, 0, 240, 240)]);
    expect(fitNotesToText(document, FIGJAM_CANVAS_STYLE)).toBe(document);
  });
});

describe("a note that outgrows its section keeps it", () => {
  // A 400×200 frame and a one-line note at (40,60): twelve lines make the note
  // 320 tall, so less than half of it overlaps the old frame.
  const TWELVE = Array(12).fill("line").join("\n");
  const board = () => makeDocument([
    { ...box("frame", 0, 0, 400, 200, "section"), text: "Frame" },
    { ...note("n", "short", 40, 60, 240, 60), parentId: "frame" },
  ]);
  const held = (document: InteractiveCanvasDocument) => {
    const n = document.objects.find((object) => object.id === "n")!;
    const frame = geometryOf(document, "frame");
    expect(n.geometry.height).toBe(320);
    expect(n.parentId).toBe("frame");
    expect(frame.y + frame.height).toBeGreaterThanOrEqual(n.geometry.y + n.geometry.height);
  };

  test("agent update_text", () => {
    const session = makeTestSession(board(), ["frame"], { canvasStyle: CARD });
    runOp(session, "update_text", { id: "n", text: TWELVE });
    held(session.draft);
  });

  test("Studio text edit", () => {
    const state = createInteractiveCanvasState(board());
    const object = state.document.objects.find((candidate) => candidate.id === "n");
    const next = reduceInteractiveCanvasState(state, {
      type: "canvas.updateObject",
      objectId: "n",
      patch: noteTextPatch(object, TWELVE, CARD),
    });
    held(next.document);
  });

  test("fitNotesToText", () => {
    const document = board();
    held(fitNotesToText({ ...document, objects: document.objects.map((o) => (o.id === "n" ? { ...o, text: TWELVE } : o)) }, CARD));
  });

  test("fitting both groups together: the blocked one keeps its frame, and the healthy nested one still grows", () => {
    // The neighbor case (frame would land in big) beside the nested case
    // (inner must grow past outer, which grows with it), far apart.
    const document = makeDocument([
      { ...box("frame", 0, 0, 400, 200, "section"), text: "Frame" },
      { ...note("n", Array(24).fill("line").join("\n"), 40, 60, 240, 60), parentId: "frame" },
      { ...box("big", -300, 200, 1000, 600, "section"), text: "Big", color: "blue" },
      { ...box("outer", 2000, 0, 480, 300, "section"), text: "Outer" },
      { ...box("inner", 2040, 60, 400, 200, "section"), text: "Inner", color: "blue", parentId: "outer" },
      { ...note("m", TWELVE, 2080, 120, 240, 60), parentId: "inner" },
    ]);
    const fitted = fitNotesToText(document, CARD);
    const parentOf = (id: string) => fitted.objects.find((object) => object.id === id)!.parentId ?? null;

    expect(parentOf("frame")).toBeNull();
    expect(geometryOf(fitted, "frame")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    expect(geometryOf(fitted, "m").height).toBe(320);
    expect(parentOf("m")).toBe("inner");
    expect(parentOf("inner")).toBe("outer");
    const inner = geometryOf(fitted, "inner");
    const outer = geometryOf(fitted, "outer");
    expect(inner.y + inner.height).toBeGreaterThanOrEqual(120 + 320);
    expect(outer.y + outer.height).toBeGreaterThanOrEqual(inner.y + inner.height);
  });

  test("a frame whose growth would land it inside a neighbor keeps its parent, on update_text and in Studio", () => {
    // 24 lines grow frame to 400×720, and big would cover 72% of it.
    const LINES = Array(24).fill("line").join("\n");
    const neighbor = () => makeDocument([
      { ...box("frame", 0, 0, 400, 200, "section"), text: "Frame" },
      { ...note("n", "short", 40, 60, 240, 60), parentId: "frame" },
      { ...box("big", -300, 200, 1000, 600, "section"), text: "Big", color: "blue" },
    ]);
    const parentOf = (document: InteractiveCanvasDocument, id: string) =>
      document.objects.find((object) => object.id === id)!.parentId ?? null;

    const session = makeTestSession(neighbor(), ["frame"], { canvasStyle: CARD });
    const before = session.draft;
    const result = runOp(session, "update_text", { id: "n", text: LINES });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("frame would land inside big. Nothing changed.");
    expect(session.draft).toBe(before);

    const state = createInteractiveCanvasState(neighbor());
    const object = state.document.objects.find((candidate) => candidate.id === "n");
    const studio = reduceInteractiveCanvasState(state, {
      type: "canvas.updateObject",
      objectId: "n",
      patch: noteTextPatch(object, LINES, CARD),
    }).document;
    expect(parentOf(studio, "frame")).toBeNull();
    expect(geometryOf(studio, "frame")).toEqual({ x: 0, y: 0, width: 400, height: 200 });
  });

  test("nested: the frame and its parent grow together, on update_text and in Studio", () => {
    // Grown alone, frame (400×420) would be larger than outer (480×300) and
    // stop qualifying as its child before outer could grow.
    const nested = () => makeDocument([
      { ...box("outer", 0, 0, 480, 300, "section"), text: "Outer" },
      { ...box("frame", 40, 60, 400, 200, "section"), text: "Frame", color: "blue", parentId: "outer" },
      { ...note("n", "short", 80, 120, 240, 60), parentId: "frame" },
    ]);
    const keeps = (document: InteractiveCanvasDocument) => {
      held(document);
      expect(document.objects.find((object) => object.id === "frame")!.parentId).toBe("outer");
      const outer = geometryOf(document, "outer");
      const frame = geometryOf(document, "frame");
      expect(outer.y + outer.height).toBeGreaterThanOrEqual(frame.y + frame.height);
    };

    const session = makeTestSession(nested(), ["frame"], { canvasStyle: CARD });
    expect(runOp(session, "update_text", { id: "n", text: TWELVE }).isError).toBeUndefined();
    keeps(session.draft);

    const state = createInteractiveCanvasState(nested());
    const object = state.document.objects.find((candidate) => candidate.id === "n");
    keeps(reduceInteractiveCanvasState(state, {
      type: "canvas.updateObject",
      objectId: "n",
      patch: noteTextPatch(object, TWELVE, CARD),
    }).document);
  });
});
