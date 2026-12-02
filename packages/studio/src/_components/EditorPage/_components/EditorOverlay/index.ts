import { Button } from "@codecaine-ai/canvas/ui/button";
import type { Html } from "@effect/ui/html";
import type { ProjectSaveIssue } from "@/_lib/board-session";
import { SaveIssueNotice } from "./_components/SaveIssueNotice";

export type EditorOverlayProps<M> = {
  isLocalBoard: boolean;
  diskConflict: boolean;
  projectSaveIssue: ProjectSaveIssue;
  onReloadProject: M;
  onReloadLocal: M;
  onKeepMine: M;
};

/** The editor's screen overlay: the save-issue notices. */
export const EditorOverlay = <M>(h: Html.H<M>, props: EditorOverlayProps<M>) => [
  !props.isLocalBoard && props.projectSaveIssue !== null
    ? SaveIssueNotice(h, {
      message: props.projectSaveIssue === "conflict"
        ? "Board changed on disk — reload to keep editing."
        : "Another session is editing this board — saving is blocked.",
      children: [
        Button(h, { size: "sm", variant: "outline" }).attr("type", "button").on("click", props.onReloadProject).children("Reload"),
      ],
    }).key("project-issue")
    : null,
  props.isLocalBoard && props.diskConflict
    ? SaveIssueNotice(h, {
      message: "Canvas changed on disk.",
      children: [
        Button(h, { size: "sm", variant: "outline" }).key("reload").attr("type", "button").on("click", props.onReloadLocal).children("Reload"),
        Button(h, { size: "sm", variant: "ghost" }).key("keep").attr("type", "button").on("click", props.onKeepMine).children("Keep mine"),
      ],
    }).key("disk-conflict")
    : null,
];
