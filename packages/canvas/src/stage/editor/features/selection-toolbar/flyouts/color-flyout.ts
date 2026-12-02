import { ColorPicker } from "../../../components/ColorPicker";
import { colorKindForType, FIRST_USE_COLORS } from "../../../../../state/actions";
import type { ToolbarFlyout } from "./types";

/**
 * THE one shared color flyout (P1, OBJECT-DEF-OVERHAUL.md D12/D17): every
 * kind — shapes, stickies, sections, connectors — opens the same 10-pick
 * ColorPicker with identical swatch previews. A pick asks the host for the
 * color (`onPickColor`); the editor patches the selected connection's
 * `color`, or every selected object's (which also feeds the per-kind
 * last-picked memory in the reducer).
 *
 * Replaces the old PaletteColorFlyout (nearest-token bridging),
 * SectionColorFlyout (tint circles), and ConnectorColorFlyout (hex row).
 */
export const ColorPickerFlyout: ToolbarFlyout = (h, { primaryObject, selectedConnection, onPickColor }) => {
  if (selectedConnection) {
    return ColorPicker(h, { current: selectedConnection.color ?? FIRST_USE_COLORS.connector, onPick: onPickColor });
  }
  if (primaryObject) {
    return ColorPicker(h, {
      current: primaryObject.color ?? FIRST_USE_COLORS[colorKindForType(primaryObject.type)],
      onPick: onPickColor,
    });
  }
  return null;
};
