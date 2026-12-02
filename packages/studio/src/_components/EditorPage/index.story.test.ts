/// <reference types="bun" />

import { expect, it } from "bun:test";
import { canvasThemePreset, normalizeCanvasStyleSettings } from "@codecaine-ai/canvas/style";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";

import { createStarterCanvasDocument } from "@/_lib/utils";
import { EditorPage, EditorPageEvents, EditorPageMessage } from "./index.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const board = createStarterCanvasDocument({ id: "board-1", title: "Board" });
const props = {
  isLocalBoard: true,
  document: board,
  documentRevision: "0",
  activeDocument: board,
  settings: normalizeCanvasStyleSettings(null),
  style: canvasThemePreset("schematic-light"),
  overrides: {},
  showStyle: false,
  showInspector: false,
  diskConflict: false,
  projectSaveIssue: null,
  devPages: true,
};

it("story: passes the editor's changes, Back and the panel toggles up to the app", () =>
  run(Effect.gen(function* () {
    const s = yield* Story.make(EditorPage, props);
    const edited = { ...board, title: "Edited" };
    s.send(EditorPageMessage.ChangedEditorDocument({ document: edited }))
      .emitted(EditorPageEvents.DocumentChanged({ document: edited }));
    s.send(EditorPageMessage.ClickedBack()).emitted(EditorPageEvents.RequestedBack());
    s.send(EditorPageMessage.ClickedInspect()).emitted(EditorPageEvents.RequestedInspectorToggle());
    s.send(EditorPageMessage.ClickedStyle()).emitted(EditorPageEvents.RequestedStyleToggle());
    s.send(EditorPageMessage.ClickedKeepMine()).emitted(EditorPageEvents.RequestedKeepMine());
  })));

it("story: the dev rail keeps the editor's live state and opens on demand", () =>
  run(Effect.gen(function* () {
    const s = yield* Story.make(EditorPage, props);
    const state = { selection: { kind: "none" as const }, viewport: { x: 1, y: 2, zoom: 1 } };
    s.send(EditorPageMessage.ChangedEditorState({ state }));
    expect(s.model.editorState).toEqual(state);
    s.send(EditorPageMessage.ClickedOpenDevRail());
    expect(s.model.devRailOpen).toBe(true);
    s.send(EditorPageMessage.ClickedCloseDevRail());
    expect(s.model.devRailOpen).toBe(false);
  })));
