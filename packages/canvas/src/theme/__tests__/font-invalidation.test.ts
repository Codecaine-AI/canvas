import { afterEach, expect, test } from "bun:test";
import { Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { useHarfBuzz } from "@codecaine-ai/text-measure/headless";
import { Effect, Schema, Stream } from "effect";

import { mountView, settle, unmountViews } from "../../stage/__tests__/canvas-stage-test-utils";
import { TextMeasureBackend } from "../../stage/text-measure-backend";
import { fitText, useBrowserFonts } from "../../../../text-measure/src/browser";
import { onBackendChange, useTableBackend } from "../../../../text-measure/src/index";
import { parseFontKey } from "../../../../text-measure/src/font";
import { tableBackend } from "../../../../text-measure/src/table-backend";

const font = { family: "Inter", weight: 600, size: 16 };
const box = { width: 160, lineHeight: 20 };
const measure = () => fitText("A title", font, box).reliable;
const measureUnloaded = () => fitText("Another title", { ...font, weight: 700 }, box);

let measured = 0;
/** The measured layout, built again only when its argument (the switch count) changes. */
const MeasuredLayout = <M>(h: Html.H<M>, _switches: number) => {
  measured += 1;
  return h.span.attr("data-reliable", String(measure()));
};

const ProbeMessage = UiSchema.TaggedEnum({ ChangedTextMeasure: { switches: Schema.Number } });

/** A component that draws measured layout the way the stage does: keyed on the backend switch count. */
const LayoutProbe = Html.component({
  name: "LayoutProbe",
  props: Schema.Struct({}),
  model: Schema.Struct({ switches: Schema.Number }),
  message: ProbeMessage,
})
  .make({
    init: () => ({ switches: 0 }),
    update: { ChangedTextMeasure: ($, { switches }) => $.evolve({ switches }) },
    subscriptions: () => [
      Subscription.make(
        "text-measure",
        Stream.unwrap(Effect.map(TextMeasureBackend, (backend) => backend.switches)).pipe(
          Stream.map((switches) => ProbeMessage.ChangedTextMeasure({ switches })),
        ),
      ),
    ],
    view: (h, model) => h.div.children(h.lazy(MeasuredLayout, model.switches)),
  })
  .pipe(Component.provide(TextMeasureBackend.layer));

afterEach(unmountViews);

test("measured layout invalidates when a second browser font becomes exact", async () => {
  const origCanvas = Object.getOwnPropertyDescriptor(globalThis, "OffscreenCanvas");
  const origFace = Object.getOwnPropertyDescriptor(globalThis, "FontFace");
  const origFonts = Object.getOwnPropertyDescriptor(document, "fonts");
  class Canvas {
    getContext() {
      return {
        font: "",
        letterSpacing: "0px",
        measureText(text: string) {
          const { face, size, ligatures } = parseFontKey(this.font);
          return { width: tableBackend.measureRun(text, face, size, ligatures) };
        },
      };
    }
  }
  Object.defineProperty(globalThis, "OffscreenCanvas", { configurable: true, value: Canvas });
  Object.defineProperty(globalThis, "FontFace", { configurable: true, value: class FontFace {} });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [{ status: "loaded" }], check: () => true },
  });
  let unsubscribe: (() => void) | undefined;
  try {
    useTableBackend();
    await useBrowserFonts({ faces: ["inter-400"], throwOnFailure: true });
    const { container } = await mountView(LayoutProbe, {});
    const reliable = () => container.querySelector("[data-reliable]")?.getAttribute("data-reliable");
    const unloadedBefore = measureUnloaded();
    expect(unloadedBefore.reasons).toEqual(["approximate-backend"]);
    let changes = 0;
    unsubscribe = onBackendChange(() => { changes++; });
    expect(reliable()).toBe("false");
    const measuredBefore = measured;

    await useBrowserFonts({ faces: ["inter-600"], throwOnFailure: true });
    await settle();
    expect(measure()).toBe(true);
    expect(reliable()).toBe("true");
    expect(measured).toBe(measuredBefore + 1);
    expect(measureUnloaded()).toEqual(unloadedBefore);
    expect(changes).toBe(1);

    await useBrowserFonts({ faces: ["inter-600"], throwOnFailure: true });
    await settle();
    expect(changes).toBe(1);
    expect(measured).toBe(measuredBefore + 1);
  } finally {
    unsubscribe?.();
    await unmountViews();
    await useHarfBuzz();
    if (origCanvas) Object.defineProperty(globalThis, "OffscreenCanvas", origCanvas);
    else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
    if (origFace) Object.defineProperty(globalThis, "FontFace", origFace);
    else Reflect.deleteProperty(globalThis, "FontFace");
    if (origFonts) Object.defineProperty(document, "fonts", origFonts);
    else Reflect.deleteProperty(document, "fonts");
  }
});
