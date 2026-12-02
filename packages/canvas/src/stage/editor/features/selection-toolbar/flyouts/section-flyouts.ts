import { cssVar } from "@codecaine-ai/design-system";
import { ConnectorDashedLineIcon, ConnectorSolidLineIcon, LockIcon, UnlockIcon } from "../../../../../ui/icons";
import { ColorPickerFlyout } from "./color-flyout";
import { FlyoutMenuButton, FlyoutPanel } from "./FlyoutPanel";
import type { ToolbarFlyout, ToolbarFlyoutTable } from "./types";

/**
 * Section toolbar flyouts: editor interface views resolved by def kind +
 * action id (see ./index.ts). Section color opens the shared 10-pick
 * ColorPickerFlyout (P1, D12) — one pick drives the tint fill AND the
 * chip/border family through the palette's section role cells.
 */

const BORDER_OPTIONS = [
  ["solid", "Solid", ConnectorSolidLineIcon],
  ["dashed", "Dashed", ConnectorDashedLineIcon],
] as const;

const SectionBorderStyleFlyout: ToolbarFlyout = (h, args) => {
  const { primaryObject } = args;
  if (primaryObject?.type !== "section") return null;
  const currentStyle = primaryObject.style?.strokeStyle ?? "solid";
  return FlyoutPanel(h, { flyout: "section-border", style: { display: "flex", gap: cssVar("space.1") } }).children(
    BORDER_OPTIONS.map(([value, label, Icon]) => {
      const item = `section-border:${value}`;
      return FlyoutMenuButton(h, {
        active: currentStyle === value,
        hovered: args.hoveredItem === item,
        onEnter: args.onEnterItem(item),
        onLeave: args.onLeaveItem(item),
        label,
        pressed: currentStyle === value,
        title: label,
        data: { "data-section-border-style": value },
        leadingIcon: Icon(h, { class: "h-5 w-5" }),
        style: { width: "36px", justifyContent: "center", padding: "0" },
      })
        .key(value)
        .on("click", args.onPickSectionBorderStyle(value));
    }),
  );
};

const LOCK_ITEM_STYLE = { width: "100%" } as const;

const SectionLockFlyout: ToolbarFlyout = (h, args) => {
  const locked = args.primaryObject?.locked;
  const item = (key: string, label: string, Icon: typeof LockIcon) =>
    FlyoutMenuButton(h, {
      hovered: args.hoveredItem === `section-lock:${key}`,
      onEnter: args.onEnterItem(`section-lock:${key}`),
      onLeave: args.onLeaveItem(`section-lock:${key}`),
      label,
      leadingIcon: Icon(h, { class: "h-5 w-5" }),
      style: LOCK_ITEM_STYLE,
    }).key(key);
  return FlyoutPanel(h, { style: { display: "grid", gap: cssVar("space.1") } }).children(
    locked
      ? item("unlock", "Unlock", UnlockIcon).on("click", args.onPickLock(undefined)).children("Unlock")
      : [
          item("all", "Lock all", LockIcon).on("click", args.onPickLock("all")).children("Lock all"),
          item("background", "Lock background only", LockIcon)
            .on("click", args.onPickLock("background"))
            .children("Lock background only"),
        ],
  );
};

export const SECTION_FLYOUTS: ToolbarFlyoutTable = {
  color: ColorPickerFlyout,
  "section-border-style": SectionBorderStyleFlyout,
  lock: SectionLockFlyout,
};
