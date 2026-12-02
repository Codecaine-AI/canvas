import { describe, test } from "bun:test";
import { HtmlCommand } from "@effect/ui/html";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { CanvasContextMenu, CanvasContextMenuEvents, type CanvasContextMenuProps } from "./CanvasContextMenu.ts";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const item = (name: string) => HtmlLocator.role("menuitem", { name });
const menu = HtmlLocator.role("menu", { name: "Canvas context menu" });

const sectionMenu: CanvasContextMenuProps = {
  kind: "object",
  x: 40,
  y: 60,
  contextObject: { id: "section-a", type: "section", text: "  ", geometry: { x: 0, y: 0, width: 320, height: 220 } },
  canPaste: false,
  fitDisabled: true,
};

describe("CanvasContextMenu", () => {
  test("scene: the canvas menu adds objects, and Paste stays disabled with an empty clipboard", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(CanvasContextMenu, { kind: "canvas", x: 10, y: 20, canPaste: false, fitDisabled: false });
      s.expect(menu).toHaveStyle({ left: "min(10px, calc(100vw - 15rem))", top: "min(20px, calc(100vh - 18rem))" })
        .expect(item("Paste")).toHaveAttribute("title", "Nothing to paste — copy something first")
        .click(item("Add decision"))
        .emitted(CanvasContextMenuEvents.RequestedAddObject({ objectType: "decision" }))
        .click(item("Export board…"))
        .expect(item("Export as SVG")).toExist()
        .click(item("Export as SVG"))
        .emitted(CanvasContextMenuEvents.RequestedBoardExport({ format: "svg" }));
    })));

  test("scene: a section menu names the type when the text is blank, and gates fit and lock", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(CanvasContextMenu, sectionMenu);
      s.expect(Locator.text("Section", { exact: true })).toExist()
        .expect(item("Fit children")).toHaveAttribute("aria-disabled", "true")
        .click(item("Tidy section membership"))
        .emitted(CanvasContextMenuEvents.RequestedTidySectionMembership())
        .click(item("Lock all"))
        .emitted(CanvasContextMenuEvents.RequestedLock({ mode: "all" }))
        .click(item("Delete object"))
        .emitted(CanvasContextMenuEvents.RequestedDelete());
    })));

  test("scene: Note to AI focuses the input; Enter with text requests the annotation", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(CanvasContextMenu, sectionMenu);
      const input = HtmlLocator.role("textbox", { name: "Note to AI" });
      s.click(item("Note to AI…"))
        .expectExact(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true })
        .keydown(input, "Enter")
        .expectHandled()
        .type(input, "  Check this  ")
        .keydown(input, "Enter")
        .emitted(CanvasContextMenuEvents.RequestedAnnotation({ body: "Check this" }))
        .keydown(input, "Escape")
        .expect(item("Copy")).toExist();
    })));
});
