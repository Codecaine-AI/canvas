import { Effect } from "effect";
import {
  downloadSvgAsPngEffect,
  sanitizeExportFilename,
  type CanvasExportError,
} from "../../../../render/download";
import { runPromiseFacade } from "../../../../lib/facade";
import { renderDocumentToSvg } from "../../../../render/static-svg";
import type { InteractiveCanvasDocument } from "../../../../state/schema";
import type { CanvasStyle } from "../../../../theme/canvas-style";

export type SectionExportFormat = "svg" | "png";

export function renderSectionForExport(
  document: InteractiveCanvasDocument,
  sectionId: string,
  canvasStyle?: Partial<CanvasStyle>,
) {
  return renderDocumentToSvg(document, {
    background: "board",
    sectionId,
    canvasStyle,
  });
}

export function sectionExportFilename(
  document: InteractiveCanvasDocument,
  sectionId: string,
  extension: SectionExportFormat,
): string {
  const section = document.objects.find(
    (object) => object.id === sectionId && object.type === "section",
  );
  const boardName = sanitizeExportFilename(document.title || document.id);
  const sectionName = sanitizeExportFilename(section?.text || "section");
  return `${boardName}-${sectionName}.${extension}`;
}

/** Download `blob` through a temporary object URL and <a download>. */
function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    window.document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Download one section as a standalone .svg file. A render error is a defect. */
function exportSectionAsSvg(
  document: InteractiveCanvasDocument,
  sectionId: string,
  canvasStyle?: Partial<CanvasStyle>,
): Effect.Effect<void> {
  return Effect.sync(() => {
    const { svg } = renderSectionForExport(document, sectionId, canvasStyle);
    const blob = new Blob([svg], { type: "image/svg+xml" });
    downloadBlob(blob, sectionExportFilename(document, sectionId, "svg"));
  });
}

/** Download one section as a .png at `scale`× its natural size. */
function exportSectionAsPng(
  document: InteractiveCanvasDocument,
  sectionId: string,
  canvasStyle?: Partial<CanvasStyle>,
  scale = 2,
): Effect.Effect<void, CanvasExportError> {
  return Effect.suspend(() => {
    const { svg, width, height } = renderSectionForExport(document, sectionId, canvasStyle);
    return downloadSvgAsPngEffect({
      svg,
      width,
      height,
      scale,
      canvasStyle,
      filename: sectionExportFilename(document, sectionId, "png"),
      label: "Canvas section export",
    });
  });
}

export function exportCanvasSectionEffect(
  document: InteractiveCanvasDocument,
  sectionId: string,
  format: SectionExportFormat,
  canvasStyle?: Partial<CanvasStyle>,
): Effect.Effect<void, CanvasExportError> {
  return format === "svg"
    ? exportSectionAsSvg(document, sectionId, canvasStyle)
    : exportSectionAsPng(document, sectionId, canvasStyle);
}

/** Promise facade of `exportCanvasSectionEffect` for the context menu. */
export function exportCanvasSection(
  document: InteractiveCanvasDocument,
  sectionId: string,
  format: SectionExportFormat,
  canvasStyle?: Partial<CanvasStyle>,
): Promise<void> {
  return runPromiseFacade(exportCanvasSectionEffect(document, sectionId, format, canvasStyle));
}
