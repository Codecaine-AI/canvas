import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type {
  CanvasArrowDirection,
  CanvasColor,
  CanvasConnectionStyle,
  CanvasSectionStrokeStyle,
  InteractiveCanvasConnection,
  InteractiveCanvasObject,
  InteractiveCanvasObjectType,
} from "../../../../../state/schema";
import type { CanvasStyle } from "../../../../../theme/canvas-style";

/**
 * Args every toolbar flyout view receives from the SelectionToolbarLayer
 * host: the primary selection, the hovered menu item, and one message per
 * request. Flyouts pick the subset they need. Each pick request also closes
 * the flyout (the host does that when it handles the message).
 *
 * Ported from the React `ToolbarFlyoutProps`: `dispatch` and the
 * selection-wide apply helpers became requests the host turns into its
 * events (`dispatch(updateConnection style)` -> `onPickConnectionStyle`,
 * `dispatch(updateConnection arrow)` -> `onPickConnectionArrow`,
 * `applyColorToSelection` and the connection color patch -> `onPickColor`,
 * `applySectionBorderStyleToSelection` -> `onPickSectionBorderStyle`,
 * `setLockForSelection` -> `onPickLock`, `swapSelectedShape` ->
 * `onPickShape`), and `close` happens with every pick. The menu items'
 * hover fill (React `useState` in FlyoutMenuButton) is the host's
 * `hoveredItem`, reported with `onEnterItem` / `onLeaveItem`.
 */
interface ToolbarFlyoutArgs<M> {
  readonly primaryObject: InteractiveCanvasObject | undefined;
  readonly selectedConnection: InteractiveCanvasConnection | undefined;
  /** The resolved canvas style (the shape search previews draw with it). */
  readonly canvasStyle: CanvasStyle;
  /** The menu item under the pointer (its item key), or null. */
  readonly hoveredItem: string | null;
  readonly onEnterItem: (item: string) => M;
  readonly onLeaveItem: (item: string) => M;
  readonly onPickColor: (color: CanvasColor) => M;
  readonly onPickConnectionStyle: (style: CanvasConnectionStyle) => M;
  readonly onPickConnectionArrow: (arrow: CanvasArrowDirection) => M;
  readonly onPickSectionBorderStyle: (strokeStyle: CanvasSectionStrokeStyle) => M;
  readonly onPickLock: (mode: "all" | "background" | undefined) => M;
  readonly onPickShape: (objectType: InteractiveCanvasObjectType) => M;
}

/** A flyout view: draws the flyout, or nothing when the selection does not fit it. */
export type ToolbarFlyout = <M>(h: Html.H<M>, args: ToolbarFlyoutArgs<M>) => View.Content<M> | null;

/** Flyout views keyed by the toolbar action id that opens them. */
export type ToolbarFlyoutTable = Readonly<Record<string, ToolbarFlyout>>;
