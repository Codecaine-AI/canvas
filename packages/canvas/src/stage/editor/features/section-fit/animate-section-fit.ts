"use client";

import { sectionFitGeometry } from "../../../../state/geometry";
import type { CanvasGeometry, InteractiveCanvasDocument } from "../../../../state/schema";

function geometryEquals(a: CanvasGeometry, b: CanvasGeometry): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function hasSectionFitChange(
  geometry: CanvasGeometry,
  targetGeometry: CanvasGeometry | null,
): targetGeometry is CanvasGeometry {
  return targetGeometry !== null && !geometryEquals(geometry, targetGeometry);
}

function resolveSectionFit(
  document: InteractiveCanvasDocument,
  sectionId: string,
) {
  const section = document.objects.find((object) => object.id === sectionId);
  if (!section || section.type !== "section") return null;
  return {
    section,
    targetGeometry: sectionFitGeometry(document, sectionId),
  };
}

export function isSectionFitted(document: InteractiveCanvasDocument, sectionId: string): boolean {
  const fit = resolveSectionFit(document, sectionId);
  return fit !== null && !hasSectionFitChange(fit.section.geometry, fit.targetGeometry);
}
