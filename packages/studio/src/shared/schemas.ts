/**
 * The Schemas the studio's components carry their data in. The canvas data
 * types (documents, style settings) are declared, not decoded: the canvas
 * package validates them where they enter (the file API, the docs adapter,
 * normalizeCanvasStyleSettings), and the studio's entry chunk stays free of
 * the canvas package's runtime Schemas.
 */
import type { CanvasColor, InteractiveCanvasDocument } from "@codecaine-ai/canvas";
import {
  isCanvasThemeId,
  resolveCanvasStyle,
  type CanvasStyle,
  type CanvasStyleKey,
  type CanvasStyleOverrides,
  type CanvasStyleSettings,
  type CanvasThemeId,
} from "@codecaine-ai/canvas/style";
import { Schema } from "effect";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const CanvasDocument = Schema.declare(
  (value: unknown): value is InteractiveCanvasDocument =>
    isRecord(value) && typeof value.id === "string" && Array.isArray(value.objects),
);

export const StyleSettings = Schema.declare(
  (value: unknown): value is CanvasStyleSettings =>
    isRecord(value) && isCanvasThemeId(value.theme) && isRecord(value.themes),
);

export const StyleOverrides = Schema.declare((value: unknown): value is CanvasStyleOverrides => isRecord(value));

export const ResolvedStyle = Schema.declare(
  (value: unknown): value is CanvasStyle => isRecord(value) && isCanvasThemeId(value.theme),
);

export const ThemeId = Schema.declare((value: unknown): value is CanvasThemeId => isCanvasThemeId(value));

export const StyleKey = Schema.declare((value: unknown): value is CanvasStyleKey => typeof value === "string");

export const PaletteColor = Schema.declare((value: unknown): value is CanvasColor => typeof value === "string");

/** A token value as the rail edits it: a number, a color string, an option value, or a boolean. */
export const TokenValue = Schema.Union([Schema.String, Schema.Number, Schema.Boolean]);

export const Theme = Schema.Literals(["light", "dark"]);

export const ProjectSaveIssue = Schema.NullOr(Schema.Literals(["conflict", "locked"]));

export const CanvasListItem = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  updated_at: Schema.String,
});

const resolved = new WeakMap<CanvasStyleSettings, CanvasStyle>();

/** The active theme of `settings`, resolved once per settings value. */
export function styleOf(settings: CanvasStyleSettings): CanvasStyle {
  const cached = resolved.get(settings);
  if (cached) return cached;
  const style = resolveCanvasStyle(settings);
  resolved.set(settings, style);
  return style;
}
