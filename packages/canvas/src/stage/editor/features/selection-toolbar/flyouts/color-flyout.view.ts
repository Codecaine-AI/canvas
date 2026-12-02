// generated from src/stage/editor/features/selection-toolbar/flyouts/color-flyout.tsx@854957f678fe579f2588c5dde02164db53ba94d72a63553f4d6d7bfbf6bf741b
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { colorKindForType, FIRST_USE_COLORS } from "../../../../../state/actions"
import type { CanvasColor } from "../../../../../state/schema"
import type { ToolbarFlyoutProps } from "./types"
import { ColorPicker } from "../../../components/ColorPicker.view.ts"

export const ColorPickerFlyout = <M>(h: Html.H<M>, {
  primaryObject,
  selectedConnection,
  dispatch,
  applyColorToSelection,
  close,
}: ToolbarFlyoutProps) => {
  let current: CanvasColor;
  let onPick: (color: CanvasColor) => M;
  if (selectedConnection) {
    current = selectedConnection.color ?? FIRST_USE_COLORS.connector;
    onPick = (color) => {
      dispatch({
        type: "canvas.updateConnection",
        connectionId: selectedConnection.id,
        patch: { color },
      });
      close();
    };
  } else if (primaryObject) {
    current = primaryObject.color ?? FIRST_USE_COLORS[colorKindForType(primaryObject.type)];
    onPick = (color) => {
      applyColorToSelection(color);
      close();
    };
  } else {
    return null;
  }
  return ColorPicker(h, { current: current, onPick: onPick });
}
