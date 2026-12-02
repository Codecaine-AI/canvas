import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { HtmlCommand } from "@effect/ui/html";
import { Effect, type Scope } from "effect";
import { TopBar, TopBarEvents } from "./TopBar.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props = { editableTitle: true, documentTitle: "Ops map", documentId: "doc-1" };

describe("TopBar", () => {
  test("scene: the title opens an editor that commits the trimmed name on Enter", () =>
    run(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(TopBar, props);
        s.click(HtmlLocator.role("button", { name: "Ops map" }))
          .resolve(HtmlCommand.Focus, { found: true })
          .expect(HtmlLocator.role("textbox", { name: "Board name" })).toExist()
          .type(HtmlLocator.role("textbox", { name: "Board name" }), "  Renamed  ")
          .fire(HtmlLocator.role("textbox", { name: "Board name" }), "keydown", { key: "Enter" })
          .emitted(TopBarEvents.RequestedTitle({ title: "Renamed" }))
          .expect(HtmlLocator.role("textbox", { name: "Board name" })).toBeAbsent();
      }),
    ));

  test("scene: Escape and an empty draft rename nothing; a read-only title never opens the editor", () =>
    run(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(TopBar, props);
        s.click(HtmlLocator.role("button", { name: "Ops map" }))
          .resolve(HtmlCommand.Focus, { found: true })
          .fire(HtmlLocator.role("textbox", { name: "Board name" }), "keydown", { key: "Escape" })
          .expect(HtmlLocator.role("button", { name: "Ops map" })).toExist()
          .click(HtmlLocator.role("button", { name: "Ops map" }))
          .resolve(HtmlCommand.Focus, { found: true })
          .type(HtmlLocator.role("textbox", { name: "Board name" }), "   ")
          .fire(HtmlLocator.role("textbox", { name: "Board name" }), "blur")
          .expect(HtmlLocator.role("button", { name: "Ops map" })).toExist()
          .props({ ...props, editableTitle: false, title: "Fixed" })
          .expect(HtmlLocator.role("button", { name: "Fixed" })).toHaveAttribute("disabled")
          .expect(Locator.attr("data-slot", "input")).toBeAbsent();
      }),
    ));
});
