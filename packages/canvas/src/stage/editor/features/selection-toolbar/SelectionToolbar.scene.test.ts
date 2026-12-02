import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { SelectionToolbar, SelectionToolbarEvents } from "./SelectionToolbar.ts";
import { SECTION_TOOLBAR } from "../../../../objects/section/toolbar";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const control = (action: string) => Locator.attr("data-toolbar-action", action);
const tooltip = HtmlLocator.role("tooltip");
/** The hover wrapper around a control's button. */
const hoverArea = (action: string) =>
  Locator.make(`the hover area of ${action}`, (root) =>
    Locator.elements(root).filter(
      (node) =>
        node.tag === "div" &&
        (node.children ?? []).some((child) => child.attrs?.["data-toolbar-action"] === action),
    ),
  );

describe("SelectionToolbar", () => {
  test("scene: hover shows the control's tooltip and fill; leaving hides them", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(SelectionToolbar, { controls: SECTION_TOOLBAR.controls, variantLabel: "section" });
      s.expect(HtmlLocator.role("toolbar", { name: "section selection toolbar" })).toExist()
        .expect(tooltip).toBeAbsent()
        .fire(hoverArea("rename"), "pointerenter")
        .expect(tooltip).toHaveText("Rename")
        .expect(control("rename")).toHaveStyle({ background: "var(--ds-color-fill-hover)" })
        .fire(hoverArea("rename"), "pointerleave")
        .expect(tooltip).toBeAbsent();
    })));

  test("scene: a flyout control toggles open and requests its action; a disabled control does nothing", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(SelectionToolbar, {
        controls: SECTION_TOOLBAR.controls,
        variantLabel: "section",
        controlState: { "fit-children": { disabled: true } },
      });
      s.click(control("color"))
        .emitted(SelectionToolbarEvents.RequestedAction({ action: "color" }))
        .expect(control("color")).toHaveAttribute("aria-expanded", "true")
        .click(control("color"))
        .emitted(SelectionToolbarEvents.RequestedAction({ action: "color" }))
        .expect(control("color")).toHaveAttribute("aria-expanded", "false")
        .expect(control("fit-children")).toHaveAttribute("aria-disabled", "true");
    })));

  test("scene: with activeFlyout the host owns which control is expanded", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(SelectionToolbar, {
        controls: SECTION_TOOLBAR.controls,
        variantLabel: "section",
        activeFlyout: "lock",
      });
      s.expect(control("lock")).toHaveAttribute("aria-expanded", "true")
        .expect(control("color")).toHaveAttribute("aria-expanded", "false")
        .click(control("color"))
        .emitted(SelectionToolbarEvents.RequestedAction({ action: "color" }))
        .expect(control("color")).toHaveAttribute("aria-expanded", "false");
    })));
});
