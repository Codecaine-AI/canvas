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

export type InteractiveCanvasDocument = {
  schemaVersion: 1;
  id: string;
  title?: string | undefined;
  /** Markdown describing what the board represents, its pieces, and how it reads. */
  description?: string | undefined;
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
