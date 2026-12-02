import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { resolveCanvasStyle } from "../../../../theme/canvas-style-context";
import { FocusOnMount, RefocusOnClose } from "../text-editing/focus-mounts";
import { IconGlyphPicker, IconGlyphPickerEvents } from "./IconGlyphPicker";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const style = resolveCanvasStyle();
const search = HtmlLocator.role("textbox", { name: "Search icons" });

describe("IconGlyphPicker", () => {
  test("scene: the toggle opens a searchable panel, and a pick reports the glyph and closes it", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(IconGlyphPicker, { label: "Icon", allowNone: true, style });
      const toggle = HtmlLocator.role("button", { name: "Icon: None" });
      s.expectMount(RefocusOnClose({ open: false }))
        .expect(toggle).toHaveAttribute("aria-expanded", "false")
        .expect(search).toBeAbsent()
        .click(toggle)
        .expectMount(RefocusOnClose({ open: true }))
        .expectMount(FocusOnMount())
        .expect(toggle).toHaveAttribute("aria-expanded", "true")
        .expect(HtmlLocator.role("button", { name: "None" })).toHaveAttribute("aria-pressed", "true")
        .type(search, "datab")
        .expect(HtmlLocator.role("group", { name: "Data" })).toExist()
        .click(HtmlLocator.role("button", { name: "Database" }))
        .emitted(IconGlyphPickerEvents.Picked({ glyph: "database" }))
        .expectMount(RefocusOnClose({ open: false }))
        .expect(search).toBeAbsent();
    })));

  test("scene: an icon object's glyph has no None, Escape closes, and a search with no match says so", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(IconGlyphPicker, { label: "Glyph", value: "database", style });
      const toggle = HtmlLocator.role("button", { name: "Glyph: Database" });
      s.expectMount(RefocusOnClose({ open: false }))
        .click(toggle)
        .expectMount(RefocusOnClose({ open: true }))
        .expectMount(FocusOnMount())
        .expect(HtmlLocator.role("button", { name: "None" })).toBeAbsent()
        .expect(HtmlLocator.role("button", { name: "Database" })).toHaveAttribute("aria-pressed", "true")
        .type(search, "zzzz-no-such-icon")
        .expect(Locator.text("No icons found")).toExist()
        .keydown(search, "Escape")
        .expectMount(RefocusOnClose({ open: false }))
        .expect(search).toBeAbsent()
        // Opened again, the search starts empty.
        .click(toggle)
        .expectMount(RefocusOnClose({ open: true }))
        .expectMount(FocusOnMount())
        .expect(search).toHaveValue("");
    })));
});
