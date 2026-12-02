import { sanitizeExportFilename } from "../../../../render/download";
import { renderDocumentToSvg } from "../../../../render/static-svg";
import type { InteractiveCanvasDocument } from "../../../../state/schema";
import { normalizeCanvasStyle, type CanvasStyle } from "../../../../theme/canvas-style";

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

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Canvas section export: failed to load rendered SVG image"));
    image.src = url;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Canvas section export: PNG encoding failed"));
    }, "image/png");
  });
}

// TODO(port:A-FN): exportSectionAsSvg: convertible: no await or throw in try, no runner in reach, no returned Promise
async function exportSectionAsSvg(
  document: InteractiveCanvasDocument,
  sectionId: string,
  canvasStyle?: Partial<CanvasStyle>,
): Promise<void> {
  const { svg } = renderSectionForExport(document, sectionId, canvasStyle);
  const blob = new Blob([svg], { type: "image/svg+xml" });
  downloadBlob(blob, sectionExportFilename(document, sectionId, "svg"));
}

// TODO(port:A-FN): exportSectionAsPng: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function exportSectionAsPng(
  document: InteractiveCanvasDocument,
  sectionId: string,
  canvasStyle?: Partial<CanvasStyle>,
  scale = 2,
): Promise<void> {
  const { svg, width, height } = renderSectionForExport(document, sectionId, canvasStyle);
  const svgBlob = new Blob([svg], { type: "image/svg+xml" });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const image = await loadImage(svgUrl);
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas section export: 2d canvas context unavailable");
    // Pre-fill with the theme's board color so no transparent letterbox survives.
    context.fillStyle = normalizeCanvasStyle(canvasStyle).boardBackground;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pngBlob = await canvasToPngBlob(canvas);
    downloadBlob(pngBlob, sectionExportFilename(document, sectionId, "png"));
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

// TODO(port:A-FN): exportCanvasSection: convertible: no await or throw in try, no runner in reach, no returned Promise
export async function exportCanvasSection(
  document: InteractiveCanvasDocument,
  sectionId: string,
  format: SectionExportFormat,
  canvasStyle?: Partial<CanvasStyle>,
): Promise<void> {
  if (format === "svg") {
    await exportSectionAsSvg(document, sectionId, canvasStyle);
    return;
  }
  await exportSectionAsPng(document, sectionId, canvasStyle);
}
