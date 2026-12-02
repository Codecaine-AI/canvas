import type { Html } from "@effect/ui/html";
import type { EditorSnapshot } from "../../types";
import { formatNumber } from "../../utils";
import { Empty } from "../Empty";
import { MonoLine } from "../MonoLine";
import { Section } from "../Section";

export const ViewportSection = <M>(h: Html.H<M>, viewport: EditorSnapshot["viewport"] | null) =>
  Section(h, {
    title: "Viewport",
    children: [
      viewport
        ? MonoLine(h, `x ${formatNumber(viewport.x)} · y ${formatNumber(viewport.y)} · zoom ${viewport.zoom.toFixed(2)}`)
        : Empty(h, "No viewport yet."),
    ],
  });
