/// <reference types="bun" />

import { it } from "bun:test";
import { canvasThemePreset } from "@codecaine-ai/canvas/style";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";

import { createStarterCanvasDocument } from "@/_lib/utils";
import { ViewerPage, ViewerPageEvents, ViewerPageMessage } from "./index.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

it("story: its header asks to go back to the boards and to edit the board", () =>
  run(Effect.gen(function* () {
    const s = yield* Story.make(ViewerPage, {
      route: { name: "view", id: "board-1" },
      document: createStarterCanvasDocument({ id: "board-1", title: "Board" }),
      canvasStyle: canvasThemePreset("schematic-light"),
    });
    s.send(ViewerPageMessage.ClickedBack()).emitted(ViewerPageEvents.RequestedBack());
    s.send(ViewerPageMessage.ClickedEdit()).emitted(ViewerPageEvents.RequestedEdit());
  })));
