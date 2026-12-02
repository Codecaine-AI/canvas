import { describe, test } from "bun:test";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Effect, type Scope } from "effect";
import { SelectionToolbar, SelectionToolbarEvents } from "./SelectionToolbar.ts";
import {
  MeasureSelectionToolbar,
  SelectionToolbarLayer,
  SelectionToolbarLayerEvents,
  type SelectionToolbarLayerProps,
} from "./SelectionToolbarLayer.ts";
import { SECTION_TOOLBAR } from "../../../../objects/section/toolbar";
import { resolveCanvasStyle } from "../../../../theme/canvas-style-context";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const signature = "section::section-a";
const props: SelectionToolbarLayerProps = {
  signature,
  controls: SECTION_TOOLBAR.controls,
  variantLabel: "section",
  flyoutKind: "section",
  // A 520 x 360 section at (100, 280) on a 1200 x 900 stage.
  anchor: { x: 100, y: 280, width: 520, height: 360 },
  stageWidth: 1200,
  stageHeight: 900,
  primaryObject: {
    id: "section-a",
    type: "section",
    text: "Section A",
    geometry: { x: 100, y: 280, width: 520, height: 360 },
  },
  primarySectionFitted: false,
  canvasStyle: resolveCanvasStyle(),
};

// The toolbar floats 40px above the selection, centred on it: 220 x 48 until measured.
const measure = (openFlyout: string | null, x = 250, y = 192, sized = false) =>
  MeasureSelectionToolbar({ openFlyout, x, y, signature, sized });

describe("SelectionToolbarLayer", () => {
  test("scene: floats above the selection, and re-centres once the pill is measured", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(SelectionToolbarLayer, props);
      s.expectMount(measure(null))
        .expect(HtmlLocator.role("menu")).toBeAbsent()
        .mounted(MeasureSelectionToolbar, { _tag: "Resized", width: 300, height: 48 })
        .emitted(SelectionToolbarLayerEvents.Resized({ width: 300, height: 48 }))
        .expectMount(measure(null, 210, 192));
    })));

  test("scene: opens with the size its caller kept, and reports only a new size", () =>
    run(Effect.gen(function* () {
      // The editor hands back the size of the last measure: the toolbar that
      // returns after a drag stands centred at once.
      const s = yield* HtmlScene.make(SelectionToolbarLayer, { ...props, toolbarSize: { width: 300, height: 48 } });
      s.expectMount(measure(null, 210, 192, true))
        // The size it has is not news: no message, and nothing for the editor.
        .mounted(MeasureSelectionToolbar, { _tag: "Resized", width: 300, height: 48 })
        .expectMount(measure(null, 210, 192, true))
        .mounted(MeasureSelectionToolbar, { _tag: "Resized", width: 320, height: 48 })
        .emitted(SelectionToolbarLayerEvents.Resized({ width: 320, height: 48 }))
        .expectMount(measure(null, 200, 192, true));
    })));

  test("scene: a flyout control opens its flyout, a pick requests it and closes the flyout", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(SelectionToolbarLayer, props);
      s.expectMount(measure(null))
        .childEmit(SelectionToolbar, signature, SelectionToolbarEvents.RequestedAction({ action: "lock" }))
        .expectMount(measure("lock"))
        .expect(HtmlLocator.role("menuitem", { name: "Lock all" })).toExist()
        .mounted(MeasureSelectionToolbar, { _tag: "PlacedFlyout", left: 120 })
        .expectMount(measure("lock"))
        .click(HtmlLocator.role("menuitem", { name: "Lock background only" }))
        .emitted(SelectionToolbarLayerEvents.RequestedLock({ mode: "background" }))
        .expectMount(measure(null))
        .expect(HtmlLocator.role("menuitem", { name: "Lock all" })).toBeAbsent();
    })));

  test("scene: a control without a flyout goes to the editor; a second click closes an open flyout", () =>
    run(Effect.gen(function* () {
      const s = yield* HtmlScene.make(SelectionToolbarLayer, props);
      s.expectMount(measure(null))
        .childEmit(SelectionToolbar, signature, SelectionToolbarEvents.RequestedAction({ action: "rename" }))
        .emitted(SelectionToolbarLayerEvents.RequestedAction({ action: "rename" }))
        .childEmit(SelectionToolbar, signature, SelectionToolbarEvents.RequestedAction({ action: "section-border-style" }))
        .expectMount(measure("section-border-style"))
        .expect(HtmlLocator.role("menuitem", { name: "Dashed" })).toExist()
        .childEmit(SelectionToolbar, signature, SelectionToolbarEvents.RequestedAction({ action: "section-border-style" }))
        .expectMount(measure(null))
        .expect(HtmlLocator.role("menuitem", { name: "Dashed" })).toBeAbsent();
    })));
});
