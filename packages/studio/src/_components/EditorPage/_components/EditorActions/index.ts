import { Button } from "@codecaine-ai/canvas/ui/button";
import { BoxIcon, PanelRightIcon } from "@codecaine-ai/canvas/ui/icons";
import type { Html } from "@effect/ui/html";

export type EditorActionsProps<M> = {
  showStyle: boolean;
  showInspector: boolean;
  onToggleInspector: M;
  onToggleStyle: M;
};

/** The editor top bar's panel toggles: Inspect and Style. */
export const EditorActions = <M>(h: Html.H<M>, { showStyle, showInspector, onToggleInspector, onToggleStyle }: EditorActionsProps<M>) => {
  const inspecting = showInspector && !showStyle;
  return [
    Button(h, { size: "sm", variant: inspecting ? "default" : "outline" })
      .key("inspect")
      .attr("type", "button")
      .attr("aria-pressed", inspecting ? "true" : "false")
      .attr("title", "Toggle the inspector (text, detail, icon, size, color)")
      .on("click", onToggleInspector)
      .children(BoxIcon(h, { class: "h-4 w-4" }), "Inspect"),
    Button(h, { size: "sm", variant: showStyle ? "default" : "outline" })
      .key("style")
      .attr("type", "button")
      .attr("aria-pressed", showStyle ? "true" : "false")
      .attr("title", "Toggle style settings")
      .on("click", onToggleStyle)
      .children(PanelRightIcon(h, { class: "h-4 w-4" }), "Style"),
  ];
};
