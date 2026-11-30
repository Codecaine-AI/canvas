import { expect, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { useMemo } from "react";
import { useHarfBuzz } from "@codecaine-ai/text-measure/headless";
import { useResolvedCanvasStyle } from "../canvas-style-context";
import { fitText, useBrowserFonts } from "../../../../text-measure/src/browser";
import { onBackendChange, useTableBackend } from "../../../../text-measure/src/index";
import { parseFontKey } from "../../../../text-measure/src/font";
import { tableBackend } from "../../../../text-measure/src/table-backend";

test("measured layout invalidates when a second browser font becomes exact", async () => {
  const font = { family: "Inter", weight: 600, size: 16 };
  const box = { width: 160, lineHeight: 20 };
  const measure = () => fitText("A title", font, box).reliable;
  const measureUnloaded = () => fitText("Another title", { ...font, weight: 700 }, box);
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
  let unmount: (() => void) | undefined;
  let unsubscribe: (() => void) | undefined;
  try {
    useTableBackend();
    await useBrowserFonts({ faces: ["inter-400"], throwOnFailure: true });
    const layout = renderHook(() => {
      const style = useResolvedCanvasStyle();
      return useMemo(measure, [style]);
    });
    unmount = layout.unmount;
    const unloadedBefore = measureUnloaded();
    expect(unloadedBefore.reasons).toEqual(["approximate-backend"]);
    let changes = 0;
    unsubscribe = onBackendChange(() => { changes++; });
    expect(layout.result.current).toBe(false);
    await act(async () => { await useBrowserFonts({ faces: ["inter-600"], throwOnFailure: true }); });
    expect(measure()).toBe(true);
    expect(layout.result.current).toBe(true);
    expect(measureUnloaded()).toEqual(unloadedBefore);
    expect(changes).toBe(1);

    await act(async () => { await useBrowserFonts({ faces: ["inter-600"], throwOnFailure: true }); });
    expect(changes).toBe(1);
  } finally {
    unsubscribe?.();
    unmount?.();
    await useHarfBuzz();
    if (origCanvas) Object.defineProperty(globalThis, "OffscreenCanvas", origCanvas);
    else Reflect.deleteProperty(globalThis, "OffscreenCanvas");
    if (origFace) Object.defineProperty(globalThis, "FontFace", origFace);
    else Reflect.deleteProperty(globalThis, "FontFace");
    if (origFonts) Object.defineProperty(document, "fonts", origFonts);
    else Reflect.deleteProperty(document, "fonts");
  }
});
