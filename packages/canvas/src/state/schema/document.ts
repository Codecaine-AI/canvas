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

/**
 * How a board draws its cardinality marks. One setting for the whole board,
 * so a board never mixes the two notations.
 */
export const CANVAS_CARDINALITY_NOTATIONS = ["text", "crows-foot"] as const;

export type CanvasCardinalityNotation = (typeof CANVAS_CARDINALITY_NOTATIONS)[number];

/** The notation of a board that sets none. */
export const DEFAULT_CARDINALITY_NOTATION: CanvasCardinalityNotation = "crows-foot";

const CANVAS_CARDINALITY_NOTATION_SET: ReadonlySet<string> = new Set(CANVAS_CARDINALITY_NOTATIONS);

export function isCanvasCardinalityNotation(value: unknown): value is CanvasCardinalityNotation {
  return typeof value === "string" && CANVAS_CARDINALITY_NOTATION_SET.has(value);
}

/** The notation `document` draws its cardinality marks in. */
export function cardinalityNotationOf(
  document: Pick<InteractiveCanvasDocument, "cardinalityNotation">,
): CanvasCardinalityNotation {
  return document.cardinalityNotation ?? DEFAULT_CARDINALITY_NOTATION;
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
  /**
   * How the board draws cardinality marks: as text ends (`1`, `0..*`) or as
   * crow's-foot marks. Absent means "text". The validator drops an unknown
   * value with a warning.
   */
  cardinalityNotation?: CanvasCardinalityNotation | undefined;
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
