import { describe, test } from "bun:test";
import { HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { CanvasEditor, CanvasEditorEvents } from "../CanvasEditor";
import { EditorHost } from "./editor-mount.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

describe("EditorHost (the editor tests' host)", () => {
  test("scene: fills the slots a test asks for and passes the editor's events on", () =>
    run(
      Effect.gen(function* () {
        const editor = {
          document: { schemaVersion: 1 as const, id: "host-doc", mode: "diagram" as const, objects: [], connections: [] },
        };
        const s = yield* HtmlScene.make(EditorHost, { editor, screenOverlay: "Saved" });
        const event = CanvasEditorEvents.DocumentChanged({ document: editor.document });
        s.expect(Locator.attr("data-testid", "host-overlay")).toHaveText("Saved")
          .childEmit(CanvasEditor, event)
          .emitted(event);
      }),
    ));
});
