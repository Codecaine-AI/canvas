import { toolbarFlyoutsForKind } from "./flyouts";
import { resolveConnectorControlState } from "./connector-control-state";
import type { ToolbarControlState } from "./SelectionToolbar";
import type { SelectionToolbarLayerEvents, SelectionToolbarLayerProps } from "./SelectionToolbarLayer";
import { colorKindForType, FIRST_USE_COLORS, type CanvasAction, type CanvasSelection, type CanvasTool } from "../../../../state/actions";
import { selectedObjectIds } from "../../../../state/actions/helpers";
import { boundsForGeometries, type CanvasBounds } from "../../../../state/geometry";
import {
  connectorDef,
  intersectToolbarControls,
  objectDefForType,
  type ObjectDef,
  type ToolbarControlSpec,
} from "../../../../objects/object-def";
import { worldToScreen, type ViewportState } from "../../../viewport";
import { resolveSwatchPreview } from "../../../../theme/palette";
import type { CanvasStyle } from "../../../../theme/canvas-style";
import { isSectionFitted } from "../section-fit/animate-section-fit";
import type {
  CanvasColor,
  CanvasSectionStrokeStyle,
  InteractiveCanvasConnection,
  InteractiveCanvasDocument,
  InteractiveCanvasObject,
  InteractiveCanvasObjectType,
} from "../../../../state/schema";

/**
 * The selection toolbar's pure logic, for the editor's `update` and `view`
 * (the port of the React `useSelectionToolbar` hook).
 *
 * - `resolveSelectionToolbar` derives the toolbar for a selection from the
 *   object registry (connection -> connectorDef; one object -> its def; many
 *   -> the capability intersection, first selected donating order and
 *   flyouts).
 * - `selectionToolbarLayerProps` builds the props of SelectionToolbarLayer
 *   (or null when no toolbar shows). The editor renders the layer only while
 *   the toolbar is not hidden: hidden = cameraOnly, annotate mode, a
 *   selection drag, or the connector tool (the React layer's `hidden` and
 *   `activeTool === "connector"`; `selectionToolbarHidden`). Unmounting
 *   closes any open flyout, as the React layer did on hide.
 * - `selectionToolbarOutcome` turns a layer event into what the editor does:
 *   dispatch canvas actions, open a text editor, or fit a section (the
 *   editor runs `animateSectionFitToChildren`).
 * - The apply helpers (`colorSelectionActions`, `lockSelectionActions`,
 *   `sectionBorderStyleActions`, `swapShapeActions`) are the React hook's
 *   `applyColorToSelection` etc. as action lists; the Inspector's color
 *   swatches use `colorSelectionActions` too.
 */

/** The registry-resolved selection toolbar for the current selection. */
interface ResolvedSelectionToolbar {
  /** "connector" | "multi" | the primary def's kind. */
  readonly kind: string;
  /**
   * DOM back-compat string for `data-variant` / the toolbar aria label:
   * single-object non-special kinds keep reading "shape" like the
   * pre-registry variant derivation did.
   */
  readonly variantLabel: string;
  readonly controls: readonly ToolbarControlSpec[];
  /**
   * The def kind whose flyout table applies: the PRIMARY selection's kind
   * (order donor for multi), "connector" for a connection.
   */
  readonly flyoutKind: string;
}

const SPECIAL_SINGLE_VARIANT_LABELS = new Set(["section", "sticky"]);

/**
 * The selected objects IN SELECTION ORDER (click order), not document order:
 * the multi-select intersection makes the FIRST SELECTED object the order
 * donor, and its def donates the flyout table.
 */
function selectedObjectsInOrder(
  document: InteractiveCanvasDocument,
  selection: CanvasSelection,
): InteractiveCanvasObject[] {
  return selectedObjectIds(selection)
    .map((id) => document.objects.find((object) => object.id === id))
    .filter((object): object is InteractiveCanvasObject => object !== undefined);
}

/** The selected connection, when the selection is one. */
function selectedConnectionOf(
  document: InteractiveCanvasDocument,
  selection: CanvasSelection,
): InteractiveCanvasConnection | undefined {
  return selection.kind === "connection"
    ? document.connections.find((connection) => connection.id === selection.connectionId)
    : undefined;
}

/**
 * Derives the toolbar for the current selection by def resolution:
 * connection → connectorDef; single object → its type's def; multi → the
 * capability intersection over the selected defs in selection order.
 */
function resolveSelectionToolbar(args: {
  selection: CanvasSelection;
  selectedObjects: readonly InteractiveCanvasObject[];
  selectedConnection: InteractiveCanvasConnection | undefined;
}): ResolvedSelectionToolbar | null {
  const { selection, selectedObjects, selectedConnection } = args;
  if (selection.kind === "connection" && selectedConnection) {
    return {
      kind: connectorDef.kind,
      variantLabel: "connector",
      controls: connectorDef.toolbar.controls,
      flyoutKind: connectorDef.kind,
    };
  }
  if (selection.kind === "objects" && selectedObjects.length > 0) {
    const defs = selectedObjects.map((object) => objectDefForType(object.type));
    const primaryDef = defs[0];
    if (selectedObjects.length > 1) {
      // Defs without a toolbar (or unknown types) contribute nothing, which
      // collapses the intersection to empty — hide the toolbar entirely then
      // rather than float an empty pill.
      const controls = defs.some((def) => !def) ? [] : intersectToolbarControls(defs as ObjectDef[]);
      if (controls.length === 0) return null;
      return { kind: "multi", variantLabel: "multi", controls, flyoutKind: primaryDef?.kind ?? "multi" };
    }
    if (!primaryDef?.toolbar) return null;
    return {
      kind: primaryDef.kind,
      variantLabel: SPECIAL_SINGLE_VARIANT_LABELS.has(primaryDef.kind) ? primaryDef.kind : "shape",
      controls: primaryDef.toolbar.controls,
      flyoutKind: primaryDef.kind,
    };
  }
  return null;
}

/** Whether `action` opens a flyout for this flyout kind (else it goes to the editor). */
export function toolbarActionOpensFlyout(flyoutKind: string, action: string): boolean {
  return action in toolbarFlyoutsForKind(flyoutKind);
}

/**
 * The toolbar's identity: it changes exactly when the selection identity
 * changes (never on pan/zoom). The pill remounts on a change, which replays
 * the FigJam entrance animation, and an open flyout closes.
 */
function selectionToolbarSignature(kind: string | null, selection: CanvasSelection): string {
  const connectionId = selection.kind === "connection" ? selection.connectionId : "";
  return `${kind}:${connectionId}:${selectedObjectIds(selection).join(",")}`;
}

/**
 * Screen-space rect the toolbar anchors above: worldToScreen of the selected
 * objects' bounds (a connection: its two endpoint objects' bounds).
 */
function selectionScreenRect(args: {
  document: InteractiveCanvasDocument;
  toolbarKind: string;
  selectedObjects: readonly InteractiveCanvasObject[];
  selectedConnection: InteractiveCanvasConnection | undefined;
  viewport: ViewportState;
}): CanvasBounds | null {
  const { document, toolbarKind, selectedObjects, selectedConnection, viewport } = args;
  let worldBounds: CanvasBounds | null = null;
  if (toolbarKind === "connector" && selectedConnection) {
    const from = document.objects.find((o) => o.id === selectedConnection.from.objectId);
    const to = document.objects.find((o) => o.id === selectedConnection.to.objectId);
    if (from && to) worldBounds = boundsForGeometries([from.geometry, to.geometry]);
  } else if (selectedObjects.length > 0) {
    worldBounds = boundsForGeometries(selectedObjects.map((object) => object.geometry));
  }
  if (!worldBounds) return null;
  const topLeft = worldToScreen(viewport, { x: worldBounds.x, y: worldBounds.y });
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: worldBounds.width * viewport.zoom,
    height: worldBounds.height * viewport.zoom,
  };
}

/**
 * The per-control presentation the layer feeds the pill: the current-color
 * swatch (the PICK's preview hex, identical for every kind), the section
 * border variant, the disabled fit control of a fitted section, the
 * connector dash/arrowhead variants and the lock label.
 */
export function selectionToolbarControlState(args: {
  primaryObject: InteractiveCanvasObject | undefined;
  selectedConnection: InteractiveCanvasConnection | undefined;
  primarySectionFitted: boolean;
}): Record<string, ToolbarControlState> {
  const { primaryObject, selectedConnection, primarySectionFitted } = args;
  const controlState: Record<string, ToolbarControlState> = {};
  if (primaryObject?.type === "section") {
    const currentPick = primaryObject.color ?? FIRST_USE_COLORS.section;
    controlState.color = { color: resolveSwatchPreview(currentPick) };
    controlState["section-border-style"] = { variant: primaryObject.style?.strokeStyle ?? "solid" };
    if (primarySectionFitted) controlState["fit-children"] = { disabled: true };
  } else if (primaryObject) {
    controlState.color = {
      color: resolveSwatchPreview(primaryObject.color ?? FIRST_USE_COLORS[colorKindForType(primaryObject.type)]),
    };
  } else if (selectedConnection) {
    controlState.color = { color: resolveSwatchPreview(selectedConnection.color ?? FIRST_USE_COLORS.connector) };
    Object.assign(controlState, resolveConnectorControlState([selectedConnection]));
  }
  if (primaryObject) {
    controlState.lock = primaryObject.locked ? { active: true, label: "Unlock" } : { label: "Lock" };
  }
  return controlState;
}

/**
 * Whether the editor hides the toolbar (and does not render the layer):
 * camera-only, annotate mode, a selection drag (the toolbar unmounts during
 * the drag and remounts on drop, replaying the entrance animation), or the
 * connector tool (which suppresses select-mode trim without clearing the
 * selection).
 */
export function selectionToolbarHidden(args: {
  cameraOnly: boolean;
  annotateModeActive: boolean;
  selectionDragActive: boolean;
  activeTool: CanvasTool;
}): boolean {
  return args.cameraOnly || args.annotateModeActive || args.selectionDragActive || args.activeTool === "connector";
}

/**
 * The SelectionToolbarLayer props for the current selection, or null when
 * the selection resolves no toolbar or no anchor. `stageWidth` /
 * `stageHeight` are the stage element's size (the toolbar clamps inside it).
 */
export function selectionToolbarLayerProps(args: {
  document: InteractiveCanvasDocument;
  selection: CanvasSelection;
  viewport: ViewportState;
  stageWidth: number;
  stageHeight: number;
  canvasStyle: CanvasStyle;
}): SelectionToolbarLayerProps | null {
  const { document, selection, viewport, stageWidth, stageHeight, canvasStyle } = args;
  const selectedObjects = selectedObjectsInOrder(document, selection);
  const selectedConnection = selectedConnectionOf(document, selection);
  const toolbar = resolveSelectionToolbar({ selection, selectedObjects, selectedConnection });
  if (!toolbar) return null;
  const anchor = selectionScreenRect({
    document,
    toolbarKind: toolbar.kind,
    selectedObjects,
    selectedConnection,
    viewport,
  });
  if (!anchor) return null;
  const primaryObject = selectedObjects[0];
  return {
    signature: selectionToolbarSignature(toolbar.kind, selection),
    controls: toolbar.controls,
    variantLabel: toolbar.variantLabel,
    flyoutKind: toolbar.flyoutKind,
    anchor,
    stageWidth,
    stageHeight,
    ...(primaryObject ? { primaryObject } : {}),
    ...(selectedConnection ? { selectedConnection } : {}),
    primarySectionFitted: primaryObject?.type === "section" ? isSectionFitted(document, primaryObject.id) : false,
    canvasStyle,
  };
}

/**
 * One color pick applied to every selected object (P1, D12/D17) — a plain
 * `color` patch per id; the reducer records the pick in the per-kind
 * last-picked memory.
 */
export function colorSelectionActions(selectedIds: readonly string[], color: CanvasColor): CanvasAction[] {
  return selectedIds.map((objectId) => ({ type: "canvas.updateObject", objectId, patch: { color } }));
}

function lockSelectionActions(
  selectedObjects: readonly InteractiveCanvasObject[],
  mode: "all" | "background" | undefined,
): CanvasAction[] {
  return selectedObjects.map((object) => ({ type: "canvas.updateObject", objectId: object.id, patch: { locked: mode } }));
}

function sectionBorderStyleActions(
  selectedObjects: readonly InteractiveCanvasObject[],
  strokeStyle: CanvasSectionStrokeStyle,
): CanvasAction[] {
  return selectedObjects
    .filter((object) => object.type === "section")
    .map((object) => ({ type: "canvas.updateObject", objectId: object.id, patch: { style: { strokeStyle } } }));
}

function swapShapeActions(
  primaryObject: InteractiveCanvasObject | undefined,
  objectType: InteractiveCanvasObjectType,
): CanvasAction[] {
  return primaryObject ? [{ type: "canvas.setObjectType", objectId: primaryObject.id, objectType }] : [];
}

/** What the editor does for one SelectionToolbarLayer event. */
export type SelectionToolbarOutcome =
  | { readonly _tag: "Dispatch"; readonly actions: readonly CanvasAction[] }
  | { readonly _tag: "OpenObjectTextEditor"; readonly objectId: string }
  | { readonly _tag: "OpenConnectionLabelEditor"; readonly connectionId: string }
  | { readonly _tag: "FitSection"; readonly sectionId: string }
  | { readonly _tag: "None" };

const NONE: SelectionToolbarOutcome = { _tag: "None" };
const dispatch = (actions: readonly CanvasAction[]): SelectionToolbarOutcome =>
  actions.length === 0 ? NONE : { _tag: "Dispatch", actions };

/**
 * The React hook's onAction dispatch table and apply helpers, as data: what
 * one layer event asks of the editor for the current document and selection.
 */
export function selectionToolbarOutcome(
  document: InteractiveCanvasDocument,
  selection: CanvasSelection,
  event: SelectionToolbarLayerEvents,
): SelectionToolbarOutcome {
  const selectedObjects = selectedObjectsInOrder(document, selection);
  const selectedConnection = selectedConnectionOf(document, selection);
  const primaryObject = selectedObjects[0];
  switch (event._tag) {
    case "RequestedAction": {
      const { action } = event;
      if (action === "text" && selectedConnection) {
        return { _tag: "OpenConnectionLabelEditor", connectionId: selectedConnection.id };
      }
      if (action === "fit-children" && primaryObject?.type === "section") {
        return { _tag: "FitSection", sectionId: primaryObject.id };
      }
      if ((action === "rename" || action === "text") && primaryObject) {
        return { _tag: "OpenObjectTextEditor", objectId: primaryObject.id };
      }
      return NONE;
    }
    case "RequestedColor":
      return selectedConnection
        ? dispatch([{ type: "canvas.updateConnection", connectionId: selectedConnection.id, patch: { color: event.color } }])
        : dispatch(colorSelectionActions(selectedObjectIds(selection), event.color));
    case "RequestedConnectionStyle":
      return selectedConnection
        ? dispatch([{ type: "canvas.updateConnection", connectionId: selectedConnection.id, patch: { style: event.style } }])
        : NONE;
    case "RequestedConnectionArrow":
      return selectedConnection
        ? dispatch([{ type: "canvas.updateConnection", connectionId: selectedConnection.id, patch: { arrow: event.arrow } }])
        : NONE;
    case "RequestedSectionBorderStyle":
      return dispatch(sectionBorderStyleActions(selectedObjects, event.strokeStyle));
    case "RequestedLock":
      return dispatch(lockSelectionActions(selectedObjects, event.mode));
    case "RequestedShapeSwap":
      return dispatch(swapShapeActions(primaryObject, event.objectType));
    case "Resized":
      // No canvas action: the editor keeps the size for the layer's next mount.
      return NONE;
  }
}
