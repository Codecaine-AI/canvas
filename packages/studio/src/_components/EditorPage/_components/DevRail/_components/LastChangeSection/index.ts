import type { Html } from "@effect/ui/html";
import type { EditorLastChange } from "../../types";
import { Empty } from "../Empty";
import { MonoLine } from "../MonoLine";
import { Section } from "../Section";

export const LastChangeSection = <M>(h: Html.H<M>, lastChange: EditorLastChange | undefined) =>
  Section(h, {
    title: "Last change",
    children: [
      lastChange
        ? h.div.class("flex flex-col gap-1").children(
          MonoLine(h, `source · ${lastChange.source}${lastChange.summary ? ` · ${lastChange.summary}` : ""}`).key("source"),
          MonoLine(
            h,
            `objects ${lastChange.changedObjectIds.length} · connections ${lastChange.changedConnectionIds.length} · annotations ${lastChange.changedAnnotationIds.length}`,
          ).key("counts"),
          lastChange.changedObjectIds.length > 0 && MonoLine(h, lastChange.changedObjectIds.join(", ")).key("objects"),
        )
        : Empty(h, "No changes yet."),
    ],
  });
