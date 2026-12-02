/// <reference types="bun" />

import { expect, it } from "bun:test";
import { activeBackend, useTableBackend } from "@codecaine-ai/text-measure";
import { useHarfBuzz } from "@codecaine-ai/text-measure/headless";
import { Effect, Fiber, Stream } from "effect";

import { backendSwitches } from "./text-measure-version";

it("reports every text-measure backend switch", async () => {
  const listening = Effect.runFork(Stream.runCollect(Stream.take(backendSwitches, 2)));
  // Let the stream subscribe before the switches.
  await new Promise((resolve) => setTimeout(resolve, 0));
  // Two switches, standing in for the one the loaded fonts make in the browser.
  useTableBackend();
  await useHarfBuzz();
  const switches = await Effect.runPromise(Fiber.join(listening));

  expect(activeBackend().name).toBe("harfbuzz");
  expect(Array.from(switches)).toHaveLength(2);
});
