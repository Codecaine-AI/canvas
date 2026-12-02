/// <reference types="bun" />

import { expect, it } from "bun:test";
import { canvasThemePreset } from "@codecaine-ai/canvas/style";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";

import { GalleryPage, GalleryPageMessage } from "./index.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

it("story: counts text-measure backend switches, so the tiles lay out again", () =>
  run(Effect.gen(function* () {
    const s = yield* Story.make(GalleryPage, { canvasStyle: canvasThemePreset("schematic-light") });
    expect(s.model.measureVersion).toBe(0);
    s.send(GalleryPageMessage.SwitchedTextMeasureBackend());
    s.send(GalleryPageMessage.SwitchedTextMeasureBackend());
    expect(s.model.measureVersion).toBe(2);
  })));
