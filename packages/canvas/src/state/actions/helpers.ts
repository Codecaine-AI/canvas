"use client";

/**
 * Tiny cross-domain helpers shared by the action handler modules (objects,
 * geometry-ops, connections, annotations) and the reducer. Intra-actions
 * only — not part of the public "./actions" barrel surface.
 */
import type { InteractiveCanvasDocument } from "../schema";
import type { CanvasSelection } from "./types";

export function selectedObjectIds(selection: CanvasSelection): string[] {
  return selection.kind === "objects" ? selection.objectIds : [];
}

/** The ids of the notes `before` holds and `after` does not: the ones a delete took with it. */
export function removedAnnotationIds(
  before: InteractiveCanvasDocument,
  after: InteractiveCanvasDocument,
): string[] {
  const kept = new Set(after.annotations?.map((annotation) => annotation.id));
  return (before.annotations ?? []).map((annotation) => annotation.id).filter((id) => !kept.has(id));
}

export function nextId(prefix: string, ids: Iterable<string>): string {
  const used = new Set(ids);
  let index = 1;
  while (used.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}
