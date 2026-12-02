/// <reference types="bun" />

import { describe, expect, test } from "bun:test";
import { normalizeCanvasStyleSettings } from "@codecaine-ai/canvas/style";
import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";

import {
  AppMessage,
  AppNoDeps,
  CheckLeaveBoard,
  CreateBoard,
  FlushBeforeBack,
  LeaveBoard,
  LoadBoard,
  LoadBoards,
  NavigateTo,
  QueueAutosave,
  RestoreUrl,
  StorePreference,
} from "./App.ts";
import { createStarterCanvasDocument } from "./_lib/utils";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const at = (path: string) => {
  const url = new URL(path, "http://studio.test");
  return { href: url.href, pathname: url.pathname, search: url.search };
};

const props = (path: string) => ({
  initialLocation: at(path),
  initialTheme: "light" as const,
  initialSidebarCollapsed: false,
  initialShowStyle: false,
  initialShowInspector: false,
  initialStyleSettings: normalizeCanvasStyleSettings(null),
  shortcut: "Ctrl+\\",
});

const board = createStarterCanvasDocument({ id: "board-1", title: "Board" });
const boardRoute = { name: "canvas" as const, id: "board-1" };

/** A story with board-1 open in the editor. */
const onBoard = Effect.gen(function* () {
  const s = yield* Story.make(AppNoDeps, props("/canvas/board-1"));
  expect(s.model.board.status).toBe("loading");
  s.resolve(LoadBoard, AppMessage.SucceededLoadBoard({ route: boardRoute, document: board }));
  expect(s.model.board).toMatchObject({ status: "ready", loaded: board, active: board });
  return s;
});

describe("App", () => {
  test("story: the board list loads, and New board creates the next board-N and opens it", () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(AppNoDeps, props("/"));
      expect(s.model.listState).toBe("loading");
      s.resolve(LoadBoards, AppMessage.SucceededLoadBoards({
        canvases: [{ id: "board-1", title: "One", updated_at: "" }, { id: "board-3", title: "Three", updated_at: "" }],
      }));
      expect(s.model.listState).toBe("idle");
      s.send(AppMessage.ClickedNewBoard()).expectExact(CreateBoard);
      expect(s.pending[0]?.command.args).toEqual({ id: "board-2" });
      s.resolve(CreateBoard, AppMessage.SucceededCreateBoard({ id: "board-2" }));
      s.resolve(NavigateTo, Component.noop);
    })));

  test("story: a move lands once the open board may leave, and loads the next route", () =>
    run(Effect.gen(function* () {
      const s = yield* onBoard;
      const list = at("/");
      s.send(AppMessage.ChangedLocation({ location: list })).expectExact(CheckLeaveBoard);
      s.resolve(CheckLeaveBoard, AppMessage.CompletedCheckLeaveBoard({ attempt: 1, location: list, canLeave: true, current: true }));
      expect(s.model.route).toEqual({ name: "list" });
      expect(s.model.committedUrl).toBe(list.href);
      s.resolve(LeaveBoard, Component.noop);
      s.resolve(LoadBoards, AppMessage.SucceededLoadBoards({ canvases: [] }));
    })));

  test("story: a refused Back puts the board's URL back", () =>
    run(Effect.gen(function* () {
      const s = yield* onBoard;
      const list = at("/");
      s.send(AppMessage.ChangedLocation({ location: list }));
      s.resolve(CheckLeaveBoard, AppMessage.CompletedCheckLeaveBoard({ attempt: 1, location: list, canLeave: false, current: true }));
      expect(s.model.route).toEqual(boardRoute);
      expect(s.pending[0]?.command.args).toEqual({ url: at("/canvas/board-1").href });
      s.resolve(RestoreUrl, Component.noop);
    })));

  test("story: Forward back to the board supersedes a Back still waiting for its save", () =>
    run(Effect.gen(function* () {
      const s = yield* onBoard;
      const list = at("/");
      s.send(AppMessage.ChangedLocation({ location: list }));
      s.keepPending(CheckLeaveBoard);
      // The URL on screen again: no check, but the waiting move no longer counts.
      s.send(AppMessage.ChangedLocation({ location: at("/canvas/board-1") }));
      s.resolve(CheckLeaveBoard, AppMessage.CompletedCheckLeaveBoard({ attempt: 1, location: list, canLeave: true, current: false }));
      expect(s.model.route).toEqual(boardRoute);
      expect(s.model.navigationAttempt).toBe(2);
    })));

  test("story: editor edits autosave, and Back to boards leaves once the save lands", () =>
    run(Effect.gen(function* () {
      const s = yield* onBoard;
      const edited = { ...board, title: "Revised" };
      s.send(AppMessage.ChangedEditorDocument({ document: edited })).expectExact(QueueAutosave);
      s.resolve(QueueAutosave, Component.noop);
      expect(s.model.board.active?.title).toBe("Revised");
      s.send(AppMessage.RequestedEditorBack()).expectExact(FlushBeforeBack);
      expect(s.pending[0]?.command.args).toEqual({ attempt: 0, noticeVisible: false });
      s.resolve(FlushBeforeBack, AppMessage.CompletedFlushBeforeBack({ attempt: 0, leave: true }));
      expect(s.pending[0]?.command.args).toEqual({ url: "/", skipIfShown: false });
      s.resolve(NavigateTo, Component.noop);
    })));

  test("story: a failed save keeps the editor open; a standing notice lets Back leave", () =>
    run(Effect.gen(function* () {
      const s = yield* onBoard;
      s.send(AppMessage.RequestedEditorBack());
      s.resolve(FlushBeforeBack, AppMessage.CompletedFlushBeforeBack({ attempt: 0, leave: false }));
      expect(s.pending).toHaveLength(0);
      s.send(AppMessage.ChangedBoardIssues({ diskConflict: true, projectSaveIssue: null }));
      s.send(AppMessage.RequestedEditorBack());
      expect(s.pending[0]?.command.args).toEqual({ attempt: 0, noticeVisible: true });
      s.resolve(FlushBeforeBack, AppMessage.CompletedFlushBeforeBack({ attempt: 0, leave: true }));
      s.resolve(NavigateTo, Component.noop);
    })));

  test("story: Style and Inspect share the side slot, and both remember their state", () =>
    run(Effect.gen(function* () {
      const s = yield* onBoard;
      s.send(AppMessage.RequestedEditorInspectorToggle());
      expect(s.model).toMatchObject({ showInspector: true, showStyle: false });
      s.resolve(StorePreference, Component.noop).resolve(StorePreference, Component.noop);
      s.send(AppMessage.RequestedEditorStyleToggle());
      expect(s.model).toMatchObject({ showInspector: false, showStyle: true });
      s.resolve(StorePreference, Component.noop).resolve(StorePreference, Component.noop);
      s.send(AppMessage.RequestedEditorStyleClose());
      expect(s.model.showStyle).toBe(false);
      s.resolve(StorePreference, Component.noop);
    })));

  test("story: a board that is not found, or a load for a route left behind", () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(AppNoDeps, props("/canvas/missing"));
      s.resolve(LoadBoard, AppMessage.FailedLoadBoard({ route: { name: "canvas", id: "missing" }, reason: "not-found", detail: null }));
      expect(s.model.board.status).toBe("not-found");
      // A late answer for another route changes nothing.
      s.send(AppMessage.SucceededLoadBoard({ route: boardRoute, document: board }));
      expect(s.model.board.status).toBe("not-found");
    })));
});
