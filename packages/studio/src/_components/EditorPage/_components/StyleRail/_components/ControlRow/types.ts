import type { CanvasStyleControl } from "@codecaine-ai/canvas/style";
import type { Renderer } from "@effect/ui";
import type { CanvasStyleTokenValue } from "@/shared/canvas-style-sync";

/** What every row draws from, and the caller's messages for its controls. */
export type RowProps<M> = {
  control: CanvasStyleControl;
  value: CanvasStyleTokenValue;
  overridden: boolean;
  /** The text a focused field holds while it is typed through; undefined shows the stored value. */
  draft: string | undefined;
  /** A new token value. */
  onChange: (value: CanvasStyleTokenValue) => M;
  onReset: M;
  /** A text field took focus showing `text`. */
  onDraftFocus: (text: string) => M;
  /** A text field's text changed. */
  onDraftInput: (text: string) => M;
  onDraftBlur: M;
  onDraftEnter: M;
  /** Names the row's text field for focus Commands. */
  draftRef: Renderer.Ref<HTMLInputElement>;
};
