/**
 * Light, bundle-safe exports for the 5 Canvas diagram family guides.
 *
 * Uses static JSON imports and depends only on `@codecaine-ai/prompt-kit`
 * (no `node:fs`, no `contact-sheet`, no `rasterize`), so single-file bundles
 * such as managed `docs-mcp` can import them cleanly.
 */
import { renderXmlMarkdown, type PromptDocument } from "@codecaine-ai/prompt-kit";

import type { CanvasDiagramFamily } from "../state/schema";

import dataModelGuide from "./guides/data-model.prompt.json";
import flowGuide from "./guides/flow.prompt.json";
import hierarchyGuide from "./guides/hierarchy.prompt.json";
import stateMachineGuide from "./guides/state-machine.prompt.json";
import systemMapGuide from "./guides/system-map.prompt.json";

export const FAMILY_GUIDE_IDS = [
  "system-map",
  "flow",
  "hierarchy",
  "state-machine",
  "data-model",
] as const satisfies readonly CanvasDiagramFamily[];

export type CanvasFamilyGuideId = (typeof FAMILY_GUIDE_IDS)[number];

export interface CanvasFamilyGuide {
  readonly id: CanvasFamilyGuideId;
  readonly title: string;
  readonly text: string;
  readonly path: string;
}

const RAW_FAMILY_GUIDES: Readonly<Record<CanvasFamilyGuideId, PromptDocument>> = {
  "system-map": systemMapGuide as unknown as PromptDocument,
  flow: flowGuide as unknown as PromptDocument,
  hierarchy: hierarchyGuide as unknown as PromptDocument,
  "state-machine": stateMachineGuide as unknown as PromptDocument,
  "data-model": dataModelGuide as unknown as PromptDocument,
};

export function getCanvasFamilyGuide(id: CanvasFamilyGuideId): CanvasFamilyGuide {
  const doc = RAW_FAMILY_GUIDES[id];
  return {
    id,
    title: doc.title ?? id,
    text: renderXmlMarkdown(doc),
    path: `packages/canvas/src/authoring/guides/${id}.prompt.json`,
  };
}

export function getCanvasFamilyGuides(): readonly CanvasFamilyGuide[] {
  return FAMILY_GUIDE_IDS.map((id) => getCanvasFamilyGuide(id));
}
