import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import type { InteractiveCanvasObject } from "../../../../state/schema";
import { resolveCanvasStyle } from "../../../../theme/canvas-style-context";
import { MarkdownSlotTextEditor, MarkdownSlotTextEditorEvents, TrackMarkdownEditing } from "./MarkdownSlotTextEditor";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const sticky: InteractiveCanvasObject = {
  id: "s1",
  type: "sticky",
  text: "**Plan**",
  geometry: { x: 80, y: 100, width: 240, height: 220 },
  style: { shape: "note" },
};
const style = resolveCanvasStyle();
const editor = HtmlLocator.role("textbox", { name: "Object text" });
const boldMarkers = Locator.attr("data-sticky-markdown-marker", "bold-marker");

describe("MarkdownSlotTextEditor", () => {
  test("scene: edits the mount reports become Changed, the caret's line shows its markers, and Escape or blur commit", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(MarkdownSlotTextEditor, { target: sticky, value: "**Plan**", style });
      s.expectMount(TrackMarkdownEditing({ source: "**Plan**" }))
        .expect(editor).toHaveAttribute("data-sticky-markdown-source", "**Plan**")
        .expect(editor).toHaveAttribute("contenteditable", "true")
        // The caret starts at 0, on the only line: its bold markers show.
        .expect(boldMarkers).toHaveCount(2)
        .expect(Locator.attr("data-sticky-markdown-marker-hidden", "true")).toHaveCount(0)
        .mounted(TrackMarkdownEditing, { _tag: "EditedSource", source: "**Plan**\nnext", selection: { start: 13, end: 13 } })
        .emitted(MarkdownSlotTextEditorEvents.Changed({ value: "**Plan**\nnext" }))
        .props({ target: sticky, value: "**Plan**\nnext", style })
        .expectMount(TrackMarkdownEditing({ source: "**Plan**\nnext" }))
        // The caret moved to the second line: the first line's markers hide.
        .expect(Locator.attr("data-sticky-markdown-marker-hidden", "true")).toHaveCount(2)
        .mounted(TrackMarkdownEditing, { _tag: "PressedEscape" })
        .emitted(MarkdownSlotTextEditorEvents.RequestedCommit())
        .mounted(TrackMarkdownEditing, { _tag: "BlurredEditor" })
        .emitted(MarkdownSlotTextEditorEvents.RequestedCommit());
    })));
});
