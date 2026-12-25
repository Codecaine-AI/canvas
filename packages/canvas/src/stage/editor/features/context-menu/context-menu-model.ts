import { buildPastePayload, copySelection, type CanvasClipboardPayload } from "../../../../interaction/clipboard";
import { hitTestObjects, type HitTestOptions } from "../../../../interaction/hit-testing";
import { outlineContainsPoint } from "../../../../objects/geometry";
import { defaultGeometryFor, type CanvasAction } from "../../../../state/actions";
import type { CanvasPoint } from "../../../../state/geometry";
import type {
  CanvasGeometry,
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
  InteractiveCanvasObjectType,
} from "../../../../state/schema";
import { isSectionFitted } from "../section-fit/animate-section-fit";
import { placementGeometry } from "../../../../objects/sticky/note-fit";
import type { CanvasStyle } from "../../../../theme/canvas-style";
import type { SectionExportFormat } from "./section-export";
import type { CanvasContextMenuEvents, CanvasContextMenuProps } from "./CanvasContextMenu";

/**
 * The right-click menu's pure logic, for the editor's `update` and `view`
 * (the port of the React `useCanvasContextMenu` hook). The editor keeps the
 * open menu (`CanvasContextMenuState | null`) in its Model.
 *
 * - Opening: on the stage input mount's context-menu result, call
 *   `openObjectContextMenu` (a hit on an object) or `openCanvasContextMenu`
 *   (empty canvas) with the client point and the world point. Each returns
 *   the menu to store and the selection action to dispatch. The React
 *   handlers' `preventDefault` / `stopPropagation` belong to the stage mount.
 * - Drawing: `canvasContextMenuView` gives the CanvasContextMenu key and
 *   props (the key remounts the menu, resetting its panel and note draft,
 *   when it reopens elsewhere). Pass `canPaste: getClipboardMemory() !== null`.
 * - Events: `canvasContextMenuOutcome` turns each CanvasContextMenu event
 *   into the actions to dispatch, whether the menu closes, and an optional
 *   effect the editor runs as a Command: write the clipboard
 *   (`setClipboardMemory`), export the section
 *   (`exportCanvasSectionEffect(document, sectionId, format, canvasStyle)`)
 *   or the board (`exportDocumentAsSvgEffect` / `exportDocumentAsPngEffect`
 *   with `{ canvasStyle }`; log a failure with `console.error("Canvas section
 *   export failed" | "Canvas export failed", error)` as the React hook did),
 *   or fit a section (`animateSectionFitToChildren`).
 * - Escape (hotkeys) and a stage press close the menu: set it to null.
 */

export type CanvasContextMenuState =
  | {
      kind: "canvas";
      x: number;
      y: number;
      canvasPoint: CanvasPoint;
    }
  | {
      kind: "object";
      x: number;
      y: number;
      objectId: string;
      canvasPoint: CanvasPoint;
    };

/** Where the right-click happened: the client point (menu position) and the world point. */
export interface ContextMenuPoint {
  readonly clientX: number;
  readonly clientY: number;
  readonly canvasPoint: CanvasPoint;
}

/** An opened menu and the selection change that goes with it. */
export interface ContextMenuOpening {
  readonly menu: CanvasContextMenuState;
  readonly actions: readonly CanvasAction[];
}

/**
 * D16 (P3) context-menu retargeting: the right-clicked BUTTON covers the full
 * bbox, but the menu must respect the def-declared outline. Returns the
 * object whose menu should open — the clicked one when the point is inside
 * its outline, else the topmost outline-containing object behind it, else
 * null (open the canvas menu instead).
 */
export function resolveContextMenuTarget(
  document: InteractiveCanvasDocument,
  clicked: InteractiveCanvasObject,
  world: CanvasPoint,
  options: HitTestOptions = {},
): InteractiveCanvasObject | null {
  if (outlineContainsPoint(clicked, world, undefined, options.canvasStyle)) return clicked;
  return hitTestObjects(document, world, options);
}

/** The empty-canvas menu: clears the selection. */
export function openCanvasContextMenu(point: ContextMenuPoint): ContextMenuOpening {
  return {
    menu: { kind: "canvas", x: point.clientX, y: point.clientY, canvasPoint: point.canvasPoint },
    actions: [{ type: "canvas.select", selection: { kind: "none" } }],
  };
}

/**
 * The object menu: selects the target. A right-click in a true-outline
 * shape's empty bbox corner retargets to the object behind it, or to the
 * canvas menu (D16).
 */
export function openObjectContextMenu(
  document: InteractiveCanvasDocument,
  object: InteractiveCanvasObject,
  point: ContextMenuPoint,
  options: HitTestOptions = {},
): ContextMenuOpening {
  const target = resolveContextMenuTarget(document, object, point.canvasPoint, options);
  if (!target) return openCanvasContextMenu(point);
  return {
    menu: { kind: "object", x: point.clientX, y: point.clientY, objectId: target.id, canvasPoint: point.canvasPoint },
    actions: [{ type: "canvas.select", selection: { kind: "objects", objectIds: [target.id] } }],
  };
}

/** The right-clicked object of an object menu (null otherwise, undefined when it is gone). */
function contextMenuObject(
  document: InteractiveCanvasDocument,
  menu: CanvasContextMenuState | null,
): InteractiveCanvasObject | null | undefined {
  return menu?.kind === "object" ? document.objects.find((object) => object.id === menu.objectId) : null;
}

/** The CanvasContextMenu key and props for an open menu. */
export function canvasContextMenuView(
  document: InteractiveCanvasDocument,
  menu: CanvasContextMenuState,
  canPaste: boolean,
): { readonly key: string; readonly props: CanvasContextMenuProps } {
  const contextObject = contextMenuObject(document, menu);
  return {
    key: menu.kind === "object" ? `object:${menu.objectId}:${menu.x}:${menu.y}` : `canvas:${menu.x}:${menu.y}`,
    props: {
      kind: menu.kind,
      x: menu.x,
      y: menu.y,
      ...(contextObject ? { contextObject } : {}),
      canPaste,
      fitDisabled: contextObject?.type === "section" ? isSectionFitted(document, contextObject.id) : false,
    },
  };
}

/** A side effect a menu entry asks for; the editor runs it as a Command. */
export type ContextMenuEffect =
  | { readonly _tag: "WriteClipboard"; readonly payload: CanvasClipboardPayload }
  | { readonly _tag: "ExportSection"; readonly sectionId: string; readonly format: SectionExportFormat }
  | { readonly _tag: "ExportBoard"; readonly format: SectionExportFormat }
  | { readonly _tag: "FitSection"; readonly sectionId: string };

/** What the editor does for one menu event. */
export interface ContextMenuOutcome {
  /** Canvas actions to dispatch, in order. */
  readonly actions: readonly CanvasAction[];
  /** Whether the menu closes. */
  readonly close: boolean;
  readonly effect?: ContextMenuEffect;
}

const IGNORED: ContextMenuOutcome = { actions: [], close: false };

function geometryForContextObject(objectType: InteractiveCanvasObjectType, point: CanvasPoint): CanvasGeometry {
  const size = defaultGeometryFor(objectType);
  return {
    x: point.x - size.width / 2,
    y: point.y - size.height / 2,
    width: size.width,
    height: size.height,
  };
}

/**
 * Each menu entry's handler from the React hook, as data. `clipboard` is the
 * in-memory clipboard (`getClipboardMemory()`), which Paste reads;
 * `canvasStyle` is the editor's live style (sticky placement uses it).
 */
export function canvasContextMenuOutcome(
  document: InteractiveCanvasDocument,
  menu: CanvasContextMenuState | null,
  event: CanvasContextMenuEvents,
  options: { readonly clipboard: CanvasClipboardPayload | null; readonly canvasStyle?: CanvasStyle | undefined },
): ContextMenuOutcome {
  if (!menu) return IGNORED;
  const contextObject = contextMenuObject(document, menu);
  const objectMenu = menu.kind === "object" ? menu : null;
  switch (event._tag) {
    case "RequestedAddObject": {
      const { objectType } = event;
      return {
        actions: [
          {
            type: "canvas.addObject",
            objectType,
            ...placementGeometry(
              objectType,
              geometryForContextObject(objectType, menu.canvasPoint),
              undefined,
              options.canvasStyle,
            ),
            parentId: contextObject?.type === "section" ? contextObject.id : (contextObject?.parentId ?? null),
          },
        ],
        close: true,
      };
    }
    case "RequestedPaste": {
      // The clipboard mechanism behind Cmd/Ctrl-V, targeted at the
      // right-clicked canvas point instead of the last pointer position.
      if (!options.clipboard) return IGNORED;
      const payload = buildPastePayload(options.clipboard, menu.canvasPoint);
      return {
        actions: [{ type: "canvas.addObjects", objects: payload.objects, connections: payload.connections, select: true }],
        close: true,
      };
    }
    case "RequestedCopy": {
      // A one-off selection over just the right-clicked object: right-clicking
      // does not have to change the selection.
      if (!objectMenu) return IGNORED;
      const payload = copySelection(document, { kind: "objects", objectIds: [objectMenu.objectId] });
      if (!payload) return IGNORED;
      return { actions: [], close: true, effect: { _tag: "WriteClipboard", payload } };
    }
    case "RequestedLock": {
      // Lock is section-only (schema/objects.ts declares `locked` that way,
      // and the selection toolbar only offers it on sections). This is the
      // defensive gate so no caller writes `locked` onto a non-section; it
      // leaves the menu open.
      if (!objectMenu || !contextObject || contextObject.type !== "section") return IGNORED;
      return {
        actions: [{ type: "canvas.updateObject", objectId: contextObject.id, patch: { locked: event.mode } }],
        close: true,
      };
    }
    case "RequestedAnnotation": {
      if (!objectMenu) return IGNORED;
      const note = event.body.trim();
      if (!note) return IGNORED;
      return {
        actions: [
          {
            type: "canvas.addAnnotation",
            target: { kind: "object", objectId: objectMenu.objectId },
            body: note,
            intent: "agent-request",
          },
        ],
        close: true,
      };
    }
    case "RequestedSectionExport":
      if (contextObject?.type !== "section") return IGNORED;
      return { actions: [], close: true, effect: { _tag: "ExportSection", sectionId: contextObject.id, format: event.format } };
    case "RequestedBoardExport":
      if (menu.kind !== "canvas") return IGNORED;
      return { actions: [], close: true, effect: { _tag: "ExportBoard", format: event.format } };
    case "RequestedFit":
      if (contextObject?.type !== "section" || isSectionFitted(document, contextObject.id)) return IGNORED;
      return { actions: [], close: true, effect: { _tag: "FitSection", sectionId: contextObject.id } };
    case "RequestedTidySectionMembership":
      if (contextObject?.type !== "section") return IGNORED;
      return { actions: [{ type: "canvas.reconcileSectionMembership" }], close: true };
    case "RequestedDelete":
      // The right-clicked object, not the selection: a hotkey or a pin click
      // can select something else while the menu is open.
      if (!contextObject) return { actions: [], close: true };
      return {
        actions: [
          { type: "canvas.select", selection: { kind: "objects", objectIds: [contextObject.id] } },
          { type: "canvas.deleteSelection" },
        ],
        close: true,
      };
  }
}
