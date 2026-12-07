/// <reference types="bun" />

import { expect, it } from "bun:test";
import { Component } from "@effect/ui";
import { HtmlCommand } from "@effect/ui/html";
import { checkPlaceIds, type PlaceTestElement } from "@codecaine-ai/design-system/place";
import { HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";

import {
  ListProjectBoards,
  ProjectBoardsSectionEvents,
  ProjectBoardsSectionMessage,
  ProjectBoardsSectionNoDeps,
  ReadProjectOrigin,
  StoreProjectOrigin,
} from "./index.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const board = { src: "docs/a.canvas.json", canvas_path: "docs/a.canvas.json", id: "a", title: "A", updated_at: "2026-12-01T10:00:00Z" };

const opened = Effect.gen(function* () {
  const s = yield* Story.make(ProjectBoardsSectionNoDeps, {});
  s.resolve(ReadProjectOrigin, ProjectBoardsSectionMessage.CompletedReadProjectOrigin({ origin: "http://localhost:4803" }));
  expect(s.model.state).toBe("loading");
  return s;
});

it("story: lists the linked project's boards, and opens one", () =>
  run(Effect.gen(function* () {
    const s = yield* opened;
    s.resolve(ListProjectBoards, ProjectBoardsSectionMessage.SucceededListProjectBoards({ boards: [board] }));
    expect(s.model.state).toBe("idle");
    s.send(ProjectBoardsSectionMessage.ClickedProjectBoard({ src: board.src }))
      .emitted(ProjectBoardsSectionEvents.RequestedOpen({ src: board.src }));
  })));

it("story: an unreachable server is a quiet offline state", () =>
  run(Effect.gen(function* () {
    const s = yield* opened;
    s.resolve(ListProjectBoards, ProjectBoardsSectionMessage.FailedListProjectBoards());
    expect(s.model.state).toBe("offline");
    expect(s.model.boards).toEqual([]);
  })));

it("story: a new origin is normalized, stored and listed; Cancel keeps the old one", () =>
  run(Effect.gen(function* () {
    const s = yield* opened;
    s.resolve(ListProjectBoards, ProjectBoardsSectionMessage.FailedListProjectBoards());
    s.send(ProjectBoardsSectionMessage.ClickedOrigin());
    s.resolve(HtmlCommand.Focus, { found: true });
    expect(s.model.editingOrigin).toBe(true);
    s.send(ProjectBoardsSectionMessage.UpdatedOriginDraft({ value: "not a url ::" }));
    s.send(ProjectBoardsSectionMessage.ClickedCancelOrigin());
    expect(s.model).toMatchObject({ editingOrigin: false, originDraft: "http://localhost:4803" });

    s.send(ProjectBoardsSectionMessage.ClickedOrigin());
    s.resolve(HtmlCommand.Focus, { found: true });
    s.send(ProjectBoardsSectionMessage.UpdatedOriginDraft({ value: "docs.test:9000/path" }));
    s.send(ProjectBoardsSectionMessage.SubmittedOrigin());
    expect(s.model).toMatchObject({ origin: "http://docs.test:9000", editingOrigin: false, state: "loading" });
    s.resolve(StoreProjectOrigin, Component.noop);
    s.resolve(ListProjectBoards, ProjectBoardsSectionMessage.SucceededListProjectBoards({ boards: [] }));
  })));

it("scene: a project board with an id names its board to a screen capture; one without stays unnamed", () =>
  run(Effect.gen(function* () {
    const s = yield* HtmlScene.make(ProjectBoardsSectionNoDeps, {});
    const unnamed = { ...board, src: "docs/b.canvas.json", canvas_path: "docs/b.canvas.json", id: null, title: "B" };
    s.resolve(ReadProjectOrigin, ProjectBoardsSectionMessage.CompletedReadProjectOrigin({ origin: "http://localhost:4803" }))
      .resolve(ListProjectBoards, ProjectBoardsSectionMessage.SucceededListProjectBoards({ boards: [board, unnamed] }));
    // Only the card of board "a" carries an id: the card with no stored id gets none.
    expect(s.all(Locator.attr("id")).map((node) => [node.tag, node.attrs?.id])).toEqual([["button", "board:a"]]);
    expect(checkPlaceIds(s.root as PlaceTestElement)).toEqual([]);
  })));
