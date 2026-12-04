"use client";

import type { InteractiveCanvasAnnotation } from "./annotations";
import type { InteractiveCanvasConnection } from "./connections";
import type { InteractiveCanvasObject } from "./objects";

export type InteractiveCanvasMode = "diagram";

export type CanvasViewport = {
  x: number;
  y: number;
  zoom: number;
};

/**
 * The diagram families a board can declare. A family names the kind of
 * diagram the board draws, so tools can pick rules and checks for it.
 */
export const CANVAS_DIAGRAM_FAMILIES = [
  "system-map",
  "flow",
  "hierarchy",
  "state-machine",
  "data-model",
] as const;

export type CanvasDiagramFamily = (typeof CANVAS_DIAGRAM_FAMILIES)[number];

const CANVAS_DIAGRAM_FAMILY_SET: ReadonlySet<string> = new Set(CANVAS_DIAGRAM_FAMILIES);

export function isCanvasDiagramFamily(value: unknown): value is CanvasDiagramFamily {
  return typeof value === "string" && CANVAS_DIAGRAM_FAMILY_SET.has(value);
}

export type InteractiveCanvasDocument = {
  schemaVersion: 1;
  id: string;
  title?: string | undefined;
  /** Markdown describing what the board represents, its pieces, and how it reads. */
  description?: string | undefined;
  /**
   * The diagram family the board declares. Absent means undeclared. The
   * validator drops an unknown value with a warning, so a board written by a
   * newer or older pin still loads.
   */
  family?: CanvasDiagramFamily | undefined;
  mode: InteractiveCanvasMode;
  viewport?: CanvasViewport | undefined;
  size?: {
    width: number;
    height: number;
  } | undefined;
  objects: InteractiveCanvasObject[];
  connections: InteractiveCanvasConnection[];
  annotations?: InteractiveCanvasAnnotation[] | undefined;
};
