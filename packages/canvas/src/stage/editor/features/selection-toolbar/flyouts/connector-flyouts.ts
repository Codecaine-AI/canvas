import { cssVar } from "@codecaine-ai/design-system";
import { ColorPickerFlyout } from "./color-flyout";
import { FlyoutMenuButton, FlyoutPanel } from "./FlyoutPanel";
import type { ToolbarFlyout, ToolbarFlyoutTable } from "./types";
import {
  ConnectorArrowLeftIcon,
  ConnectorArrowRightIcon,
  ConnectorArrowsBothIcon,
  ConnectorDashedLineIcon,
  ConnectorNoArrowheadsIcon,
  ConnectorSolidLineIcon,
} from "../../../../../ui/icons";
import { connectionArrow, type CanvasArrowDirection, type CanvasConnectionStyle } from "../../../../../state/schema";

/**
 * Connector toolbar flyouts: editor interface views, resolved by def kind +
 * action id (see ./index.ts). The connector def keeps only the data-only
 * control list. Color opens the shared 10-pick ColorPickerFlyout (P1, D12 —
 * identical swatch previews for every kind).
 */

type ConnectorIcon = typeof ConnectorSolidLineIcon;

const CONNECTOR_DASH_OPTIONS: ReadonlyArray<{
  value: CanvasConnectionStyle;
  label: string;
  Icon: ConnectorIcon;
}> = [
  { value: "solid", label: "Solid", Icon: ConnectorSolidLineIcon },
  { value: "dashed", label: "Dashed", Icon: ConnectorDashedLineIcon },
];

const CONNECTOR_ARROWHEAD_OPTIONS: ReadonlyArray<{
  value: CanvasArrowDirection;
  label: string;
  Icon: ConnectorIcon;
}> = [
  { value: "none", label: "No arrowheads", Icon: ConnectorNoArrowheadsIcon },
  { value: "forward", label: "Arrow right", Icon: ConnectorArrowRightIcon },
  { value: "back", label: "Arrow left", Icon: ConnectorArrowLeftIcon },
  { value: "both", label: "Arrows both ends", Icon: ConnectorArrowsBothIcon },
];

const ICON_ITEM_STYLE = { width: "36px", justifyContent: "center", padding: "0" } as const;

const ConnectorDashFlyout: ToolbarFlyout = (h, args) => {
  const { selectedConnection } = args;
  if (!selectedConnection) return null;
  const currentStyle = selectedConnection.style ?? "solid";
  return FlyoutPanel(h, { flyout: "connector-dash", style: { display: "flex", gap: cssVar("space.1") } }).children(
    CONNECTOR_DASH_OPTIONS.map(({ value, label, Icon }) => {
      const item = `connector-dash:${value}`;
      return FlyoutMenuButton(h, {
        active: currentStyle === value,
        hovered: args.hoveredItem === item,
        onEnter: args.onEnterItem(item),
        onLeave: args.onLeaveItem(item),
        label,
        pressed: currentStyle === value,
        title: label,
        data: { "data-connector-line-style": value },
        leadingIcon: Icon(h, { class: "h-5 w-5" }),
        style: ICON_ITEM_STYLE,
      })
        .key(value)
        .on("click", args.onPickConnectionStyle(value));
    }),
  );
};

const ConnectorArrowheadFlyout: ToolbarFlyout = (h, args) => {
  const { selectedConnection } = args;
  if (!selectedConnection) return null;
  const currentArrow = connectionArrow(selectedConnection);
  return FlyoutPanel(h, { flyout: "connector-arrowhead", style: { display: "flex", gap: cssVar("space.1") } }).children(
    CONNECTOR_ARROWHEAD_OPTIONS.map(({ value, label, Icon }) => {
      const item = `connector-arrowhead:${value}`;
      return FlyoutMenuButton(h, {
        active: currentArrow === value,
        hovered: args.hoveredItem === item,
        onEnter: args.onEnterItem(item),
        onLeave: args.onLeaveItem(item),
        label,
        pressed: currentArrow === value,
        title: label,
        data: { "data-connector-arrowhead": value },
        leadingIcon: Icon(h, { class: "h-5 w-5" }),
        style: ICON_ITEM_STYLE,
      })
        .key(value)
        .on("click", args.onPickConnectionArrow(value));
    }),
  );
};

export const CONNECTOR_FLYOUTS: ToolbarFlyoutTable = {
  color: ColorPickerFlyout,
  dash: ConnectorDashFlyout,
  arrowhead: ConnectorArrowheadFlyout,
};
