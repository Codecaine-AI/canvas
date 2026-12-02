import { normalizeColor } from "@codecaine-ai/canvas";
import { PanelRightIcon } from "@codecaine-ai/canvas/ui/icons";
import {
  CANVAS_THEME_IDS,
  CANVAS_THEME_LABELS,
  resolveCanvasStyle,
  snapToControlStep,
  type CanvasStyleControl,
} from "@codecaine-ai/canvas/style";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html, HtmlCommand } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import "./styles.css";
import { PaletteColor, ResolvedStyle, StyleKey, StyleOverrides, StyleSettings, ThemeId, TokenValue } from "@/shared/schemas";
import { StudioBrowser } from "@/shared/studio-browser";
import { GROUP_ORDER, OPEN_GROUPS_STORAGE_KEY, SHOW_COLOR_CONTROLS, TOKEN_CONTROLS } from "./constants";
import { controlId, controlValue, inactiveNote, isColorControl, isOverridden, isVisible, overrideCount } from "./utils";
import { ControlRow } from "./_components/ControlRow";
import { GroupSection } from "./_components/GroupSection";
import { ThemeCard } from "./_components/ThemeCard";

/**
 * Style rail — right-side panel for the workspace-wide canvas style: the
 * theme picker (one preview card per theme) and, below it, every token of the
 * ACTIVE theme in collapsible groups generated from CANVAS_STYLE_CONTROLS —
 * numbers as slider + exact input, colors as swatch + `#RRGGBB` / `rgba()`
 * text, selects as segmented controls, booleans as switches, and one ink row
 * per palette color. Rows honor `visibleWhen` (the tint rows exist only under
 * layer-cake sections). Visual language follows the docs workbench's Style
 * Rail: uppercase "Style" header with a collapse button, uppercase group
 * labels, a per-token override dot that resets the token, and a reset
 * footer. Each theme keeps its own edits, so the footer resets only the
 * active one. CSS: `.canvas-style-*` in the styles.css of each part.
 *
 * Color controls are hidden (owner decision for style engines: keep size,
 * density and font controls, hide color controls, keep their code): the color
 * rows (palette inks included) and the sliders that only set color strength
 * (section tints, border opacity, header strength). `colorControls` brings
 * them back; SHOW_COLOR_CONTROLS is the default.
 *
 * The rail owns which groups are open (remembered in localStorage) and the
 * text of a focused field. The settings are the caller's.
 *
 * | React callback                          | Event                                 |
 * |-----------------------------------------|---------------------------------------|
 * | onSelectTheme(theme)                    | SelectedTheme { theme }               |
 * | onChange(key, value, paletteColor?)     | Changed { key, value, paletteColor? } |
 * | onResetKey(key, paletteColor?)          | RequestedResetKey { key, paletteColor? } |
 * | onResetTheme()                          | RequestedResetTheme {}                |
 * | onClose()                               | RequestedClose {}                     |
 */

export const StyleRailProps = Schema.Struct({
  /** The settings document: the active theme plus every theme's overrides. */
  settings: StyleSettings,
  /** The active theme, resolved. */
  style: ResolvedStyle,
  /** The active theme's overrides. */
  overrides: StyleOverrides,
  /** Show the color controls. Default: SHOW_COLOR_CONTROLS. */
  colorControls: Schema.optional(Schema.Boolean),
});
export type StyleRailProps = typeof StyleRailProps.Type;

const StyleRailModel = Schema.Struct({
  /** The expanded groups. */
  openGroups: Schema.Array(Schema.String),
  /** The text of each focused field, by control id. */
  drafts: Schema.Record(Schema.String, Schema.String),
});

export const StyleRailMessage = UiSchema.TaggedEnum({
  CompletedReadOpenGroups: { groups: Schema.Array(Schema.String) },
  ClickedGroup: { group: Schema.String },
  SelectedThemeCard: { theme: ThemeId },
  ChangedControl: { id: Schema.String, value: TokenValue },
  FocusedDraft: { id: Schema.String, text: Schema.String },
  UpdatedDraft: { id: Schema.String, text: Schema.String },
  BlurredDraft: { id: Schema.String },
  PressedDraftEnter: { id: Schema.String },
  ClickedResetKey: { id: Schema.String },
  ClickedResetTheme: {},
  ClickedCollapse: {},
});
export type StyleRailMessage = typeof StyleRailMessage.Type;

export const StyleRailEvents = UiSchema.TaggedEnum({
  SelectedTheme: { theme: ThemeId },
  /** One token of the active theme; `paletteColor` is set for palette ink rows. */
  Changed: { key: StyleKey, value: TokenValue, paletteColor: Schema.optional(PaletteColor) },
  RequestedResetKey: { key: StyleKey, paletteColor: Schema.optional(PaletteColor) },
  /** Drop every override of the active theme. */
  RequestedResetTheme: {},
  RequestedClose: {},
});

/** A focused text field, by control id: Enter blurs it. */
const DraftField = Html.ref("StyleRailDraftField", "input");

/** The groups the rail last had open. */
export class ReadOpenGroups extends Command.Service<ReadOpenGroups>()("studio/ReadOpenGroups", {
  success: StyleRailMessage,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const browser = yield* StudioBrowser;
    return () =>
      Effect.map(browser.readStorage(OPEN_GROUPS_STORAGE_KEY), (stored) => {
        let raw: unknown = [];
        try {
          raw = JSON.parse(stored ?? "[]");
        } catch {
          raw = [];
        }
        const groups = GROUP_ORDER.filter((group) => Array.isArray(raw) && raw.includes(group));
        return StyleRailMessage.CompletedReadOpenGroups({ groups });
      });
  }));
}

export class StoreOpenGroups extends Command.Service<StoreOpenGroups>()("studio/StoreOpenGroups", {
  args: { groups: Schema.Array(Schema.String) },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const browser = yield* StudioBrowser;
    return ({ groups }) => Effect.as(browser.writeStorage(OPEN_GROUPS_STORAGE_KEY, JSON.stringify(groups)), Component.noop);
  }));
}

const controlsById = new Map(TOKEN_CONTROLS.map((control) => [controlId(control), control]));

/** The event that sends `value` for `control`. */
const changed = (control: CanvasStyleControl, value: typeof TokenValue.Type) =>
  StyleRailEvents.Changed(
    control.paletteColor === undefined
      ? { key: control.key, value }
      : { key: control.key, value, paletteColor: control.paletteColor },
  );

/** The value typed text applies, or undefined while it does not parse. */
const typedValue = (control: CanvasStyleControl, text: string): typeof TokenValue.Type | undefined => {
  if (control.kind === "color") return normalizeColor(text) ?? undefined;
  const parsed = Number(text);
  return text.trim() !== "" && Number.isFinite(parsed) ? snapToControlStep(control, parsed) : undefined;
};

const StyleRailDef = Html.component({
  name: "StyleRail",
  props: StyleRailProps,
  model: StyleRailModel,
  message: StyleRailMessage,
  events: StyleRailEvents,
});

export const StyleRailNoDeps = StyleRailDef.make({
  init: ($) => $.set({ openGroups: [], drafts: {} }).run(ReadOpenGroups.make()),
  update: {
    CompletedReadOpenGroups: ($, { groups }) => $.evolve({ openGroups: groups }),
    ClickedGroup: ($, { group }) => {
      const open = $.model.openGroups.includes(group);
      const groups = open ? $.model.openGroups.filter((entry) => entry !== group) : [...$.model.openGroups, group];
      return $.evolve({ openGroups: groups }).run(StoreOpenGroups.make({ groups }));
    },
    SelectedThemeCard: ($, { theme }) => $.emit(StyleRailEvents.SelectedTheme({ theme })),
    ChangedControl: ($, { id, value }) => {
      const control = controlsById.get(id);
      return control ? $.emit(changed(control, value)) : $.model;
    },
    FocusedDraft: ($, { id, text }) => $.evolve({ drafts: (drafts) => ({ ...drafts, [id]: text }) }),
    UpdatedDraft: ($, { id, text }) => {
      const step = $.evolve({ drafts: (drafts) => ({ ...drafts, [id]: text }) });
      const control = controlsById.get(id);
      const value = control ? typedValue(control, text) : undefined;
      return control && value !== undefined ? step.emit(changed(control, value)) : step;
    },
    BlurredDraft: ($, { id }) =>
      $.evolve({
        drafts: (drafts) => {
          const { [id]: _left, ...rest } = drafts;
          return rest;
        },
      }),
    PressedDraftEnter: ($, { id }) => $.run(HtmlCommand.Blur.make({ ref: DraftField.at(id) }).pipe(Command.asNoop)),
    ClickedResetKey: ($, { id }) => {
      const control = controlsById.get(id);
      if (!control) return $.model;
      return $.emit(
        StyleRailEvents.RequestedResetKey(
          control.paletteColor === undefined ? { key: control.key } : { key: control.key, paletteColor: control.paletteColor },
        ),
      );
    },
    ClickedResetTheme: ($) => $.emit(StyleRailEvents.RequestedResetTheme()),
    ClickedCollapse: ($) => $.emit(StyleRailEvents.RequestedClose()),
  },
  view: (h, model) => {
    const { settings, style, overrides } = h.props;
    const colorControls = h.props.colorControls ?? SHOW_COLOR_CONTROLS;
    const shownControls = colorControls ? TOKEN_CONTROLS : TOKEN_CONTROLS.filter((control) => !isColorControl(control));
    // A group whose every control is hidden (Palette) is not rendered.
    const shownGroups = GROUP_ORDER.filter((group) => shownControls.some((control) => control.group === group));
    const themeInputName = h.id("theme");
    const activeOverrideCount = overrideCount(overrides);
    const themeLabel = CANVAS_THEME_LABELS[settings.theme];

    return h.aside
      .attr("aria-label", "Style")
      // Chrome: its pointer and wheel events never reach the stage under it.
      .attr("data-canvas-chrome", "true")
      .style({ maxWidth: "calc(100vw - var(--ds-space-8))" })
      .class(
        "absolute bottom-24 right-4 top-20 z-raised flex w-80 flex-col overflow-hidden rounded border border-border/70 bg-background/95 text-foreground shadow-glass backdrop-blur-glass",
      )
      .children(
        h.div.class("flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3").children(
          h.h2.class("truncate text-ui-md font-semibold leading-title text-ink").children("Style"),
          h.button
            .attr("type", "button")
            .attr("aria-label", "Collapse style controls")
            .attr("title", "Collapse style controls")
            .class("canvas-style-icon-button")
            .on("click", StyleRailMessage.ClickedCollapse())
            .children(PanelRightIcon(h, { class: "h-4 w-4" })),
        ),
        h.div.class("min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-4").children(
          h.p.class("px-4 pt-3 text-ui-xs leading-ui text-muted-foreground").children(
            `Applies to every board. ${themeLabel}: ${
              activeOverrideCount === 0
                ? "no overrides"
                : `${activeOverrideCount} ${activeOverrideCount === 1 ? "override" : "overrides"}`
            }`,
          ),
          h.h3.class("canvas-style-rail-section-label").children("Theme"),
          h.div.attr("role", "radiogroup").attr("aria-label", "Theme").class("canvas-style-theme-grid").children(
            CANVAS_THEME_IDS.map((theme) =>
              ThemeCard(h, {
                theme,
                name: themeInputName,
                active: theme === settings.theme,
                edited: overrideCount(settings.themes[theme] ?? {}) > 0,
                style: resolveCanvasStyle({ theme, themes: settings.themes }),
                onSelect: StyleRailMessage.SelectedThemeCard({ theme }),
              }).key(theme)
            ),
          ),
          shownGroups.map((group) => {
            const controls = shownControls.filter((control) => control.group === group);
            return GroupSection(h, {
              group,
              open: model.openGroups.includes(group),
              overrideCount: controls.filter((control) => isOverridden(control, overrides)).length,
              onToggle: StyleRailMessage.ClickedGroup({ group }),
              // A row hidden by visibleWhen still shows while overridden
              // (dimmed, with a note), so every counted override can be reset.
              children: controls
                .filter((control) => isVisible(control, style) || isOverridden(control, overrides))
                .map((control) => {
                  const id = controlId(control);
                  return ControlRow(h, {
                    control,
                    value: controlValue(control, style),
                    overridden: isOverridden(control, overrides),
                    inactiveNote: isVisible(control, style) ? undefined : inactiveNote(control),
                    draft: model.drafts[id],
                    draftRef: DraftField.at(id),
                    onChange: (value) => StyleRailMessage.ChangedControl({ id, value }),
                    onReset: StyleRailMessage.ClickedResetKey({ id }),
                    onDraftFocus: (text) => StyleRailMessage.FocusedDraft({ id, text }),
                    onDraftInput: (text) => StyleRailMessage.UpdatedDraft({ id, text }),
                    onDraftBlur: StyleRailMessage.BlurredDraft({ id }),
                    onDraftEnter: StyleRailMessage.PressedDraftEnter({ id }),
                  }).key(id);
                }),
            }).key(group);
          }),
        ),
        h.div.class("shrink-0 border-t border-border/70 p-2").children(
          h.button
            .attr("type", "button")
            .class(
              "w-full rounded border border-border px-2 py-1.5 text-ui-xs text-foreground hover:bg-muted disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent",
            )
            .attr("title", `Clear every edit to the ${themeLabel} theme`)
            .disabled(activeOverrideCount === 0)
            .on("click", StyleRailMessage.ClickedResetTheme())
            .children("Reset theme"),
        ),
      );
  },
});

export const StyleRail = StyleRailNoDeps.pipe(
  Component.provide(Layer.mergeAll(ReadOpenGroups.layer, StoreOpenGroups.layer).pipe(Layer.provide(StudioBrowser.layer))),
);
