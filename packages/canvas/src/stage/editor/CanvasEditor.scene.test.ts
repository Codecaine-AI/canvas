import { describe, expect, test } from "bun:test";
import { Component, View } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { setClipboardMemory } from "../../interaction/clipboard";
import { sectionFitGeometry } from "../../state/geometry";
import type { InteractiveCanvasDocument, InteractiveCanvasObject } from "../../state/schema";
import { StageInputResult, TrackStageInput, type StageDomHit } from "../stage-input";
import {
  CanvasEditor,
  CanvasEditorMessage,
  ReadCanvasClipboard,
  WriteCanvasClipboard,
  type CanvasEditorEvents,
  type CanvasEditorProps,
} from "./CanvasEditor.ts";
import { CanvasDock, CanvasDockEvents } from "./components/CanvasDock";
import { ShapesPanel, ShapesPanelEvents } from "./components/ShapesPanel";
import { CanvasContextMenu, CanvasContextMenuEvents } from "./features/context-menu/CanvasContextMenu";
import {
  SelectionToolbarLayer,
  SelectionToolbarLayerEvents,
  type SelectionToolbarLayerProps,
} from "./features/selection-toolbar/SelectionToolbarLayer";
import { MarkdownSlotTextEditor, MarkdownSlotTextEditorEvents } from "./features/text-editing/MarkdownSlotTextEditor";
import { SeatTextEditor } from "./features/text-editing/focus-mounts";
import { TrackHotkeys } from "./hotkey-input";

// Scenes of the editor core: board input arrives as the stage input mount's
// results and keys as the keyboard mount's results, and the editor's children
// (dock, panels, toolbars) are leaves that `childEmit` stands in for.

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

function processObject(id: string, x: number, y: number): InteractiveCanvasObject {
  return { id, type: "process", text: id, geometry: { x, y, width: 160, height: 96 } };
}

function board(): InteractiveCanvasDocument {
  return {
    schemaVersion: 1,
    id: "editor-scene-doc",
    mode: "diagram",
    objects: [processObject("a", 96, 96), processObject("b", 480, 96)],
    connections: [],
  };
}

const NO_MODIFIERS = { shift: false, alt: false, meta: false, ctrl: false };

/** A stage pointer report at a stage point. The scenes keep the camera at the origin, so world = screen. */
function pointer(
  phase: "down" | "move" | "up" | "hover",
  x: number,
  y: number,
  hit: StageDomHit = { kind: "none" },
) {
  return StageInputResult.Pointer({
    phase,
    pointerId: 1,
    client: { x, y },
    screen: { x, y },
    world: { x, y },
    button: 0,
    buttons: phase === "up" || phase === "hover" ? 0 : 1,
    modifiers: NO_MODIFIERS,
    hit,
  });
}

const key = (name: string, modifiers: Partial<typeof NO_MODIFIERS> = {}) => ({
  key: name,
  shift: false,
  ctrl: false,
  alt: false,
  meta: false,
  ...modifiers,
});

type EditorScene = Effect.Success<ReturnType<typeof HtmlScene.make<typeof CanvasEditor>>>;

/** Acknowledges every event sent since the last step, and returns them. */
function drainEvents(s: EditorScene): ReadonlyArray<CanvasEditorEvents> {
  let events: ReadonlyArray<CanvasEditorEvents> = [];
  s.check((current) => {
    events = current.emitted;
  });
  const [first, ...rest] = events;
  if (first) s.emitted(first, ...rest);
  return events;
}

/** The last `DocumentChanged` document among `events`. */
function changedDocument(events: ReadonlyArray<CanvasEditorEvents>): InteractiveCanvasDocument | undefined {
  let document: InteractiveCanvasDocument | undefined;
  for (const event of events) if (event._tag === "DocumentChanged") document = event.document;
  return document;
}

/** The props the editor gives the selection toolbar layer, or undefined while it draws none. */
function toolbarProps(s: EditorScene): SelectionToolbarLayerProps | undefined {
  for (const node of View.nodes(s.view)) {
    if (node._tag === "Child" && node.component === SelectionToolbarLayer) return node.props as SelectionToolbarLayerProps;
  }
  return undefined;
}

/** Opens the editor: the mount report, the clipboard read and the stage's first measure. */
function openEditor(props: CanvasEditorProps) {
  return Effect.gen(function* () {
    setClipboardMemory(null);
    const s = yield* HtmlScene.make(CanvasEditor, props);
    const opened = drainEvents(s);
    s.resolve(ReadCanvasClipboard, CanvasEditorMessage.CompletedReadCanvasClipboard({ payload: null }))
      .mounted(TrackStageInput, StageInputResult.Measured({ width: 1200, height: 800 }))
      .expectMount(
        TrackHotkeys({
          inlineEditorOpen: false,
          cameraOnly: props.cameraOnly ?? false,
          tool: props.cameraOnly ? "hand" : "select",
          gestureActive: false,
          contextMenuOpen: false,
          placementActive: false,
        }),
      );
    return { s, opened };
  });
}

/** A double-click report at a stage point. */
function doubleClick(x: number, y: number, hit: StageDomHit, sectionObjectId: string | null = null) {
  const { client, screen, world, button, modifiers } = pointer("down", x, y);
  return StageInputResult.DoubleClicked({ client, screen, world, button, modifiers, hit, sectionObjectId });
}

/** Loads `document` in place, as a host does after a write from outside. */
function reload(s: EditorScene, document: InteractiveCanvasDocument): void {
  s.props({ document, documentRevision: "2" }).subscription(
    "document-revision",
    CanvasEditorMessage.ChangedDocumentRevision(),
  );
  drainEvents(s);
}

const HIT_A: StageDomHit = { kind: "object", objectId: "a", objectType: "process" };

describe("CanvasEditor", () => {
  test("scene: opens on the board and reports the editor state once", () =>
    run(
      Effect.gen(function* () {
        const { s, opened } = yield* openEditor({ document: board() });
        expect(opened).toEqual([
          {
            _tag: "EditorStateChanged",
            selection: { kind: "none" },
            viewport: { x: 0, y: 0, zoom: 1 },
            tool: "select",
            lastChange: undefined,
          },
        ]);
        s.expect(Locator.attr("data-canvas-stage", "true")).toExist()
          .expect(Locator.attr("data-canvas-object-id", "a")).toExist()
          .expect(Locator.attr("data-canvas-select-tool", "true")).toExist();
        expect(drainEvents(s)).toEqual([]);
      }),
    ));

  test("scene: a press selects an object, a drag moves it, and Escape puts it back", () =>
    run(
      Effect.gen(function* () {
        const { s } = yield* openEditor({ document: board() });
        const hit: StageDomHit = { kind: "object", objectId: "a", objectType: "process" };

        s.mounted(TrackStageInput, pointer("down", 150, 140, hit));
        const pressed = drainEvents(s);
        expect(pressed.map((event) => event._tag)).toEqual(["EditorStateChanged"]);
        expect(pressed[0]).toMatchObject({ selection: { kind: "objects", objectIds: ["a"] } });
        s.expect(Locator.attr("data-selected", "true")).toHaveAttribute("data-canvas-object-id", "a");

        s.mounted(TrackStageInput, pointer("move", 310, 300, hit));
        const moved = changedDocument(drainEvents(s));
        expect(moved?.objects.find((object) => object.id === "a")?.geometry).toMatchObject({ x: 256, y: 256 });

        // Escape cancels the drag: the geometry of the press comes back, and
        // the mount's later move and release are ignored.
        s.mounted(TrackHotkeys, key("Escape"));
        const cancelled = changedDocument(drainEvents(s));
        expect(cancelled?.objects.find((object) => object.id === "a")?.geometry).toMatchObject({ x: 96, y: 96 });
        s.mounted(TrackStageInput, pointer("move", 500, 500, hit)).mounted(TrackStageInput, pointer("up", 500, 500, hit));
        expect(drainEvents(s)).toEqual([]);
      }),
    ));

  test.each([
    ["drag", HIT_A],
    ["resize", { kind: "handle", objectId: "a", handle: "se" } satisfies StageDomHit],
  ] as const)("scene: undo during a %s takes the whole gesture back, and only that gesture", (_name, hit) =>
    run(
      Effect.gen(function* () {
        const { s } = yield* openEditor({ document: board() });
        let document = board();
        const send = (...results: ReadonlyArray<ReturnType<typeof pointer> | "undo">) => {
          for (const result of results) {
            if (result === "undo") s.mounted(TrackHotkeys, key("z", { meta: true }));
            else s.mounted(TrackStageInput, result);
            document = changedDocument(drainEvents(s)) ?? document;
          }
          return document.objects.map((object) => object.geometry);
        };
        const hitB: StageDomHit = { kind: "object", objectId: "b", objectType: "process" };
        const [startA, startB] = send();
        const [, editedB] = send(pointer("down", 500, 120, hitB), pointer("move", 500, 520, hitB), pointer("up", 500, 520, hitB));
        expect(editedB).not.toEqual(startB);

        send(pointer("down", 150, 140, hit), pointer("move", 310, 300, hit));
        expect(send("undo", pointer("move", 330, 330, hit), pointer("up", 330, 330, hit))).toEqual([startA!, editedB!]);
        // The edit before the gesture is still its own step.
        expect(send("undo")).toEqual([startA!, startB!]);
      }),
    ));

  test("scene: the selection toolbar's measured size outlives a drag", () =>
    run(
      Effect.gen(function* () {
        const { s } = yield* openEditor({ document: board() });
        const hit: StageDomHit = { kind: "object", objectId: "a", objectType: "process" };
        s.mounted(TrackStageInput, pointer("down", 150, 140, hit));
        drainEvents(s);
        s.mounted(TrackStageInput, pointer("up", 150, 140, hit));
        drainEvents(s);
        // Not measured yet: the layer opens with its default size, and measures.
        expect(toolbarProps(s)).toBeDefined();
        expect(toolbarProps(s)?.toolbarSize).toBeUndefined();

        // The layer's measure is the editor's to keep, and no news for the host.
        s.childEmit(SelectionToolbarLayer, SelectionToolbarLayerEvents.Resized({ width: 300, height: 48 }));
        expect(drainEvents(s)).toEqual([]);
        expect(toolbarProps(s)?.toolbarSize).toEqual({ width: 300, height: 48 });

        // A selection drag hides the toolbar. The one that comes back on the
        // drop opens with the kept size, as the React toolbar did.
        s.mounted(TrackStageInput, pointer("down", 150, 140, hit));
        drainEvents(s);
        s.mounted(TrackStageInput, pointer("move", 310, 300, hit));
        drainEvents(s);
        expect(toolbarProps(s)).toBeUndefined();
        s.mounted(TrackStageInput, pointer("up", 310, 300, hit));
        drainEvents(s);
        expect(toolbarProps(s)?.toolbarSize).toEqual({ width: 300, height: 48 });
      }),
    ));

  test("scene: the camera lock keeps the board still and forces the hand tool", () =>
    run(
      Effect.gen(function* () {
        const { s, opened } = yield* openEditor({ document: board(), cameraOnly: true });
        expect(opened[0]).toMatchObject({ tool: "hand" });
        s.expect(Locator.attr("data-canvas-hand-tool", "true")).toExist();

        // Editing keys do nothing; the zoom keys still move the camera.
        s.mounted(TrackHotkeys, key("Delete")).mounted(TrackHotkeys, key("d", { meta: true }));
        expect(drainEvents(s)).toEqual([]);
        s.mounted(TrackHotkeys, key("=", { meta: true }));
        const zoomed = drainEvents(s);
        expect(zoomed.map((event) => event._tag)).toEqual(["EditorStateChanged"]);
        expect(zoomed[0]).toMatchObject({ viewport: { zoom: 1.2 } });

        // Unlocking returns to the select tool.
        s.props({ document: s.current.props.document, cameraOnly: false }).subscription(
          "camera-only",
          CanvasEditorMessage.ChangedCameraOnly(),
        );
        expect(drainEvents(s)).toMatchObject([{ _tag: "EditorStateChanged", tool: "select" }]);
      }),
    ));

  test("scene: the Shapes flow arms a picked shape, places it on each click, and Escape leaves in two steps", () =>
    run(
      Effect.gen(function* () {
        const { s } = yield* openEditor({ document: board() });

        // S opens the panel through the dock path; a pick arms the tool and keeps the panel.
        s.mounted(TrackHotkeys, key("s"))
          .expect(Locator.attr("data-canvas-chrome", "true")).toExist()
          .childEmit(ShapesPanel, ShapesPanelEvents.Picked({ shapeType: "ellipse" }));
        expect(drainEvents(s)).toMatchObject([{ _tag: "EditorStateChanged", tool: "ellipse" }]);

        // The ghost follows the bare cursor before any click.
        s.mounted(TrackStageInput, pointer("hover", 700, 500))
          .expect(Locator.attr("data-canvas-place-ghost", "true")).toExist();

        // A click places the shape and the tool stays armed for the next one.
        s.mounted(TrackStageInput, pointer("down", 700, 500)).mounted(TrackStageInput, pointer("up", 700, 500));
        const placed = drainEvents(s);
        expect(changedDocument(placed)?.objects.map((object) => object.type)).toEqual(["process", "process", "ellipse"]);
        expect(placed.filter((event) => event._tag === "EditorStateChanged").at(-1)).toMatchObject({ tool: "ellipse" });

        // Escape disarms the tool first, then closes the panel.
        s.mounted(TrackHotkeys, key("Escape"));
        expect(drainEvents(s).at(-1)).toMatchObject({ _tag: "EditorStateChanged", tool: "select" });
        s.mounted(TrackHotkeys, key("Escape")).childEmit(ShapesPanel, ShapesPanelEvents.ExitCompleted());
        expect(drainEvents(s)).toEqual([]);
        s.expect(Locator.attr("data-canvas-place-ghost", "true")).toBeAbsent();
      }),
    ));

  test("scene: a dock tool pick closes the Shapes panel and arms the dock tool", () =>
    run(
      Effect.gen(function* () {
        const { s } = yield* openEditor({ document: board() });
        s.childEmit(CanvasDock, CanvasDockEvents.RequestedOpenShapes())
          .childEmit(CanvasDock, CanvasDockEvents.SelectedTool({ tool: "shapes" }))
          .childEmit(ShapesPanel, ShapesPanelEvents.Picked({ shapeType: "triangle" }));
        expect(drainEvents(s)).toMatchObject([{ tool: "triangle" }]);
        s.childEmit(CanvasDock, CanvasDockEvents.SelectedTool({ tool: "connector" }));
        expect(drainEvents(s).at(-1)).toMatchObject({ tool: "connector" });
        s.expect(Locator.attr("data-canvas-connector-tool", "true")).toExist();
      }),
    ));

  test("scene: copy and paste go through the in-memory clipboard", () =>
    run(
      Effect.gen(function* () {
        const { s } = yield* openEditor({ document: board() });
        const hit: StageDomHit = { kind: "object", objectId: "b", objectType: "process" };
        s.mounted(TrackStageInput, pointer("down", 500, 120, hit));
        expect(drainEvents(s)).toMatchObject([{ selection: { kind: "objects", objectIds: ["b"] } }]);
        s.mounted(TrackStageInput, pointer("up", 500, 120, hit));

        s.mounted(TrackHotkeys, key("c", { meta: true }));
        let copied: unknown = null;
        s.check((current) => {
          copied = current.pending.map((pending) => pending.command.name);
        });
        expect(copied).toEqual(["WriteCanvasClipboard"]);
        s.resolve(WriteCanvasClipboard, Component.noop);

        s.mounted(TrackHotkeys, key("v", { meta: true }));
        const pasted = changedDocument(drainEvents(s));
        // The paste lands 24 units down and right of the copy, and is selected.
        expect(pasted?.objects).toHaveLength(3);
        expect(pasted?.objects.at(-1)?.geometry).toMatchObject({ x: 504, y: 120 });
      }),
    ));

  test("scene: with the hand tool, the toolbar's Edit text opens an editor the user can see", () =>
    run(
      Effect.gen(function* () {
        const { s } = yield* openEditor({ document: board() });
        s.mounted(TrackStageInput, pointer("down", 150, 140, HIT_A));
        drainEvents(s);
        s.mounted(TrackStageInput, pointer("up", 150, 140, HIT_A)).mounted(TrackHotkeys, key("f"));
        drainEvents(s);
        s.childEmit(SelectionToolbarLayer, SelectionToolbarLayerEvents.RequestedAction({ action: "text" }));
        s.expect(HtmlLocator.role("textbox", { name: "Object text" })).toExist();
        drainEvents(s);
        s.mounted(SeatTextEditor, Component.noop);
      }),
    ));

  test("scene: with the hand tool, a double-click on a connector opens nothing and the hotkeys stay on", () =>
    run(
      Effect.gen(function* () {
        const document: InteractiveCanvasDocument = {
          ...board(),
          connections: [{ id: "c", from: { objectId: "a" }, to: { objectId: "b" } }],
        };
        const { s } = yield* openEditor({ document });
        s.mounted(TrackHotkeys, key("f"));
        drainEvents(s);
        s.mounted(TrackStageInput, doubleClick(400, 144, { kind: "connection", connectionId: "c" }))
          .mounted(TrackHotkeys, key("d"));
        expect(drainEvents(s)).toMatchObject([{ _tag: "EditorStateChanged", tool: "select" }]);
      }),
    ));

  test("scene: a press on the canvas commits an open sticky editor that never took the focus", () =>
    run(
      Effect.gen(function* () {
        const sticky: InteractiveCanvasObject = { ...processObject("note", 700, 400), type: "sticky", style: { shape: "note" } };
        const { s } = yield* openEditor({ document: { ...board(), objects: [...board().objects, sticky] } });
        s.mounted(TrackStageInput, doubleClick(750, 440, { kind: "object", objectId: "note", objectType: "sticky" }));
        drainEvents(s);
        s.childEmit(MarkdownSlotTextEditor, "note", MarkdownSlotTextEditorEvents.Changed({ value: "typed" }));
        drainEvents(s);

        s.mounted(TrackStageInput, pointer("down", 150, 140, HIT_A));
        expect(changedDocument(drainEvents(s))?.objects.at(-1)?.text).toBe("typed");
        s.mounted(TrackStageInput, pointer("up", 150, 140, HIT_A));
        // The keyboard is back with the board: Delete takes the pressed object.
        s.mounted(TrackHotkeys, key("Delete"));
        expect(changedDocument(drainEvents(s))?.objects.map((object) => object.id)).toEqual(["b", "note"]);
      }),
    ));

  test("scene: the context menu deletes the right-clicked object after a hotkey moved the selection", () =>
    run(
      Effect.gen(function* () {
        const { s } = yield* openEditor({ document: board() });
        const { client, screen, world, button, modifiers } = pointer("down", 150, 140);
        s.mounted(TrackStageInput, StageInputResult.ContextMenu({ client, screen, world, button, modifiers, hit: HIT_A }));
        drainEvents(s);
        // The copy is selected, and the menu of a stays open.
        s.mounted(TrackHotkeys, key("d", { meta: true }));
        const copy = changedDocument(drainEvents(s))?.objects.at(-1)?.id;
        s.childEmit(CanvasContextMenu, "object:a:150:140", CanvasContextMenuEvents.RequestedDelete());
        expect(changedDocument(drainEvents(s))?.objects.map((object) => object.id)).toEqual(["b", copy!]);
      }),
    ));

  test.each(["a press on the canvas", "a reload"])("scene: %s during a composition keeps the sticky editor open for the composed text", (event) =>
    run(
      Effect.gen(function* () {
        const withNote = (text: string): InteractiveCanvasDocument => ({
          ...board(),
          objects: [{ ...processObject("note", 700, 400), type: "sticky", style: { shape: "note" }, text }],
          connections: [],
        });
        const { s } = yield* openEditor({ document: withNote("old"), documentRevision: "1" });
        s.mounted(TrackStageInput, doubleClick(750, 440, { kind: "object", objectId: "note", objectType: "sticky" }));
        s.childEmit(MarkdownSlotTextEditor, "note", MarkdownSlotTextEditorEvents.ChangedComposition({ composing: true }));
        drainEvents(s);

        if (event === "a reload") reload(s, withNote("agent"));
        else s.mounted(TrackStageInput, pointer("down", 150, 140));
        expect(changedDocument(drainEvents(s))).toBeUndefined();

        // The browser ends the composition, then the editor loses the focus.
        s.childEmit(MarkdownSlotTextEditor, "note", MarkdownSlotTextEditorEvents.Changed({ value: "composed" }));
        s.childEmit(MarkdownSlotTextEditor, "note", MarkdownSlotTextEditorEvents.ChangedComposition({ composing: false }));
        s.childEmit(MarkdownSlotTextEditor, "note", MarkdownSlotTextEditorEvents.RequestedCommit());
        expect(changedDocument(drainEvents(s))?.objects[0]?.text).toBe("composed");
      }),
    ));

  test("scene: loading another board closes the context menu, and a reload of the same board keeps it", () =>
    run(
      Effect.gen(function* () {
        for (const [id, open] of [["another-board", false], [board().id, true]] as const) {
          const { s } = yield* openEditor({ document: board(), documentRevision: "1" });
          const { client, screen, world, button, modifiers } = pointer("down", 150, 140);
          s.mounted(TrackStageInput, StageInputResult.ContextMenu({ client, screen, world, button, modifiers, hit: HIT_A }));
          drainEvents(s);
          reload(s, { ...board(), id });
          const menus = [...View.nodes(s.view)].filter((node) => node._tag === "Child" && node.component === CanvasContextMenu);
          expect(menus.length > 0).toBe(open);
        }
      }),
    ));

  test("scene: an edit during a section fit runs after the whole fit, so undo never lands in the animation", () =>
    run(
      Effect.gen(function* () {
        const waypoints: [number, number][] = [[900, 300]];
        const first: InteractiveCanvasDocument = {
          ...board(),
          objects: [
            { id: "section", type: "section", text: "Section", geometry: { x: 0, y: 0, width: 800, height: 600 } },
            { ...processObject("child", 96, 128), parentId: "section" },
            processObject("d", 1000, 600),
            processObject("b", 1000, 96),
          ],
          connections: [{ id: "c", from: { objectId: "section" }, to: { objectId: "b" }, waypoints }],
        };
        const { s } = yield* openEditor({ document: first });
        let document = first;
        const drain = () => (document = changedDocument(drainEvents(s)) ?? document);
        const shown = () => [document.objects[0]!.geometry.width, document.connections[0]?.waypoints];
        const undo = (shift = false) => {
          s.mounted(TrackHotkeys, key("z", { meta: true, shift }));
          drain();
        };
        const startFit = () => {
          s.mounted(TrackStageInput, doubleClick(500, 500, { kind: "none" }, "section")).frame(16);
          drain();
          s.frame(60);
          drain();
          expect(document.objects[0]!.geometry.width).toBeLessThan(800);
        };
        // An edit before the fit: d moves.
        const hitD: StageDomHit = { kind: "object", objectId: "d", objectType: "process" };
        for (const [phase, y] of [["down", 620], ["move", 720], ["up", 720]] as const) {
          s.mounted(TrackStageInput, pointer(phase, 1020, y, hitD));
          drain();
        }
        const moved = document.objects[2]!.geometry;

        startFit();
        undo();
        expect(shown()).toEqual([800, waypoints]);
        expect(document.objects[2]!.geometry).toEqual(moved);
        undo();
        expect(document.objects[2]!.geometry).toEqual(first.objects[2]!.geometry);

        // Deleting the section half way: undo brings back the fitted section, then the one before the fit.
        const hitSection: StageDomHit = { kind: "object", objectId: "section", objectType: "section" };
        for (const phase of ["down", "up"] as const) {
          s.mounted(TrackStageInput, pointer(phase, 500, 500, hitSection));
          drain();
        }
        startFit();
        s.mounted(TrackHotkeys, key("Delete"));
        drain();
        expect(document.objects.some((object) => object.id === "section")).toBe(false);
        undo();
        expect(document.objects.find((object) => object.id === "section")!.geometry).toEqual(sectionFitGeometry(first, "section")!);
        undo();
        expect(shown()).toEqual([800, waypoints]);
        // The fit is over: the editor asks for no more frames.
        expect(() => s.frame(200)).toThrow("nothing listens");
      }),
    ));

  test("scene: a cancelled composition after a reload leaves the reloaded text", () =>
    run(
      Effect.gen(function* () {
        const withNote = (text: string): InteractiveCanvasDocument => ({
          ...board(),
          objects: [{ ...processObject("note", 700, 400), type: "sticky", style: { shape: "note" }, text }],
        });
        const { s } = yield* openEditor({ document: withNote("old"), documentRevision: "1" });
        s.mounted(TrackStageInput, doubleClick(750, 440, { kind: "object", objectId: "note", objectType: "sticky" }));
        s.childEmit(MarkdownSlotTextEditor, "note", MarkdownSlotTextEditorEvents.ChangedComposition({ composing: true }));
        drainEvents(s);
        reload(s, withNote("agent"));
        s.childEmit(MarkdownSlotTextEditor, "note", MarkdownSlotTextEditorEvents.ChangedComposition({ composing: false }));
        s.childEmit(MarkdownSlotTextEditor, "note", MarkdownSlotTextEditorEvents.RequestedCommit());
        expect(changedDocument(drainEvents(s))).toBeUndefined();
      }),
    ));

  test("scene: an edit back to the opening text after a reload is still an edit", () =>
    run(
      Effect.gen(function* () {
        const withText = (text: string): InteractiveCanvasDocument => ({ ...board(), objects: [{ ...processObject("a", 96, 96), text }] });
        const { s } = yield* openEditor({ document: withText(""), documentRevision: "1" });
        s.mounted(TrackStageInput, doubleClick(150, 140, HIT_A)).mounted(SeatTextEditor, Component.noop);
        const input = HtmlLocator.role("textbox", { name: "Object text" });
        drainEvents(s);
        s.type(input, "draft");
        reload(s, withText("agent"));
        s.type(input, "").blur(input);
        expect(changedDocument(drainEvents(s))?.objects[0]?.text).toBe("");
      }),
    ));

  test("scene: a reload that replaces a composing sticky with another kind gives the keyboard back", () =>
    run(
      Effect.gen(function* () {
        const note: InteractiveCanvasObject = { ...processObject("note", 700, 400), type: "sticky", style: { shape: "note" } };
        const { s } = yield* openEditor({ document: { ...board(), objects: [note] }, documentRevision: "1" });
        s.mounted(TrackStageInput, doubleClick(750, 440, { kind: "object", objectId: "note", objectType: "sticky" }));
        s.childEmit(MarkdownSlotTextEditor, "note", MarkdownSlotTextEditorEvents.ChangedComposition({ composing: true }));
        drainEvents(s);
        reload(s, { ...board(), objects: [{ ...processObject("note", 700, 400), type: "entity", rows: [{ id: "r", name: "Row" }] }] });
        s.mounted(TrackHotkeys, key("f"));
        expect(drainEvents(s)).toMatchObject([{ tool: "hand" }]);
      }),
    ));

  test("scene: a new documentRevision loads the document in place and reports no document change", () =>
    run(
      Effect.gen(function* () {
        const first = board();
        const { s } = yield* openEditor({ document: first, documentRevision: "1" });
        const next: InteractiveCanvasDocument = { ...first, objects: [processObject("only", 0, 0)] };

        s.props({ document: next, documentRevision: "2" }).subscription(
          "document-revision",
          CanvasEditorMessage.ChangedDocumentRevision(),
        );
        // No DocumentChanged for a load, and nothing else changed for the host.
        expect(drainEvents(s).filter((event) => event._tag === "DocumentChanged")).toEqual([]);
        s.expect(Locator.attr("data-canvas-object-id", "only")).toExist()
          .expect(Locator.attr("data-canvas-object-id", "a")).toBeAbsent();

        // The loaded document has no undo history: undo changes nothing.
        s.mounted(TrackHotkeys, key("z", { meta: true }));
        expect(drainEvents(s)).toEqual([]);
      }),
    ));

  test.each([
    ["object text", HIT_A, "Object text"],
    ["connector label", { kind: "connection", connectionId: "c" } satisfies StageDomHit, "Connector label"],
  ] as const)("scene: a reload closes the open %s editor, and its old draft never reaches the loaded board", (_name, hit, field) =>
    run(
      Effect.gen(function* () {
        const labelled = (text: string): InteractiveCanvasDocument => ({
          ...board(),
          objects: [{ ...processObject("a", 96, 96), text }, processObject("b", 480, 96)],
          connections: [{ id: "c", from: { objectId: "a" }, to: { objectId: "b" }, label: text }],
        });
        const { s } = yield* openEditor({ document: labelled("old"), documentRevision: "1" });
        s.mounted(TrackStageInput, doubleClick(150, 140, hit)).mounted(SeatTextEditor, Component.noop);
        const input = HtmlLocator.role("textbox", { name: field });
        s.expect(input).toHaveValue("old");
        drainEvents(s);

        reload(s, labelled("agent"));
        if (s.query(input)) s.blur(input);
        expect(changedDocument(drainEvents(s))).toBeUndefined();
        // The keyboard is back with the board: D reaches the dock.
        s.mounted(TrackHotkeys, key("f"));
        expect(drainEvents(s)).toMatchObject([{ tool: "hand" }]);
      }),
    ));

  test.each([
    ["object text", HIT_A, "Object text"],
    ["connector label", { kind: "connection", connectionId: "c" } satisfies StageDomHit, "Connector label"],
  ] as const)("scene: a reload keeps %s the user typed while its target is there, and closes the editor when it is gone or on another board", (_name, hit, field) =>
    run(
      Effect.gen(function* () {
        const labelled = (text: string): InteractiveCanvasDocument => ({
          ...board(),
          objects: [{ ...processObject("a", 96, 96), text }, processObject("b", 480, 96)],
          connections: [{ id: "c", from: { objectId: "a" }, to: { objectId: "b" }, label: text }],
        });
        const input = HtmlLocator.role("textbox", { name: field });
        for (const next of [
          labelled("agent"),
          { ...board(), objects: [processObject("b", 480, 96)] },
          { ...labelled("agent"), id: "another-board" },
        ]) {
          const closes = next.id !== board().id || next.objects.length === 1;
          const { s } = yield* openEditor({ document: labelled("old"), documentRevision: "1" });
          s.mounted(TrackStageInput, doubleClick(150, 140, hit)).mounted(SeatTextEditor, Component.noop);
          drainEvents(s);
          s.type(input, "typed");
          reload(s, next);
          if (closes) {
            s.mounted(TrackHotkeys, key("f"));
            expect(drainEvents(s)).toMatchObject([{ tool: "hand" }]);
            continue;
          }
          s.expect(input).toHaveValue("typed").blur(input);
          const saved = changedDocument(drainEvents(s));
          expect(hit.kind === "object" ? saved?.objects[0]?.text : saved?.connections[0]?.label).toBe("typed");
        }
      }),
    ));

  test.each([
    ["a drag", HIT_A, true],
    ["a held resize handle", { kind: "handle", objectId: "a", handle: "se" } satisfies StageDomHit, false],
  ] as const)("scene: a reload ends %s, so neither Escape nor a move writes the old geometry", (_name, hit, moves) =>
    run(
      Effect.gen(function* () {
        const { s } = yield* openEditor({ document: board(), documentRevision: "1" });
        s.mounted(TrackStageInput, pointer("down", 150, 140, hit));
        drainEvents(s);
        if (moves) s.mounted(TrackStageInput, pointer("move", 310, 300, hit));
        drainEvents(s);

        reload(s, {
          ...board(),
          objects: [{ ...processObject("a", 800, 800), geometry: { x: 800, y: 800, width: 300, height: 200 } }],
        });
        s.mounted(TrackHotkeys, key("Escape"));
        expect(changedDocument(drainEvents(s))).toBeUndefined();
        s.mounted(TrackStageInput, pointer("move", 330, 320, hit));
        expect(changedDocument(drainEvents(s))).toBeUndefined();
      }),
    ));

  test("scene: a reload ends a running section fit", () =>
    run(
      Effect.gen(function* () {
        const section = (geometry: InteractiveCanvasObject["geometry"]): InteractiveCanvasObject => ({
          id: "section",
          type: "section",
          text: "Section",
          geometry,
        });
        const first: InteractiveCanvasDocument = {
          ...board(),
          objects: [
            section({ x: 0, y: 0, width: 800, height: 600 }),
            { ...processObject("child", 96, 128), parentId: "section" },
          ],
        };
        const { s } = yield* openEditor({ document: first, documentRevision: "1" });
        s.mounted(TrackStageInput, doubleClick(500, 500, { kind: "none" }, "section")).frame(16);
        drainEvents(s);
        s.frame(60);
        const midway = changedDocument(drainEvents(s))?.objects[0]?.geometry.width;
        expect(midway).toBeLessThan(800);

        reload(s, { ...board(), objects: [section({ x: 1000, y: 1000, width: 400, height: 320 })] });
        s.mounted(TrackStageInput, pointer("down", 10, 10));
        drainEvents(s);
        s.frame(200);
        expect(changedDocument(drainEvents(s))).toBeUndefined();
        s.expectIgnored();
      }),
    ));
});
