/// <reference types="bun" />

import { afterEach, expect, it } from "bun:test";
import { canvasThemePreset } from "@codecaine-ai/canvas/style";
import { BrowserHost } from "@effect/ui/html";
import { mount, unmountAll } from "@/test-support/mount";
import { getBackend, setBackend } from "../../../../text-measure/src/backend";
import { GalleryPage } from "./index.ts";

const original = getBackend();

afterEach(async () => {
  await unmountAll();
  setBackend(original);
});

const mountGallery = () =>
  mount<unknown, never>((node, onEmit) =>
    BrowserHost.mountEffect(GalleryPage, { canvasStyle: canvasThemePreset("schematic-light") }, node, { head: false, onEmit })
  );

/** The tile sizes, which follow the measured caption bands. */
const tileRatios = (node: HTMLElement) =>
  [...node.querySelectorAll<HTMLElement>("*")].map((element) => element.style.aspectRatio).filter(Boolean);

it("opens with tiles sized by the fonts that loaded while the gallery was closed", async () => {
  const first = await mountGallery();
  const before = tileRatios(first.node);
  expect(before.length).toBeGreaterThan(0);
  await first.unmount();

  setBackend({
    ...original,
    measureRun: (text, face, size, ligatures) => 2 * original.measureRun(text, face, size, ligatures),
  });
  const second = await mountGallery();
  expect(tileRatios(second.node)).not.toEqual(before);
});

it("sizes the tiles again when the fonts switch right after the first draw", async () => {
  const widened = { ...original, measureRun: (...run: Parameters<typeof original.measureRun>) => 2 * original.measureRun(...run) };
  let drawn: string[] = [];
  // Runs after the first render, before the page's subscriptions start.
  const observer = new MutationObserver(() => {
    if (drawn.length > 0) return;
    drawn = tileRatios(document.body);
    if (drawn.length > 0) setBackend(widened);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  const first = await mountGallery();
  observer.disconnect();
  const settled = tileRatios(first.node);
  await first.unmount();

  expect(drawn.length).toBeGreaterThan(0);
  expect(settled).not.toEqual(drawn);
  expect(settled).toEqual(tileRatios((await mountGallery()).node));
});
