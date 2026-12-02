/**
 * The text-measure backend, as a service a stage component subscribes to.
 *
 * Measured geometry (caption bands, title and label chips, the routes ending
 * on them) depends on the active backend of `@codecaine-ai/text-measure`,
 * which switches when the host's bundled fonts finish loading. A board drawn
 * before a switch is stale, so the component that draws a stage keeps the
 * switch count in its Model and passes it to CanvasStage as `measureEpoch`.
 * (The React style provider handed out a fresh style object after a switch,
 * for the same reason.)
 */
import { backendSwitches, onBackendChange } from "@codecaine-ai/text-measure";
import { Context, Effect, Layer, Queue, Stream } from "effect";

export class TextMeasureBackend extends Context.Service<TextMeasureBackend, {
  /** The switch count after each backend switch. */
  readonly switches: Stream.Stream<number>;
}>()("@codecaine-ai/canvas/TextMeasureBackend") {
  static readonly layer = Layer.succeed(this, {
    switches: Stream.callback<number>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => onBackendChange(() => Queue.offerUnsafe(queue, backendSwitches()))),
        (unsubscribe) => Effect.sync(unsubscribe),
      ),
    ),
  });
}
