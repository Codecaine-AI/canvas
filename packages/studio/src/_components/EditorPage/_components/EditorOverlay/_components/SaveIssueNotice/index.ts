import { AlertTriangleIcon } from "@codecaine-ai/canvas/ui/icons";
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

export type SaveIssueNoticeProps<M, C extends View.Children<M>> = { message: string; children: C };

/**
 * Non-blocking amber notice pinned to the top of the editor's screen overlay.
 * It is not chrome (no `data-canvas-chrome`), as in React: a press on it
 * reaches the stage like a press on the blank board, so pressing "Reload" or
 * "Keep mine" clears the selection and its toolbar.
 */
export const SaveIssueNotice = <M, C extends View.Children<M>>(h: Html.H<M>, { message, children }: SaveIssueNoticeProps<M, C>) =>
  h.div
    .class("pointer-events-auto absolute left-1/2 top-4 z-panel flex -translate-x-1/2 items-center gap-3 rounded border border-warning-line bg-warning-soft px-4 py-2 text-ui-lg text-warning shadow-glass")
    .children(
      AlertTriangleIcon(h, { class: "h-4 w-4 shrink-0" }),
      h.span.children(message),
      children,
    );
