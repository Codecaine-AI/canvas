import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent } from "@testing-library/dom";
import { UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Schema } from "effect";
import { cssVar } from "@codecaine-ai/design-system";
import { ColorPicker } from "../ColorPicker";
import { CANVAS_COLORS, type CanvasColor } from "../../../../state/schema";
import { CanvasColorSchema } from "../../../../state/schema/schemas";
import { mountChrome, settle, unmountChrome } from "./chrome-mount";

afterEach(unmountChrome);

const HostMessage = UiSchema.TaggedEnum({ PickedColor: { color: CanvasColorSchema } });
const HostEvents = UiSchema.TaggedEnum({ Picked: { color: CanvasColorSchema } });

/** The view function inside a tiny component that reports each pick as an event. */
const ColorPickerHost = Html.component({
  name: "ColorPickerHost",
  props: Schema.Struct({ current: Schema.optionalKey(CanvasColorSchema) }),
  model: Schema.Null,
  message: HostMessage,
  events: HostEvents,
}).make({
  init: () => null,
  update: { PickedColor: ($, { color }) => $.emit(HostEvents.Picked({ color })) },
  view: (h) => ColorPicker(h, { current: h.props.current, onPick: (color) => HostMessage.PickedColor({ color }) }),
});

async function renderPicker(current: CanvasColor, picks: string[] = []) {
  const { container } = await mountChrome((node) =>
    BrowserHost.mountEffect(ColorPickerHost, { current }, node, { head: false, onEmit: (event) => picks.push(event.color) }),
  );
  return container;
}

/**
 * P1/D12 — THE one color picker: a closed 10-pick row, identical
 * swatch-preview hexes for every kind, a FigJam current-color ring,
 * and no custom color affordance of any kind.
 */
describe("ColorPicker (the FigJam-style 10-pick row, D12)", () => {
  it("marks only the current pick with the ring and reports picks by id", async () => {
    const picks: string[] = [];
    const container = await renderPicker("blue", picks);
    expect(
      Array.from(container.querySelectorAll('[data-current="true"]')).map((swatch) => swatch.getAttribute("data-canvas-color")),
    ).toEqual(["blue"]);
    const currentSwatch = container.querySelector('[data-canvas-color="blue"]') as HTMLElement;
    const currentRing = currentSwatch.querySelector("[data-current-ring]") as HTMLElement | null;
    expect(currentRing).not.toBeNull();
    expect(currentRing!.style.borderWidth).toBe("2px");
    expect(currentRing!.style.borderStyle).toBe("solid");
    expect(currentRing!.style.borderColor).toBe(cssVar("color.accent"));
    expect(currentRing!.style.borderRadius).toBe(cssVar("radius.base"));
    expect(currentRing!.style.pointerEvents).toBe("none");

    for (const color of CANVAS_COLORS.filter((color) => color !== "blue")) {
      const swatch = container.querySelector(`[data-canvas-color="${color}"]`)!;
      expect(swatch.querySelector("[data-current-ring]")).toBeNull();
    }

    fireEvent.click(container.querySelector('[data-canvas-color="pink"]')!);
    await settle();
    expect(picks).toEqual(["pink"]);
  });

  it("offers no custom-color affordance — every button is a roster swatch", async () => {
    const container = await renderPicker("gray");
    const buttons = container.querySelectorAll("button");
    expect(buttons.length).toBe(10);
    expect(Array.from(buttons).map((button) => button.getAttribute("data-canvas-color"))).toEqual([...CANVAS_COLORS]);
  });
});
