import { backendSwitches as switchCount, onBackendChange } from "@codecaine-ai/text-measure";
import { Effect, Queue, Stream } from "effect";

/**
 * Each text-measure backend switch. Text widths change when the bundled
 * faces finish loading (useBrowserFonts in main.ts), so Studio code that lays
 * out text outside the canvas stage measures again on each. `drawnAt` gives
 * the switch count of the last layout: a switch between that layout and the
 * subscription is reported at once.
 */
export const backendSwitchesSince = (drawnAt: () => number): Stream.Stream<void> => Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const report = () => Queue.offerUnsafe(queue, undefined);
      const unsubscribe = onBackendChange(report);
      if (drawnAt() !== switchCount()) report();
      return unsubscribe;
    }),
    (unsubscribe) => Effect.sync(unsubscribe),
  ));

export const backendSwitches: Stream.Stream<void> = backendSwitchesSince(switchCount);
