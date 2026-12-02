/**
 * Focus, caret and key mounts shared by the in-place text editors, the
 * Inspector, the icon glyph picker and the annotation popup. They replace
 * React's `autoFocus`, `ref.focus()`, `onFocus={(e) => e.currentTarget.select()}`,
 * the textarea auto-size layout effect and `onKeyDown={(e) => e.stopPropagation()}`.
 *
 * Each mount works on its own element only. The browser check is
 * `focus-mounts.browser.test.ts`.
 */
import { Component, Mount } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";

/** Focuses the element once, as it mounts (React `autoFocus` on an input, textarea or button). */
export const FocusOnMount = Mount.make("FocusOnMount", {}, (node: HTMLElement) =>
  Effect.sync(() => {
    node.focus();
  }).pipe(Effect.as(Component.noop)),
);

/**
 * Gives the focus back to the element when `open` goes from true to false,
 * for a toggle whose panel closed by a pick or Escape (the picker's
 * `toggleRef.current?.focus()` on close).
 */
export const RefocusOnClose = Mount.make(
  "RefocusOnClose",
  { args: { open: Schema.Boolean } },
  (node: HTMLElement, { open }, changes) => {
    let wasOpen = open;
    return Stream.runForEach(changes, (next) =>
      Effect.sync(() => {
        if (wasOpen && !next.open) node.focus();
        wasOpen = next.open;
      }),
    ).pipe(Effect.as(Component.noop));
  },
);

/**
 * Keeps key presses inside the element from reaching document and window
 * listeners (the canvas hotkeys), as React's `onKeyDown={(e) => e.stopPropagation()}`
 * did. Effect UI's own handlers run on the document in the capture phase, so
 * they still hear the keys.
 */
export const StopKeyPropagation = Mount.make("StopKeyPropagation", {}, (node: HTMLElement) =>
  Effect.gen(function* () {
    const stop = (event: Event) => event.stopPropagation();
    yield* Effect.acquireRelease(
      Effect.sync(() => node.addEventListener("keydown", stop)),
      () => Effect.sync(() => node.removeEventListener("keydown", stop)),
    );
    return yield* Effect.never;
  }),
);

/** Sets a textarea's height to its content, never below `minHeightPx`. */
const fitTextareaHeight = (node: HTMLTextAreaElement | HTMLInputElement, minHeightPx: number) => {
  node.style.height = "0px";
  node.style.height = `${Math.max(node.scrollHeight, minHeightPx)}px`;
};

/**
 * Seats an in-place text field: focuses it as it mounts (React `autoFocus`),
 * selects its whole text on every focus when `selectOnFocus` is set, and,
 * when `fitMinHeightPx` is a number, keeps a textarea's height equal to its
 * content (at least one line box) after each new `value`, so a flex wrapper
 * can anchor the text block where the at-rest span sits.
 */
export const SeatTextEditor = Mount.make(
  "SeatTextEditor",
  {
    args: {
      value: Schema.String,
      selectOnFocus: Schema.Boolean,
      fitMinHeightPx: Schema.NullOr(Schema.Number),
    },
  },
  (node: HTMLInputElement | HTMLTextAreaElement, args, changes) =>
    Effect.gen(function* () {
      let selectOnFocus = args.selectOnFocus;
      const select = () => {
        if (selectOnFocus) node.select();
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => node.addEventListener("focus", select)),
        () => Effect.sync(() => node.removeEventListener("focus", select)),
      );
      let focused = false;
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          selectOnFocus = next.selectOnFocus;
          if (next.fitMinHeightPx !== null) fitTextareaHeight(node, next.fitMinHeightPx);
          if (!focused) {
            focused = true;
            node.focus();
          }
        }),
      );
      return Component.noop;
    }),
);
