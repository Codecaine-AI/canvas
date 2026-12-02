import type { Html } from "@effect/ui/html";

import type { InteractiveCanvasDocument } from "../../../../state/schema";
import type { CanvasStyle } from "../../../../theme/canvas-style";
import type { ViewportState } from "../../../viewport";
import { HoverHighlight } from "../../components/HoverHighlight";
import { SelectionBox } from "../../components/SelectionBox";

export interface AnnotateFeedbackArgs {
  readonly document: InteractiveCanvasDocument;
  readonly viewport: ViewportState;
  readonly hoveredObjectId: string | null;
  readonly selectedObjectIds: readonly string[];
  /** The resolved canvas style. */
  readonly style: CanvasStyle;
}

/** Existing editor hover and selection visuals, made inert for annotation targeting. */
export const AnnotateFeedback = <M>(h: Html.H<M>, args: AnnotateFeedbackArgs) => [
  SelectionBox(h, {
    document: args.document,
    viewport: args.viewport,
    selectedObjectIds: args.selectedObjectIds,
    interactiveHandles: false,
    style: args.style,
  }),
  HoverHighlight(h, {
    document: args.document,
    viewport: args.viewport,
    objectId: args.hoveredObjectId,
    style: args.style,
  }),
];
