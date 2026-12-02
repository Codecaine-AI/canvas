import { onBackendChange } from "@codecaine-ai/text-measure";
import { Effect, Queue, Stream } from "effect";

/**
 * Each text-measure backend switch. Text widths change when the bundled
 * faces finish loading (useBrowserFonts in main.ts), so Studio code that lays
 * out text outside the canvas stage measures again on each.
 */
export const backendSwitches: Stream.Stream<void> = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => onBackendChange(() => Queue.offerUnsafe(queue, undefined))),
    (unsubscribe) => Effect.sync(unsubscribe),
  ));
