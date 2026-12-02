import type { Html } from "@effect/ui/html";

/** Mod+\ (⌘\ or Ctrl+\). Alt or Shift held means a different shortcut. */
export function isToggleShortcut(event: Pick<Html.KeyPayload, "key" | "code" | "meta" | "ctrl" | "alt" | "shift">): boolean {
  return (event.meta || event.ctrl) && !event.alt && !event.shift && (event.key === "\\" || event.code === "Backslash");
}

/** Shortcut text for tooltips: ⌘\ on Apple platforms, Ctrl+\ elsewhere. */
export function shortcutLabel(userAgent: string): string {
  return /Mac|iPhone|iPad/.test(userAgent) ? "⌘\\" : "Ctrl+\\";
}
